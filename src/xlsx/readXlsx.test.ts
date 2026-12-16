/// <reference types="node" />
// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertTable, ExportError } from '../export/convert';
import { readTableList, readXlsxSheets } from './readXlsx';
import { xlsxWithSharedStrings } from './rawXlsx.testutil';

const FIX = join(__dirname, '../../tests/fixtures');

function load(name: string): ArrayBuffer {
  const b = readFileSync(join(FIX, 'xlsx', `${name}.xlsx`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

function firstDiff(actual: string, expected: string): string {
  const n = Math.min(actual.length, expected.length);
  let i = 0;
  while (i < n && actual[i] === expected[i]) i++;
  if (i === n && actual.length === expected.length) return '';
  return `위치 ${i}: 실제 ${JSON.stringify(actual.slice(i, i + 60))} / 기대 ${JSON.stringify(expected.slice(i, i + 60))}`;
}

const goldens = readdirSync(join(FIX, 'expected'))
  .filter((f) => f.endsWith('.json') && f !== 'errors.json')
  .map((f) => f.replace(/\.json$/, ''));

describe('골든: 원본 Exporter와 바이트 동일', () => {
  for (const name of goldens) {
    it(name, () => {
      const expected = readFileSync(join(FIX, 'expected', `${name}.json`), 'utf8');
      const actual = convertTable(readXlsxSheets(load(name))).json;
      expect(firstDiff(actual, expected)).toBe('');
    });
  }
});

describe('오류 골든', () => {
  const errors = JSON.parse(
    readFileSync(join(FIX, 'expected', 'errors.json'), 'utf8'),
  ) as Record<string, string>;
  for (const [name, message] of Object.entries(errors)) {
    it(name, () => {
      const run = () => convertTable(readXlsxSheets(load(name)));
      expect(run).toThrow(ExportError);
      expect(run).toThrow(message);
    });
  }
});

describe('readTableList', () => {
  it('TF_EXPORTER 목록', () => {
    expect(readTableList(load('TF_EXPORTER'), 'TF_EXPORTER.xlsx')).toEqual([
      'PL_CHARACTER',
      'PL_STAGE',
    ]);
  });
  it('목록 시트 없음', () => {
    expect(() => readTableList(load('PL_STAGE'), 'PL_STAGE.xlsx')).toThrow(
      "PL_STAGE.xlsx에 '목록' 시트 없음",
    );
  });
  it('깨진 바이트', () => {
    const bad = new Uint8Array([1, 2, 3]).buffer;
    expect(() => readXlsxSheets(bad)).toThrow(
      '파일을 열 수 없음 (다른 프로그램에서 사용 중?)',
    );
    expect(() => readTableList(bad, 'X.xlsx')).toThrow(
      'X.xlsx 파일을 열 수 없음 (다른 프로그램에서 사용 중?)',
    );
  });
});

// SheetJS는 _xHHHH_ 이스케이프와 CRLF를 해석한다(openpyxl은 `_x000D_`를 글자 그대로 남겼다).
// 의도한 차이로 보고 SheetJS 동작을 그대로 고정한다. 원본 XML을 직접 짠 xlsx(무압축 zip)로 읽기 경로 전체를 검증한다.
describe('텍스트 디코딩(SheetJS 동작 고정)', () => {
  const sheet = (raw: string[]) => readXlsxSheets(xlsxWithSharedStrings(raw))[0];

  it('엑셀이 CRLF를 저장하는 방식(_x000D_ + 줄바꿈)은 실제 줄바꿈 하나가 된다', () => {
    expect(sheet(['a_x000D_\nb']).cell(1, 1)).toBe('a\nb');
    expect(sheet(['a\r\nb']).cell(1, 1)).toBe('a\nb');
  });
  it('_x0041_ 같은 이스케이프는 문자로 풀린다', () => {
    expect(sheet(['lit_x0041_z']).cell(1, 1)).toBe('litAz');
  });
  it('_x005F_로 이스케이프한 밑줄은 글자로 남는다', () => {
    expect(sheet(['esc_x005F_x0041_']).cell(1, 1)).toBe('esc_x0041_');
  });
  it('내보낸 JSON 문자열에도 그대로 반영된다', () => {
    const json = JSON.stringify(['a_x000D_\nb', 'lit_x0041_z'].map((r) => sheet([r]).cell(1, 1)));
    expect(json).toBe('["a\\nb","litAz"]');
  });
});

describe('차트 시트', () => {
  it('워크시트만 돌려주고 차트 시트는 건너뛴다', () => {
    const sheets = readXlsxSheets(xlsxWithSharedStrings(['x'], { chartsheet: true }));
    expect(sheets.map((x) => x.name)).toEqual(['Sheet1']);
  });
});
