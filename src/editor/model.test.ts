/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseKgtm, serializeKgtm } from '../kgtm/format';
import type { KgtmCell, KgtmDoc } from '../kgtm/types';
import { importXlsx } from '../xlsx/importXlsx';
import { TableModel } from './model';

function docOf(...sheets: { name: string; rows: KgtmCell[][] }[]): KgtmDoc {
  return {
    format: 'tablemanager-table',
    version: 1,
    sheets: sheets.map((s) => ({ name: s.name, columns: [], frozen: { rows: 0, cols: 0 }, rows: s.rows })),
  };
}

function loadXlsx(name: string): ArrayBuffer {
  const b = readFileSync(join(__dirname, '../../tests/fixtures/xlsx', `${name}.xlsx`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

describe('TableModel', () => {
  it('셀을 바꾸면 수식이 즉시 다시 계산된다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1], ['=A1*2']] }));
    const s = m.sheets[0].id;
    expect(m.value(s, 2, 1)).toBe(2);
    m.setCell(s, 1, 1, 5);
    expect(m.value(s, 2, 1)).toBe(10);
    expect(m.input(s, 2, 1)).toBe('=A1*2');
  });

  it('setCells는 되돌리기 한 번에 모두 원래대로, redo로 다시', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, 2, 3]] }));
    const s = m.sheets[0].id;
    m.setCells(s, 1, 1, [[7, 8, 9]]);
    expect([1, 2, 3].map((c) => m.input(s, 1, c))).toEqual([7, 8, 9]);
    expect(m.undo()).toBe(true);
    expect([1, 2, 3].map((c) => m.input(s, 1, c))).toEqual([1, 2, 3]);
    expect(m.canUndo).toBe(false);
    expect(m.redo()).toBe(true);
    expect([1, 2, 3].map((c) => m.input(s, 1, c))).toEqual([7, 8, 9]);
    expect(m.undo()).toBe(true);
    expect(m.undo()).toBe(false);
  });

  it('새 편집은 redo 기록을 지운다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    m.setCell(s, 1, 1, 2);
    m.undo();
    expect(m.canRedo).toBe(true);
    m.setCell(s, 1, 1, 3);
    expect(m.canRedo).toBe(false);
  });

  it('dirty는 저장 시점 기준이다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    expect(m.dirty).toBe(false);
    m.setCell(s, 1, 1, 2);
    expect(m.dirty).toBe(true);
    m.setCell(s, 1, 1, 1);
    expect(m.dirty).toBe(false);
    m.setCell(s, 3, 3, 'x');
    expect(m.dirty).toBe(true);
    m.markSaved();
    expect(m.dirty).toBe(false);
    m.undo();
    expect(m.dirty).toBe(true);
    m.redo();
    expect(m.dirty).toBe(false);
  });

  it('범위를 넓혔다가 되돌리면 dirty가 아니다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    m.setCell(s, 4, 4, 'x');
    m.setCell(s, 4, 4, null);
    expect(m.dirty).toBe(false);
  });

  it('행·열 수는 내용이 있는 범위', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, null], [null, null], [null, 'a', null]] }));
    const s = m.sheets[0].id;
    expect(m.rowCount(s)).toBe(3);
    expect(m.colCount(s)).toBe(2);
    m.setCell(s, 5, 6, 1);
    expect(m.rowCount(s)).toBe(5);
    expect(m.colCount(s)).toBe(6);
  });

  it('구독자는 바뀔 때 알림을 받고 해제할 수 있다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    const fn = vi.fn();
    const off = m.subscribe(fn);
    m.setCell(s, 1, 1, 2);
    m.undo();
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    m.redo();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('날짜 셀의 fmt가 유지된다', () => {
    const doc = docOf({ name: 'S', rows: [[{ v: 45000, fmt: 'datetime' }, '=A1+1']] });
    const m = TableModel.open(doc);
    const s = m.sheets[0].id;
    expect(m.value(s, 1, 1)).toEqual({ kind: 'datetime', serial: 45000 });
    expect(m.value(s, 1, 2)).toBe(45001);
    m.setCell(s, 1, 1, { v: 45010, fmt: 'datetime' });
    expect(m.value(s, 1, 2)).toBe(45011);
    expect(m.toDoc().sheets[0].rows[0][0]).toEqual({ v: 45010, fmt: 'datetime' });
  });

  it('날짜 수식 셀({v:"=...", fmt})도 계산된다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[45000, { v: '=A1+1', fmt: 'datetime' }]] }));
    expect(m.value(m.sheets[0].id, 1, 2)).toEqual({ kind: 'datetime', serial: 45001 });
  });

  it('글자 그대로의 =·\' 문자열은 수식이 아니다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [["'=A1", "'abc", '123x']] }));
    const s = m.sheets[0].id;
    expect(m.value(s, 1, 1)).toBe('=A1');
    expect(m.value(s, 1, 2)).toBe('abc');
    expect(m.input(s, 1, 1)).toBe("'=A1");
  });

  it('PL_CHARACTER 가져온 문서가 toDoc 왕복에서 바이트 동일', () => {
    const { doc } = importXlsx(loadXlsx('PL_CHARACTER'));
    const text = serializeKgtm(doc);
    const m = TableModel.open(parseKgtm(text));
    expect(serializeKgtm(m.toDoc())).toBe(text);
  });

  it('TRUE/FALSE·한글 시트 참조 수식의 원문이 보존된다', () => {
    const doc = docOf(
      { name: '한글시트', rows: [[3]] },
      { name: 'S', rows: [['=IF(A1,TRUE,FALSE)', '=한글시트!A1', '=IF(TRUE,"TRUE","한글!A1")']] },
    );
    const text = serializeKgtm(doc);
    const m = TableModel.open(parseKgtm(text));
    const s = m.sheets[1].id;
    expect(m.value(s, 1, 2)).toBe(3);
    expect(m.input(s, 1, 1)).toBe('=IF(A1,TRUE,FALSE)');
    expect(m.input(s, 1, 2)).toBe('=한글시트!A1');
    expect(serializeKgtm(m.toDoc())).toBe(text);
    m.setCell(m.sheets[0].id, 1, 1, 0);
    m.setCell(s, 2, 1, '=한글시트!A1');
    expect(m.value(s, 1, 2)).toBe(0);
    expect(m.input(s, 2, 1)).toBe('=한글시트!A1');
  });

  it('toDoc은 내부 상태와 분리된 복사본이다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const d = m.toDoc();
    d.sheets[0].rows[0][0] = 99;
    expect(m.input(m.sheets[0].id, 1, 1)).toBe(1);
  });

  it('범위 밖 셀은 null', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    expect(m.input(m.sheets[0].id, 9, 9)).toBeNull();
    expect(m.value(m.sheets[0].id, 9, 9)).toBeNull();
  });
});
