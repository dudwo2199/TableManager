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
  it('undo/redo 뒤에도 value가 다시 계산된다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1], ['=A1*2']] }));
    const s = m.sheets[0].id;
    m.setCell(s, 1, 1, 5);
    expect(m.value(s, 2, 1)).toBe(10);
    m.undo();
    expect(m.value(s, 2, 1)).toBe(2);
    m.redo();
    expect(m.value(s, 2, 1)).toBe(10);
  });

  it('0 이하 행·열, 없는 시트는 null', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    expect(m.value(s, 0, 1)).toBeNull();
    expect(m.value(s, 1, 0)).toBeNull();
    expect(m.input(s, -1, 1)).toBeNull();
    expect(m.value(999, 1, 1)).toBeNull();
    expect(m.input(999, 1, 1)).toBeNull();
  });

  it('엔진이 거부하면 모델도 바뀌지 않는다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    expect(() => m.setCell(s, 1, 100000, 2)).toThrow();
    expect(m.colCount(s)).toBe(1);
    expect(m.canUndo).toBe(false);
  });

  it('먼 칸을 지우면 toDoc에 빈 줄·빈 칸이 남지 않는다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    m.setCell(s, 5, 5, 'x');
    m.setCell(s, 5, 5, null);
    expect(m.toDoc().sheets[0].rows).toEqual([[1]]);
  });

  it('원래 문서의 끝 빈 칸·빈 줄은 편집 후 되돌리면 그대로 돌아온다', () => {
    const doc = docOf({ name: 'S', rows: [[1, null], [], []] });
    const text = serializeKgtm(doc);
    const m = TableModel.open(parseKgtm(text));
    const s = m.sheets[0].id;
    m.setCell(s, 1, 1, 2);
    expect(m.toDoc().sheets[0].rows).toEqual([[2]]);
    m.undo();
    expect(serializeKgtm(m.toDoc())).toBe(text);
  });

  it('sheets는 구조가 바뀌기 전까지 같은 배열이다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const a = m.sheets;
    m.setCell(a[0].id, 1, 1, 2);
    expect(m.sheets).toBe(a);
    m.renameSheet(a[0].id, 'T');
    expect(m.sheets).not.toBe(a);
    expect(m.sheets).toBe(m.sheets);
    expect(m.sheets[0].name).toBe('T');
  });
});

describe('TableModel 행·열·시트', () => {
  it('위에 행을 넣으면 참조가 따라 밀린다(B1=A5 → B3=A7)', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[null, '=A5'], [], [], [], [10]] }));
    const s = m.sheets[0].id;
    expect(m.insertRows(s, 1, 2)).toBe(true);
    expect(m.input(s, 3, 2)).toBe('=A7');
    expect(m.input(s, 7, 1)).toBe(10);
    expect(m.value(s, 3, 2)).toBe(10);
    expect(m.input(s, 1, 2)).toBeNull();
  });

  it('참조 칸 위에 행을 넣으면 =A5*2 → =A6*2, undo로 원문 그대로', () => {
    const doc = docOf({ name: 'S', rows: [['=A5*2', '=SUM( A1 , A2 )'], [], [], [], [3]] });
    const text = serializeKgtm(doc);
    const m = TableModel.open(parseKgtm(text));
    const s = m.sheets[0].id;
    m.insertRows(s, 3, 1);
    expect(m.input(s, 1, 1)).toBe('=A6*2');
    expect(m.value(s, 1, 1)).toBe(6);
    m.undo();
    expect(m.input(s, 1, 1)).toBe('=A5*2');
    expect(m.input(s, 1, 2)).toBe('=SUM( A1 , A2 )');
    expect(serializeKgtm(m.toDoc())).toBe(text);
    expect(m.value(s, 1, 1)).toBe(6);
    m.redo();
    expect(m.input(s, 1, 1)).toBe('=A6*2');
    expect(m.value(s, 1, 1)).toBe(6);
  });

  it('TRUE/FALSE는 행 삽입 뒤에도 맨 글자 그대로다', () => {
    const m = TableModel.open(
      docOf({ name: 'S', rows: [[1, '=IF(A1,TRUE,FALSE)', '=IF(A1,true(),FALSE)', '=IF(TRUE,"TRUE()",A1)']] }),
    );
    const s = m.sheets[0].id;
    m.insertRows(s, 5, 1); // 상관없는 행
    expect(m.input(s, 1, 2)).toBe('=IF(A1,TRUE,FALSE)');
    m.insertRows(s, 1, 1); // A1이 A2로
    expect(m.input(s, 2, 2)).toBe('=IF(A2,TRUE,FALSE)');
    expect(m.input(s, 2, 3)).toBe('=IF(A2,TRUE(),FALSE)');
    expect(m.input(s, 2, 4)).toBe('=IF(TRUE,"TRUE()",A2)');
    expect(m.value(s, 2, 2)).toBe(true);
  });

  it('C열을 지우면 오른쪽 열 설정이 당겨지고, 지운 열을 가리키던 수식은 #REF!', () => {
    const doc: KgtmDoc = {
      format: 'tablemanager-table',
      version: 1,
      sheets: [
        {
          name: 'S',
          columns: [{ width: 10 }, { width: 20 }, { width: 30 }, { width: 40, type: 'image', imageDir: 'img' }],
          frozen: { rows: 0, cols: 0 },
          rows: [[1, '=C1', 3, '=A1+1']],
        },
      ],
    };
    const m = TableModel.open(doc);
    const s = m.sheets[0].id;
    expect(m.deleteCols(s, 3, 1)).toBe(true);
    expect(m.columns(s)).toEqual([{ width: 10 }, { width: 20 }, { width: 40, type: 'image', imageDir: 'img' }]);
    expect(m.input(s, 1, 2)).toBe('=#REF!');
    expect(m.value(s, 1, 2)).toEqual({ kind: 'error', code: '#REF!' });
    expect(m.input(s, 1, 3)).toBe('=A1+1');
    m.undo();
    expect(serializeKgtm(m.toDoc())).toBe(serializeKgtm(doc));
    expect(m.value(s, 1, 2)).toBe(3);
  });

  it('열 삽입·행 삭제도 참조를 고친다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, 2, '=A1+B1'], [5, '=A2', '=SUM(A1:A3)'], [7]] }));
    const s = m.sheets[0].id;
    m.insertCols(s, 2, 1);
    expect(m.input(s, 1, 4)).toBe('=A1+C1');
    expect(m.value(s, 1, 4)).toBe(3);
    m.deleteRows(s, 1, 1);
    expect(m.input(s, 1, 3)).toBe('=A1');
    expect(m.input(s, 1, 4)).toBe('=SUM(A1:A2)');
    expect(m.value(s, 1, 4)).toBe(12);
  });

  it('시트 이름을 바꾸면 다른 시트의 참조가 따라간다', () => {
    const m = TableModel.open(docOf({ name: 'def', rows: [[4]] }, { name: 'S', rows: [['=def!A1']] }));
    const [d, s] = m.sheets.map((x) => x.id);
    expect(m.renameSheet(d, '새이름')).toBeNull();
    expect(m.input(s, 1, 1)).toBe('=새이름!A1');
    expect(m.value(s, 1, 1)).toBe(4);
    m.undo();
    expect(m.input(s, 1, 1)).toBe('=def!A1');
    expect(m.sheets[0].name).toBe('def');
    expect(m.value(s, 1, 1)).toBe(4);
  });

  it('한글 시트 참조는 따옴표 없이 유지되고, 따옴표가 필요한 이름은 따옴표를 쓴다', () => {
    const m = TableModel.open(
      docOf({ name: '한글시트', rows: [[3]] }, { name: 'S', rows: [['=한글시트!A1*2', "='한글시트'!A1"]] }),
    );
    const [k, s] = m.sheets.map((x) => x.id);
    m.insertRows(s, 1, 1); // 상관없는 시트의 행 삽입
    expect(m.input(s, 2, 1)).toBe('=한글시트!A1*2');
    m.renameSheet(k, '다른시트');
    expect(m.input(s, 2, 1)).toBe('=다른시트!A1*2');
    expect(m.input(s, 2, 2)).toBe("='다른시트'!A1");
    expect(m.value(s, 2, 1)).toBe(6);
    m.renameSheet(k, '새 시트');
    expect(m.input(s, 2, 1)).toBe("='새 시트'!A1*2");
    expect(m.value(s, 2, 1)).toBe(6);
  });

  it('시트 이름 검사: 빈 이름·중복(대소문자 무시)은 오류 문구', () => {
    const m = TableModel.open(docOf({ name: 'Data', rows: [] }, { name: 'S', rows: [] }));
    const [, s] = m.sheets.map((x) => x.id);
    expect(m.renameSheet(s, '  ')).toMatch(/요/);
    expect(m.renameSheet(s, 'data')).toMatch(/요/);
    expect(m.addSheet('DATA')).toMatch(/요/);
    expect(m.canUndo).toBe(false);
    expect(m.renameSheet(s, 's')).toBeNull();
    expect(m.sheets[1].name).toBe('s');
  });

  it('시트 추가·삭제(마지막 시트는 못 지움), undo로 되살리면 값도 돌아온다', () => {
    const m = TableModel.open(docOf({ name: 'A', rows: [[1]] }, { name: 'B', rows: [['=A!A1+1']] }));
    const [a, b] = m.sheets.map((x) => x.id);
    const id = m.addSheet();
    expect(typeof id).toBe('number');
    expect(m.sheets.map((x) => x.name)).toEqual(['A', 'B', 'Sheet3']);
    m.setCell(id as number, 1, 1, 9);
    expect(m.removeSheet(a)).toBe(true);
    expect(m.value(b, 1, 1)).toEqual({ kind: 'error', code: '#REF!' });
    m.undo();
    expect(m.sheets.map((x) => x.name)).toEqual(['A', 'B', 'Sheet3']);
    expect(m.value(b, 1, 1)).toBe(2);
    expect(m.input(a, 1, 1)).toBe(1);
    m.redo();
    expect(m.sheets.map((x) => x.name)).toEqual(['B', 'Sheet3']);
    expect(m.value(id as number, 1, 1)).toBe(9);
    m.undo();
    m.undo();
    m.undo();
    expect(m.sheets.map((x) => x.name)).toEqual(['A', 'B']);
    expect(m.value(id as number, 1, 1)).toBeNull();
    expect(m.value(b, 1, 1)).toBe(2);
    const one = TableModel.open(docOf({ name: 'A', rows: [] }));
    expect(one.removeSheet(one.sheets[0].id)).toBe(false);
  });

  it('시트 순서 바꾸기 undo/redo', () => {
    const m = TableModel.open(docOf({ name: 'A', rows: [] }, { name: 'B', rows: [] }, { name: 'C', rows: [] }));
    const c = m.sheets[2].id;
    expect(m.moveSheet(c, 0)).toBe(true);
    expect(m.sheets.map((x) => x.name)).toEqual(['C', 'A', 'B']);
    m.undo();
    expect(m.sheets.map((x) => x.name)).toEqual(['A', 'B', 'C']);
    m.redo();
    expect(m.toDoc().sheets.map((x) => x.name)).toEqual(['C', 'A', 'B']);
  });

  it('열 너비·타입 바꾸기 undo/redo', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    m.setColumn(s, 3, { width: 120 });
    expect(m.columns(s)).toEqual([{}, {}, { width: 120 }]);
    m.setColumn(s, 3, { type: 'image', imageDir: 'icons' });
    expect(m.columns(s)[2]).toEqual({ width: 120, type: 'image', imageDir: 'icons' });
    m.undo();
    expect(m.columns(s)).toEqual([{}, {}, { width: 120 }]);
    m.undo();
    expect(m.columns(s)).toEqual([]);
    expect(m.dirty).toBe(false);
    m.redo();
    expect(m.columns(s)).toEqual([{}, {}, { width: 120 }]);
  });

  it('틀 고정 undo/redo', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1]] }));
    const s = m.sheets[0].id;
    m.setFrozen(s, 4, 1);
    expect(m.frozen(s)).toEqual({ rows: 4, cols: 1 });
    expect(m.toDoc().sheets[0].frozen).toEqual({ rows: 4, cols: 1 });
    m.undo();
    expect(m.frozen(s)).toEqual({ rows: 0, cols: 0 });
    m.redo();
    expect(m.frozen(s)).toEqual({ rows: 4, cols: 1 });
  });

  it('셀 편집 → 열 너비 → 행 삽입을 세 번 되돌리면 처음 문서와 바이트 동일', () => {
    const { doc } = importXlsx(loadXlsx('PL_CHARACTER'));
    const text = serializeKgtm(doc);
    const m = TableModel.open(parseKgtm(text));
    const s = m.sheets[0].id;
    m.setCell(s, 6, 2, '=B5&"x"');
    m.setColumn(s, 2, { width: 333 });
    m.insertRows(s, 5, 3);
    expect(m.input(s, 9, 2)).toBe('=B8&"x"');
    expect(serializeKgtm(m.toDoc())).not.toBe(text);
    m.undo();
    m.undo();
    m.undo();
    expect(m.canUndo).toBe(false);
    expect(serializeKgtm(m.toDoc())).toBe(text);
    expect(m.dirty).toBe(false);
  });

  it('새 시트는 틀 고정 기본값(위 4행)', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [] }));
    const id = m.addSheet() as number;
    expect(m.frozen(id)).toEqual({ rows: 4, cols: 0 });
    expect(m.toDoc().sheets[1].frozen).toEqual({ rows: 4, cols: 0 });
  });

  it('setFrozen은 정수가 아니거나 음수·NaN이면 무시한다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [] }));
    const s = m.sheets[0].id;
    for (const [r, c] of [[NaN, 0], [1.5, 0], [-1, 0], [0, -2], [0, Infinity], [2, 0.5]]) m.setFrozen(s, r, c);
    expect(m.frozen(s)).toEqual({ rows: 0, cols: 0 });
    expect(m.canUndo).toBe(false);
    m.setFrozen(s, 2, 1);
    expect(m.frozen(s)).toEqual({ rows: 2, cols: 1 });
  });

  it('setColumn은 열 번호·너비가 올바르지 않으면 무시한다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [] }));
    const s = m.sheets[0].id;
    m.setColumn(s, 1.5, { width: 100 });
    m.setColumn(s, NaN, { width: 100 });
    m.setColumn(s, 1, { width: NaN });
    m.setColumn(s, 1, { width: -5 });
    m.setColumn(s, 1, { width: 10.5 });
    m.setColumn(s, 1, { width: Infinity });
    expect(m.columns(s)).toEqual([]);
    expect(m.canUndo).toBe(false);
    m.setColumn(s, 2, { width: 120 });
    expect(m.columns(s)).toEqual([{}, { width: 120 }]);
  });

  it('되돌리기는 최근 200개까지만 남는다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[0]] }));
    const s = m.sheets[0].id;
    for (let i = 1; i <= 205; i++) m.setCell(s, 1, 1, i);
    let n = 0;
    while (m.undo()) n++;
    expect(n).toBe(200);
    expect(m.input(s, 1, 1)).toBe(5);
  });
});
