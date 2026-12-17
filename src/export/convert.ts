// 기존 Exporter core.py의 변환 규칙 이식 (1행 출력 여부 / 4행 필드명 / 5행~ 데이터).
import { formatPyNumber, toPyJson, type JsonValue } from './pyJson';
import { formatTemporal } from './temporal';
import type { RawCell, SheetData } from './sheet';

export const FLAG_ROW = 1;
const FIELD_ROW = 4;
export const DATA_START_ROW = 5;
export const SKIP_SHEET = 'def';

export class ExportError extends Error {}
export type Row = Map<string, JsonValue>;

export function colLetter(col: number): string {
  let s = '';
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

// Python float(str(v).strip()) 가 받아들이는 십진 표기.
const FLOAT_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * 글자를 십진 숫자로 읽는다(앞뒤 공백은 지운다). `0x1F`·`Infinity`처럼 십진 표기가 아니거나
 * 유한하지 않으면 null. 내보내기 1행 표시와 셀 입력이 같은 규칙을 쓴다.
 */
export function decimalNumber(text: string): number | null {
  const t = text.trim();
  if (!FLOAT_RE.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// 1행 출력 표시(값이 1). 그리드 머리 칸 표시에도 쓴다.
export function isFlagged(v: RawCell): boolean {
  if (typeof v === 'number') return v === 1;
  if (typeof v === 'string') {
    return decimalNumber(v) === 1;
  }
  return false;
}

function fieldName(v: RawCell): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return formatPyNumber(v).trim();
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  return '';
}

function outputColumns(sheet: SheetData): { col: number; name: string }[] {
  const columns: { col: number; name: string }[] = [];
  const seen = new Map<string, string>();
  for (let col = 1; col <= sheet.colCount; col++) {
    if (!isFlagged(sheet.cell(FLAG_ROW, col))) continue;
    const letter = colLetter(col);
    const name = fieldName(sheet.cell(FIELD_ROW, col));
    if (!name) throw new ExportError(`${letter}열: 필드명(4행)이 비어 있음`);
    const prev = seen.get(name);
    if (prev !== undefined) throw new ExportError(`필드명 중복: ${name} (${prev}열, ${letter}열)`);
    seen.set(name, letter);
    columns.push({ col, name });
  }
  return columns;
}

export function convertSheet(sheet: SheetData): Row[] {
  const columns = outputColumns(sheet);
  const rows: Row[] = [];
  for (let r = DATA_START_ROW; r <= sheet.rowCount; r++) {
    const row: Row = new Map();
    for (const { col, name } of columns) {
      const v = sheet.cell(r, col);
      if (v === null || (typeof v === 'string' && v.trim() === '')) continue;
      if (typeof v === 'object') {
        if (v.kind === 'error') throw new ExportError(`${colLetter(col)}${r}: 수식 오류 (${v.code})`);
        row.set(name, formatTemporal(v.serial, v.kind));
      } else {
        row.set(name, v);
      }
    }
    if (row.size > 0) rows.push(row);
  }
  return rows;
}

export function convertTable(sheets: SheetData[]): { json: string; sheets: number; rows: number } {
  const result = new Map<string, JsonValue>();
  let sheetCount = 0;
  let total = 0;
  for (const sheet of sheets) {
    if (sheet.name.trim().toLowerCase() === SKIP_SHEET) continue;
    let rows: Row[];
    try {
      rows = convertSheet(sheet);
    } catch (e) {
      if (e instanceof ExportError) throw new ExportError(`${sheet.name} — ${e.message}`);
      throw e;
    }
    result.set(sheet.name, rows);
    sheetCount++;
    total += rows.length;
  }
  if (sheetCount === 0) throw new ExportError('변환할 시트 없음 (def만 있음)');
  return { json: toPyJson(result), sheets: sheetCount, rows: total };
}
