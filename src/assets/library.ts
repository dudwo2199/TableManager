// Unity Assets 폴더를 훑어 PNG를 색인하고, 셀 값(파일명[#조각])을 실제 이미지에 맞춰 본다.
import { parseImageRef } from './imageRef';
import { parseSpriteMeta, pngSize, toSlices, type SpriteSlice } from './meta';

export interface PngEntry {
  name: string;
  /** Assets 기준 폴더. 바로 아래면 ''. */
  dir: string;
  file: FileSystemFileHandle;
  meta: FileSystemFileHandle | null;
}

export type ImageStatus =
  | { kind: 'ok'; entry: PngEntry; slice: SpriteSlice | null }
  | { kind: 'missing' }
  | { kind: 'duplicate'; dirs: string[] };

/** 폴더 이름을 보이는 글자로. 바로 아래는 Assets. */
export function dirLabel(dir: string): string {
  return dir === '' ? 'Assets' : dir;
}

/** 해석 결과가 문제면 경고 글자(위치 없이), 괜찮으면 null. 내보내기 경고와 셀 풍선 도움말이 함께 쓴다. */
export function imageProblem(value: string, st: ImageStatus): string | null {
  if (st.kind === 'missing') return `이미지 없음 (${value})`;
  if (st.kind === 'duplicate') return `같은 이름 이미지 ${st.dirs.length}개 (${st.dirs.map(dirLabel).join(', ')})`;
  return null;
}

/** 숨김(.) 폴더와 끝이 ~인 폴더는 Unity가 가져오지 않는다. */
const skipped = (name: string) => name.startsWith('.') || name.endsWith('~');

async function walk(h: FileSystemDirectoryHandle, dir: string, out: PngEntry[]): Promise<void> {
  const files = new Set<string>();
  const subs: string[] = [];
  for await (const e of h.values()) {
    if (e.kind === 'directory') {
      if (!skipped(e.name)) subs.push(e.name);
    } else {
      files.add(e.name);
    }
  }
  for (const name of files) {
    if (!/\.png$/i.test(name)) continue;
    const meta = files.has(name + '.meta') ? await h.getFileHandle(name + '.meta') : null;
    out.push({ name, dir, file: await h.getFileHandle(name), meta });
  }
  for (const sub of subs) await walk(await h.getDirectoryHandle(sub), dir === '' ? sub : `${dir}/${sub}`, out);
}

/** 풀어 둔 이미지. */
export interface DecodedImage {
  width: number;
  height: number;
  draw(ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  close(): void;
}

/** 이미지를 풀어 그릴 수 있게 한 것. 테스트에서 바꿔 끼운다. */
export type DecodeImage = (blob: Blob) => Promise<DecodedImage>;

const defaultDecode: DecodeImage = async (blob) => {
  const bmp = await createImageBitmap(blob);
  return {
    width: bmp.width,
    height: bmp.height,
    draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => ctx.drawImage(bmp, sx, sy, sw, sh, dx, dy, dw, dh),
    close: () => bmp.close(),
  };
};

/** 썸네일 URL을 최대 이 개수까지 들고 있는다. */
const MAX_THUMBS = 500;
/** 풀어 둔 PNG를 최근 것부터 이 개수까지 들고 있는다(한 시트의 조각 썸네일이 한 번만 풀게). */
const MAX_DECODED = 4;
/** 한 번에 푸는 PNG 수. */
const MAX_DECODES = 4;

/** 풀어 둔 PNG 한 장. 쓰는 중(users > 0)이면 밀려나도 다 쓴 뒤에 닫는다. */
interface DecodedSlot {
  image: Promise<DecodedImage>;
  /** 풀기를 마쳤으면 그 이미지. */
  done: DecodedImage | null;
  users: number;
  /** 캐시에서 빠졌다(닫아도 된다). */
  dropped: boolean;
}

/** 화면 픽셀 배율. */
const pixelRatio = () => (typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1);

export class ImageLibrary {
  private cache = new Map<PngEntry, Promise<SpriteSlice[]>>();
  /** 다 읽은 조각 목록(바로 해석할 때 쓴다). */
  private sliceDone = new Map<PngEntry, SpriteSlice[]>();
  /** 만든 썸네일 URL. 삽입 순서가 곧 사용 순서(오래 안 쓴 것이 앞). */
  private thumbs = new Map<string, string>();
  private pending = new Map<string, Promise<string | null>>();
  /** 풀어 둔 PNG. 삽입 순서가 곧 사용 순서. */
  private decoded = new Map<PngEntry, DecodedSlot>();
  /** 지금 푸는 수와 차례를 기다리는 것들. */
  private decoding = 0;
  private waiting: (() => void)[] = [];
  /** 파일 이름 → 그 이름의 PNG들. */
  private byName = new Map<string, PngEntry[]>();
  private disposed = false;

  private constructor(
    readonly entries: readonly PngEntry[],
    private readonly decode: DecodeImage,
  ) {
    for (const e of entries) {
      const list = this.byName.get(e.name);
      if (list) list.push(e);
      else this.byName.set(e.name, [e]);
    }
  }

  static async scan(assets: FileSystemDirectoryHandle, decode: DecodeImage = defaultDecode): Promise<ImageLibrary> {
    const out: PngEntry[] = [];
    await walk(assets, '', out);
    return new ImageLibrary(out, decode);
  }

  /** 파일 이름이 같은 PNG들. 폴더는 대소문자를 무시하고 하위 폴더를 포함한다. */
  find(name: string, imageDir = ''): PngEntry[] {
    const base = imageDir.toLowerCase();
    const list = this.byName.get(name) ?? [];
    return list.filter((e) => {
      if (base === '') return true;
      const d = e.dir.toLowerCase();
      return d === base || d.startsWith(base + '/');
    });
  }

  /** 조각 목록(위 기준). .meta가 없거나 Multiple이 아니면 []. 한 번만 읽는다. */
  slices(entry: PngEntry): Promise<SpriteSlice[]> {
    let p = this.cache.get(entry);
    if (!p) {
      p = this.readSlices(entry);
      this.cache.set(entry, p);
      p.then((list) => {
        if (this.cache.get(entry) === p) this.sliceDone.set(entry, list);
      }, () => {});
      // 실패한 Promise는 남기지 않아 다음 호출이 다시 읽는다.
      p.catch(() => {
        if (this.cache.get(entry) === p) this.cache.delete(entry);
      });
    }
    return p;
  }

  private async readSlices(entry: PngEntry): Promise<SpriteSlice[]> {
    if (!entry.meta) return [];
    const rects = parseSpriteMeta(await (await entry.meta.getFile()).text());
    if (rects.length === 0) return [];
    const head = new Uint8Array(await (await entry.file.getFile()).slice(0, 24).arrayBuffer());
    const size = pngSize(head);
    return size ? toSlices(rects, size.height) : [];
  }

  /** resolve를 기다리지 않고 알 수 있으면 그 결과, 조각 목록을 아직 읽지 않았으면 null. */
  peekResolve(value: string, imageDir = ''): ImageStatus | null {
    const ref = parseImageRef(value);
    const found = this.find(ref.file, imageDir);
    if (found.length === 0) return { kind: 'missing' };
    if (found.length > 1) return { kind: 'duplicate', dirs: found.map((e) => e.dir).sort() };
    const entry = found[0];
    if (ref.slice === null) return { kind: 'ok', entry, slice: null };
    const list = this.sliceDone.get(entry);
    if (!list) return null;
    const slice = list.find((s) => s.name === ref.slice);
    return slice ? { kind: 'ok', entry, slice } : { kind: 'missing' };
  }

  async resolve(value: string, imageDir = ''): Promise<ImageStatus> {
    const ref = parseImageRef(value);
    const found = this.find(ref.file, imageDir);
    if (found.length === 0) return { kind: 'missing' };
    if (found.length > 1) return { kind: 'duplicate', dirs: found.map((e) => e.dir).sort() };
    const entry = found[0];
    if (ref.slice === null) return { kind: 'ok', entry, slice: null };
    let list: SpriteSlice[];
    try {
      list = await this.slices(entry);
    } catch {
      // 파일 하나를 못 읽어도(옛 핸들, 다시 가져오는 중) 그 값만 없음으로 보고 나머지 검사는 이어 간다.
      return { kind: 'missing' };
    }
    const slice = list.find((s) => s.name === ref.slice);
    return slice ? { kind: 'ok', entry, slice } : { kind: 'missing' };
  }

  /** size×size 안에 비율을 지켜 가운데 맞춘 썸네일(object URL). 그리지 못하면 null. */
  private thumbKey(entry: PngEntry, slice: SpriteSlice | null, size: number): string {
    return `${entry.dir}/${entry.name}#${slice?.name ?? ''}@${size}x${pixelRatio()}`;
  }

  /** 이미 만든 썸네일이면 바로 URL, 아니면 null(첫 그림에 바로 보이게). */
  peekThumbnail(entry: PngEntry, slice: SpriteSlice | null, size: number): string | null {
    return this.thumbs.get(this.thumbKey(entry, slice, size)) ?? null;
  }

  thumbnail(entry: PngEntry, slice: SpriteSlice | null, size: number): Promise<string | null> {
    const key = this.thumbKey(entry, slice, size);
    const hit = this.thumbs.get(key);
    if (hit !== undefined) {
      this.thumbs.delete(key);
      this.thumbs.set(key, hit);
      return Promise.resolve(hit);
    }
    let p = this.pending.get(key);
    if (!p) {
      p = this.makeThumbnail(entry, slice, size)
        .then((url) => {
          if (url === null) return null;
          if (this.disposed) {
            URL.revokeObjectURL(url);
            return null;
          }
          this.thumbs.set(key, url);
          while (this.thumbs.size > MAX_THUMBS) {
            const oldest = this.thumbs.keys().next().value as string;
            URL.revokeObjectURL(this.thumbs.get(oldest)!);
            this.thumbs.delete(oldest);
          }
          return url;
        })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, p);
    }
    return p;
  }

  /** 차례가 오면 fn을 돌린다. 한 번에 MAX_DECODES개까지. */
  private async limited<T>(fn: () => Promise<T>): Promise<T> {
    while (this.decoding >= MAX_DECODES) await new Promise<void>((r) => this.waiting.push(r));
    this.decoding++;
    try {
      return await fn();
    } finally {
      this.decoding--;
      this.waiting.shift()?.();
    }
  }

  /** 풀어 둔 PNG를 빌린다. 다 쓰면 release를 불러야 한다. */
  private acquire(entry: PngEntry): DecodedSlot {
    let slot = this.decoded.get(entry);
    if (slot) {
      this.decoded.delete(entry);
    } else {
      const image = this.limited(async () => this.decode(await entry.file.getFile()));
      const made: DecodedSlot = { image, done: null, users: 0, dropped: this.disposed };
      slot = made;
      image.then(
        (img) => {
          made.done = img;
          this.closeIfIdle(made);
        },
        () => {
          // 실패한 것은 남기지 않아 다음에 다시 푼다.
          if (this.decoded.get(entry) === made) this.decoded.delete(entry);
        },
      );
    }
    slot.users++;
    if (!this.disposed) this.decoded.set(entry, slot);
    while (this.decoded.size > MAX_DECODED) {
      const [oldest, old] = this.decoded.entries().next().value as [PngEntry, DecodedSlot];
      this.decoded.delete(oldest);
      old.dropped = true;
      this.closeIfIdle(old);
    }
    return slot;
  }

  private release(slot: DecodedSlot): void {
    slot.users--;
    this.closeIfIdle(slot);
  }

  private closeIfIdle(slot: DecodedSlot): void {
    if (slot.dropped && slot.users === 0 && slot.done) {
      slot.done.close();
      slot.done = null;
    }
  }

  private async makeThumbnail(entry: PngEntry, slice: SpriteSlice | null, size: number): Promise<string | null> {
    try {
      const slot = this.acquire(entry);
      try {
        const img = await slot.image;
        const sx = slice ? slice.left : 0;
        const sy = slice ? slice.top : 0;
        const sw = slice ? slice.width : img.width;
        const sh = slice ? slice.height : img.height;
        if (sw <= 0 || sh <= 0) return null;
        // 화면 픽셀 크기로 그리고 CSS로 size px에 보인다(고해상도 화면에서 흐리지 않게).
        const px = Math.max(1, Math.round(size * pixelRatio()));
        const canvas = document.createElement('canvas');
        canvas.width = px;
        canvas.height = px;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        const scale = Math.min(px / sw, px / sh);
        // 키울 때는 픽셀 그림이 번지지 않게 부드럽게 하지 않고, 줄일 때는 부드럽게 한다.
        ctx.imageSmoothingEnabled = scale < 1;
        const dw = Math.max(1, Math.round(sw * scale));
        const dh = Math.max(1, Math.round(sh * scale));
        img.draw(ctx, sx, sy, sw, sh, Math.round((px - dw) / 2), Math.round((px - dh) / 2), dw, dh);
        const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
        return blob ? URL.createObjectURL(blob) : null;
      } finally {
        this.release(slot);
      }
    } catch {
      return null;
    }
  }

  /** 만든 썸네일 URL과 풀어 둔 PNG를 모두 거둔다. */
  dispose(): void {
    this.disposed = true;
    for (const url of this.thumbs.values()) URL.revokeObjectURL(url);
    this.thumbs.clear();
    // 풀어 둔 PNG도 닫는다. 그리는 중인 것은 다 그린 뒤에 닫힌다.
    for (const slot of this.decoded.values()) {
      slot.dropped = true;
      this.closeIfIdle(slot);
    }
    this.decoded.clear();
  }
}
