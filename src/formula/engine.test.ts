// @vitest-environment node
import { HyperFormula } from 'hyperformula';
import { describe, expect, it, vi } from 'vitest';
import type { KgtmCell, KgtmDoc } from '../kgtm/types';
import { computeDoc, engineFormula, unsupportedFunctions } from './engine';

function doc(...sheets: [string, KgtmCell[][]][]): KgtmDoc {
  return {
    format: 'tablemanager-table',
    version: 1,
    sheets: sheets.map(([name, rows]) => ({ name, columns: [], frozen: { rows: 0, cols: 0 }, rows })),
  };
}

function first(sheets: [string, KgtmCell[][]][], row = 1, col = 1) {
  return computeDoc(doc(...sheets))[0].cell(row, col);
}

describe('computeDoc', () => {
  it('값을 읽은 뒤 엔진을 정리한다', () => {
    const spy = vi.spyOn(HyperFormula.prototype, 'destroy');
    try {
      const sheets = computeDoc(doc(['def', [['=1+2']]]));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(sheets[0].cell(1, 1)).toBe(3);
    } finally {
      spy.mockRestore();
    }
  });

  it('같은 시트 참조와 문자열 연결', () => {
    const rows: KgtmCell[][] = [['=100+A5', '="KEY_HERO_NAME_"&A5'], [], [], [], [1]];
    expect(first([['def', rows]])).toBe(101);
    expect(first([['def', rows]], 1, 2)).toBe('KEY_HERO_NAME_1');
  });

  it('다른 시트 참조(VLOOKUP)', () => {
    const d = doc(['t', [['=VLOOKUP(1,def!A1:B3,2,FALSE)']]], ['def', [[1, 'one'], [2, 'two']]]);
    expect(computeDoc(d)[0].cell(1, 1)).toBe('one');
  });

  it('한글·공백 시트 이름 참조', () => {
    const d = doc(['t', [["='my sheet'!A1", "='한글'!A1"]]], ['my sheet', [[7]]], ['한글', [[8]]]);
    const s = computeDoc(d)[0];
    expect(s.cell(1, 1)).toBe(7);
    expect(s.cell(1, 2)).toBe(8);
  });

  it('TRUE/FALSE 상수와 문자열 안의 TRUE', () => {
    const rows: KgtmCell[][] = [['=TRUE', '=IF(FALSE,1,2)', '="TRUE"&"x"']];
    expect(first([['s', rows]], 1, 1)).toBe(true);
    expect(first([['s', rows]], 1, 2)).toBe(2);
    expect(first([['s', rows]], 1, 3)).toBe('TRUEx');
  });

  it('수식 결과는 15자리로 반올림하고 수식 아닌 숫자는 그대로', () => {
    const rows: KgtmCell[][] = [['=0.1+0.2', '=1/3*3', 0.30000000000000004]];
    expect(first([['s', rows]], 1, 1)).toBe(0.3);
    expect(first([['s', rows]], 1, 2)).toBe(1);
    expect(first([['s', rows]], 1, 3)).toBe(0.30000000000000004);
  });

  it('오류 값', () => {
    const rows: KgtmCell[][] = [['=1/0', '=NOSUCHFN(1)']];
    expect(first([['s', rows]], 1, 1)).toEqual({ kind: 'error', code: '#DIV/0!' });
    expect(first([['s', rows]], 1, 2)).toEqual({ kind: 'error', code: '#NAME?' });
  });

  it('날짜 셀과 fmt가 붙은 수식 셀', () => {
    const rows: KgtmCell[][] = [[{ v: 45352, fmt: 'datetime' }, { v: 1, fmt: 'duration' }]];
    expect(first([['s', rows]], 1, 1)).toEqual({ kind: 'datetime', serial: 45352 });
    expect(first([['s', rows]], 1, 2)).toEqual({ kind: 'duration', serial: 1 });
  });

  it('fmt 수식 셀은 계산값에 fmt를 붙인다', () => {
    const rows: KgtmCell[][] = [[45352, { v: '=A1+1', fmt: 'datetime' }, { v: '=A1/0', fmt: 'duration' }]];
    expect(first([['s', rows]], 1, 2)).toEqual({ kind: 'datetime', serial: 45353 });
    expect(first([['s', rows]], 1, 3)).toEqual({ kind: 'error', code: '#DIV/0!' });
  });

  it('빈 문자열 결과와 빈 셀', () => {
    const rows: KgtmCell[][] = [['=""', null]];
    expect(first([['s', rows]], 1, 1)).toBe('');
    expect(first([['s', rows]], 1, 2)).toBeNull();
  });

  it('문자열 셀은 글자 그대로 둔다(R6)', () => {
    const rows: KgtmCell[][] = [['123', 'TRUE', "'=abc", "''x", true, 5]];
    const s = computeDoc(doc(['s', rows]))[0];
    expect(s.cell(1, 1)).toBe('123');
    expect(s.cell(1, 2)).toBe('TRUE');
    expect(s.cell(1, 3)).toBe('=abc');
    expect(s.cell(1, 4)).toBe("'x");
    expect(s.cell(1, 5)).toBe(true);
    expect(s.cell(1, 6)).toBe(5);
  });

  it('문자열 셀을 수식에서 참조해도 문자열이다', () => {
    const rows: KgtmCell[][] = [['123', '=A1&"x"']];
    expect(first([['s', rows]], 1, 2)).toBe('123x');
  });

  it('시트 크기', () => {
    const s = computeDoc(doc(['s', [[1, 2], [3]]]))[0];
    expect(s.name).toBe('s');
    expect(s.rowCount).toBe(2);
    expect(s.colCount).toBe(2);
  });
});

describe('따옴표 없는 한글 시트 참조(R7)', () => {
  const data: [string, KgtmCell[][]] = ['한글', [[8, 'a'], [9, 'b']]];
  const sp: [string, KgtmCell[][]] = ['my sheet', [[5]]];

  it('=한글!A1', () => {
    expect(computeDoc(doc(['t', [['=한글!A1']]], data))[0].cell(1, 1)).toBe(8);
  });

  it('한글 시트 범위와 TRUE/FALSE 함께', () => {
    const d = doc(['t', [['=VLOOKUP(9,한글!A1:B2,2,FALSE)', '=SUM(한글!A1:A2)']]], data);
    expect(computeDoc(d)[0].cell(1, 1)).toBe('b');
    expect(computeDoc(d)[0].cell(1, 2)).toBe(17);
  });

  it('이미 따옴표 친 공백 시트 이름은 그대로', () => {
    expect(computeDoc(doc(['t', [["='my sheet'!A1+'한글'!A2"]]], sp, data))[0].cell(1, 1)).toBe(14);
  });

  it('문자열 리터럴 안의 한글!A1은 글자 그대로', () => {
    expect(computeDoc(doc(['t', [['="한글!A1"']]], data))[0].cell(1, 1)).toBe('한글!A1');
  });

  it('engineFormula 변환 결과', () => {
    expect(engineFormula('=한글!A1')).toBe("='한글'!A1");
    expect(engineFormula('=VLOOKUP(1,한글!A1:B3,2,FALSE)')).toBe("=VLOOKUP(1,'한글'!A1:B3,2,FALSE())");
    expect(engineFormula("='my sheet'!A1")).toBe("='my sheet'!A1");
    expect(engineFormula('="한글!A1"')).toBe('="한글!A1"');
  });
});

describe('unsupportedFunctions', () => {
  it('엔진에 없는 함수만 대문자·중복 제거로', () => {
    expect(unsupportedFunctions('=NOSUCHFN(1)+SUM(1)')).toEqual(['NOSUCHFN']);
    expect(unsupportedFunctions('=nosuchfn(1)+NOSUCHFN(2)+"FOO("')).toEqual(['NOSUCHFN']);
    expect(unsupportedFunctions('=SUM(A1:A3)')).toEqual([]);
  });

  it("따옴표 시트 이름('...')은 함수로 보지 않는다", () => {
    expect(unsupportedFunctions("='Sheet (2)'!A1")).toEqual([]);
    expect(unsupportedFunctions("='It''s (x)'!A1+NOSUCHFN(1)")).toEqual(['NOSUCHFN']);
  });
});
