/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gridSheet } from '../export/sheet';
import type { KgtmDoc } from '../kgtm/types';
import { buildImportReport } from './importReport';
import { importXlsx } from './importXlsx';

function load(name: string): ArrayBuffer {
  const b = readFileSync(join(__dirname, '../../tests/fixtures/xlsx', `${name}.xlsx`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

function docOf(rows: KgtmDoc['sheets'][0]['rows']): KgtmDoc {
  return { format: 'tablemanager-table', version: 1, sheets: [{ name: 'S', columns: [], frozen: { rows: 0, cols: 0 }, rows }] };
}

describe('buildImportReport', () => {
  it.each(['PL_CHARACTER', 'PL_STAGE', 'TF_EXPORTER'])('%s: 불일치와 미지원 함수가 없다', (name) => {
    const { doc, cached } = importXlsx(load(name));
    expect(buildImportReport(doc, cached)).toEqual({ mismatches: [], unsupported: [] });
  });

  it('불일치와 모르는 함수를 모은다', () => {
    const rows: KgtmDoc['sheets'][0]['rows'] = [
      [null, null],
      [null, '=NOSUCHFN(1)'],
      [null, '=NOSUCHFN(2)+SUM(1)'],
      [null, null],
      [null, null],
      [null, null],
      [null, '=2+2'],
    ];
    const doc = docOf(rows);
    // 엑셀 캐시는 B7=3, 엔진은 4
    const cached = [gridSheet('S', [[], [], [], [], [], [], [null, 3]])];
    const r = buildImportReport(doc, cached);
    expect(r.mismatches).toEqual([{ sheet: 'S', cell: 'B7', excel: '3', engine: '4' }]);
    expect(r.unsupported).toEqual([{ name: 'NOSUCHFN', cells: ['S!B2', 'S!B3'] }]);
  });

  it('시트가 둘이면 시트 이름을 붙여 구분한다', () => {
    const sheet = (name: string, rows: KgtmDoc['sheets'][0]['rows']) => ({ name, columns: [], frozen: { rows: 0, cols: 0 }, rows });
    const doc: KgtmDoc = {
      format: 'tablemanager-table',
      version: 1,
      sheets: [sheet('시트 A', [[null, '=NOSUCHFN(1)']]), sheet('B', [['=NOSUCHFN(2)']])],
    };
    const r = buildImportReport(doc, [gridSheet('시트 A', []), gridSheet('B', [])]);
    expect(r.unsupported).toEqual([{ name: 'NOSUCHFN', cells: ['시트 A!B1', 'B!A1'] }]);
  });
});
