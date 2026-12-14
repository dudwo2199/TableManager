import { describe, expect, it } from 'vitest';
import { colLetter, convertSheet as convertSheetRaw, convertTable, ExportError } from './convert';
import { gridSheet, type RawCell, type SheetData } from './sheet';

const convertSheet = (s: SheetData) => convertSheetRaw(s).map((r) => Object.fromEntries(r));
function sheet(flags: RawCell[], fields: RawCell[], data: RawCell[][], name = 'S') {
  return gridSheet(name, [flags, [], [], fields, ...data]);
}

describe('colLetter', () => {
  it('열 번호를 문자로 바꾼다', () => {
    expect(colLetter(1)).toBe('A');
    expect(colLetter(26)).toBe('Z');
    expect(colLetter(27)).toBe('AA');
    expect(colLetter(703)).toBe('AAA');
  });
});

describe('convertSheet', () => {
  it('기본 변환', () => {
    const s = sheet([1, 1], ['id', 'name'], [[1, 'a'], [2, 'b']]);
    expect(convertSheet(s)).toEqual([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);
  });

  it('플래그 없는 열 제외', () => {
    const s = sheet([1, null, 1], ['a', 'b', 'c'], [[1, 2, 3]]);
    expect(convertSheet(s)).toEqual([{ a: 1, c: 3 }]);
  });

  it('플래그 판정', () => {
    const s = sheet(['1', 1.0, ' 1 ', 'x', 0, '1e0', true, '+1', '1.0', ''], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
      [[1, 1, 1, 1, 1, 1, 1, 1, 1, 1]]);
    expect(convertSheet(s)).toEqual([{ a: 1, b: 1, c: 1, f: 1, h: 1, i: 1 }]);
  });

  it('날짜·오류 셀은 플래그가 아니다', () => {
    const s = sheet([{ kind: 'datetime', serial: 1 }, { kind: 'error', code: '#REF!' }], ['a', 'b'], [[1, 2]]);
    expect(convertSheet(s)).toEqual([]);
  });

  it('값 변환', () => {
    const s = sheet([1, 1, 1], ['a', 'b', 'c'], [[2.0, 2.5, true]]);
    expect(convertSheet(s)).toEqual([{ a: 2, b: 2.5, c: true }]);
  });

  it('빈 칸·공백 문자열 키 생략, 내용은 그대로', () => {
    const s = sheet([1, 1, 1], ['a', 'b', 'c'], [[null, '   ', ' x ']]);
    expect(convertSheet(s)).toEqual([{ c: ' x ' }]);
  });

  it('모든 키가 비면 행 생략', () => {
    const s = sheet([1, 1], ['a', 'b'], [[null, ' '], [1, null]]);
    expect(convertSheet(s)).toEqual([{ a: 1 }]);
  });

  it('데이터 행 없으면 빈 배열', () => {
    expect(convertSheet(sheet([1], ['a'], []))).toEqual([]);
  });

  it('필드명 공백 제거', () => {
    expect(convertSheet(sheet([1], ['  name  '], [['x']]))).toEqual([{ name: 'x' }]);
  });

  it('숫자 필드명', () => {
    expect(convertSheet(sheet([1, 1], [5, 5.5], [['x', 'y']]))).toEqual([{ '5': 'x', '5.5': 'y' }]);
  });

  it('필드명 없음', () => {
    expect(() => convertSheet(sheet([1, 1, 1], ['a', 'b', null], [])))
      .toThrowError(new ExportError('C열: 필드명(4행)이 비어 있음'));
    expect(() => convertSheet(sheet([1], ['  '], []))).toThrow('A열: 필드명(4행)이 비어 있음');
  });

  it('필드명 중복', () => {
    expect(() => convertSheet(sheet([1, 1, 1], ['id', 'x', 'id'], [])))
      .toThrowError(new ExportError('필드명 중복: id (A열, C열)'));
  });

  it('날짜 셀', () => {
    const s = sheet([1], ['d'], [[{ kind: 'datetime', serial: 45658 }]]);
    expect(convertSheet(s)).toEqual([{ d: '2025-01-01T00:00:00' }]);
  });

  it('출력 열의 오류 셀은 실패', () => {
    const rows: RawCell[][] = [[1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, { kind: 'error', code: '#REF!' }]];
    const s = sheet([1, 1], ['a', 'b'], rows);
    expect(() => convertSheet(s)).toThrowError(new ExportError('B10: 수식 오류 (#REF!)'));
  });

  it('출력하지 않는 열의 오류는 무시', () => {
    const s = sheet([1, null], ['a', 'b'], [[1, { kind: 'error', code: '#REF!' }]]);
    expect(convertSheet(s)).toEqual([{ a: 1 }]);
  });
});

describe('convertTable', () => {
  const a = sheet([1], ['id'], [[1], [2]], 'A');

  it('def 시트 건너뜀, 개수 집계', () => {
    const def = sheet([1], ['x'], [[1]], 'Def ');
    const b = sheet([1], ['n'], [['k']], 'B');
    expect(convertTable([a, def, b])).toEqual({
      json: '{"A":[{"id":1},{"id":2}],"B":[{"n":"k"}]}',
      sheets: 2,
      rows: 3,
    });
  });

  it('시트 오류에 시트명 붙임', () => {
    const bad = sheet([1, 1], ['a', 'a'], [], 'Bad');
    expect(() => convertTable([a, bad])).toThrowError(new ExportError('Bad — 필드명 중복: a (A열, B열)'));
  });

  it('남은 시트 없음', () => {
    expect(() => convertTable([sheet([1], ['a'], [], 'def')])).toThrow('변환할 시트 없음 (def만 있음)');
    expect(() => convertTable([])).toThrow('변환할 시트 없음 (def만 있음)');
  });
});

describe('삽입 순서 보존', () => {
  it('필드명 순서가 정수형 키에도 유지된다', () => {
    const t = convertTable([sheet([1, 1, 1], ['b', '1', 'a'], [[1, 2, 3]], 'S')]);
    expect(t.json).toBe('{"S":[{"b":1,"1":2,"a":3}]}');
  });
  it('시트 이름 순서 유지', () => {
    const t = convertTable([sheet([1], ['a'], [[1]], '2'), sheet([1], ['a'], [[2]], '1')]);
    expect(t.json).toBe('{"2":[{"a":1}],"1":[{"a":2}]}');
  });
  it('__proto__ 필드 출력', () => {
    const t = convertTable([sheet([1, 1], ['__proto__', 'a'], [[1, 2]], 'S')]);
    expect(t.json).toBe('{"S":[{"__proto__":1,"a":2}]}');
  });
});
