import type { HyperFormula } from 'hyperformula';
import type { RawCell } from '../export/sheet';
import { createEngine, engineContent, toRawCell } from '../formula/engine';
import { serializeKgtm } from '../kgtm/format';
import type { KgtmCell, KgtmDoc, KgtmSheet } from '../kgtm/types';

interface Edit {
  sheet: number;
  row: number;
  col: number;
  before: KgtmCell[][];
  after: KgtmCell[][];
}

const cloneCell = (c: KgtmCell): KgtmCell => (c !== null && typeof c === 'object' ? { ...c } : c);

/**
 * 열린 표 하나(.kgtm)의 편집 모델.
 * 셀의 원래 값(KgtmCell)은 모델이 직접 들고 있고(수식줄·저장에 쓰인다),
 * 계산 엔진(HyperFormula)에는 engineContent로 바꾼 값만 보낸다. 엔진에서 수식 글자를 되읽지 않는다.
 * 행·열은 1부터. `sheet`는 `sheets[i].id`.
 */
export class TableModel {
  private readonly hf: HyperFormula;
  private readonly data: Map<number, KgtmSheet>;
  private readonly order: number[];
  private undoStack: Edit[] = [];
  private redoStack: Edit[] = [];
  private listeners = new Set<() => void>();
  private version = 0;
  private savedText: string;
  private savedVersion = 0;
  private dirtyCache: { version: number; value: boolean } | null = null;

  private constructor(doc: KgtmDoc) {
    this.hf = createEngine(doc);
    this.data = new Map();
    this.order = [];
    for (const s of doc.sheets) {
      const id = this.hf.getSheetId(s.name)!;
      this.data.set(id, {
        name: s.name,
        columns: s.columns.map((c) => ({ ...c })),
        frozen: { ...s.frozen },
        rows: s.rows.map((r) => r.map(cloneCell)),
      });
      this.order.push(id);
    }
    this.savedText = this.normalizedText();
  }

  static open(doc: KgtmDoc): TableModel {
    return new TableModel(doc);
  }

  get sheets(): readonly { id: number; name: string }[] {
    return this.order.map((id) => ({ id, name: this.data.get(id)!.name }));
  }

  /** 내용이 있는 마지막 행 번호(없으면 0). */
  rowCount(sheet: number): number {
    const rows = this.data.get(sheet)?.rows ?? [];
    for (let r = rows.length; r >= 1; r--) if (rows[r - 1].some((c) => c !== null)) return r;
    return 0;
  }

  /** 내용이 있는 마지막 열 번호(없으면 0). */
  colCount(sheet: number): number {
    let max = 0;
    for (const row of this.data.get(sheet)?.rows ?? []) {
      for (let c = row.length; c > max; c--) {
        if (row[c - 1] !== null) {
          max = c;
          break;
        }
      }
    }
    return max;
  }

  input(sheet: number, row: number, col: number): KgtmCell {
    return this.data.get(sheet)?.rows[row - 1]?.[col - 1] ?? null;
  }

  value(sheet: number, row: number, col: number): RawCell {
    const v = this.hf.getCellValue({ sheet, row: row - 1, col: col - 1 });
    return toRawCell(v, this.input(sheet, row, col));
  }

  setCell(sheet: number, row: number, col: number, cell: KgtmCell): void {
    this.setCells(sheet, row, col, [[cell]]);
  }

  /** 한 번의 되돌리기 단위로 직사각형 범위를 쓴다. */
  setCells(sheet: number, row: number, col: number, cells: KgtmCell[][]): void {
    if (cells.length === 0 || !this.data.has(sheet)) return;
    const before = cells.map((line, i) => line.map((_, j) => cloneCell(this.input(sheet, row + i, col + j))));
    const after = cells.map((line) => line.map(cloneCell));
    this.apply({ sheet, row, col, before, after }, 'after');
    this.undoStack.push({ sheet, row, col, before, after });
    this.redoStack = [];
    this.changed();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    const e = this.undoStack.pop();
    if (!e) return false;
    this.apply(e, 'before');
    this.redoStack.push(e);
    this.changed();
    return true;
  }

  redo(): boolean {
    const e = this.redoStack.pop();
    if (!e) return false;
    this.apply(e, 'after');
    this.undoStack.push(e);
    this.changed();
    return true;
  }

  /** 저장 시점과 내용이 다르면 true(되돌려서 같아지면 false). */
  get dirty(): boolean {
    if (this.version === this.savedVersion) return false;
    if (this.dirtyCache?.version !== this.version) {
      this.dirtyCache = { version: this.version, value: this.normalizedText() !== this.savedText };
    }
    return this.dirtyCache.value;
  }

  markSaved(): void {
    this.savedText = this.normalizedText();
    this.savedVersion = this.version;
    this.notify();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** 저장할 문서(복사본). 편집하지 않았으면 serializeKgtm 결과가 원본과 같다. */
  toDoc(): KgtmDoc {
    return {
      format: 'tablemanager-table',
      version: 1,
      sheets: this.order.map((id) => {
        const s = this.data.get(id)!;
        return {
          name: s.name,
          columns: s.columns.map((c) => ({ ...c })),
          frozen: { ...s.frozen },
          rows: s.rows.map((r) => r.map(cloneCell)),
        };
      }),
    };
  }

  private apply(e: Edit, side: 'before' | 'after'): void {
    const s = this.data.get(e.sheet)!;
    const cells = e[side];
    cells.forEach((line, i) => {
      const r = e.row - 1 + i;
      while (s.rows.length <= r) s.rows.push([]);
      const target = s.rows[r];
      line.forEach((cell, j) => {
        const c = e.col - 1 + j;
        while (target.length <= c) target.push(null);
        target[c] = cloneCell(cell);
      });
    });
    this.hf.setCellContents(
      { sheet: e.sheet, row: e.row - 1, col: e.col - 1 },
      cells.map((line) => line.map(engineContent)),
    );
  }

  // 끝의 빈 칸·빈 줄은 같은 내용으로 본다(범위를 넓혔다가 되돌린 경우).
  private normalizedText(): string {
    const doc = this.toDoc();
    for (const s of doc.sheets) {
      for (const r of s.rows) while (r.length > 0 && r[r.length - 1] === null) r.pop();
      while (s.rows.length > 0 && s.rows[s.rows.length - 1].length === 0) s.rows.pop();
    }
    return serializeKgtm(doc);
  }

  private changed(): void {
    this.version++;
    this.notify();
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
