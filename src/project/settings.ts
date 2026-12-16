export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsError';
  }
}

export interface ProjectSettings {
  version: 1;
  dataDir: string;
  exportDir: string;
  tables: string[];
  /** 경로는 모두 Unity `Assets` 기준 상대경로. 빈 copyDir은 '복사 안 함'. */
  unity: { copyDir: string; mapDir: string };
}

const PREFIX = 'tablemanager.json 형식이 맞지 않아요: ';

function bad(detail: string): never {
  throw new SettingsError(PREFIX + detail);
}

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function str(o: Obj, key: string, fallback: string, label: string): string {
  const v = o[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'string') bad(`${label}은(는) 문자열이어야 해요`);
  return v;
}

export function parseSettings(text: string): ProjectSettings {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return bad('JSON으로 읽을 수 없어요');
  }
  if (!isObj(raw)) bad('최상위가 객체여야 해요');

  const tables = raw.tables ?? [];
  if (!Array.isArray(tables) || !tables.every((t) => typeof t === 'string')) {
    bad('tables는 문자열 목록이어야 해요');
  }

  const unity = raw.unity ?? {};
  if (!isObj(unity)) bad('unity는 객체여야 해요');
  const copyDir = str(unity, 'copyDir', '', 'unity.copyDir');
  const mapDir = str(unity, 'mapDir', copyDir, 'unity.mapDir');

  return {
    version: 1,
    dataDir: str(raw, 'dataDir', 'Data', 'dataDir'),
    exportDir: str(raw, 'exportDir', 'Export', 'exportDir'),
    tables: tables as string[],
    unity: { copyDir, mapDir },
  };
}

export function serializeSettings(s: ProjectSettings): string {
  const out = {
    version: s.version,
    dataDir: s.dataDir,
    exportDir: s.exportDir,
    tables: s.tables,
    unity: { copyDir: s.unity.copyDir, mapDir: s.unity.mapDir },
  };
  return JSON.stringify(out, null, 2) + '\n';
}

/** legacyCopyDir: 1단계 toAssetsRelative 결과(이미 `../Assets/`를 뗀 값). */
export function settingsFromLegacy(tables: string[], legacyCopyDir: string | null): ProjectSettings {
  const dir = legacyCopyDir ?? '';
  return {
    version: 1,
    dataDir: 'Data',
    exportDir: 'Export',
    tables: [...tables],
    unity: { copyDir: dir, mapDir: dir },
  };
}

export function copyDirError(s: ProjectSettings): string | null {
  const d = s.unity.copyDir;
  if (d.includes('..') || d.includes('\\') || d.startsWith('/') || /^[A-Za-z]:/.test(d)) {
    return 'Unity 복사 폴더는 Assets 기준 상대 경로로 적어 주세요. (예: 0_Common/TableDataJ, 슬래시 / 만 쓰고 .. 이나 드라이브 경로는 쓸 수 없어요)';
  }
  return null;
}
