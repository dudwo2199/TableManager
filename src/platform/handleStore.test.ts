import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('idb-keyval', () => ({
  get: async (k: string) => store.get(k),
  set: async (k: string, v: unknown) => void store.set(k, v),
  del: async (k: string) => void store.delete(k),
}));

import { loadHandle, saveHandle } from './handleStore';

describe('handleStore', () => {
  beforeEach(() => store.clear());
  it('저장하고 불러온다', async () => {
    const h = { name: 'x' } as unknown as FileSystemDirectoryHandle;
    await saveHandle('workspace', h);
    expect(await loadHandle('workspace')).toBe(h);
    expect(await loadHandle('assets')).toBeNull();
  });
  it('null을 저장하면 지운다', async () => {
    const h = { name: 'x' } as unknown as FileSystemDirectoryHandle;
    await saveHandle('assets', h);
    await saveHandle('assets', null);
    expect(await loadHandle('assets')).toBeNull();
  });
});
