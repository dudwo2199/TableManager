import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ExportError } from '../export/convert';
import { KgtmFormatError, serializeKgtm } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';
import { parseSettings } from '../project/settings';
import { dir, handle, touch, writeState, type Dir } from './fakeFs.testutil';
import {
  launchedTableName,
  openFolder,
  projectExportFs,
  readDataXlsx,
  readTable,
  tableExists,
  tableStamp,
  writeSettings,
  writeTable,
  type OpenedFolder,
} from './project';

type Project = Extract<OpenedFolder, { kind: 'project' }>;

const DOC: KgtmDoc = {
  format: 'tablemanager-table',
  version: 1,
  sheets: [
    {
      name: 'Item',
      columns: [{ width: 80 }, {}],
      frozen: { rows: 4, cols: 0 },
      rows: [['ID', '이름'], [1, 'Sword'], ['=A2+1', null]],
    },
  ],
};

function listXlsx(names: string[]): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet([['', '이름'], ...names.map((n) => ['', n])]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '목록');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}

async function openProject(root: Dir): Promise<Project> {
  const p = await openFolder(handle(root));
  if (p.kind !== 'project') throw new Error('project가 아님');
  return p;
}

describe('openFolder', () => {
  it('tablemanager.json이 있으면 project', async () => {
    const root = dir({
      'tablemanager.json': '{"dataDir":"Tables","exportDir":"Out","tables":["Item"],"unity":{"copyDir":"A/B"}}',
      'TF_EXPORTER.xlsx': listXlsx(['Legacy']),
    });
    const p = await openProject(root);
    expect(p.settingsError).toBeNull();
    expect(p.settings).toEqual({
      version: 1,
      dataDir: 'Tables',
      exportDir: 'Out',
      tables: ['Item'],
      unity: { copyDir: 'A/B', mapDir: 'A/B' },
    });
  });

  it('tablemanager.json이 없고 *EXPORTER.xlsx가 있으면 legacy', async () => {
    const root = dir({
      'TF_EXPORTER.xlsx': listXlsx(['Item', 'Skill']),
      'exporter_settings.json': '{"copyDir": "../Assets/A/B"}',
    });
    const p = await openFolder(handle(root));
    expect(p.kind).toBe('legacy');
    if (p.kind !== 'legacy') return;
    expect(p.tables).toEqual(['Item', 'Skill']);
    expect(p.copyDir).toBe('A/B');
  });

  it('둘 다 없으면 안내 오류', async () => {
    const root = dir({ 'a.txt': 'x', 'Old_EXPORTER.xlsx': dir() });
    await expect(openFolder(handle(root))).rejects.toThrow(ExportError);
    await expect(openFolder(handle(root))).rejects.toThrow(
      '작업 폴더에 tablemanager.json이나 *EXPORTER.xlsx가 없어요',
    );
  });

  it('tablemanager.json 형식 오류는 settingsError에 담고 기본 설정으로 연다', async () => {
    for (const text of ['{oops', '{"tables": 5}', '[]']) {
      const p = await openProject(dir({ 'tablemanager.json': text }));
      expect(p.settingsError).toMatch(/^tablemanager\.json 형식이 맞지 않아요: /);
      expect(p.settings).toEqual(parseSettings('{}'));
    }
  });

  it('BOM이 붙은 tablemanager.json도 읽는다', async () => {
    const p = await openProject(dir({ 'tablemanager.json': '\uFEFF{"dataDir":"Tables"}' }));
    expect(p.settingsError).toBeNull();
    expect(p.settings.dataDir).toBe('Tables');
  });

  it.each(['', '/abs', 'C:/x', 'C:\\x', '../up', 'a/../b', 'a\\b'])(
    'dataDir %j가 맞지 않으면 기본값으로 대신하고 나머지는 살린다',
    async (bad) => {
      const text = JSON.stringify({ dataDir: bad, exportDir: 'Out', tables: ['Item'] });
      const p = await openProject(dir({ 'tablemanager.json': text }));
      expect(p.settingsError).toBe(`tablemanager.json의 dataDir 형식이 맞지 않아요: ${bad}`);
      expect(p.settings.dataDir).toBe('Data');
      expect(p.settings.exportDir).toBe('Out');
      expect(p.settings.tables).toEqual(['Item']);
    },
  );

  it('exportDir이 맞지 않아도 마찬가지, 둘 다면 안내를 이어 붙인다', async () => {
    const one = await openProject(dir({ 'tablemanager.json': '{"exportDir":"../x","dataDir":"D"}' }));
    expect(one.settingsError).toBe('tablemanager.json의 exportDir 형식이 맞지 않아요: ../x');
    expect(one.settings.exportDir).toBe('Export');
    expect(one.settings.dataDir).toBe('D');
    const both = await openProject(dir({ 'tablemanager.json': '{"exportDir":"/x","dataDir":""}' }));
    expect(both.settingsError).toBe(
      'tablemanager.json의 dataDir 형식이 맞지 않아요: \ntablemanager.json의 exportDir 형식이 맞지 않아요: /x',
    );
  });
});

describe('readTable / writeTable', () => {
  it('tableStamp: 없으면 null, 쓰거나 밖에서 고치면 바뀐다', async () => {
    const root = dir({ 'tablemanager.json': '{}' });
    const p = await openProject(root);
    expect(await tableStamp(p, 'Item')).toBeNull();
    await writeTable(p, 'Item', DOC);
    const a = await tableStamp(p, 'Item');
    expect(a).toEqual({ lastModified: expect.any(Number), size: new TextEncoder().encode(serializeKgtm(DOC)).length });
    expect(await tableStamp(p, 'Item')).toEqual(a);
    touch(root.children.get('Data') as Dir, 'Item.kgtm', 'x');
    const b = await tableStamp(p, 'Item');
    expect(b).not.toEqual(a);
    expect(b?.size).toBe(1);
  });

  it('없으면 null (Data 폴더가 없어도)', async () => {
    const p = await openProject(dir({ 'tablemanager.json': '{}' }));
    expect(await readTable(p, 'Item')).toBeNull();
    const q = await openProject(dir({ 'tablemanager.json': '{}', Data: dir() }));
    expect(await readTable(q, 'Item')).toBeNull();
  });

  it('writeTable 후 readTable 왕복, 파일은 <dataDir>/<name>.kgtm', async () => {
    const root = dir({ 'tablemanager.json': '{"dataDir":"Tables/Sub"}' });
    const p = await openProject(root);
    await writeTable(p, 'Item', DOC);
    const tables = root.children.get('Tables') as Dir;
    const sub = tables.children.get('Sub') as Dir;
    expect(sub.children.get('Item.kgtm')).toBe(serializeKgtm(DOC));
    expect(await readTable(p, 'Item')).toEqual(DOC);
    expect(await tableExists(p, 'Item')).toBe(true);
    expect(await tableExists(p, 'Skill')).toBe(false);
  });

  it('tableExists는 Data 폴더가 없어도 false', async () => {
    const p = await openProject(dir({ 'tablemanager.json': '{}' }));
    expect(await tableExists(p, 'Item')).toBe(false);
  });

  it('BOM이 붙은 .kgtm도 읽는다', async () => {
    const root = dir({
      'tablemanager.json': '{}',
      Data: dir({ 'Item.kgtm': '\uFEFF' + serializeKgtm(DOC) }),
    });
    expect(await readTable(await openProject(root), 'Item')).toEqual(DOC);
  });

  it('형식이 틀린 파일은 KgtmFormatError를 그대로 던진다', async () => {
    const root = dir({ 'tablemanager.json': '{}', Data: dir({ 'Item.kgtm': 'not json' }) });
    await expect(readTable(await openProject(root), 'Item')).rejects.toThrow(KgtmFormatError);
  });

  it('쓰기가 실패하면 abort를 부르고 기존 파일은 그대로', async () => {
    const root = dir({ 'tablemanager.json': '{}', Data: dir({ 'Item.kgtm': 'OLD' }) });
    const p = await openProject(root);
    writeState.fail = true;
    writeState.aborted = 0;
    try {
      await expect(writeTable(p, 'Item', DOC)).rejects.toThrow('디스크 가득');
      expect(writeState.aborted).toBe(1);
      expect((root.children.get('Data') as Dir).children.get('Item.kgtm')).toBe('OLD');
    } finally {
      writeState.fail = false;
    }
  });
});

describe('writeSettings', () => {
  it('tablemanager.json을 쓰고 다시 열면 같은 설정', async () => {
    const root = dir({ 'tablemanager.json': '{}' });
    const p = await openProject(root);
    const next = { ...p.settings, tables: ['Item', 'Skill'], unity: { copyDir: 'A', mapDir: 'B' } };
    await writeSettings(p, next);
    expect((await openProject(root)).settings).toEqual(next);
  });

  it('쓰기가 실패하면 abort를 부르고 다시 던진다', async () => {
    const root = dir({ 'tablemanager.json': '{}' });
    const p = await openProject(root);
    writeState.fail = true;
    writeState.aborted = 0;
    try {
      await expect(writeSettings(p, p.settings)).rejects.toThrow('디스크 가득');
      expect(writeState.aborted).toBe(1);
      expect(root.children.get('tablemanager.json')).toBe('{}');
    } finally {
      writeState.fail = false;
    }
  });
});

describe('readDataXlsx', () => {
  it('<dataDir>/<name>.xlsx를 읽고 없으면 null', async () => {
    const root = dir({ Tables: dir({ 'Item.xlsx': new Uint8Array([1, 2, 3]) }) });
    const h = handle(root);
    expect(new Uint8Array((await readDataXlsx(h, 'Tables', 'Item'))!)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await readDataXlsx(h, 'Tables', 'Nope')).toBeNull();
    expect(await readDataXlsx(h, 'Missing', 'Item')).toBeNull();
  });
});

describe('projectExportFs', () => {
  async function setup(assets: Dir | null, copyDir: string, extra: Record<string, import('./fakeFs.testutil').Node> = {}) {
    const root = dir({
      'tablemanager.json': JSON.stringify({ dataDir: 'Tables', exportDir: 'Out', unity: { copyDir } }),
      Tables: dir({ 'Item.kgtm': serializeKgtm(DOC) }),
      ...extra,
    });
    const p = await openProject(root);
    return { root, fs: projectExportFs(p, assets ? handle(assets) : null) };
  }

  it('readTable은 dataDir 안의 .kgtm, 없으면 null', async () => {
    const { fs } = await setup(null, '');
    expect(fs.dataDirName).toBe('Tables');
    expect(await fs.readTable('Item')).toEqual(DOC);
    expect(await fs.readTable('Nope')).toBeNull();
  });
  it('형식이 틀리면 KgtmFormatError', async () => {
    const { fs } = await setup(null, '', { Tables: dir({ 'Bad.kgtm': '{' }) });
    await expect(fs.readTable('Bad')).rejects.toThrow(KgtmFormatError);
  });
  it('dataDir이 없어도 null', async () => {
    const { fs } = await setup(null, '', { Tables: dir() });
    expect(await fs.readTable('Item')).toBeNull();
  });
  it('writeExport는 exportDir을 만들고 쓴다', async () => {
    const { root, fs } = await setup(null, '');
    await fs.writeExport('Item.json', '[1]');
    expect((root.children.get('Out') as Dir).children.get('Item.json')).toBe('[1]');
  });
  it('images는 넘긴 LibrarySource 그대로, 기본은 null', async () => {
    const root = dir({ 'tablemanager.json': JSON.stringify({ dataDir: 'Tables', exportDir: 'Out' }), Tables: dir() });
    const p = await openProject(root);
    const src = { get: async () => null, refresh: async () => null, peek: () => null, subscribe: () => () => {} } as never;
    expect(projectExportFs(p, null, src).images).toBe(src);
    expect(projectExportFs(p, null).images).toBeNull();
  });
  it('copy는 에셋 폴더나 copyDir이 없거나 형식이 틀리면 null', async () => {
    expect((await setup(null, 'A/B')).fs.copy).toBeNull();
    expect((await setup(dir(), '')).fs.copy).toBeNull();
    expect((await setup(dir(), '../A')).fs.copy).toBeNull();
  });
  it('copy는 Assets 아래 경로에 쓰고 dirName은 마지막 이름', async () => {
    const target = dir();
    const { fs } = await setup(dir({ A: dir({ TableDataJ: target }) }), 'A/TableDataJ');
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
      expect((root.children.get('Out') as Dir).children.has('Item.json')).toBe(false);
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

describe('launchedTableName', () => {
  const fake = (path: string[] | null, dataDir = 'Data') =>
    ({
      root: { resolve: async () => path } as unknown as FileSystemDirectoryHandle,
      settings: { ...parseSettings('{}'), dataDir },
    }) as unknown as Project;
  const file = {} as FileSystemFileHandle;

  it('데이터 폴더 바로 아래 .kgtm이면 이름을 돌려준다', async () => {
    expect(await launchedTableName(fake(['Data', 'PL_X.kgtm']), file)).toBe('PL_X');
    expect(await launchedTableName(fake(['a', 'b', 'T.KGTM'], 'a/b'), file)).toBe('T');
    // Windows 폴더 이름은 대소문자를 가리지 않는다.
    expect(await launchedTableName(fake(['Data', 'T.kgtm'], 'data'), file)).toBe('T');
  });

  it('작업 폴더 밖, 다른 폴더, 하위 폴더, 다른 확장자는 null', async () => {
    expect(await launchedTableName(fake(null), file)).toBeNull();
    expect(await launchedTableName(fake(['Other', 'T.kgtm']), file)).toBeNull();
    expect(await launchedTableName(fake(['Data', 'sub', 'T.kgtm']), file)).toBeNull();
    expect(await launchedTableName(fake(['Data', 'T.xlsx']), file)).toBeNull();
    expect(await launchedTableName(fake(['Data', '.kgtm']), file)).toBeNull();
  });
});
