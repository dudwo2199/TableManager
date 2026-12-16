import { DetailedCellError, HyperFormula } from 'hyperformula';
import type { CellValue, RawCellContent } from 'hyperformula';
import type { SheetData, RawCell } from '../export/sheet';
import { displayText, isFormula } from '../kgtm/format';
import type { KgtmCell, KgtmDoc } from '../kgtm/types';

/**
 * 엑셀식 수식을 HyperFormula 입력으로 바꾼다(엔진 입력 전용, .kgtm 원문은 그대로 둔다).
 * - 맨 TRUE/FALSE는 HyperFormula가 이름으로 읽어 #NAME?이 되므로 TRUE()/FALSE()로 바꾼다.
 * - 따옴표 없는 한글 등 비ASCII 시트 참조(`한글!A1`)는 파싱 오류가 되므로 `'한글'!A1`로 감싼다.
 * 따옴표 문자열("...")과 이미 따옴표 친 시트 이름('...')은 건드리지 않는다.
 */
export function engineFormula(formula: string): string {
  return formula
    .split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/(?<![A-Za-z0-9_.!'$])(TRUE|FALSE)(?![A-Za-z0-9_.(!'])/gi, '$1()')
            .replace(/(?<![\p{L}\p{N}_.$])([\p{L}\p{N}_.]*[^\x00-\x7F][\p{L}\p{N}_.]*)!/gu, "'$1'!"),
    )
    .join('');
}

// 엔진에 넘기는 셀 내용. 수식이 아닌 문자열은 앞에 '를 붙여 글자 그대로 둔다
// (HyperFormula가 앞의 ' 하나를 떼므로 "123"·"TRUE"·"=abc"가 숫자·참거짓·수식이 되지 않는다).
export function engineContent(cell: KgtmCell): RawCellContent {
  if (cell === null) return null;
  if (typeof cell === 'string') return isFormula(cell) ? engineFormula(cell) : `'${displayText(cell)}`;
  if (typeof cell === 'object') return typeof cell.v === 'string' ? engineFormula(cell.v) : cell.v;
  return cell;
}

export function createEngine(doc: KgtmDoc): HyperFormula {
  const sheets: Record<string, RawCellContent[][]> = {};
  for (const s of doc.sheets) sheets[s.name] = s.rows.map((row) => row.map(engineContent));
  return HyperFormula.buildFromSheets(sheets, { licenseKey: 'gpl-v3', smartRounding: false });
}

/**
 * 셀 하나의 계산값(HyperFormula 값)과 원래 셀(KgtmCell)로 내보내기·화면용 RawCell을 만든다.
 * 오류는 `{kind:'error', code}`, `fmt`가 있는 셀(수식 결과 포함)은 `{kind: fmt, serial}`,
 * 수식 결과 숫자는 15자리 유효숫자로 반올림한다(0.1+0.2 → 0.3). 수식 아닌 숫자는 그대로 둔다.
 */
export function toRawCell(value: CellValue, cell: KgtmCell): RawCell {
  if (value instanceof DetailedCellError) return { kind: 'error', code: value.value };
  const formula = isFormula(cell) || (cell !== null && typeof cell === 'object' && typeof cell.v === 'string');
  if (typeof value === 'number') {
    const n = formula ? Number(value.toPrecision(15)) : value;
    if (cell !== null && typeof cell === 'object') return { kind: cell.fmt, serial: n };
    return n;
  }
  if (value === null || value === undefined) return formula ? '' : null;
  return value;
}

export function computedSheets(doc: KgtmDoc, hf: HyperFormula): SheetData[] {
  return doc.sheets.map((s) => {
    const id = hf.getSheetId(s.name);
    const values = id === undefined ? [] : hf.getSheetValues(id);
    return {
      name: s.name,
      rowCount: s.rows.length,
      colCount: s.rows.reduce((m, r) => Math.max(m, r.length), 0),
      cell(row, col) {
        const cell = s.rows[row - 1]?.[col - 1] ?? null;
        return toRawCell(values[row - 1]?.[col - 1] ?? null, cell);
      },
    };
  });
}

export function computeDoc(doc: KgtmDoc): SheetData[] {
  const hf = createEngine(doc);
  try {
    return computedSheets(doc, hf);
  } finally {
    hf.destroy();
  }
}

let functionNames: Set<string> | null = null;

/** 수식 안의 함수 이름 중 엔진에 없는 것(대문자, 중복 제거). 따옴표 문자열("...")·시트 이름('...') 안은 보지 않는다. */
export function unsupportedFunctions(formula: string): string[] {
  functionNames ??= new Set(HyperFormula.getRegisteredFunctionNames('enGB'));
  const code = formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, '""');
  const found = new Set<string>();
  for (const m of code.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g)) {
    const name = m[1].toUpperCase();
    if (!functionNames.has(name)) found.add(name);
  }
  return [...found];
}
