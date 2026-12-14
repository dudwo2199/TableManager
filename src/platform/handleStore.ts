import { del, get, set } from 'idb-keyval';

export type HandleKey = 'workspace' | 'assets';

const idbKey = (key: HandleKey) => `handle:${key}`;

export async function saveHandle(key: HandleKey, h: FileSystemDirectoryHandle | null): Promise<void> {
  if (h === null) await del(idbKey(key));
  else await set(idbKey(key), h);
}

export async function loadHandle(key: HandleKey): Promise<FileSystemDirectoryHandle | null> {
  return (await get<FileSystemDirectoryHandle>(idbKey(key))) ?? null;
}
