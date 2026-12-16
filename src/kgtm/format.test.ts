import { describe, expect, it } from 'vitest';
import {
  KgtmFormatError,
  cellFromInput,
  displayText,
  editText,
  editedCell,
  isFormula,
  parseKgtm,
  serializeKgtm,
} from './format';
import type { KgtmCell, KgtmDoc } from './types';
import { isFlagged } from '../export/convert';

const EXAMPLE: KgtmDoc = {
  format: 'tablemanager-table',
  version: 1,
  sheets: [
    {
      name: 'PL_ITEM',
      columns: [{ width: 80 }, { width: 160, type: 'image', imageDir: 'Icons/Items' }],
      frozen: { rows: 4, cols: 1 },
      rows: [
        [1, 1],
        [],
        ['아이템 번호', '아이콘'],
        ['iID', 'icon'],
        ['=2000+ROW()-4', 'icon_sword.png'],
      ],
    },
    { name: 'def', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] },
  ],
};

const EXAMPLE_TEXT = `{
  "format": "tablemanager-table",
  "version": 1,
  "sheets": [
    {
      "name": "PL_ITEM",
      "columns": [
        { "width": 80 },
        { "width": 160, "type": "image", "imageDir": "Icons/Items" }
      ],
      "frozen": { "rows": 4, "cols": 1 },
      "rows": [
        [1, 1],
        [],
        ["아이템 번호", "아이콘"],
        ["iID", "icon"],
        ["=2000+ROW()-4", "icon_sword.png"]
      ]
    },
    {
      "name": "def",
      "columns": [],
      "frozen": { "rows": 4, "cols": 0 },
      "rows": []
    }
  ]
}
`;

describe('serializeKgtm', () => {
  it('예시 문서를 들여쓰기 2칸, 행 한 줄, 마지막 줄바꿈 하나로 쓴다', () => {
    const text = serializeKgtm(EXAMPLE);
    expect(text).toBe(EXAMPLE_TEXT);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
  });

  it('왕복해도 같다', () => {
    expect(serializeKgtm(parseKgtm(EXAMPLE_TEXT))).toBe(EXAMPLE_TEXT);
  });

  it('빈 시트, 빈 행, 날짜 셀, 한글, null 섞인 행도 왕복이 같다', () => {
    const doc: KgtmDoc = {
      format: 'tablemanager-table',
      version: 1,
      sheets: [
        { name: '빈 시트', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] },
        {
          name: '혼합',
          columns: [{}, { width: 50 }],
          frozen: { rows: 0, cols: 0 },
          rows: [
            [],
            [null, 1.5, '가나다', true, false],
            [{ v: 45000.5, fmt: 'datetime' }, { v: 3, fmt: 'duration' }, "'=A1", "''x", { v: '=A1+1', fmt: 'datetime' }],
            [null, null],
          ],
        },
      ],
    };
    const text = serializeKgtm(doc);
    expect(serializeKgtm(parseKgtm(text))).toBe(text);
    expect(parseKgtm(text)).toEqual(doc);
    expect(text).toContain('{ "v": 45000.5, "fmt": "datetime" }');
    expect(text).toContain('{ "v": "=A1+1", "fmt": "datetime" }');
    expect(text).toContain('[null, 1.5, "가나다", true, false]');
  });
});

describe('parseKgtm', () => {
  it('fmt 셀의 문자열 v는 수식(=)만 받는다', () => {
    const mk = (v: string) =>
      `{"format":"tablemanager-table","version":1,"sheets":[{"name":"s","rows":[[{"v":${JSON.stringify(v)},"fmt":"datetime"}]]}]}`;
    expect(parseKgtm(mk('=A1+1')).sheets[0].rows[0][0]).toEqual({ v: '=A1+1', fmt: 'datetime' });
    expect(() => parseKgtm(mk('abc'))).toThrow(KgtmFormatError);
  });

  it('columns / frozen이 없으면 기본값으로 채운다', () => {
    const doc = parseKgtm('{"format":"tablemanager-table","version":1,"sheets":[{"name":"def","rows":[]}]}');
    expect(doc.sheets[0]).toEqual({ name: 'def', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] });
  });

  it('문자열을 바꾸지 않는다', () => {
    const doc = parseKgtm(
      '{"format":"tablemanager-table","version":1,"sheets":[{"name":"s","rows":[["\'=A1","=B1"]]}]}',
    );
    expect(doc.sheets[0].rows[0]).toEqual(["'=A1", '=B1']);
  });

  it('format이 다르면 오류', () => {
    expect(() => parseKgtm('{"format":"x","version":1,"sheets":[]}')).toThrow(KgtmFormatError);
    expect(() => parseKgtm('{"format":"x","version":1,"sheets":[]}')).toThrow('테이블 파일이 아니에요');
    expect(() => parseKgtm('not json')).toThrow('테이블 파일이 아니에요');
  });

  it('rows가 배열이 아니면 시트 이름을 넣어 오류', () => {
    const text = '{"format":"tablemanager-table","version":1,"sheets":[{"name":"PL_ITEM","rows":5}]}';
    expect(() => parseKgtm(text)).toThrow(KgtmFormatError);
    expect(() => parseKgtm(text)).toThrow('PL_ITEM 시트: rows 형식이 맞지 않아요');
  });

  it('시트 이름이 대소문자만 달라도 겹치면 오류', () => {
    const text =
      '{"format":"tablemanager-table","version":1,"sheets":[{"name":"Data","rows":[]},{"name":"DATA","rows":[]}]}';
    expect(() => parseKgtm(text)).toThrow(KgtmFormatError);
    expect(() => parseKgtm(text)).toThrow('시트 이름이 겹쳐요: DATA');
  });

  it('셀 값이 잘못되어도 시트 이름을 넣어 오류', () => {
    const text = '{"format":"tablemanager-table","version":1,"sheets":[{"name":"S","rows":[[{"a":1}]]}]}';
    expect(() => parseKgtm(text)).toThrow('S 시트: rows 형식이 맞지 않아요');
  });
});

describe('셀 표기', () => {
  it('isFormula', () => {
    expect(isFormula('=A1')).toBe(true);
    expect(isFormula("'=A1")).toBe(false);
    expect(isFormula('A1')).toBe(false);
    expect(isFormula(1)).toBe(false);
    expect(isFormula(null)).toBe(false);
  });

  it('displayText', () => {
    expect(displayText('=A1')).toBe('=A1');
    expect(displayText("'=A1")).toBe('=A1');
    expect(displayText("''x")).toBe("'x");
    expect(displayText('abc')).toBe('abc');
    expect(displayText(null)).toBe('');
    expect(displayText(12.5)).toBe('12.5');
    expect(displayText(true)).toBe('TRUE');
    expect(displayText({ v: 45000, fmt: 'datetime' })).toBe('45000');
  });

  it('cellFromInput', () => {
    expect(cellFromInput('=A1+1')).toBe('=A1+1');
    // 엑셀식: 앞의 ' 하나는 "나머지는 글자"라는 표시(저장 표기는 파일 규칙대로 '/= 시작일 때만 ' 하나 더).
    expect(cellFromInput("'=A1")).toBe("'=A1");
    expect(cellFromInput("'001")).toBe('001');
    expect(cellFromInput("''x")).toBe("''x");
    expect(cellFromInput("'abc")).toBe('abc');
    expect(cellFromInput("'TRUE")).toBe('TRUE');
    expect(cellFromInput("'")).toBe('');
    expect(cellFromInput('12.5')).toBe(12.5);
    expect(cellFromInput('true')).toBe(true);
    expect(cellFromInput('FALSE')).toBe(false);
    expect(cellFromInput('')).toBeNull();
    expect(cellFromInput('abc')).toBe('abc');
    expect(cellFromInput(' ')).toBe(' ');
  });

  it('cellFromInput: 숫자는 내보내기와 같은 십진 표기만', () => {
    expect(cellFromInput('0x1F')).toBe('0x1F');
    expect(cellFromInput('0b11')).toBe('0b11');
    expect(cellFromInput('0o7')).toBe('0o7');
    expect(cellFromInput('Infinity')).toBe('Infinity');
    expect(cellFromInput('1e400')).toBe('1e400');
    expect(cellFromInput('1e3')).toBe(1000);
    expect(cellFromInput('.5')).toBe(0.5);
    expect(cellFromInput('-3.')).toBe(-3);
    // 내보내기(isFlagged)도 앞뒤 공백을 지우고 숫자로 본다.
    expect(isFlagged(' 1 ')).toBe(true);
    expect(cellFromInput(' 12 ')).toBe(12);
    expect(editText('0x1F')).toBe('0x1F');
  });

  it('editedCell: 날짜·기간 셀에 숫자·수식을 넣으면 fmt를 유지한다', () => {
    const date = { v: 45000, fmt: 'datetime' } as const;
    expect(editedCell(date, '45001')).toEqual({ v: 45001, fmt: 'datetime' });
    expect(editedCell(date, '=A1+1')).toEqual({ v: '=A1+1', fmt: 'datetime' });
    expect(editedCell({ v: 1, fmt: 'duration' }, '2')).toEqual({ v: 2, fmt: 'duration' });
    expect(editedCell(date, '')).toBeNull();
    expect(editedCell(date, 'abc')).toBe('abc');
    expect(editedCell(date, 'TRUE')).toBe(true);
    expect(editedCell(5, '6')).toBe(6);
    expect(editedCell(null, '=1')).toBe('=1');
  });

  it('editedCell: 날짜·기간 셀에 그 서식의 글자(formatTemporal)를 넣으면 숫자로 바꾸고 fmt를 유지한다', () => {
    const date = { v: 1, fmt: 'datetime' } as const;
    expect(editedCell(date, '2023-03-15T12:00:00')).toEqual({ v: 45000.5, fmt: 'datetime' });
    expect(editedCell(date, '12:00:00')).toEqual({ v: 0.5, fmt: 'datetime' });
    expect(editedCell({ v: '=A1', fmt: 'duration' }, '1 day, 12:00:00')).toEqual({ v: 1.5, fmt: 'duration' });
    // 다른 서식의 글자, 서식 없는 셀은 글자 그대로
    expect(editedCell(date, '1 day, 12:00:00')).toBe('1 day, 12:00:00');
    expect(editedCell(null, '2023-03-15T12:00:00')).toBe('2023-03-15T12:00:00');
    expect(editedCell(date, "'2023-03-15T12:00:00")).toBe('2023-03-15T12:00:00');
  });

  it('editText: 편집 글자를 그대로 확정하면 같은 셀이 된다', () => {
    const cells: KgtmCell[] = [
      0, 1, -2.5, 1e21, 0.1 + 0.2, true, false,
      'abc', '', ' ', ' 12', '001', '123', '1e3', 'TRUE', 'false', "'=abc", "''x", "''", '=A1+1', '=TRUE',
      { v: 45000, fmt: 'datetime' }, { v: 0.5, fmt: 'duration' }, { v: '=A1+1', fmt: 'datetime' },
    ];
    for (const c of cells) {
      expect(editedCell(c, editText(c)), JSON.stringify(c)).toEqual(c);
      if (c === null || typeof c !== 'object') expect(cellFromInput(editText(c)), JSON.stringify(c)).toEqual(c);
    }
    expect(editText(null)).toBe('');
    expect(editText('001')).toBe("'001");
    expect(editText("'=abc")).toBe("'=abc");
    expect(editText('TRUE')).toBe("'TRUE");
    expect(editText('abc')).toBe('abc');
    expect(editText(12)).toBe('12');
    expect(editText({ v: 45000, fmt: 'datetime' })).toBe('45000');
  });
});
