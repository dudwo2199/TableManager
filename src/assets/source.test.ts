import { describe, expect, it, vi } from 'vitest';
import { ImageLibrary } from './library';
import { createLibrarySource } from './source';

const assets = {} as FileSystemDirectoryHandle;

function fakeLib() {
  return { dispose: vi.fn() } as unknown as ImageLibrary;
}

describe('createLibrarySource', () => {
  it('get을 동시에 두 번 불러도 scan은 한 번이다', async () => {
    const scan = vi.fn(async () => fakeLib());
    const src = createLibrarySource(assets, scan);
    const [a, b] = await Promise.all([src.get(), src.get()]);
    expect(a).toBe(b);
    expect(await src.get()).toBe(a);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(src.peek()).toBe(a);
  });

  it('refresh는 다시 훑고 구독자에게 알리고 이전 것을 dispose한다', async () => {
    const libs = [fakeLib(), fakeLib()];
    const scan = vi.fn(async () => libs[scan.mock.calls.length - 1]);
    const src = createLibrarySource(assets, scan);
    const fn = vi.fn();
    const off = src.subscribe(fn);
    await src.get();
    const next = await src.refresh();
    expect(next).toBe(libs[1]);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(libs[0].dispose).toHaveBeenCalledTimes(1);
    expect(libs[1].dispose).not.toHaveBeenCalled();
    expect(await src.get()).toBe(libs[1]);
    off();
    await src.refresh();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('scan이 실패하면 다음 get에서 다시 시도한다', async () => {
    const ok = fakeLib();
    const scan = vi.fn().mockRejectedValueOnce(new Error('실패')).mockResolvedValue(ok);
    const src = createLibrarySource(assets, scan);
    await expect(src.get()).rejects.toThrow('실패');
    expect(src.peek()).toBeNull();
    expect(await src.get()).toBe(ok);
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('첫 get이 끝나기 전에 refresh가 끝나도 새 색인이 남고 옛 것은 dispose된다', async () => {
    const stale = fakeLib();
    const fresh = fakeLib();
    let resolveFirst!: (l: ImageLibrary) => void;
    const scan = vi
      .fn()
      .mockImplementationOnce(() => new Promise<ImageLibrary>((r) => { resolveFirst = r; }))
      .mockResolvedValue(fresh);
    const src = createLibrarySource(assets, scan);
    const g = src.get();
    const r = src.refresh();
    // 훑기는 한 번에 하나: 첫 훑기가 끝나야 새로 훑는다.
    await Promise.resolve();
    expect(scan).toHaveBeenCalledTimes(1);
    resolveFirst(stale);
    expect(await r).toBe(fresh);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(src.peek()).toBe(fresh);
    expect(await g).toBe(fresh);
    expect(src.peek()).toBe(fresh);
    expect(stale.dispose).toHaveBeenCalledTimes(1);
    expect(fresh.dispose).not.toHaveBeenCalled();
  });

  it('refresh가 겹치면 진행 중인 것을 같이 쓴다', async () => {
    const scan = vi.fn(async () => fakeLib());
    const src = createLibrarySource(assets, scan);
    await src.get();
    const [a, b] = await Promise.all([src.refresh(), src.refresh()]);
    expect(a).toBe(b);
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('첫 get이 실패해도 그 뒤에 이어 붙인 refresh는 훑는다', async () => {
    const fresh = fakeLib();
    let rejectFirst!: (e: Error) => void;
    const scan = vi
      .fn()
      .mockImplementationOnce(() => new Promise<ImageLibrary>((_r, j) => { rejectFirst = j; }))
      .mockResolvedValue(fresh);
    const src = createLibrarySource(assets, scan);
    const g = src.get();
    const r = src.refresh();
    await Promise.resolve();
    expect(scan).toHaveBeenCalledTimes(1);
    rejectFirst(new Error('실패'));
    expect(await r).toBe(fresh);
    expect(await g).toBe(fresh);
    expect(scan).toHaveBeenCalledTimes(2);
  });
});
