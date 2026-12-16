import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ExportError } from '../export/convert';
import {
  findListFile,
  openWorkspace,
  permissionOf,
  requestPermission,
  toAssetsRelative,
} from './workspace';
import { dir, handle } from './fakeFs.testutil';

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
