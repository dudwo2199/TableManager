/// <reference types="node" />
// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertTable, ExportError } from '../export/convert';
import { readTableList, readXlsxSheets } from './readXlsx';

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
