import { ExportError } from '../export/convert';
import type { LibrarySource } from '../assets/source';
import type { ExportFs } from '../export/runner';
import { parseKgtm, serializeKgtm } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';
import {
  copyDirError,
  parseSettings,
  SettingsError,
  serializeSettings,
  type ProjectSettings,
} from '../project/settings';
import { listFileCandidates, openWorkspace, writeText } from './workspace';

const SETTINGS_FILE = 'tablemanager.json';
const DEFAULT_DATA_DIR = 'Data';
const DEFAULT_EXPORT_DIR = 'Export';

export type OpenedFolder =
  | {
      kind: 'project';
      root: FileSystemDirectoryHandle;
      settings: ProjectSettings;
      /** tablemanager.json을 쓸 수 없을 때의 안내. 이때 설정은 기본값(또는 부분 기본값). */
      settingsError: string | null;
    }
  | { kind: 'legacy'; root: FileSystemDirectoryHandle; tables: string[]; copyDir: string | null };

export type ProjectFolder = Extract<OpenedFolder, { kind: 'project' }>;

function isNotFound(e: unknown): boolean {
  return e instanceof Error && e.name === 'NotFoundError';
}

/** UTF-8 BOM이 붙은 파일도 읽는다(메모장 등이 붙인다). */
function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

async function readText(dir: FileSystemDirectoryHandle, fileName: string): Promise<string | null> {
  try {
    const file = await (await dir.getFileHandle(fileName)).getFile();
    return stripBom(await file.text());
  } catch (e) {
    if (isNotFound(e)) return null;
    if (e instanceof Error && e.name === 'NotReadableError') {
      throw new ExportError('파일을 열 수 없음 (다른 프로그램에서 사용 중?)');
    }
    throw e;
  }
}

/** 작업 폴더 안의 상대 폴더(`a/b`). 없으면 null, create면 만든다. */
async function subDir(
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean,
): Promise<FileSystemDirectoryHandle | null> {
  let dir = root;
  for (const seg of path.split('/').filter((s) => s !== '')) {
    try {
      dir = await dir.getDirectoryHandle(seg, { create });
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }
  return dir;
}

export function isBadDir(value: string): boolean {
  return value === '' || value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.includes('..') || value.includes('\\');
}

async function openProject(root: FileSystemDirectoryHandle, text: string): Promise<ProjectFolder> {
  let settings: ProjectSettings;
  try {
    settings = parseSettings(text);
  } catch (e) {
    if (!(e instanceof SettingsError)) throw e;
    return { kind: 'project', root, settings: parseSettings('{}'), settingsError: e.message };
  }
  const errors: string[] = [];
  const checked = (key: 'dataDir' | 'exportDir', fallback: string): string => {
    const value = settings[key];
    if (!isBadDir(value)) return value;
    errors.push(`${SETTINGS_FILE}의 ${key} 형식이 맞지 않아요: ${value}`);
    return fallback;
  };
  const dataDir = checked('dataDir', DEFAULT_DATA_DIR);
  const exportDir = checked('exportDir', DEFAULT_EXPORT_DIR);
  return {
    kind: 'project',
    root,
    settings: { ...settings, dataDir, exportDir },
    settingsError: errors.length === 0 ? null : errors.join('\n'),
  };
}

export async function openFolder(root: FileSystemDirectoryHandle): Promise<OpenedFolder> {
  const text = await readText(root, SETTINGS_FILE);
  if (text !== null) return openProject(root, text);

  const names: string[] = [];
  for await (const entry of root.values()) {
    if (entry.kind === 'file') names.push(entry.name);
  }
  if (listFileCandidates(names).length === 0) {
    throw new ExportError('작업 폴더에 tablemanager.json이나 *EXPORTER.xlsx가 없어요');
  }
  const ws = await openWorkspace(root);
  return { kind: 'legacy', root, tables: ws.tables, copyDir: ws.copyDir };
}

/** 없으면 null. 형식이 틀리면 KgtmFormatError를 그대로 던진다. */
export async function readTable(p: ProjectFolder, name: string): Promise<KgtmDoc | null> {
  const dir = await subDir(p.root, p.settings.dataDir, false);
  if (dir === null) return null;
  const text = await readText(dir, `${name}.kgtm`);
  return text === null ? null : parseKgtm(text);
}

export async function writeTable(p: ProjectFolder, name: string, doc: KgtmDoc): Promise<void> {
  const dir = (await subDir(p.root, p.settings.dataDir, true))!;
  await writeText(dir, `${name}.kgtm`, serializeKgtm(doc));
}

/**
 * 파일 연결로 열린 파일이 `<dataDir>/<이름>.kgtm`이면 그 이름, 작업 폴더 밖이거나 다른 위치·확장자면 null.
 */
export async function launchedTableName(p: ProjectFolder, file: FileSystemFileHandle): Promise<string | null> {
  const path = await p.root.resolve(file);
  if (path === null) return null;
  const dir = p.settings.dataDir.split('/').filter((s) => s !== '');
  if (path.length !== dir.length + 1 || dir.some((seg, i) => path[i].toLowerCase() !== seg.toLowerCase())) return null;
  const leaf = path[path.length - 1];
  return leaf.toLowerCase().endsWith('.kgtm') && leaf.length > 5 ? leaf.slice(0, -5) : null;
}

/** 파일이 바뀌었는지 알아보는 표시(마지막으로 바뀐 때와 크기). */
export interface FileStamp {
  lastModified: number;
  size: number;
}

export function sameStamp(a: FileStamp | null, b: FileStamp | null): boolean {
  return a === null || b === null ? a === b : a.lastModified === b.lastModified && a.size === b.size;
}

/** `<dataDir>/<name>.kgtm`의 표시. 없으면 null. 읽은 뒤·저장한 뒤 다른 곳에서 바뀌었는지 볼 때 쓴다. */
export async function tableStamp(p: ProjectFolder, name: string): Promise<FileStamp | null> {
  const dir = await subDir(p.root, p.settings.dataDir, false);
  if (dir === null) return null;
  try {
    const file = await (await dir.getFileHandle(`${name}.kgtm`)).getFile();
    return { lastModified: file.lastModified, size: file.size };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function tableExists(p: ProjectFolder, name: string): Promise<boolean> {
  const dir = await subDir(p.root, p.settings.dataDir, false);
  if (dir === null) return false;
  try {
    await dir.getFileHandle(`${name}.kgtm`);
    return true;
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}

export async function writeSettings(p: ProjectFolder, s: ProjectSettings): Promise<void> {
  await writeText(p.root, SETTINGS_FILE, serializeSettings(s));
}

/** 가져오기용: `<dataDir>/<name>.xlsx`. 없으면 null. */
export async function readDataXlsx(
  root: FileSystemDirectoryHandle,
  dataDir: string,
  name: string,
): Promise<ArrayBuffer | null> {
  const dir = await subDir(root, dataDir, false);
  if (dir === null) return null;
  try {
    return await (await (await dir.getFileHandle(`${name}.xlsx`)).getFile()).arrayBuffer();
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/**
 * 내보내기용 파일 접근. 읽기는 `<dataDir>/<이름>.kgtm`, 쓰기는 `<exportDir>`(없으면 만든다).
 * Unity 복사는 에셋 폴더가 있고 `unity.copyDir`이 올바를 때만: `assets/<copyDir>`가 이미 있어야 하고 중간 폴더는 만들지 않는다.
 */
export function projectExportFs(
  p: ProjectFolder,
  assets: FileSystemDirectoryHandle | null,
  images: LibrarySource | null = null,
): ExportFs {
  const { copyDir } = p.settings.unity;
  const segments = copyDirError(p.settings) === null ? copyDir.split('/').filter((s) => s !== '') : [];
  return {
    images,
    dataDirName: p.settings.dataDir,
    readTable: (name) => readTable(p, name),
    async writeExport(fileName, text) {
      const dir = (await subDir(p.root, p.settings.exportDir, true))!;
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
