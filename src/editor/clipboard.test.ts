// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { serializeKgtm } from '../kgtm/format';
import type { KgtmCell, KgtmDoc } from '../kgtm/types';
import { clipboardText, fromTsv, toTsv } from './clipboard';
import { TableModel } from './model';

function docOf(...sheets: { name: string; rows: KgtmCell[][] }[]): KgtmDoc {
  return {
    format: 'tablemanager-table',
    version: 1,
    sheets: sheets.map((s) => ({
      name: s.name,
      columns: [],
      frozen: { rows: 0, cols: 0 },
      rows: s.rows,
    })),
  };
}

const at = (row: number, col: number, row2 = row, col2 = col) => ({
  row,
  col,
  row2,
  col2,
});

describe('탭 구분 텍스트(엑셀 규칙)', () => {
  it('따옴표 친 줄바꿈 칸, \\r\\n과 \\n, 끝의 줄바꿈 하나는 무시', () => {
    expect(fromTsv('a\t"b\nc"\r\n1\t=2\n')).toEqual([
      ['a', 'b\nc'],
      ['1', '=2'],
    ]);
  });

  it('toTsv와 왕복한다', () => {
    const cells = [
      ['a', 'b\nc', 'say "hi"'],
      ['', 'x\ty', '=A1'],
      ['"', '', ''],
    ];
    expect(fromTsv(toTsv(cells))).toEqual(cells);
    expect(fromTsv(toTsv([['']]))).toEqual([['']]);
    expect(fromTsv(toTsv([]))).toEqual([]);
  });

  it('탭·줄바꿈·따옴표가 든 칸만 감싸고 안의 "는 ""로, 줄 끝은 \\r\\n', () => {
    expect(
      toTsv([
        ['a', 'b\nc', 'x"y'],
        ['1', '', '2'],
      ]),
    ).toBe('a\t"b\nc"\t"x""y"\r\n1\t\t2\r\n');
  });

  it('빈 칸·빈 줄도 칸으로 센다', () => {
    expect(fromTsv('1\t\t3')).toEqual([['1', '', '3']]);
    expect(fromTsv('a\n\nb\n')).toEqual([['a'], [''], ['b']]);
    expect(fromTsv('\t\n')).toEqual([['', '']]);
  });

  it('닫는 따옴표 뒤에 글자가 더 있으면 칸 전체를 글자 그대로 읽는다', () => {
    expect(fromTsv('"a"b\tc')).toEqual([['"a"b', 'c']]);
    expect(fromTsv('x"y\t"z')).toEqual([['x"y', '"z']]);
  });
});

describe('TableModel 복사·붙여넣기', () => {
  it('A1=`=B1` 복사 → A2에 붙이기 → `=B2`(되돌리기 하나)', () => {
    const m = TableModel.open(
      docOf({
        name: 'S',
        rows: [
          ['=B1', 10],
          [null, 20],
        ],
      }),
    );
    const s = m.sheets[0].id;
    const clip = m.copyRange(s, at(1, 1));
    expect(m.pasteInternal(clip, s, at(2, 1))).toEqual(at(2, 1));
    expect(m.input(s, 2, 1)).toBe('=B2');
    expect(m.value(s, 2, 1)).toBe(20);
    expect(m.undo()).toBe(true);
    expect(m.input(s, 2, 1)).toBe(null);
    expect(m.canUndo).toBe(false);
  });

  it('$ 고정 참조는 그대로, 밀 필요 없는 수식·값은 셀을 그대로 붙인다', () => {
    const m = TableModel.open(
      docOf({
        name: 'S',
        rows: [['=$B$1+ B1', '=$C$1*2', { v: '=$C$1', fmt: 'datetime' }, "'=abc", { v: 45000, fmt: 'datetime' }, true]],
      }),
    );
    const s = m.sheets[0].id;
    m.pasteInternal(m.copyRange(s, at(1, 1, 1, 6)), s, at(3, 2));
    expect([2, 3, 4, 5, 6, 7].map((c) => m.input(s, 3, c))).toEqual([
      '=$B$1+ C3',
      '=$C$1*2',
      { v: '=$C$1', fmt: 'datetime' },
      "'=abc",
      { v: 45000, fmt: 'datetime' },
      true,
    ]);
  });

  it('밀린 수식도 사용자 표기를 지킨다(맨 TRUE, 따옴표 없는 한글 시트)', () => {
    const m = TableModel.open(
      docOf({ name: 'S', rows: [['=IF(TRUE, 한글!A1, 0)']] }, { name: '한글', rows: [[1], [2]] }),
    );
    const s = m.sheets[0].id;
    m.pasteInternal(m.copyRange(s, at(1, 1)), s, at(2, 1));
    expect(m.input(s, 2, 1)).toBe('=IF(TRUE, 한글!A2, 0)');
    expect(m.value(s, 2, 1)).toBe(2);
  });

  it('다른 시트에 붙이면 시트 없는 참조는 그 시트를 가리킨다', () => {
    const m = TableModel.open(
      docOf(
        { name: 'S', rows: [['=B1']] },
        {
          name: 'T',
          rows: [
            [null, 5],
            [null, 6],
          ],
        },
      ),
    );
    const [s, t] = m.sheets.map((x) => x.id);
    m.pasteInternal(m.copyRange(s, at(1, 1)), t, at(2, 1));
    expect(m.input(t, 2, 1)).toBe('=B2');
    expect(m.value(t, 2, 1)).toBe(6);
  });

  it('복사한 뒤 원본을 고쳐도 복사할 때 내용을 붙인다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, '=A1']] }));
    const s = m.sheets[0].id;
    const clip = m.copyRange(s, at(1, 1, 1, 2));
    m.setCells(s, 1, 1, [[9, '=A1*3']]);
    m.pasteInternal(clip, s, at(2, 1));
    expect([m.input(s, 2, 1), m.input(s, 2, 2)]).toEqual([1, '=A2']);
  });

  it('고른 범위가 복사한 크기의 배수면 채워 붙인다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, '=A1*2'], [2], [3], [4]] }));
    const s = m.sheets[0].id;
    expect(m.pasteInternal(m.copyRange(s, at(1, 2)), s, at(2, 2, 4, 2))).toEqual(at(2, 2, 4, 2));
    expect([2, 3, 4].map((r) => m.input(s, r, 2))).toEqual(['=A2*2', '=A3*2', '=A4*2']);
    expect([2, 3, 4].map((r) => m.value(s, r, 2))).toEqual([4, 6, 8]);
    m.undo();
    expect([2, 3, 4].map((r) => m.input(s, r, 2))).toEqual([null, null, null]);
  });

  it('다른 모델이나 예전 복사로는 붙이지 않는다(null)', () => {
    const a = TableModel.open(docOf({ name: 'S', rows: [['=B1']] }));
    const b = TableModel.open(docOf({ name: 'S', rows: [[]] }));
    const old = a.copyRange(a.sheets[0].id, at(1, 1));
    expect(b.pasteInternal(old, b.sheets[0].id, at(2, 1))).toBeNull();
    a.copyRange(a.sheets[0].id, at(1, 1));
    expect(a.pasteInternal(old, a.sheets[0].id, at(2, 1))).toBeNull();
    expect(b.canUndo || a.canUndo).toBe(false);
  });

  it('잘라내고 붙이면 옮긴다: 옮긴 수식은 그대로, 옮긴 셀을 가리키던 참조는 따라간다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, '=A1+C1', 5], ['=A1*10']] }));
    const s = m.sheets[0].id;
    const before = serializeKgtm(m.toDoc());
    const clip = m.copyRange(s, at(1, 1, 1, 2), true);
    expect(m.pasteInternal(clip, s, at(3, 4))).toEqual(at(3, 4, 3, 5));
    expect([m.input(s, 1, 1), m.input(s, 1, 2)]).toEqual([null, null]);
    expect([m.input(s, 3, 4), m.input(s, 3, 5)]).toEqual([1, '=D3+C1']);
    expect(m.input(s, 2, 1)).toBe('=D3*10');
    expect(m.value(s, 3, 5)).toBe(6);
    expect(m.value(s, 2, 1)).toBe(10);
    expect(m.undo()).toBe(true);
    expect(serializeKgtm(m.toDoc())).toBe(before);
    expect(m.canUndo).toBe(false);
  });

  it('잘라낸 것을 한 번 붙인 뒤에는 옮긴 자리에서 복사한 것처럼 붙인다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, '=A1*2']] }));
    const s = m.sheets[0].id;
    const clip = m.copyRange(s, at(1, 1, 1, 2), true);
    m.pasteInternal(clip, s, at(2, 1));
    m.pasteInternal(clip, s, at(3, 1));
    expect([m.input(s, 2, 1), m.input(s, 2, 2)]).toEqual([1, '=A2*2']);
    expect([m.input(s, 3, 1), m.input(s, 3, 2)]).toEqual([1, '=A3*2']);
  });

  it('잘라낸 뒤 다른 편집을 했으면 옮기지 않고 복사로 붙인다', () => {
    const m = TableModel.open(
      docOf({
        name: 'S',
        rows: [
          ['=B1', 1],
          [null, 2],
        ],
      }),
    );
    const s = m.sheets[0].id;
    const clip = m.copyRange(s, at(1, 1), true);
    m.setCell(s, 5, 5, 'x');
    m.pasteInternal(clip, s, at(2, 1));
    expect([m.input(s, 1, 1), m.input(s, 2, 1)]).toEqual(['=B1', '=B2']);
  });

  it('밖에서 온 텍스트는 칸마다 cellFromInput: "1\\t\\t3" → 1, null, 3', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [['a', 'b', 'c']] }));
    const s = m.sheets[0].id;
    expect(m.pasteValues(s, at(1, 1), fromTsv('1\t\t3'))).toEqual(at(1, 1, 1, 3));
    expect([1, 2, 3].map((c) => m.input(s, 1, c))).toEqual([1, null, 3]);
    m.undo();
    expect([1, 2, 3].map((c) => m.input(s, 1, c))).toEqual(['a', 'b', 'c']);
  });

  it('밖에서 온 값: 수식·참거짓·글자, 날짜 칸에 숫자면 fmt 유지', () => {
    const m = TableModel.open(
      docOf({
        name: 'S',
        rows: [[null, null, { v: 45000, fmt: 'datetime' }, { v: 1, fmt: 'duration' }]],
      }),
    );
    const s = m.sheets[0].id;
    m.pasteValues(s, at(1, 1), [['=1+1', 'true', '45001', 'abc']]);
    expect([1, 2, 3, 4].map((c) => m.input(s, 1, c))).toEqual(['=1+1', true, { v: 45001, fmt: 'datetime' }, 'abc']);
    expect(m.value(s, 1, 1)).toBe(2);
  });

  it('줄마다 칸 수가 다르면 없는 칸은 건드리지 않는다, 빈 텍스트는 붙이지 않는다', () => {
    const m = TableModel.open(
      docOf({
        name: 'S',
        rows: [
          ['a', 'b'],
          ['c', 'd'],
        ],
      }),
    );
    const s = m.sheets[0].id;
    expect(m.pasteValues(s, at(1, 1), [['1', '2'], ['3']])).toEqual(at(1, 1, 2, 2));
    expect([m.input(s, 1, 1), m.input(s, 1, 2), m.input(s, 2, 1), m.input(s, 2, 2)]).toEqual([1, 2, 3, 'd']);
    expect(m.pasteValues(s, at(1, 1), [])).toBeNull();
  });

  it('밖에서 온 값도 고른 범위가 배수면 채워 붙인다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[]] }));
    const s = m.sheets[0].id;
    expect(m.pasteValues(s, at(1, 1, 2, 2), [['7']])).toEqual(at(1, 1, 2, 2));
    expect([m.input(s, 1, 1), m.input(s, 1, 2), m.input(s, 2, 1), m.input(s, 2, 2)]).toEqual([7, 7, 7, 7]);
  });

  it('붙이기·옮기기도 redo로 다시 된다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, '=A1*2']] }));
    const s = m.sheets[0].id;
    m.pasteInternal(m.copyRange(s, at(1, 1, 1, 2)), s, at(2, 1));
    const pasted = serializeKgtm(m.toDoc());
    m.undo();
    expect(m.redo()).toBe(true);
    expect(serializeKgtm(m.toDoc())).toBe(pasted);
    expect(m.value(s, 2, 2)).toBe(2);

    m.pasteInternal(m.copyRange(s, at(1, 1, 1, 2), true), s, at(4, 3));
    const moved = serializeKgtm(m.toDoc());
    m.undo();
    expect(m.redo()).toBe(true);
    expect(serializeKgtm(m.toDoc())).toBe(moved);
    expect([m.input(s, 4, 3), m.input(s, 4, 4), m.value(s, 4, 4)]).toEqual([1, '=C4*2', 2]);
  });

  it('복사한 범위와 겹치게 붙여도 복사할 때 내용으로 붙인다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, '=A1*2'], [2, '=A2*2']] }));
    const s = m.sheets[0].id;
    m.pasteInternal(m.copyRange(s, at(1, 1, 2, 2)), s, at(2, 1));
    expect([1, 2, 3].map((r) => [m.input(s, r, 1), m.input(s, r, 2)])).toEqual([
      [1, '=A1*2'],
      [1, '=A2*2'],
      [2, '=A3*2'],
    ]);
  });

  it('다른 시트로 잘라내 붙이기는 하지 않는다(엔진 moveCells가 시트 없는 참조를 잘못 고침), 같은 시트 옮기기는 되돌리면 바이트 동일', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, 2], ['=A1+B1']] }, { name: '한글', rows: [['=S!A1*10']] }));
    const [s, k] = m.sheets.map((x) => x.id);
    const before = serializeKgtm(m.toDoc());
    expect(m.pasteInternal(m.copyRange(s, at(1, 1), true), k, at(3, 2))).toBeNull();
    expect(serializeKgtm(m.toDoc())).toBe(before);
    expect(m.canUndo).toBe(false);

    expect(m.pasteInternal(m.copyRange(s, at(1, 1), true), s, at(3, 2))).toEqual(at(3, 2));
    expect([m.input(s, 2, 1), m.input(k, 1, 1)]).toEqual(['=B3+B1', '=S!B3*10']);
    expect([m.value(s, 2, 1), m.value(k, 1, 1)]).toEqual([3, 10]);
    m.undo();
    expect(serializeKgtm(m.toDoc())).toBe(before);
    expect([m.value(s, 2, 1), m.value(k, 1, 1)]).toEqual([3, 10]);
  });

  it('옮길 수 없는 잘라내기는 아무것도 하지 않는다(값 복사로 바꾸지 않는다)', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[1, 2]] }));
    const s = m.sheets[0].id;
    const clip = m.copyRange(s, at(1, 1, 1, 2), true);
    // 시트 끝(열 18278)을 넘는 자리
    expect(m.pasteInternal(clip, s, at(1, 18278))).toBeNull();
    expect(m.canUndo).toBe(false);
    expect([m.input(s, 1, 1), m.input(s, 1, 2)]).toEqual([1, 2]);
  });

  it('엔진이 붙이기를 거부하면 예외, 모델과 계산값은 그대로', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [['=B1', 5]] }));
    const s = m.sheets[0].id;
    const before = serializeKgtm(m.toDoc());
    expect(() => m.pasteValues(s, at(1, 18278), [['1', '2']])).toThrow();
    expect(() => m.pasteInternal(m.copyRange(s, at(1, 1, 1, 2)), s, at(1, 18278))).toThrow();
    expect(serializeKgtm(m.toDoc())).toBe(before);
    expect(m.canUndo).toBe(false);
    expect(m.value(s, 1, 1)).toBe(5);
  });
});

describe('밖으로 복사한 글자를 다시 붙이기(종류 유지)', () => {
  it('글자 "001"·\'TRUE·\'=abc, 날짜 셀: TSV로 나갔다가 빈 칸·날짜 칸에 붙이면 원래 셀', () => {
    const cells: KgtmCell[] = ['001', 'TRUE', "'=abc", { v: 45000.5, fmt: 'datetime' }, { v: 1.5, fmt: 'duration' }, 7];
    const texts = [cells.map((c) => clipboardText(c, null))];
    const tsv = toTsv(texts);
    expect(tsv).toBe("'001\t'TRUE\t'=abc\t2023-03-15T12:00:00\t1 day, 12:00:00\t7\r\n");

    // 날짜·기간 서식이 있는 칸으로
    const m = TableModel.open(
      docOf({ name: 'S', rows: [[null, null, null, { v: 1, fmt: 'datetime' }, { v: 0, fmt: 'duration' }, null]] }),
    );
    const s = m.sheets[0].id;
    m.pasteValues(s, at(1, 1), fromTsv(tsv));
    expect([1, 2, 3, 4, 5, 6].map((c) => m.input(s, 1, c))).toEqual(cells);

    // 빈 칸으로: 날짜·기간은 서식이 없으니 글자로 남는다
    m.pasteValues(s, at(2, 1), fromTsv(tsv));
    expect([1, 2, 3, 4, 5, 6].map((c) => m.input(s, 2, c))).toEqual([
      '001',
      'TRUE',
      "'=abc",
      '2023-03-15T12:00:00',
      '1 day, 12:00:00',
      7,
    ]);
  });

  it('수식 칸은 계산값을 내보낸다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [[2, '=A1*3', '="00"&A1']] }));
    const s = m.sheets[0].id;
    expect([1, 2, 3].map((c) => clipboardText(m.input(s, 1, c), m.value(s, 1, c)))).toEqual(['2', '6', '002']);
  });

  it('툴 안에서 복사한 글자 셀 "001"·"TRUE"는 그대로 붙는다', () => {
    const m = TableModel.open(docOf({ name: 'S', rows: [['001', 'TRUE', "'=abc"]] }));
    const s = m.sheets[0].id;
    m.pasteInternal(m.copyRange(s, at(1, 1, 1, 3)), s, at(2, 1));
    expect([1, 2, 3].map((c) => m.input(s, 2, c))).toEqual(['001', 'TRUE', "'=abc"]);
  });
});
