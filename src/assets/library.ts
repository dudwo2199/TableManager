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

export class ImageLibrary {
  private cache = new Map<PngEntry, Promise<SpriteSlice[]>>();

  private constructor(readonly entries: readonly PngEntry[]) {}

  static async scan(assets: FileSystemDirectoryHandle): Promise<ImageLibrary> {
    const out: PngEntry[] = [];
    await walk(assets, '', out);
    return new ImageLibrary(out);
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
    const slice = (await this.slices(entry)).find((s) => s.name === ref.slice);
    return slice ? { kind: 'ok', entry, slice } : { kind: 'missing' };
  }
}
