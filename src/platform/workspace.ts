import { ExportError } from '../export/convert';
import type { ExportFs } from '../export/runner';
import { readTableList } from '../xlsx/readXlsx';

const LIST_FILE_SUFFIX = 'exporter.xlsx';
const SETTINGS_FILE = 'exporter_settings.json';
const DATA_DIR = 'Data';
const EXPORT_DIR = 'Export';
const ASSETS_PREFIX = '../Assets/';

export function fsAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export function findListFile(names: string[]): string {
  const found = names
    .filter((n) => n.toLowerCase().endsWith(LIST_FILE_SUFFIX) && !n.startsWith('~$'))
    .sort();
  if (found.length === 0) throw new ExportError('*EXPORTER.xlsx 목록 파일 없음');
  if (found.length > 1) throw new ExportError('*EXPORTER.xlsx 목록 파일이 여러 개: ' + found.join(', '));
  return found[0];
}

/** `../Assets/A/B` → `A/B`. 규칙에 맞지 않으면 null. */
export function toAssetsRelative(copyDir: string): string | null {
  const path = copyDir.trim().replace(/\\/g, '/');
  if (!path.startsWith(ASSETS_PREFIX)) return null;
  const rel = path
    .slice(ASSETS_PREFIX.length)
    .split('/')
    .filter((s) => s !== '')
    .join('/');
  return rel === '' ? null : rel;
}

export type Permission = 'granted' | 'prompt' | 'denied';

export async function permissionOf(h: FileSystemDirectoryHandle): Promise<Permission> {
  if (!h.queryPermission) return 'prompt';
  return h.queryPermission({ mode: 'readwrite' });
}

/** 사용자 클릭 안에서만 호출한다. */
export async function requestPermission(h: FileSystemDirectoryHandle): Promise<boolean> {
  if (!h.requestPermission) return false;
  return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
}

export interface Workspace {
  root: FileSystemDirectoryHandle;
  listFile: string;
  tables: string[];
  copyDir: string | null;
}

async function readSettingsCopyDir(root: FileSystemDirectoryHandle): Promise<string | null> {
  try {
    const file = await (await root.getFileHandle(SETTINGS_FILE)).getFile();
    const json: unknown = JSON.parse(await file.text());
    const copyDir = (json as { copyDir?: unknown } | null)?.copyDir;
    return typeof copyDir === 'string' ? toAssetsRelative(copyDir) : null;
  } catch {
    return null;
  }
}

export async function openWorkspace(root: FileSystemDirectoryHandle): Promise<Workspace> {
  const names: string[] = [];
  for await (const entry of root.values()) {
    if (entry.kind === 'file') names.push(entry.name);
  }
  const listFile = findListFile(names);
  const file = await (await root.getFileHandle(listFile)).getFile();
  const tables = readTableList(await file.arrayBuffer(), listFile);
  return { root, listFile, tables, copyDir: await readSettingsCopyDir(root) };
}

async function writeText(dir: FileSystemDirectoryHandle, fileName: string, text: string): Promise<void> {
  const w = await (await dir.getFileHandle(fileName, { create: true })).createWritable();
  try {
    await w.write(text);
    await w.close();
  } catch (e) {
    // 열린 채로 두면 .crswap 임시 파일이 남고 파일이 잠긴다.
    try {
      await w.abort();
    } catch {
      /* 무시 */
    }
    throw e;
  }
}

export function workspaceFs(ws: Workspace, assets: FileSystemDirectoryHandle | null): ExportFs {
  const segments = ws.copyDir === null ? [] : ws.copyDir.split('/').filter((s) => s !== '');
  return {
    dataDirName: DATA_DIR,
    async readData(fileName) {
      try {
        const dir = await ws.root.getDirectoryHandle(DATA_DIR);
        return await (await (await dir.getFileHandle(fileName)).getFile()).arrayBuffer();
      } catch (e) {
        if (e instanceof Error && e.name === 'NotFoundError') return null;
        throw e;
      }
    },
    async writeExport(fileName, text) {
      const dir = await ws.root.getDirectoryHandle(EXPORT_DIR, { create: true });
      await writeText(dir, fileName, text);
    },
    copy:
      assets === null || segments.length === 0
        ? null
        : {
            dirName: segments[segments.length - 1],
            async write(fileName, text) {
              let dir = assets;
              for (const seg of segments) dir = await dir.getDirectoryHandle(seg);
              await writeText(dir, fileName, text);
            },
          },
  };
}
