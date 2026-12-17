import { afterEach, describe, expect, it, vi } from 'vitest';
import { dir, handle } from '../platform/fakeFs.testutil';
import { dirLabel, ImageLibrary, type DecodeImage } from './library';

// 24바이트짜리 최소 PNG(서명 + IHDR 머리)
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  return b;
}

const META = [
  'TextureImporter:',
  '  spriteMode: 2',
  '  spriteSheet:',
  '    sprites:',
  '    - serializedVersion: 2',
  '      name: a_0',
  '      rect:',
  '        serializedVersion: 2',
  '        x: 0',
  '        y: 0',
  '        width: 32',
  '        height: 16',
].join('\n');

function make() {
  const root = dir({
    Icons: dir({ 'a.png': png(64, 64), 'a.png.meta': META, Sub: dir({ 'b.png': png(8, 8) }) }),
    Other: dir({ 'a.png': png(8, 8) }),
    '.hidden': dir({ 'c.png': png(8, 8) }),
    'Temp~': dir({ 'd.png': png(8, 8) }),
    'note.txt': 'x',
  });
  return handle(root);
}

describe('ImageLibrary', () => {
  it('scan은 PNG 3개만 모으고 .meta를 짝지운다', async () => {
    const lib = await ImageLibrary.scan(make());
    expect(lib.entries).toHaveLength(3);
    const a = lib.entries.find((e) => e.dir === 'Icons' && e.name === 'a.png')!;
    expect(a.meta).not.toBeNull();
    expect(lib.entries.filter((e) => e.meta).length).toBe(1);
  });

  it('find는 이름은 구분하고 폴더는 대소문자를 무시한다', async () => {
    const lib = await ImageLibrary.scan(make());
    expect(lib.find('a.png')).toHaveLength(2);
    expect(lib.find('a.png', 'icons')).toHaveLength(1);
    expect(lib.find('A.png')).toHaveLength(0);
    expect(lib.find('b.png', 'Icons')).toHaveLength(1);
  });

  it('resolve', async () => {
    const lib = await ImageLibrary.scan(make());
    expect(await lib.resolve('a.png')).toEqual({ kind: 'duplicate', dirs: ['Icons', 'Other'] });
    expect(await lib.resolve('a.png#a_0')).toEqual({ kind: 'duplicate', dirs: ['Icons', 'Other'] });
    const ok = await lib.resolve('a.png', 'Icons');
    expect(ok).toMatchObject({ kind: 'ok', slice: null });
    const s = await lib.resolve('a.png#a_0', 'Icons');
    expect(s).toMatchObject({ kind: 'ok', slice: { name: 'a_0', left: 0, top: 48, width: 32, height: 16 } });
    expect(await lib.resolve('a.png#nope', 'Icons')).toEqual({ kind: 'missing' });
    expect(await lib.resolve('zzz.png')).toEqual({ kind: 'missing' });
  });

  it('slices는 캐시해서 .meta를 한 번만 읽는다', async () => {
    const lib = await ImageLibrary.scan(make());
    const a = lib.entries.find((e) => e.meta)!;
    let reads = 0;
    const real = a.meta!;
    const counted = { ...a, meta: { getFile: async () => { reads++; return real.getFile(); } } as unknown as FileSystemFileHandle };
    expect(await lib.slices(counted)).toHaveLength(1);
    expect(await lib.slices(counted)).toHaveLength(1);
    expect(reads).toBe(1);
  });
});

describe('dirLabel', () => {
  it('빈 폴더는 Assets', () => {
    expect(dirLabel('')).toBe('Assets');
    expect(dirLabel('Icons')).toBe('Icons');
  });
});

describe('slices 실패 재시도', () => {
  it('거절된 Promise는 캐시에서 빠져 다음 호출이 다시 읽는다', async () => {
    const lib = await ImageLibrary.scan(make());
    const a = lib.entries.find((e) => e.meta)!;
    let fail = true;
    const real = a.meta!;
    const flaky = {
      ...a,
      meta: {
        getFile: async () => {
          if (fail) throw new Error('읽기 실패');
          return real.getFile();
        },
      } as unknown as FileSystemFileHandle,
    };
    await expect(lib.slices(flaky)).rejects.toThrow('읽기 실패');
    fail = false;
    expect(await lib.slices(flaky)).toHaveLength(1);
  });
});

describe('thumbnail', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function setup(decodeImpl?: DecodeImage) {
    let n = 0;
    const urls: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: () => { const u = `blob:t${n++}`; urls.push(u); return u; },
      revokeObjectURL: (u: string) => { revoked.push(u); },
    }));
    const drawn: number[][] = [];
    const ctx: { imageSmoothingEnabled?: boolean } = {};
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['x'])),
    };
    const real = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
      tag === 'canvas' ? canvas : real(tag)) as typeof document.createElement);
    const decode = vi.fn<DecodeImage>(
      decodeImpl ??
        (async () => ({
          width: 64,
          height: 64,
          draw: (_c, ...a) => { drawn.push(a); },
          close: () => {},
        })),
    );
    return { decode, urls, revoked, drawn, canvas, ctx };
  }

  it('같은 키 동시 요청은 한 번만 만든다', async () => {
    const t = setup();
    const lib = await ImageLibrary.scan(make(), t.decode);
    const e = lib.entries[0];
    const [a, b] = await Promise.all([lib.thumbnail(e, null, 22), lib.thumbnail(e, null, 22)]);
    expect(a).toBe(b);
    expect(a).toMatch(/^blob:/);
    expect(t.decode).toHaveBeenCalledTimes(1);
    expect(await lib.thumbnail(e, null, 22)).toBe(a);
    expect(t.decode).toHaveBeenCalledTimes(1);
  });

  it('조각은 조각 사각형으로 그리고 비율을 지켜 가운데 맞춘다', async () => {
    const t = setup();
    const lib = await ImageLibrary.scan(make(), t.decode);
    const e = lib.entries.find((x) => x.meta)!;
    const slice = { name: 'a_0', left: 0, top: 48, width: 32, height: 16 };
    await lib.thumbnail(e, slice, 64);
    expect(t.drawn[0]).toEqual([0, 48, 32, 16, 0, 16, 64, 32]);
    expect(t.canvas.width).toBe(64);
    expect(t.canvas.height).toBe(64);
  });

  it('501번째 키가 들어가면 가장 오래된 URL을 revoke한다', async () => {
    const t = setup();
    const lib = await ImageLibrary.scan(make(), t.decode);
    const e = lib.entries[0];
    for (let s = 1; s <= 501; s++) await lib.thumbnail(e, null, s);
    expect(t.revoked).toEqual([t.urls[0]]);
    lib.dispose();
    expect(t.revoked).toHaveLength(501);
  });

  it('decode가 실패하면 null이다', async () => {
    const t = setup(async () => { throw new Error('깨진 이미지'); });
    const lib = await ImageLibrary.scan(make(), t.decode);
    expect(await lib.thumbnail(lib.entries[0], null, 22)).toBeNull();
  });

  /** 늦게 끝나는 Promise. */
  function later<T>() {
    let release!: (v: T) => void;
    const p = new Promise<T>((r) => (release = r));
    return { p, release };
  }
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };

  it('한 시트의 조각 썸네일 8개는 이미지를 한 번만 푼다', async () => {
    const t = setup();
    const lib = await ImageLibrary.scan(make(), t.decode);
    const e = lib.entries.find((x) => x.meta)!;
    const slices = Array.from({ length: 8 }, (_, i) => ({ name: `s${i}`, left: i * 8, top: 0, width: 8, height: 8 }));
    const urls = await Promise.all(slices.map((sl) => lib.thumbnail(e, sl, 22)));
    expect(new Set(urls).size).toBe(8);
    expect(t.decode).toHaveBeenCalledTimes(1);
  });

  it('동시에 10개를 부탁해도 한 번에 4개까지만 푼다', async () => {
    let inFlight = 0;
    let peak = 0;
    const gates: (() => void)[] = [];
    const t = setup(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((r) => gates.push(r));
      inFlight--;
      return { width: 8, height: 8, draw: () => {}, close: () => {} };
    });
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 10; i++) files[`p${i}.png`] = png(8, 8);
    const lib = await ImageLibrary.scan(handle(dir(files)), t.decode);
    expect(lib.entries).toHaveLength(10);
    const all = Promise.all(lib.entries.map((e) => lib.thumbnail(e, null, 22)));
    await flush();
    expect(inFlight).toBe(4);
    while (gates.length > 0) {
      gates.shift()!();
      await flush();
    }
    const urls = await all;
    expect(urls.every((u) => u !== null)).toBe(true);
    expect(peak).toBe(4);
    expect(t.decode).toHaveBeenCalledTimes(10);
  });

  it('푼 이미지는 최근 4개만 들고, 밀려난 것은 닫는다', async () => {
    const closed: number[] = [];
    let n = 0;
    const t = setup(async () => {
      const id = n++;
      return { width: 8, height: 8, draw: () => {}, close: () => { closed.push(id); } };
    });
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 5; i++) files[`p${i}.png`] = png(8, 8);
    const lib = await ImageLibrary.scan(handle(dir(files)), t.decode);
    for (const e of lib.entries) await lib.thumbnail(e, null, 22);
    expect(closed).toEqual([0]);
    // 들고 있는 것은 다시 풀지 않는다.
    await lib.thumbnail(lib.entries[4], null, 30);
    expect(t.decode).toHaveBeenCalledTimes(5);
    lib.dispose();
    expect(closed.sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('그리는 중인 이미지는 밀려나도 다 그린 뒤에 닫는다', async () => {
    const closed: number[] = [];
    let n = 0;
    const t = setup(async () => {
      const id = n++;
      return { width: 8, height: 8, draw: () => {}, close: () => { closed.push(id); } };
    });
    const blob = later<Blob | null>();
    let first = true;
    t.canvas.toBlob = (cb: (b: Blob | null) => void) => {
      if (first) {
        first = false;
        void blob.p.then(cb);
      } else cb(new Blob(['x']));
    };
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 5; i++) files[`p${i}.png`] = png(8, 8);
    const lib = await ImageLibrary.scan(handle(dir(files)), t.decode);
    const slow = lib.thumbnail(lib.entries[0], null, 22);
    await flush();
    for (const e of lib.entries.slice(1)) await lib.thumbnail(e, null, 22);
    expect(closed).toEqual([]);
    blob.release(new Blob(['x']));
    expect(await slow).not.toBeNull();
    expect(closed).toEqual([0]);
  });

  it('dispose하면 들고 있던 이미지를 닫는다', async () => {
    const close = vi.fn();
    const t = setup(async () => ({ width: 8, height: 8, draw: () => {}, close }));
    const lib = await ImageLibrary.scan(make(), t.decode);
    await lib.thumbnail(lib.entries[0], null, 22);
    expect(close).not.toHaveBeenCalled();
    lib.dispose();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('고해상도 화면에서는 화면 픽셀 크기로 그리고, 키울 때는 부드럽게 하지 않는다', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const t = setup();
    const lib = await ImageLibrary.scan(make(), t.decode);
    const e = lib.entries.find((x) => x.meta)!;
    await lib.thumbnail(e, { name: 'a_0', left: 0, top: 48, width: 32, height: 16 }, 64);
    expect(t.canvas.width).toBe(128);
    expect(t.canvas.height).toBe(128);
    expect(t.drawn[0]).toEqual([0, 48, 32, 16, 0, 32, 128, 64]);
    expect(t.ctx.imageSmoothingEnabled).toBe(false);
  });

  it('줄일 때는 부드럽게 그린다', async () => {
    const t = setup();
    const lib = await ImageLibrary.scan(make(), t.decode);
    await lib.thumbnail(lib.entries[0], null, 22);
    expect(t.ctx.imageSmoothingEnabled).toBe(true);
  });
});

describe('peekThumbnail', () => {
  it('만들어 둔 썸네일은 바로 돌려주고, 없으면 null', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:p', revokeObjectURL: () => {} }));
    const real = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
      tag === 'canvas'
        ? { width: 0, height: 0, getContext: () => ({}), toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['x'])) }
        : real(tag)) as typeof document.createElement);
    const decode: DecodeImage = async () => ({ width: 8, height: 8, draw: () => {}, close: () => {} });
    const lib = await ImageLibrary.scan(make(), decode);
    const e = lib.entries[0];
    expect(lib.peekThumbnail(e, null, 22)).toBeNull();
    await lib.thumbnail(e, null, 22);
    expect(lib.peekThumbnail(e, null, 22)).toBe('blob:p');
    expect(lib.peekThumbnail(e, null, 30)).toBeNull();
    spy.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe('peekResolve', () => {
  it('조각을 읽어야 알 수 있으면 읽기 전에는 null, 읽은 뒤에는 바로 낸다', async () => {
    const lib = await ImageLibrary.scan(make());
    expect(lib.peekResolve('zzz.png')).toEqual({ kind: 'missing' });
    expect(lib.peekResolve('a.png')).toEqual({ kind: 'duplicate', dirs: ['Icons', 'Other'] });
    expect(lib.peekResolve('a.png', 'Icons')).toMatchObject({ kind: 'ok', slice: null });
    expect(lib.peekResolve('a.png#a_0', 'Icons')).toBeNull();
    await lib.resolve('a.png#a_0', 'Icons');
    expect(lib.peekResolve('a.png#a_0', 'Icons')).toMatchObject({ kind: 'ok', slice: { name: 'a_0' } });
    expect(lib.peekResolve('a.png#nope', 'Icons')).toEqual({ kind: 'missing' });
  });
});
