import * as XLSX from 'xlsx';
import type { SheetData } from '../export/sheet';
import { temporalKind } from '../export/temporal';
import type { KgtmCell, KgtmColumn, KgtmDoc, KgtmSheet } from '../kgtm/types';
import { openWorkbook, toSheetData, worksheetNames } from './readXlsx';

const DEFAULT_FROZEN = { rows: 4, cols: 0 };

// 엑셀 파일에 붙는 `_xlfn.`·`_xlws.` 접두사를 지운다(따옴표 문자열 안은 그대로 둔다).
function cleanFormula(f: string): string {
  return f
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/_xl(?:fn|ws)\./g, '')))
    .join('');
}

function escapeText(s: string): string {
  return s.startsWith('=') || s.startsWith("'") ? `'${s}` : s;
}

function convertCell(c: XLSX.CellObject | undefined): KgtmCell {
  if (!c) return null;
  const kind = c.t === 'n' ? temporalKind(typeof c.z === 'string' ? c.z : undefined) : null;
  if (typeof c.f === 'string' && c.f !== '') {
    const f = `=${cleanFormula(c.f)}`;
    return kind ? { v: f, fmt: kind } : f;
  }
  switch (c.t) {
    case 's':
      return escapeText(typeof c.v === 'string' ? c.v : String(c.v ?? ''));
    case 'b':
      return Boolean(c.v);
    case 'e':
      return `=${String(c.w ?? '#VALUE!')}`;
    case 'n': {
      const v = c.v as number;
      return kind ? { v, fmt: kind } : v;
    }
    default:
      return null;
  }
}

function frozenOf(ws: XLSX.WorkSheet): KgtmSheet['frozen'] {
  const pane = (ws as { '!freeze'?: unknown; '!panes'?: unknown })['!freeze'] ?? (ws as { '!panes'?: unknown })['!panes'];
  const p = (Array.isArray(pane) ? pane[0] : pane) as { xSplit?: number; ySplit?: number } | undefined;
  if (!p || typeof p !== 'object') return { ...DEFAULT_FROZEN };
  return { rows: Number(p.ySplit) || 0, cols: Number(p.xSplit) || 0 };
}

function columnsOf(ws: XLSX.WorkSheet): KgtmColumn[] {
  const cols = ws['!cols'] ?? [];
  // SheetJS는 <cols>가 정의한 열만 채우므로(구멍) 빈칸 없는 배열로 만든다.
  const out: KgtmColumn[] = Array.from({ length: cols.length }, (_, i) =>
    typeof cols[i]?.wpx === 'number' ? { width: cols[i].wpx } : {},
  );
  while (out.length && out[out.length - 1].width === undefined) out.pop();
  return out;
}

function convertSheet(name: string, ws: XLSX.WorkSheet): KgtmSheet {
  const ref = ws['!ref'];
  const range = ref ? XLSX.utils.decode_range(ref) : null;
  const rows: KgtmCell[][] = [];
  if (range) {
    for (let r = 0; r <= range.e.r; r++) {
      const row: KgtmCell[] = [];
      for (let c = 0; c <= range.e.c; c++) row.push(convertCell(ws[XLSX.utils.encode_cell({ r, c })]));
      rows.push(row);
    }
    // 병합 셀은 왼쪽 위만 남긴다.
    for (const m of ws['!merges'] ?? []) {
      for (let r = m.s.r; r <= m.e.r; r++) {
        for (let c = m.s.c; c <= m.e.c; c++) {
          if ((r !== m.s.r || c !== m.s.c) && rows[r]?.[c] !== undefined) rows[r][c] = null;
        }
      }
    }
    for (const row of rows) while (row.length && row[row.length - 1] === null) row.pop();
    // !ref가 데이터보다 넓으면 끝에 빈 줄이 남는다. 편집하면 모델이 지우므로 처음부터 지운다(한 칸 편집이 한 줄만 바꾸게).
    while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
  }
  return { name, columns: columnsOf(ws), frozen: frozenOf(ws), rows };
}

export function importXlsx(data: ArrayBuffer): { doc: KgtmDoc; cached: SheetData[] } {
  const wb = openWorkbook(data, true);
  const names = worksheetNames(wb);
  return {
    doc: {
      format: 'tablemanager-table',
      version: 1,
      sheets: names.map((n) => convertSheet(n, wb.Sheets[n])),
    },
    cached: names.map((n) => toSheetData(n, wb.Sheets[n])),
  };
}
