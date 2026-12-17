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
  afterEach(() => vi.restoreAllMocks());

  function setup(decodeImpl?: DecodeImage) {
    let n = 0;
    const urls: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: () => { const u = `blob:t${n++}`; urls.push(u); return u; },
      revokeObjectURL: (u: string) => { revoked.push(u); },
    }));
    const drawn: number[][] = [];
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({}),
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
    return { decode, urls, revoked, drawn, canvas };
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
});
