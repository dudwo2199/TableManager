import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ExportError } from '../export/convert';
import { KgtmFormatError, serializeKgtm } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';
import { parseSettings } from '../project/settings';
import { dir, handle, writeState, type Dir } from './fakeFs.testutil';
import {
  openFolder,
  readDataXlsx,
  readTable,
  tableExists,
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
