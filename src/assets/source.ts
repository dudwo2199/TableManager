// 에셋 색인을 한 번만 훑어 여럿이 나눠 쓰게 한다. 새로고침하면 구독자에게 알린다.
import { ImageLibrary } from './library';

export interface LibrarySource {
  get(): Promise<ImageLibrary>;
  refresh(): Promise<ImageLibrary>;
  /** 이미 훑은 것이 있으면 바로, 없으면 null. */
  peek(): ImageLibrary | null;
  subscribe(fn: () => void): () => void;
}

export function createLibrarySource(
  assets: FileSystemDirectoryHandle,
  scan: typeof ImageLibrary.scan = ImageLibrary.scan,
): LibrarySource {
  let current: ImageLibrary | null = null;
  let loading: Promise<ImageLibrary> | null = null;
  const subs = new Set<() => void>();

  return {
    get() {
      if (current) return Promise.resolve(current);
      if (!loading) {
        const p: Promise<ImageLibrary> = scan(assets).then(
          (lib) => {
            current = lib;
            loading = null;
            return lib;
          },
          (e) => {
            // 실패하면 다음 get이 다시 시도한다.
            if (loading === p) loading = null;
            throw e;
          },
        );
        loading = p;
      }
      return loading;
    },
    async refresh() {
      const lib = await scan(assets);
      const old = current;
      current = lib;
      old?.dispose();
      for (const fn of [...subs]) fn();
      return lib;
    },
    peek: () => current,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
