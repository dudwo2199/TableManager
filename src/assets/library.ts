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

/** 이미지를 풀어 그릴 수 있게 한 것. 테스트에서 바꿔 끼운다. */
export type DecodeImage = (blob: Blob) => Promise<{
  width: number;
  height: number;
  draw(ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  close(): void;
}>;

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

export class ImageLibrary {
  private cache = new Map<PngEntry, Promise<SpriteSlice[]>>();
  /** 만든 썸네일 URL. 삽입 순서가 곧 사용 순서(오래 안 쓴 것이 앞). */
  private thumbs = new Map<string, string>();
  private pending = new Map<string, Promise<string | null>>();
  private disposed = false;

  private constructor(
    readonly entries: readonly PngEntry[],
    private readonly decode: DecodeImage,
  ) {}

  static async scan(assets: FileSystemDirectoryHandle, decode: DecodeImage = defaultDecode): Promise<ImageLibrary> {
    const out: PngEntry[] = [];
    await walk(assets, '', out);
    return new ImageLibrary(out, decode);
  }

  /** 파일 이름이 같은 PNG들. 폴더는 대소문자를 무시하고 하위 폴더를 포함한다. */
  find(name: string, imageDir = ''): PngEntry[] {
    const base = imageDir.toLowerCase();
    return this.entries.filter((e) => {
      if (e.name !== name) return false;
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
  thumbnail(entry: PngEntry, slice: SpriteSlice | null, size: number): Promise<string | null> {
    const key = `${entry.dir}/${entry.name}#${slice?.name ?? ''}@${size}`;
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

  private async makeThumbnail(entry: PngEntry, slice: SpriteSlice | null, size: number): Promise<string | null> {
    try {
      const img = await this.decode(await entry.file.getFile());
      try {
        const sx = slice ? slice.left : 0;
        const sy = slice ? slice.top : 0;
        const sw = slice ? slice.width : img.width;
        const sh = slice ? slice.height : img.height;
        if (sw <= 0 || sh <= 0) return null;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        const scale = Math.min(size / sw, size / sh);
        const dw = Math.max(1, Math.round(sw * scale));
        const dh = Math.max(1, Math.round(sh * scale));
        img.draw(ctx, sx, sy, sw, sh, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh);
        const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
        return blob ? URL.createObjectURL(blob) : null;
      } finally {
        img.close();
      }
    } catch {
      return null;
    }
  }

  /** 만든 썸네일 URL을 모두 거둔다. */
  dispose(): void {
    this.disposed = true;
    for (const url of this.thumbs.values()) URL.revokeObjectURL(url);
    this.thumbs.clear();
  }
}
