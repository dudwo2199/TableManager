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
  /** 가장 최근에 시작한 훑기. 끝나면 null. */
  let latest: Promise<ImageLibrary> | null = null;
  let refreshing: Promise<ImageLibrary> | null = null;
  let gen = 0;
  const subs = new Set<() => void>();

  // 훑기를 시작한다. 더 새 훑기가 시작됐다면 이 결과는 버리고(dispose) 최신 것을 돌려준다.
  function start(notify: boolean): Promise<ImageLibrary> {
    const g = ++gen;
    const p: Promise<ImageLibrary> = scan(assets).then(
      (lib) => {
        if (g !== gen) {
          lib.dispose();
          return latest ?? current ?? Promise.reject(new Error('에셋 색인을 읽지 못했어요'));
        }
        const old = current;
        current = lib;
        if (latest === p) latest = null;
        old?.dispose();
        if (notify) for (const fn of [...subs]) fn();
        return lib;
      },
      (e) => {
        // 실패하면 다음 get이 다시 시도한다.
        if (latest === p) latest = null;
        throw e;
      },
    );
    latest = p;
    return p;
  }

  return {
    get() {
      if (current) return Promise.resolve(current);
      return latest ?? start(false);
    },
    refresh() {
      if (!refreshing) {
        const p = start(true);
        refreshing = p;
        const clear = () => { if (refreshing === p) refreshing = null; };
        p.then(clear, clear);
      }
      return refreshing;
    },
    peek: () => current,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
