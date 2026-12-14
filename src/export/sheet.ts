import type { TemporalKind } from './temporal';

// 1부터 시작하는 행·열로 접근하는 시트 데이터.
export type RawCell =
  | null
  | string
  | number
  | boolean
  | { kind: TemporalKind; serial: number }
  | { kind: 'error'; code: string };

export interface SheetData {
  name: string;
  rowCount: number;
  colCount: number;
  cell(row: number, col: number): RawCell;
}

// 0부터 시작하는 배열로 시트를 만든다(테스트·후속 단계용). 범위 밖 셀은 null.
export function gridSheet(name: string, rows: RawCell[][]): SheetData {
  return {
    name,
    rowCount: rows.length,
    colCount: rows.reduce((m, r) => Math.max(m, r.length), 0),
    cell(row, col) {
      return rows[row - 1]?.[col - 1] ?? null;
    },
  };
}
