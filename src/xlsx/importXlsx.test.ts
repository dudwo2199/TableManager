/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { ExportError } from '../export/convert';
import { computeDoc } from '../formula/engine';
import { isFormula, parseKgtm, serializeKgtm } from '../kgtm/format';
import type { KgtmCell } from '../kgtm/types';
import { TableModel } from '../editor/model';
import { importXlsx } from './importXlsx';
import { xlsxWithRows, xlsxWithSharedStrings } from './rawXlsx.testutil';

function load(name: string): ArrayBuffer {
  const b = readFileSync(join(__dirname, '../../tests/fixtures/xlsx', `${name}.xlsx`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

function write(ws: XLSX.WorkSheet, wbProps?: XLSX.WorkBook['Workbook']): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'S');
  if (wbProps) wb.Workbook = wbProps;
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return out;
}

describe('importXlsx', () => {
  it('PL_CHARACTER: 수식은 원본 <f>와 같고 =로 시작한다', () => {
    const { doc } = importXlsx(load('PL_CHARACTER'));
    const formulas = doc.sheets.flatMap((s) => s.rows.flat()).filter((c) => typeof c === 'string' && c.startsWith('='));
    expect(formulas.length).toBe(15);
    const wb = XLSX.read(load('PL_CHARACTER'), { type: 'array', cellFormula: true });
    const ws = wb.Sheets['PL_CHARACTER'];
    const sheet = doc.sheets.find((s) => s.name === 'PL_CHARACTER')!;
    expect(sheet.rows[4][0]).toBe(`=${ws['A5'].f}`);
    expect(sheet.rows[4][0]).toBe('=100+E5');
  });

  it('계산 엔진 결과가 엑셀 캐시값과 같다', () => {
    for (const name of ['PL_CHARACTER', 'PL_STAGE']) {
      const { doc, cached } = importXlsx(load(name));
      const n = doc.sheets.flatMap((s) => s.rows.flat()).filter((c) => typeof c === 'string' && c.startsWith('=')).length;
      expect(n).toBe(name === 'PL_CHARACTER' ? 15 : 21);
      const computed = computeDoc(doc);
      for (let i = 0; i < cached.length; i++) {
        for (let r = 1; r <= cached[i].rowCount; r++) {
          for (let c = 1; c <= cached[i].colCount; c++) {
            expect(computed[i].cell(r, c), `${name} ${cached[i].name} ${r},${c}`).toEqual(cached[i].cell(r, c));
          }
        }
      }
    }
  });

  it('공유 수식을 펼친다', () => {
    const rows =
      '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><f t="shared" ref="B2:B4" si="0">A2+1</f><v>2</v></c></row>' +
      '<row r="3"><c r="A3"><v>5</v></c><c r="B3"><f t="shared" si="0"/><v>6</v></c></row>' +
      '<row r="4"><c r="A4"><v>7</v></c><c r="B4"><f t="shared" si="0"/><v>8</v></c></row>';
    const { doc } = importXlsx(xlsxWithRows(rows));
    expect(doc.sheets[0].rows[1]).toEqual([1, '=A2+1']);
    expect(doc.sheets[0].rows[2]).toEqual([5, '=A3+1']);
    expect(doc.sheets[0].rows[3]).toEqual([7, '=A4+1']);
    expect(doc.sheets[0].rows[0]).toEqual([]);
  });

  it('_xlfn. 접두사를 지운다', () => {
    const rows = '<row r="1"><c r="A1"><f>_xlfn.CONCAT("x",1)</f><v>x1</v></c></row>';
    expect(importXlsx(xlsxWithRows(rows)).doc.sheets[0].rows[0][0]).toBe('=CONCAT("x",1)');
  });

  it('EDGE: 날짜·기간 셀은 {v, fmt}', () => {
    const { doc } = importXlsx(load('EDGE'));
    const cells = doc.sheets.flatMap((s) => s.rows.flat()).filter((c): c is Extract<KgtmCell, object> => typeof c === 'object' && c !== null);
    expect(cells.some((c) => c.fmt === 'datetime')).toBe(true);
    expect(cells.some((c) => c.fmt === 'duration')).toBe(true);
    expect(cells.every((c) => typeof c.v === 'number')).toBe(true);
  });

  it('날짜 서식 수식 셀은 {v: 수식, fmt}', () => {
    const ws: XLSX.WorkSheet = {
      '!ref': 'A1:B1',
      A1: { t: 'n', v: 45352 },
      B1: { t: 'n', v: 45353, f: 'A1+1', z: 'yyyy-mm-dd' },
    };
    const { doc } = importXlsx(write(ws));
    expect(doc.sheets[0].rows[0]).toEqual([45352, { v: '=A1+1', fmt: 'datetime' }]);
  });

  it("'=not formula' 문자열은 이스케이프한다", () => {
    const ws: XLSX.WorkSheet = {
      '!ref': 'A1:C1',
      A1: { t: 's', v: '=not formula' },
      B1: { t: 's', v: "'quote" },
      C1: { t: 's', v: 'plain' },
    };
    const row = importXlsx(write(ws)).doc.sheets[0].rows[0];
    expect(row).toEqual(["'=not formula", "''quote", 'plain']);
    expect(isFormula(row[0])).toBe(false);
  });

  it('오류 값 셀은 오류를 만드는 수식이 된다', () => {
    const ws: XLSX.WorkSheet = { '!ref': 'A1', A1: { t: 'e', v: 0x2a, w: '#N/A' } };
    const { doc, cached } = importXlsx(write(ws));
    expect(doc.sheets[0].rows[0][0]).toBe('=#N/A');
    expect(computeDoc(doc)[0].cell(1, 1)).toEqual(cached[0].cell(1, 1));
  });

  // HyperFormula 3.5는 #NULL!을 만드는 수식이 없다(=#NULL!과 교집합 연산 모두 #ERROR!).
  it('#NULL!은 가장 가까운 #ERROR!가 된다', () => {
    const ws: XLSX.WorkSheet = { '!ref': 'A1', A1: { t: 'e', v: 0, w: '#NULL!' } };
    const { doc } = importXlsx(write(ws));
    expect(doc.sheets[0].rows[0][0]).toBe('=#NULL!');
    expect(computeDoc(doc)[0].cell(1, 1)).toEqual({ kind: 'error', code: '#ERROR!' });
  });

  it.each([
    ['#DIV/0!', 7],
    ['#VALUE!', 15],
    ['#REF!', 23],
    ['#NAME?', 29],
    ['#NUM!', 36],
    ['#N/A', 42],
  ])('오류 코드 %s를 보존한다', (code, v) => {
    const ws: XLSX.WorkSheet = { '!ref': 'A1', A1: { t: 'e', v, w: code } };
    const { doc } = importXlsx(write(ws));
    expect(computeDoc(doc)[0].cell(1, 1)).toEqual({ kind: 'error', code });
  });

  it('병합 셀은 왼쪽 위만 남기고, 열 너비·틀 고정 기본값, 행 끝 null 제거', () => {
    const ws: XLSX.WorkSheet = {
      '!ref': 'A1:C3',
      '!merges': [{ s: { r: 0, c: 0 }, e: { r: 1, c: 1 } }],
      A1: { t: 's', v: 'm' },
      B1: { t: 's', v: 'x' },
      A2: { t: 's', v: 'y' },
      C3: { t: 'n', v: 3 },
    };
    const sheet = importXlsx(write(ws)).doc.sheets[0];
    expect(sheet.rows).toEqual([['m'], [], [null, null, 3]]);
    expect(sheet.frozen).toEqual({ rows: 4, cols: 0 });
  });

  it('열 너비(wpx)를 가져온다', () => {
    const cols = '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="3" max="3" width="20" customWidth="1"/></cols>';
    const rows = '<row r="1"><c r="A1"><v>1</v></c><c r="D1"><v>2</v></c></row>';
    const { doc } = importXlsx(xlsxWithRows(rows, cols));
    const widths = doc.sheets[0].columns.map((c) => c.width);
    expect(widths.length).toBe(3);
    expect(widths[0]).toBeGreaterThan(0);
    expect(widths[1]).toBeUndefined();
    expect(doc.sheets[0].columns[1]).toEqual({});
    expect(parseKgtm(serializeKgtm(doc))).toEqual(doc);
    expect(widths[2]).toBeGreaterThan(widths[0]!);
  });

  it('열 너비 정보가 없으면 columns는 비어 있다', () => {
    const rows = '<row r="1"><c r="A1"><v>1</v></c></row>';
    expect(importXlsx(xlsxWithRows(rows)).doc.sheets[0].columns).toEqual([]);
  });

  it('실제 파일의 열 너비는 숫자', () => {
    const widths = importXlsx(load('PL_CHARACTER')).doc.sheets[0].columns.map((c) => c.width);
    expect(widths.length).toBeGreaterThan(0);
    expect(widths.some((w) => typeof w === 'number')).toBe(true);
  });

  it('차트 시트는 제외한다', () => {
    const { doc, cached } = importXlsx(xlsxWithSharedStrings(['a'], { chartsheet: true }));
    expect(doc.sheets.map((s) => s.name)).toEqual(['Sheet1']);
    expect(cached.map((s) => s.name)).toEqual(['Sheet1']);
  });

  it('1904 날짜 체계는 거부한다', () => {
    const ws: XLSX.WorkSheet = { '!ref': 'A1', A1: { t: 'n', v: 1 } };
    const buf = write(ws, { WBProps: { date1904: true } } as XLSX.WorkBook['Workbook']);
    expect(() => importXlsx(buf)).toThrow(new ExportError('1904 날짜 체계는 지원하지 않음'));
  });

  it('!ref가 데이터보다 넓어도 끝의 빈 줄은 남기지 않는다', () => {
    const ws: XLSX.WorkSheet = { '!ref': 'A1:C50', A1: { t: 'n', v: 1 }, B2: { t: 's', v: 'x' } };
    const { doc } = importXlsx(write(ws));
    expect(doc.sheets[0].rows).toEqual([[1], [null, 'x']]);
  });

  it('가져온 뒤 셀 하나를 고치면 저장 글자는 한 줄만 바뀐다', () => {
    const ws: XLSX.WorkSheet = { '!ref': 'A1:C50', A1: { t: 'n', v: 1 }, A2: { t: 'n', v: 2 } };
    const before = serializeKgtm(importXlsx(write(ws)).doc);
    const m = TableModel.open(parseKgtm(before));
    m.setCell(m.sheets[0].id, 1, 1, 5);
    const a = before.split('\n');
    const b = serializeKgtm(m.toDoc()).split('\n');
    expect(b.length).toBe(a.length);
    expect(a.filter((line, i) => line !== b[i]).length).toBe(1);
  });

  it('PL_CHARACTER def 시트: 셀 하나를 고치면 저장 글자는 한 줄만 바뀐다', () => {
    const before = serializeKgtm(importXlsx(load('PL_CHARACTER')).doc);
    const m = TableModel.open(parseKgtm(before));
    const def = m.sheets.find((s) => s.name === 'def')!.id;
    m.setCell(def, 1, 1, 'changed');
    const a = before.split('\n');
    const b = serializeKgtm(m.toDoc()).split('\n');
    expect(b.length).toBe(a.length);
    expect(a.filter((line, i) => line !== b[i]).length).toBe(1);
  });

  it('xlsx가 아니면 ExportError', () => {
    expect(() => importXlsx(new TextEncoder().encode('hello').buffer as ArrayBuffer)).toThrow(ExportError);
  });
});
