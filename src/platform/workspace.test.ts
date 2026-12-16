import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ExportError } from '../export/convert';
import {
  findListFile,
  openWorkspace,
  permissionOf,
  requestPermission,
  toAssetsRelative,
  workspaceFs,
} from './workspace';

type Node = Dir | Uint8Array | string;
interface Dir {
  kind: 'dir';
  children: Map<string, Node>;
}

const writeState = { fail: false, aborted: 0 };

function dir(entries: Record<string, Node> = {}): Dir {
  return { kind: 'dir', children: new Map(Object.entries(entries)) };
}

function notFound(name: string): Error {
  const e = new Error(`not found: ${name}`);
  e.name = 'NotFoundError';
  return e;
}

// 메모리 폴더 핸들 흉내
function handle(d: Dir, extra: Record<string, unknown> = {}): FileSystemDirectoryHandle {
  const h = {
    kind: 'directory',
    name: 'fake',
    async *values() {
      for (const [name, n] of d.children) {
        yield typeof n === 'object' && 'kind' in n
          ? { kind: 'directory', name }
          : { kind: 'file', name };
      }
    },
    async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
      let n = d.children.get(name);
      if (n === undefined) {
        if (!opts?.create) throw notFound(name);
        n = dir();
        d.children.set(name, n);
      }
      if (typeof n !== 'object' || !('kind' in n)) throw new Error('not dir');
      return handle(n);
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      const n = d.children.get(name);
      if (n === undefined && !opts?.create) throw notFound(name);
      return {
        kind: 'file',
        name,
        async getFile() {
          const cur = d.children.get(name);
          const bytes = typeof cur === 'string' ? new TextEncoder().encode(cur) : (cur as Uint8Array);
          return {
            async arrayBuffer() {
              return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            },
            async text() {
              return new TextDecoder().decode(bytes);
            },
          };
        },
        async createWritable() {
          let buf = '';
          return {
            async write(t: string) {
              if (writeState.fail) throw new Error('디스크 가득');
              buf += t;
            },
            async abort() {
              writeState.aborted++;
            },
            async close() {
              d.children.set(name, buf);
            },
          };
        },
      };
    },
    ...extra,
  };
  return h as unknown as FileSystemDirectoryHandle;
}

function listXlsx(names: string[]): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet([['', '이름'], ...names.map((n) => ['', n])]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '목록');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}

describe('findListFile', () => {
  it('EXPORTER.xlsx로 끝나는 파일 하나', () => {
    expect(findListFile(['TF_EXPORTER.xlsx', 'a.xlsx'])).toBe('TF_EXPORTER.xlsx');
    expect(findListFile(['exporter.XLSX'])).toBe('exporter.XLSX');
  });
  it('없으면 오류(임시 파일 제외)', () => {
    expect(() => findListFile(['~$TF_EXPORTER.xlsx'])).toThrow(ExportError);
    expect(() => findListFile(['~$TF_EXPORTER.xlsx'])).toThrow('*EXPORTER.xlsx 목록 파일 없음');
  });
  it('여러 개면 이름 정렬해 오류', () => {
    expect(() => findListFile(['b_EXPORTER.xlsx', 'a_EXPORTER.xlsx'])).toThrow(
      '*EXPORTER.xlsx 목록 파일이 여러 개: a_EXPORTER.xlsx, b_EXPORTER.xlsx',
    );
  });
});

describe('toAssetsRelative', () => {
  it.each([
    ['../Assets/0_Common/1_LocalBundles/TableDataJ', '0_Common/1_LocalBundles/TableDataJ'],
    ['..\\Assets\\A\\B', 'A/B'],
    ['../Assets/A/', 'A'],
    ['', null],
    ['C:/Unity/Assets/A', null],
    ['../Other/A', null],
    ['../Assets/', null],
  ])('%s', (input, expected) => {
    expect(toAssetsRelative(input)).toBe(expected);
  });
});

describe('permission', () => {
  it('permissionOf는 queryPermission 결과를 그대로 준다', async () => {
    for (const p of ['granted', 'prompt', 'denied'] as const) {
      const h = handle(dir(), { queryPermission: async () => p });
      expect(await permissionOf(h)).toBe(p);
    }
  });
  it('requestPermission은 granted일 때만 true', async () => {
    const mk = (p: string) => handle(dir(), { requestPermission: async () => p });
    expect(await requestPermission(mk('granted'))).toBe(true);
    expect(await requestPermission(mk('prompt'))).toBe(false);
    expect(await requestPermission(mk('denied'))).toBe(false);
  });
});

describe('openWorkspace', () => {
  it('목록과 copyDir을 읽는다', async () => {
    const root = dir({
      'TF_EXPORTER.xlsx': listXlsx(['Item', 'Skill']),
      'exporter_settings.json': '{"copyDir": "../Assets/A/B"}',
      Data: dir(),
    });
    const ws = await openWorkspace(handle(root));
    expect(ws.listFile).toBe('TF_EXPORTER.xlsx');
    expect(ws.tables).toEqual(['Item', 'Skill']);
    expect(ws.copyDir).toBe('A/B');
  });
  it('설정 파일이 없거나 깨졌으면 copyDir null', async () => {
    const files = { 'TF_EXPORTER.xlsx': listXlsx(['Item']) };
    expect((await openWorkspace(handle(dir(files)))).copyDir).toBeNull();
    const broken = dir({ ...files, 'exporter_settings.json': '{oops' });
    expect((await openWorkspace(handle(broken))).copyDir).toBeNull();
    const wrong = dir({ ...files, 'exporter_settings.json': '{"copyDir": "D:/x"}' });
    expect((await openWorkspace(handle(wrong))).copyDir).toBeNull();
  });
  it('copyDir 형식이 맞지 않으면 null이지만 안내 메시지를 남긴다', async () => {
    const files = { 'TF_EXPORTER.xlsx': listXlsx(['Item']) };
    const wrong = dir({ ...files, 'exporter_settings.json': '{"copyDir": "D:/x"}' });
    const ws = await openWorkspace(handle(wrong));
    expect(ws.copyDir).toBeNull();
    expect(ws.copyDirError).toBe('exporter_settings.json의 copyDir 형식이 맞지 않아요: D:/x');
    const num = dir({ ...files, 'exporter_settings.json': '{"copyDir": 5}' });
    expect((await openWorkspace(handle(num))).copyDirError).toBe(
      'exporter_settings.json의 copyDir 형식이 맞지 않아요: 5',
    );
    const broken = dir({ ...files, 'exporter_settings.json': '{oops' });
    expect((await openWorkspace(handle(broken))).copyDirError).toBe(
      'exporter_settings.json을 읽을 수 없어요(JSON 형식 오류).',
    );
  });
  it('설정 파일이 없거나 copyDir 키가 없으면 안내 메시지도 없다', async () => {
    const files = { 'TF_EXPORTER.xlsx': listXlsx(['Item']) };
    expect((await openWorkspace(handle(dir(files)))).copyDirError).toBeNull();
    const none = dir({ ...files, 'exporter_settings.json': '{}' });
    expect((await openWorkspace(handle(none))).copyDirError).toBeNull();
    const ok = dir({ ...files, 'exporter_settings.json': '{"copyDir": "../Assets/A"}' });
    expect((await openWorkspace(handle(ok))).copyDirError).toBeNull();
  });
  it('폴더 안의 이름이 같은 항목은 목록 파일로 보지 않는다', async () => {
    const root = dir({ 'X_EXPORTER.xlsx': dir() });
    await expect(openWorkspace(handle(root))).rejects.toThrow('목록 파일 없음');
  });
});

describe('workspaceFs', () => {
  async function setup(assets: Dir | null, copyDir: string | null) {
    const root = dir({ 'T_EXPORTER.xlsx': listXlsx(['Item']), Data: dir({ 'Item.xlsx': new Uint8Array([1, 2, 3]) }) });
    const ws = await openWorkspace(handle(root));
    ws.copyDir = copyDir;
    return { root, fs: workspaceFs(ws, assets ? handle(assets) : null) };
  }

  it('readData는 Data 안 파일, 없으면 null', async () => {
    const { fs } = await setup(null, null);
    expect(fs.dataDirName).toBe('Data');
    expect(new Uint8Array((await fs.readData('Item.xlsx'))!)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await fs.readData('Nope.xlsx')).toBeNull();
  });
  it('NotReadableError는 기존 도구의 메시지로 바뀌어 던져진다', async () => {
    const root = dir({ 'T_EXPORTER.xlsx': listXlsx(['Item']), Data: dir({ 'Item.xlsx': new Uint8Array([1]) }) });
    const ws = await openWorkspace(handle(root));
    const locked = new Error('locked');
    locked.name = 'NotReadableError';
    const h = handle(root, {
      async getDirectoryHandle() {
        throw locked;
      },
    });
    const fs = workspaceFs({ ...ws, root: h }, null);
    await expect(fs.readData('Item.xlsx')).rejects.toThrow(ExportError);
    await expect(fs.readData('Item.xlsx')).rejects.toThrow('파일을 열 수 없음 (다른 프로그램에서 사용 중?)');
  });
  it('Data 폴더가 없어도 null', async () => {
    const root = dir({ 'T_EXPORTER.xlsx': listXlsx(['Item']) });
    const fs = workspaceFs(await openWorkspace(handle(root)), null);
    expect(await fs.readData('Item.xlsx')).toBeNull();
  });
  it('writeExport는 Export를 만들고 쓴다', async () => {
    const { root, fs } = await setup(null, null);
    await fs.writeExport('Item.json', '[1]');
    const exp = root.children.get('Export') as Dir;
    expect(exp.children.get('Item.json')).toBe('[1]');
  });
  it('copy는 assets나 copyDir이 없으면 null', async () => {
    expect((await setup(null, 'A/B')).fs.copy).toBeNull();
    expect((await setup(dir(), null)).fs.copy).toBeNull();
  });
  it('copy는 Assets 아래 경로에 쓰고 dirName은 마지막 이름', async () => {
    const target = dir();
    const assets = dir({ A: dir({ TableDataJ: target }) });
    const { fs } = await setup(assets, 'A/TableDataJ');
    expect(fs.copy!.dirName).toBe('TableDataJ');
    await fs.copy!.write('Item.json', '[2]');
    expect(target.children.get('Item.json')).toBe('[2]');
  });
  it('쓰기가 실패하면 abort를 부르고 오류를 다시 던진다', async () => {
    const target = dir();
    const { root, fs } = await setup(dir({ A: dir({ TableDataJ: target }) }), 'A/TableDataJ');
    writeState.fail = true;
    writeState.aborted = 0;
    try {
      await expect(fs.writeExport('Item.json', '[1]')).rejects.toThrow('디스크 가득');
      expect(writeState.aborted).toBe(1);
      await expect(fs.copy!.write('Item.json', '[1]')).rejects.toThrow('디스크 가득');
      expect(writeState.aborted).toBe(2);
      expect((root.children.get('Export') as Dir).children.has('Item.json')).toBe(false);
      expect(target.children.has('Item.json')).toBe(false);
    } finally {
      writeState.fail = false;
    }
  });
  it('중간 폴더가 없으면 만들지 않고 던진다', async () => {
    const assets = dir();
    const { fs } = await setup(assets, 'A/TableDataJ');
    await expect(fs.copy!.write('Item.json', '[2]')).rejects.toThrow();
    expect(assets.children.size).toBe(0);
  });
});
