import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ImageLibrary, ImageStatus, PngEntry } from '../../assets/library';
import type { LibrarySource } from '../../assets/source';
import ImageCell from './ImageCell';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const entry = (name: string, dir = ''): PngEntry => ({ name, dir, file: {} as FileSystemFileHandle, meta: null });

/** 값 → 해석 결과 표로 만든 가짜 색인 공급. */
function fakeSource(table: Record<string, ImageStatus>) {
  const subs = new Set<() => void>();
  const lib = {
    resolve: vi.fn(async (value: string, _dir?: string): Promise<ImageStatus> => table[value] ?? { kind: 'missing' }),
    thumbnail: vi.fn(async (e: PngEntry) => `blob:${e.name}`),
    peekResolve: vi.fn((_value: string, _dir?: string): ImageStatus | null => null),
    peekThumbnail: vi.fn((_e: PngEntry, _s: unknown, _size: number): string | null => null),
  };
  const source: LibrarySource = {
    get: vi.fn(async () => lib as unknown as ImageLibrary),
    refresh: vi.fn(async () => lib as unknown as ImageLibrary),
    peek: () => lib as unknown as ImageLibrary,
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
  return { source, lib, notify: () => subs.forEach((fn) => fn()) };
}

const root = (c: HTMLElement) => c.querySelector<HTMLElement>('.img-cell')!;

describe('ImageCell', () => {
  it('ok면 썸네일과 이름을 보인다', async () => {
    const { source, lib } = fakeSource({ 'a.png': { kind: 'ok', entry: entry('a.png'), slice: null } });
    const { container } = render(<ImageCell source={source} value="a.png" imageDir="Icons" />);
    expect(root(container).dataset.image).toBe('loading');
    await act(async () => {});
    expect(root(container).dataset.image).toBe('ok');
    expect(container.querySelector('img')!.getAttribute('src')).toBe('blob:a.png');
    expect(container.textContent).toContain('a.png');
    expect(lib.resolve).toHaveBeenCalledWith('a.png', 'Icons');
    expect(lib.thumbnail).toHaveBeenCalledWith(expect.objectContaining({ name: 'a.png' }), null, 22);
  });

  it('missing이면 경고 문구를 title에 단다', async () => {
    const { source } = fakeSource({});
    const { container } = render(<ImageCell source={source} value="zzz.png" />);
    await act(async () => {});
    expect(root(container).dataset.image).toBe('missing');
    expect(root(container).title).toBe('이미지 없음 (zzz.png)');
    expect(container.querySelector('img')).toBeNull();
  });

  it('duplicate이면 폴더들을 title에 단다', async () => {
    const { source } = fakeSource({ 'a.png': { kind: 'duplicate', dirs: ['', 'Icons'] } });
    const { container } = render(<ImageCell source={source} value="a.png" />);
    await act(async () => {});
    expect(root(container).dataset.image).toBe('duplicate');
    expect(root(container).title).toBe('같은 이름 이미지 2개 (Assets, Icons)');
  });

  it('source가 null이면 off이고 이름만 보인다', () => {
    const { container } = render(<ImageCell source={null} value="a.png" />);
    expect(root(container).dataset.image).toBe('off');
    expect(container.textContent).toBe('a.png');
    expect(container.querySelector('img')).toBeNull();
  });

  it('value가 바뀌면 새로 해석한다', async () => {
    const { source, lib } = fakeSource({ 'a.png': { kind: 'ok', entry: entry('a.png'), slice: null } });
    const { container, rerender } = render(<ImageCell source={source} value="a.png" />);
    await act(async () => {});
    expect(root(container).dataset.image).toBe('ok');
    rerender(<ImageCell source={source} value="b.png" />);
    expect(root(container).dataset.image).toBe('loading');
    await act(async () => {});
    expect(root(container).dataset.image).toBe('missing');
    expect(lib.resolve).toHaveBeenLastCalledWith('b.png', '');
  });

  it('색인이 새로 바뀌었다는 알림을 받으면 다시 해석한다', async () => {
    const table: Record<string, ImageStatus> = {};
    const { source, lib, notify } = fakeSource(table);
    const { container } = render(<ImageCell source={source} value="a.png" />);
    await act(async () => {});
    expect(root(container).dataset.image).toBe('missing');
    table['a.png'] = { kind: 'ok', entry: entry('a.png'), slice: null };
    await act(async () => notify());
    expect(root(container).dataset.image).toBe('ok');
    expect(lib.resolve).toHaveBeenCalledTimes(2);
  });

  it('언마운트 뒤에 도착한 결과는 무시한다', async () => {
    const err = vi.spyOn(console, 'error');
    const { source, lib } = fakeSource({});
    let release!: (s: ImageStatus) => void;
    lib.resolve.mockImplementationOnce(() => new Promise<ImageStatus>((r) => (release = r)));
    const { unmount } = render(<ImageCell source={source} value="a.png" />);
    await act(async () => {});
    unmount();
    await act(async () => release({ kind: 'ok', entry: entry('a.png'), slice: null }));
    expect(lib.thumbnail).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });

  it('썸네일 자리는 상태와 상관없이 늘 22px로 잡아 이름이 움직이지 않는다', async () => {
    const { source } = fakeSource({ 'a.png': { kind: 'ok', entry: entry('a.png'), slice: null } });
    const { container, rerender } = render(<ImageCell source={source} value="a.png" />);
    const slot = () => container.querySelector<HTMLElement>('.img-cell > .img-thumb');
    expect(root(container).dataset.image).toBe('loading');
    expect(slot()).not.toBeNull();
    await act(async () => {});
    expect(slot()!.querySelector('img')).not.toBeNull();
    rerender(<ImageCell source={source} value="zzz.png" />);
    await act(async () => {});
    expect(root(container).dataset.image).toBe('missing');
    expect(slot()).not.toBeNull();
    rerender(<ImageCell source={null} value="a.png" />);
    expect(slot()).not.toBeNull();
  });

  it('이미 만든 썸네일이 있으면 첫 그림부터 보인다', () => {
    const { source, lib } = fakeSource({});
    const st: ImageStatus = { kind: 'ok', entry: entry('a.png'), slice: null };
    lib.peekResolve.mockImplementation((v) => (v === 'a.png' ? st : null));
    lib.peekThumbnail.mockImplementation(() => 'blob:cached');
    const { container } = render(<ImageCell source={source} value="a.png" imageDir="Icons" />);
    expect(root(container).dataset.image).toBe('ok');
    expect(container.querySelector('img')!.getAttribute('src')).toBe('blob:cached');
    expect(lib.peekResolve).toHaveBeenCalledWith('a.png', 'Icons');
    expect(lib.peekThumbnail).toHaveBeenCalledWith(st.entry, null, 22);
  });

  it('바로 알 수 있는 없음도 첫 그림부터 보인다', () => {
    const { source, lib } = fakeSource({});
    lib.peekResolve.mockImplementation(() => ({ kind: 'missing' }));
    const { container } = render(<ImageCell source={source} value="zzz.png" />);
    expect(root(container).dataset.image).toBe('missing');
    expect(root(container).title).toBe('이미지 없음 (zzz.png)');
  });

  it('색인을 읽지 못하면 error 상태와 실패 이유를 보인다', async () => {
    const { source } = fakeSource({});
    source.get = vi.fn(async () => {
      throw new Error('권한 없음');
    });
    const { container } = render(<ImageCell source={source} value="a.png" />);
    await act(async () => {});
    expect(root(container).dataset.image).toBe('error');
    expect(root(container).title).toBe('이미지 확인 실패: 권한 없음');
    expect(container.textContent).toBe('a.png');
  });
});
