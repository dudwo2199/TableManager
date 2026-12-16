import { decimalNumber } from '../export/convert';
import { parseTemporal } from '../export/temporal';
import type { KgtmCell, KgtmColumn, KgtmDoc, KgtmSheet } from './types';

export class KgtmFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KgtmFormatError';
  }
}

const DEFAULT_FROZEN = { rows: 4, cols: 0 };

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function isCell(x: unknown): x is KgtmCell {
  if (x === null) return true;
  const t = typeof x;
  if (t === 'string' || t === 'boolean') return true;
  if (t === 'number') return Number.isFinite(x);
  return (
    isObj(x) &&
    ((typeof x.v === 'number' && Number.isFinite(x.v)) || (typeof x.v === 'string' && x.v.startsWith('='))) &&
    (x.fmt === 'datetime' || x.fmt === 'duration')
  );
}

function readColumn(x: unknown, sheet: string): KgtmColumn {
  if (!isObj(x)) throw new KgtmFormatError(`${sheet} 시트: columns 형식이 맞지 않아요`);
  const col: KgtmColumn = {};
  if (x.width !== undefined) {
    if (typeof x.width !== 'number') throw new KgtmFormatError(`${sheet} 시트: columns 형식이 맞지 않아요`);
    col.width = x.width;
  }
  if (x.type !== undefined) {
    if (x.type !== 'image') throw new KgtmFormatError(`${sheet} 시트: columns 형식이 맞지 않아요`);
    col.type = 'image';
  }
  if (x.imageDir !== undefined) {
    if (typeof x.imageDir !== 'string') throw new KgtmFormatError(`${sheet} 시트: columns 형식이 맞지 않아요`);
    col.imageDir = x.imageDir;
  }
  return col;
}

function readSheet(x: unknown, index: number): KgtmSheet {
  if (!isObj(x) || typeof x.name !== 'string') {
    throw new KgtmFormatError(`${index + 1}번째 시트: 이름 형식이 맞지 않아요`);
  }
  const name = x.name;
  const columns = x.columns === undefined ? [] : x.columns;
  if (!Array.isArray(columns)) throw new KgtmFormatError(`${name} 시트: columns 형식이 맞지 않아요`);
  let frozen = { ...DEFAULT_FROZEN };
  if (x.frozen !== undefined) {
    const f = x.frozen;
    if (!isObj(f) || !Number.isInteger(f.rows) || !Number.isInteger(f.cols)) {
      throw new KgtmFormatError(`${name} 시트: frozen 형식이 맞지 않아요`);
    }
    frozen = { rows: f.rows as number, cols: f.cols as number };
  }
  const rows = x.rows;
  if (!Array.isArray(rows) || !rows.every((r) => Array.isArray(r) && r.every(isCell))) {
    throw new KgtmFormatError(`${name} 시트: rows 형식이 맞지 않아요`);
  }
  return {
    name,
    columns: columns.map((c) => readColumn(c, name)),
    frozen,
    rows: rows as KgtmCell[][],
  };
}

export function parseKgtm(text: string): KgtmDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new KgtmFormatError('테이블 파일이 아니에요');
  }
  if (!isObj(raw) || raw.format !== 'tablemanager-table') {
    throw new KgtmFormatError('테이블 파일이 아니에요');
  }
  if (raw.version !== 1) throw new KgtmFormatError('지원하지 않는 테이블 파일 버전이에요');
  if (!Array.isArray(raw.sheets)) throw new KgtmFormatError('시트 목록 형식이 맞지 않아요');
  const sheets = raw.sheets.map(readSheet);
  // 엑셀·계산 엔진은 시트 이름의 대소문자를 가리지 않는다.
  const seen = new Set<string>();
  for (const s of sheets) {
    const key = s.name.toLowerCase();
    if (seen.has(key)) throw new KgtmFormatError(`시트 이름이 겹쳐요: ${s.name}`);
    seen.add(key);
  }
  return { format: 'tablemanager-table', version: 1, sheets };
}

/** 한 줄 JSON: 배열은 `[a, b]`, 객체는 `{ "k": v }`. */
function inline(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(inline).join(', ')}]`;
  if (isObj(x)) {
    const parts = Object.entries(x)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
    return parts.length ? `{ ${parts.join(', ')} }` : '{}';
  }
  return JSON.stringify(x);
}

function column(c: KgtmColumn): string {
  const o: KgtmColumn = {};
  if (c.width !== undefined) o.width = c.width;
  if (c.type !== undefined) o.type = c.type;
  if (c.imageDir !== undefined) o.imageDir = c.imageDir;
  return inline(o);
}

function block(lines: string[], indent: string): string {
  return lines.length ? `[\n${lines.map((l) => `${indent}  ${l}`).join(',\n')}\n${indent}]` : '[]';
}

function sheet(s: KgtmSheet): string {
  return [
    '    {',
    `      "name": ${JSON.stringify(s.name)},`,
    `      "columns": ${block(s.columns.map(column), '      ')},`,
    `      "frozen": ${inline({ rows: s.frozen.rows, cols: s.frozen.cols })},`,
    `      "rows": ${block(s.rows.map(inline), '      ')}`,
    '    }',
  ].join('\n');
}

export function serializeKgtm(doc: KgtmDoc): string {
  const sheets = doc.sheets.length ? `[\n${doc.sheets.map(sheet).join(',\n')}\n  ]` : '[]';
  return `{\n  "format": "tablemanager-table",\n  "version": 1,\n  "sheets": ${sheets}\n}\n`;
}

export function isFormula(cell: KgtmCell): cell is string {
  return typeof cell === 'string' && cell.startsWith('=');
}

export function displayText(cell: KgtmCell): string {
  if (cell === null) return '';
  if (typeof cell === 'string') return cell.startsWith("'") ? cell.slice(1) : cell;
  if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
  if (typeof cell === 'number') return String(cell);
  return String(cell.v);
}

export function cellFromInput(text: string): KgtmCell {
  if (text === '') return null;
  if (text.startsWith('=')) return text;
  // 엑셀식: 앞의 ' 하나는 "나머지는 글자"라는 표시. 저장 표기는 '/= 시작 글자만 ' 하나를 더 붙인다.
  if (text.startsWith("'")) {
    const rest = text.slice(1);
    return rest.startsWith("'") || rest.startsWith('=') ? `'${rest}` : rest;
  }
  const upper = text.toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  const n = decimalNumber(text);
  return n === null ? text : n;
}

/**
 * 편집한 글자로 셀을 새로 만든다. 날짜·기간 서식 셀(`{v, fmt}`)에 숫자나 수식, 또는 그 서식으로 보이는 글자
 * (`formatTemporal` 형식, 예: `2023-03-15T12:00:00`)를 넣으면 서식을 유지하고(글자는 일련번호로),
 * 빈 값·그 밖의 글자·참거짓이면 일반 셀이 된다. 앞에 `'`를 붙인 글자는 언제나 글자다.
 */
export function editedCell(prev: KgtmCell, text: string): KgtmCell {
  const next = cellFromInput(text);
  if (prev !== null && typeof prev === 'object') {
    if (typeof next === 'number' || isFormula(next)) return { v: next, fmt: prev.fmt };
    if (typeof next === 'string' && !text.startsWith("'")) {
      const serial = parseTemporal(text, prev.fmt);
      if (serial !== null) return { v: serial, fmt: prev.fmt };
    }
  }
  return next;
}

const sameCell = (a: KgtmCell, b: KgtmCell): boolean =>
  a !== null && b !== null && typeof a === 'object' && typeof b === 'object' ? a.v === b.v && a.fmt === b.fmt : a === b;

/**
 * 편집을 시작할 때 보이는 글자. 그대로 확정하면(`editedCell`) 같은 셀이 되도록,
 * 숫자·참거짓·수식으로 읽힐 글자 셀(`001`, `TRUE`, 글자 `=abc`)에는 앞에 `'`를 붙인다.
 */
export function editText(cell: KgtmCell): string {
  const text = displayText(cell);
  return sameCell(editedCell(cell, text), cell) ? text : `'${text}`;
}
