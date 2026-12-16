import type { HyperFormula } from 'hyperformula';
import type { RawCell } from '../export/sheet';
import { createEngine, engineContent, engineFormula, toRawCell } from '../formula/engine';
import { editedCell, serializeKgtm } from '../kgtm/format';
import type { KgtmCell, KgtmColumn, KgtmDoc, KgtmSheet } from '../kgtm/types';

/** 되돌리기로 남기는 편집 수. 넘으면 가장 오래된 것부터 버린다. */
const UNDO_LIMIT = 200;
/** 새 시트의 틀 고정(새 테이블·가져오기와 같다). */
const DEFAULT_FROZEN = { rows: 4, cols: 0 };

/** 0 이상의 정수인가(NaN·무한·소수·음수는 아니다). */
const isCount = (n: number) => Number.isInteger(n) && n >= 0;

/** 셀 범위 편집(되돌리기 단위). */
interface CellEdit {
  kind: 'cells';
  sheet: number;
  row: number;
  col: number;
  before: KgtmCell[][];
  after: KgtmCell[][];
  /** 편집 전 모양(줄 수, 범위 안 줄마다 길이). 되돌릴 때 원래 끝의 빈 칸·빈 줄까지 그대로 돌린다. */
  shape: { rows: number; lens: (number | undefined)[] };
}

/** 구조 편집 전후 상태. `sheets`에는 바뀐 시트만 있다(null은 그 시점에 없는 시트). */
interface Snap {
  order: number[];
  sheets: Map<number, KgtmSheet | null>;
}

/** 행·열·시트·열 설정 편집(되돌리기 단위). */
interface SnapEdit {
  kind: 'snap';
  before: Snap;
  after: Snap;
  /** 셀 내용이 바뀐 시트(되돌릴 때 엔진에 다시 넣는다). */
  content: Set<number>;
}

type Edit = CellEdit | SnapEdit;

/** 셀 범위(1부터). 두 끝은 어느 쪽이 먼저여도 된다(그리드의 Selection과 같은 모양). */
export interface CellRange {
  row: number;
  col: number;
  row2: number;
  col2: number;
}

/** `copyRange`가 돌려주는 복사 기록. 붙일 때 `pasteInternal`에 그대로 넘긴다. */
export interface CopiedCells {
  readonly rows: number;
  readonly cols: number;
}

interface Copied extends CopiedCells {
  rows: number;
  cols: number;
  sheet: number;
  row: number;
  col: number;
  /** 복사할 때의 셀(붙이면 수식만 참조를 밀고 나머지는 그대로). */
  cells: KgtmCell[][];
  /** 복사할 때 엔진의 수식 글자(수식 셀만). 붙인 결과가 이와 같으면 원문을 그대로 쓴다. */
  hf: (string | undefined)[][];
  /** 잘라내기. 그 뒤 모델이 바뀌지 않았을 때만(version) 옮기고, 아니면 복사처럼 붙인다. */
  cut: boolean;
  version: number;
}

function bounds(r: CellRange) {
  return {
    r1: Math.min(r.row, r.row2),
    r2: Math.max(r.row, r.row2),
    c1: Math.min(r.col, r.col2),
    c2: Math.max(r.col, r.col2),
  };
}

// 붙일 칸 수: 고른 칸 수가 복사한 칸 수의 배수면 고른 만큼 되풀이하고, 아니면 복사한 만큼.
const tiled = (n: number, span: number) => (span > n && span % n === 0 ? span : n);

interface Tagged {
  cell: KgtmCell;
  /** 작업 전 엔진의 수식 글자(수식 셀만). */
  hf?: string;
}

const cloneCell = (c: KgtmCell): KgtmCell => (c !== null && typeof c === 'object' ? { ...c } : c);

const cloneSheet = (s: KgtmSheet): KgtmSheet => ({
  name: s.name,
  columns: s.columns.map((c) => ({ ...c })),
  frozen: { ...s.frozen },
  rows: s.rows.map((r) => r.map(cloneCell)),
});

/** 셀의 수식 글자(수식이 아니면 undefined). */
function formulaOf(cell: KgtmCell): string | undefined {
  if (typeof cell === 'string') return cell.startsWith('=') ? cell : undefined;
  if (cell !== null && typeof cell === 'object' && typeof cell.v === 'string') return cell.v;
  return undefined;
}

function withFormula(cell: KgtmCell, formula: string): KgtmCell {
  return cell !== null && typeof cell === 'object' ? { ...cell, v: formula } : formula;
}

// 끝의 빈 칸, 끝의 빈 줄을 없앤다.
function trimRows(rows: unknown[][], isBlank: (x: unknown) => boolean): void {
  for (const r of rows) while (r.length > 0 && isBlank(r[r.length - 1])) r.pop();
  while (rows.length > 0 && rows[rows.length - 1].length === 0) rows.pop();
}

const isNullCell = (x: unknown) => x === null;
const isBlankTagged = (x: unknown) => (x as Tagged).cell === null;

function trimColumns(columns: KgtmColumn[]): void {
  while (columns.length > 0 && Object.keys(columns[columns.length - 1]).length === 0) columns.pop();
}

const BOOL = /(?<![A-Za-z0-9_.!'$])(TRUE|FALSE)(?![A-Za-z0-9_.!'])/gi;
const BOOL_CALL = /(?<![A-Za-z0-9_.!'$])(TRUE|FALSE)\(\)/gi;
// 문자열, 따옴표 친 시트 참조, 따옴표 없는 시트 참조를 차례로 찾는다.
const TOKENS = /"(?:[^"]|"")*"|'((?:[^']|'')*)'!|(?<![\p{L}\p{N}_.$#'])([\p{L}\p{N}_.]+)!/gu;
// engineFormula가 따옴표를 붙이는 이름(글자·숫자·_·.만 있고 비ASCII가 섞인 이름).
const unquotable = (name: string) => /^[\p{L}\p{N}_.]+$/u.test(name) && /[^\x00-\x7F]/.test(name);

// 따옴표 문자열("...")·따옴표 친 시트 이름('...') 밖에서만 바꾼다.
function mapCode(formula: string, fn: (code: string) => string): string {
  return formula
    .split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/)
    .map((part, i) => (i % 2 === 1 ? part : fn(part)))
    .join('');
}

/**
 * 엔진이 참조를 고쳐 쓴 수식(hfText)을 사용자 표기로 되돌린다.
 * 원문(original)에서 맨 TRUE/FALSE였던 자리는 `()`를 떼고,
 * 원문에서 따옴표 없던 시트 참조는 엔진이 붙인 따옴표를 뗀다(따옴표가 꼭 필요한 이름은 그대로).
 * 결과가 엔진 기준으로 hfText와 같은 수식이 아니면 hfText를 그대로 쓴다.
 */
function userFormula(original: string, hfText: string, hf: HyperFormula): string {
  let out = hfText;

  const bare: boolean[] = [];
  mapCode(original, (code) => {
    for (const m of code.matchAll(BOOL)) bare.push(!/^\s*\(/.test(code.slice(m.index + m[0].length)));
    return code;
  });
  let calls = 0;
  mapCode(out, (code) => {
    calls += [...code.matchAll(BOOL_CALL)].length;
    return code;
  });
  if (calls === bare.length && bare.some(Boolean)) {
    let k = 0;
    out = mapCode(out, (code) => code.replace(BOOL_CALL, (all, name: string) => (bare[k++] ? name : all)));
  }

  const quoted: boolean[] = [];
  for (const m of original.matchAll(TOKENS)) if (m[1] !== undefined || m[2] !== undefined) quoted.push(m[1] !== undefined);
  const refs = [...out.matchAll(TOKENS)].filter((m) => m[1] !== undefined || m[2] !== undefined).length;
  if (refs === quoted.length && quoted.some((q) => !q)) {
    let k = 0;
    out = out.replace(TOKENS, (all, q: string | undefined, u: string | undefined) => {
      if (q === undefined && u === undefined) return all;
      const wasQuoted = quoted[k++];
      return q !== undefined && !wasQuoted && unquotable(q) ? `${q}!` : all;
    });
  }

  if (out === hfText) return out;
  try {
    return hf.normalizeFormula(engineFormula(out)) === hf.normalizeFormula(hfText) ? out : hfText;
  } catch {
    return hfText;
  }
}

const SHEET_NAME_CHARS = /[:\\/?*[\]']/;

/**
 * 열린 표 하나(.kgtm)의 편집 모델.
 * 셀의 원래 값(KgtmCell)은 모델이 직접 들고 있고(수식줄·저장에 쓰인다),
 * 계산 엔진(HyperFormula)에는 engineContent로 바꾼 값만 보낸다.
 * 행·열 삽입/삭제, 시트 이름 바꾸기처럼 참조를 고쳐야 하는 작업은 엔진이 고친 글자를 받아
 * 바뀐 수식만 사용자 표기로 되돌려 반영한다(바뀌지 않은 수식은 원문 그대로).
 * 행·열은 1부터. `sheet`는 `sheets[i].id`(모델이 매기는 번호, 시트를 지웠다 되살려도 같다).
 */
export class TableModel {
  private readonly hf: HyperFormula;
  private readonly data = new Map<number, KgtmSheet>();
  private readonly hfIds = new Map<number, number>();
  private order: number[] = [];
  private nextId = 0;
  private undoStack: Edit[] = [];
  private redoStack: Edit[] = [];
  private listeners = new Set<() => void>();
  private version = 0;
  private savedText: string;
  private savedVersion = 0;
  private dirtyCache: { version: number; value: boolean } | null = null;
  private sheetList: readonly { id: number; name: string }[] = [];
  private copied: Copied | null = null;

  private constructor(doc: KgtmDoc) {
    this.hf = createEngine(doc);
    for (const s of doc.sheets) {
      const id = this.nextId++;
      this.hfIds.set(id, this.hf.getSheetId(s.name)!);
      this.data.set(id, cloneSheet(s));
      this.order.push(id);
    }
    this.refreshSheets();
    this.savedText = this.normalizedText();
  }

  static open(doc: KgtmDoc): TableModel {
    return new TableModel(doc);
  }

  /** 시트 목록. 시트 추가·삭제·이름·순서가 바뀌기 전까지 같은 배열이다. */
  get sheets(): readonly { id: number; name: string }[] {
    return this.sheetList;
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
    if (row < 1 || col < 1) return null;
    return this.data.get(sheet)?.rows[row - 1]?.[col - 1] ?? null;
  }

  value(sheet: number, row: number, col: number): RawCell {
    const hfSheet = this.hfIds.get(sheet);
    if (hfSheet === undefined || row < 1 || col < 1) return null;
    const v = this.hf.getCellValue({ sheet: hfSheet, row: row - 1, col: col - 1 });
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
    const rows = this.data.get(sheet)!.rows;
    const shape = { rows: rows.length, lens: cells.map((_, i) => rows[row - 1 + i]?.length) };
    const e: CellEdit = { kind: 'cells', sheet, row, col, before, after, shape };
    this.applyCells(e, 'after');
    this.push(e);
  }

  // ---- 행·열 ----

  /** `at`행 위에 빈 행 `count`개를 넣는다. 참조는 엔진처럼 따라 밀린다. */
  insertRows(sheet: number, at: number, count: number): boolean {
    if (!this.validSpan(sheet, at, count)) return false;
    const h = this.hfIds.get(sheet)!;
    if (!this.hf.isItPossibleToAddRows(h, [at - 1, count])) return false;
    return this.structural(
      () => this.hf.addRows(h, [at - 1, count]),
      (draft) => {
        const rows = draft.get(sheet)!;
        if (rows.length > at - 1) rows.splice(at - 1, 0, ...Array.from({ length: count }, () => []));
      },
      [sheet],
    );
  }

  /** `at`행부터 `count`개 행을 지운다. 지운 칸을 가리키던 참조는 #REF!가 된다. */
  deleteRows(sheet: number, at: number, count: number): boolean {
    if (!this.validSpan(sheet, at, count)) return false;
    const h = this.hfIds.get(sheet)!;
    if (!this.hf.isItPossibleToRemoveRows(h, [at - 1, count])) return false;
    return this.structural(
      () => this.hf.removeRows(h, [at - 1, count]),
      (draft) => {
        draft.get(sheet)!.splice(at - 1, count);
      },
      [sheet],
    );
  }

  /** `at`열 왼쪽에 빈 열 `count`개를 넣는다(열 설정도 함께 밀린다). */
  insertCols(sheet: number, at: number, count: number): boolean {
    if (!this.validSpan(sheet, at, count)) return false;
    const h = this.hfIds.get(sheet)!;
    if (!this.hf.isItPossibleToAddColumns(h, [at - 1, count])) return false;
    return this.structural(
      () => this.hf.addColumns(h, [at - 1, count]),
      (draft, columns) => {
        for (const row of draft.get(sheet)!) {
          if (row.length > at - 1) row.splice(at - 1, 0, ...Array.from({ length: count }, () => ({ cell: null })));
        }
        const cols = columns.get(sheet)!;
        if (cols.length > at - 1) cols.splice(at - 1, 0, ...Array.from({ length: count }, () => ({})));
      },
      [sheet],
    );
  }

  /** `at`열부터 `count`개 열을 지운다(열 설정도 당겨진다). */
  deleteCols(sheet: number, at: number, count: number): boolean {
    if (!this.validSpan(sheet, at, count)) return false;
    const h = this.hfIds.get(sheet)!;
    if (!this.hf.isItPossibleToRemoveColumns(h, [at - 1, count])) return false;
    return this.structural(
      () => this.hf.removeColumns(h, [at - 1, count]),
      (draft, columns) => {
        for (const row of draft.get(sheet)!) row.splice(at - 1, count);
        columns.get(sheet)!.splice(at - 1, count);
      },
      [sheet],
    );
  }

  // ---- 시트 ----

  /** 맨 뒤에 시트를 더한다. 새 시트 번호, 또는 이름이 안 되면 오류 문구. 기본 이름은 `Sheet<n>`. */
  addSheet(name?: string): number | string {
    let n = name?.trim();
    if (n === undefined) {
      let i = this.order.length + 1;
      while (this.nameTaken(`Sheet${i}`)) i++;
      n = `Sheet${i}`;
    } else {
      const err = this.checkName(n);
      if (err) return err;
    }
    const id = this.nextId++;
    const sheetName = n;
    this.structural(
      () => {
        this.hf.addSheet(sheetName);
        this.hfIds.set(id, this.hf.getSheetId(sheetName)!);
      },
      () => {
        this.data.set(id, { name: sheetName, columns: [], frozen: { ...DEFAULT_FROZEN }, rows: [] });
        this.order = [...this.order, id];
      },
    );
    return id;
  }

  /** 시트를 지운다. 마지막 남은 시트는 지울 수 없다(false). */
  removeSheet(sheet: number): boolean {
    if (!this.data.has(sheet) || this.order.length <= 1) return false;
    const h = this.hfIds.get(sheet)!;
    return this.structural(
      () => {
        this.hf.removeSheet(h);
        this.hfIds.delete(sheet);
      },
      () => {
        this.data.delete(sheet);
        this.order = this.order.filter((id) => id !== sheet);
      },
    );
  }

  /** 시트 이름을 바꾼다(다른 시트의 참조도 따라 바뀐다). 성공하면 null, 안 되면 오류 문구. */
  renameSheet(sheet: number, name: string): string | null {
    const s = this.data.get(sheet);
    if (!s) return '시트를 찾을 수 없어요.';
    const n = name.trim();
    const err = this.checkName(n, sheet);
    if (err) return err;
    if (n === s.name) return null;
    const h = this.hfIds.get(sheet)!;
    this.structural(
      () => this.hf.renameSheet(h, n),
      () => {
        this.data.set(sheet, { ...s, name: n });
      },
    );
    return null;
  }

  /** 시트를 `toIndex`(0부터) 자리로 옮긴다. */
  moveSheet(sheet: number, toIndex: number): boolean {
    const from = this.order.indexOf(sheet);
    if (from < 0) return false;
    const to = Math.max(0, Math.min(this.order.length - 1, Math.trunc(toIndex)));
    if (to === from) return false;
    const order = this.order.filter((id) => id !== sheet);
    order.splice(to, 0, sheet);
    this.metaEdit(new Map(), order);
    return true;
  }

  // ---- 열 설정·틀 고정 ----

  /** 열 설정(너비·타입). 바뀔 때마다 새 배열이라 바뀌기 전까지 같은 배열이다. */
  columns(sheet: number): readonly KgtmColumn[] {
    return this.data.get(sheet)?.columns ?? [];
  }

  /** 열 하나의 설정을 바꾼다. 값이 undefined인 항목은 지운다. */
  setColumn(sheet: number, col: number, patch: Partial<KgtmColumn>): void {
    const s = this.data.get(sheet);
    if (!s || !isCount(col) || col < 1) return;
    if (patch.width !== undefined && !isCount(patch.width)) return;
    const columns = s.columns.map((c) => ({ ...c }));
    while (columns.length < col) columns.push({});
    const next: KgtmColumn = { ...columns[col - 1], ...patch };
    for (const k of Object.keys(next) as (keyof KgtmColumn)[]) if (next[k] === undefined) delete next[k];
    columns[col - 1] = next;
    trimColumns(columns);
    if (JSON.stringify(columns) === JSON.stringify(s.columns)) return;
    this.metaEdit(new Map([[sheet, { ...s, columns }]]));
  }

  frozen(sheet: number): Readonly<{ rows: number; cols: number }> {
    return this.data.get(sheet)?.frozen ?? { rows: 0, cols: 0 };
  }

  /** 위 `rows`행, 왼쪽 `cols`열을 고정한다(0이면 고정 없음). */
  setFrozen(sheet: number, rows: number, cols: number): void {
    const s = this.data.get(sheet);
    if (!s || !isCount(rows) || !isCount(cols)) return;
    const frozen = { rows, cols };
    if (frozen.rows === s.frozen.rows && frozen.cols === s.frozen.cols) return;
    this.metaEdit(new Map([[sheet, { ...s, frozen }]]));
  }

  // ---- 복사·붙여넣기 ----

  /**
   * 범위를 복사(cut이면 잘라내기)한다. 모델은 바뀌지 않는다.
   * 돌려준 기록은 가장 최근 복사일 때만 `pasteInternal`로 붙일 수 있다.
   */
  copyRange(sheet: number, range: CellRange, cut = false): CopiedCells {
    const { r1, r2, c1, c2 } = bounds(range);
    const copied: Copied = { rows: 0, cols: 0, sheet, row: r1, col: c1, cells: [], hf: [], cut, version: this.version };
    this.copied = copied;
    if (this.data.has(sheet) && r1 >= 1 && c1 >= 1) this.snapshot(copied, sheet, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    return copied;
  }

  /** 이 모델의 가장 최근 복사 기록인가(그렇다면 `pasteInternal`로 붙인다). */
  ownsCopy(clip: CopiedCells): boolean {
    return clip === this.copied && clip.rows > 0;
  }

  /**
   * 이 모델에서 복사한 것을 붙인다(되돌리기 하나). 붙인 범위, 또는 붙이지 않았으면 null
   * (다른 모델의 복사, 더 최근 복사가 있는 예전 복사, 옮길 수 없는 자리로의 잘라내기).
   * 엔진이 붙이기를 거부하면(시트 크기를 넘는 자리 등) 모델을 그대로 두고 예외를 던진다.
   * 복사: 수식은 엑셀처럼 상대 참조를 붙인 자리만큼 밀고($ 고정은 그대로), 밀 필요 없는 수식과 값은 셀 그대로.
   * 고른 범위가 복사한 크기의 배수면 되풀이해 채운다.
   * 잘라내기: 그 뒤 모델이 바뀌지 않았으면 같은 시트 안에서 옮긴다(옮긴 셀을 가리키던 참조도 따라간다, 다른 시트로는 null).
   * 옮긴 뒤에는 옮긴 자리를 복사한 것이 된다.
   */
  pasteInternal(clip: CopiedCells, sheet: number, target: CellRange): CellRange | null {
    const c = this.copied;
    if (clip !== c || c.rows === 0 || !this.data.has(sheet)) return null;
    const { r1, c1 } = bounds(target);
    if (c.cut && c.version === this.version && this.data.has(c.sheet)) return this.move(c, sheet, r1, c1);
    return this.pasteCopy(c, sheet, target);
  }

  /**
   * 밖에서 온 글자(탭 구분 텍스트를 나눈 것)를 칸마다 입력한 것처럼 붙인다(되돌리기 하나).
   * 날짜·기간 서식 칸은 `editedCell` 규칙을 따른다. 줄마다 칸 수가 달라 빈 자리는 건드리지 않는다.
   * 고른 범위가 붙일 크기의 배수면 되풀이해 채운다. 붙인 범위, 붙일 것이 없으면 null.
   */
  pasteValues(sheet: number, target: CellRange, texts: string[][]): CellRange | null {
    const h = texts.length;
    const w = texts.reduce((m, r) => Math.max(m, r.length), 0);
    if (h === 0 || w === 0 || !this.data.has(sheet)) return null;
    const { r1, r2, c1, c2 } = bounds(target);
    const rows = tiled(h, r2 - r1 + 1);
    const cols = tiled(w, c2 - c1 + 1);
    const out = Array.from({ length: rows }, (_, i) =>
      Array.from({ length: cols }, (_, j) => {
        const prev = this.input(sheet, r1 + i, c1 + j);
        const text = texts[i % h][j % w];
        return text === undefined ? prev : editedCell(prev, text);
      }),
    );
    this.setCells(sheet, r1, c1, out);
    return { row: r1, col: c1, row2: r1 + rows - 1, col2: c1 + cols - 1 };
  }

  // ---- 되돌리기 ----

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    const e = this.undoStack.pop();
    if (!e) return false;
    this.applyEdit(e, 'before');
    this.redoStack.push(e);
    this.changed();
    return true;
  }

  redo(): boolean {
    const e = this.redoStack.pop();
    if (!e) return false;
    this.applyEdit(e, 'after');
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

  /**
   * 저장할 문서(복사본). 편집하지 않았으면 serializeKgtm 결과가 원본과 같다.
   * 편집하면 끝의 빈 칸·빈 줄이 정리된다(되돌리면 원래 모양 그대로).
   */
  toDoc(): KgtmDoc {
    return {
      format: 'tablemanager-table',
      version: 1,
      sheets: this.order.map((id) => cloneSheet(this.data.get(id)!)),
    };
  }

  // ---- 내부 ----

  private push(e: Edit): void {
    this.undoStack.push(e);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.splice(0, this.undoStack.length - UNDO_LIMIT);
    this.redoStack = [];
    this.changed();
  }

  private applyEdit(e: Edit, side: 'before' | 'after'): void {
    if (e.kind === 'cells') this.applyCells(e, side);
    else this.restore(e[side], e.content);
  }

  // 엔진에 먼저 쓰고(실패하면 모델은 그대로) 모델을 바꾼다.
  // 쓰고 나면 끝의 빈 칸·빈 줄을 정리하고, 되돌릴 때는 편집 전 모양으로 맞춘다.
  private applyCells(e: CellEdit, side: 'before' | 'after'): void {
    const cells = e[side];
    this.hf.setCellContents(
      { sheet: this.hfIds.get(e.sheet)!, row: e.row - 1, col: e.col - 1 },
      cells.map((line) => line.map(engineContent)),
    );
    const s = this.data.get(e.sheet)!;
    cells.forEach((line, i) => {
      const r = e.row - 1 + i;
      while (s.rows.length <= r) s.rows.push([]);
      const target = s.rows[r];
      line.forEach((cell, j) => {
        const c = e.col - 1 + j;
        while (target.length <= c) target.push(null);
        target[c] = cloneCell(cell);
      });
      if (side === 'before') {
        const len = e.shape.lens[i] ?? 0;
        target.length = Math.min(target.length, len);
        while (target.length < len) target.push(null);
      } else while (target.length > 0 && target[target.length - 1] === null) target.pop();
    });
    if (side === 'before') {
      s.rows.length = Math.min(s.rows.length, e.shape.rows);
      while (s.rows.length < e.shape.rows) s.rows.push([]);
    } else {
      while (s.rows.length > 0 && s.rows[s.rows.length - 1].length === 0) s.rows.pop();
    }
  }

  /**
   * 엔진이 참조를 고치는 구조 작업 하나를 되돌리기 단위로 실행한다.
   * hfOp: 엔진 작업(시트 번호 대응도 여기서). modelOp: 모델 쪽 모양 바꾸기
   * (draft는 시트별 셀 격자, 셀마다 작업 전 엔진 수식 글자가 붙어 있다).
   * targets: 모양이 바뀌는 시트(끝의 빈 칸·빈 줄·빈 열 설정을 정리한다). 다른 시트는 모양을 그대로 둔다.
   */
  private structural(
    hfOp: () => void,
    modelOp: (draft: Map<number, Tagged[][]>, columns: Map<number, KgtmColumn[]>) => void,
    targets: readonly number[] = [],
  ): boolean {
    const before = new Map<number, KgtmSheet>();
    const draft = new Map<number, Tagged[][]>();
    const columns = new Map<number, KgtmColumn[]>();
    for (const [id, s] of this.data) {
      before.set(id, cloneSheet(s));
      const formulas = this.hf.getSheetFormulas(this.hfIds.get(id)!);
      draft.set(
        id,
        s.rows.map((row, r) => row.map((cell, c) => ({ cell, hf: formulaOf(cell) && formulas[r]?.[c] }))),
      );
      columns.set(id, s.columns.map((c) => ({ ...c })));
    }
    const beforeOrder = this.order;

    hfOp();
    modelOp(draft, columns);

    for (const [id, s] of this.data) {
      const grid = draft.get(id);
      if (!grid) continue; // 새로 더한 시트
      if (targets.includes(id)) trimRows(grid, isBlankTagged);
      const formulas = this.hf.getSheetFormulas(this.hfIds.get(id)!);
      const rows = grid.map((line, r) =>
        line.map(({ cell, hf }, c) => {
          const text = formulaOf(cell);
          const now = formulas[r]?.[c];
          if (text === undefined || now === undefined || now === hf) return cloneCell(cell);
          return withFormula(cell, userFormula(text, now, this.hf));
        }),
      );
      const cols = columns.get(id)!;
      if (targets.includes(id)) trimColumns(cols);
      this.data.set(id, { name: s.name, columns: cols, frozen: s.frozen, rows });
    }

    const b: Snap = { order: beforeOrder, sheets: new Map() };
    const a: Snap = { order: this.order, sheets: new Map() };
    const content = new Set<number>();
    for (const id of new Set([...before.keys(), ...this.data.keys()])) {
      const x = before.get(id) ?? null;
      const y = this.data.get(id) ?? null;
      if (JSON.stringify(x) === JSON.stringify(y)) continue;
      b.sheets.set(id, x);
      a.sheets.set(id, y && cloneSheet(y));
      if (JSON.stringify(x?.rows) !== JSON.stringify(y?.rows)) content.add(id);
    }
    this.push({ kind: 'snap', before: b, after: a, content });
    return true;
  }

  // 복사 기록에 지금 셀과 엔진 수식 글자를 담고, 엔진 클립보드에도 복사해 둔다.
  private snapshot(c: Copied, sheet: number, row: number, col: number, rows: number, cols: number): void {
    const h = this.hfIds.get(sheet)!;
    const grid = <T>(fn: (r: number, col: number) => T): T[][] =>
      Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => fn(row + i, col + j)));
    c.rows = rows;
    c.cols = cols;
    c.sheet = sheet;
    c.row = row;
    c.col = col;
    c.cells = grid((r, cc) => cloneCell(this.input(sheet, r, cc)));
    c.hf = grid((r, cc) =>
      formulaOf(this.input(sheet, r, cc)) === undefined
        ? undefined
        : this.hf.getCellFormula({ sheet: h, row: r - 1, col: cc - 1 }),
    );
    this.hf.copy({
      start: { sheet: h, row: row - 1, col: col - 1 },
      end: { sheet: h, row: row - 2 + rows, col: col - 2 + cols },
    });
  }

  // 엔진 클립보드(복사할 때 내용)를 붙여 참조가 밀린 수식 글자를 받고, 사용자 표기로 되돌려 셀에 쓴다.
  private pasteCopy(c: Copied, sheet: number, target: CellRange): CellRange {
    const { r1, r2, c1, c2 } = bounds(target);
    const rows = tiled(c.rows, r2 - r1 + 1);
    const cols = tiled(c.cols, c2 - c1 + 1);
    const h = this.hfIds.get(sheet)!;
    const out: KgtmCell[][] = Array.from({ length: rows }, () => Array<KgtmCell>(cols).fill(null));
    try {
      for (let ti = 0; ti < rows; ti += c.rows) {
        for (let tj = 0; tj < cols; tj += c.cols) {
          this.hf.paste({ sheet: h, row: r1 - 1 + ti, col: c1 - 1 + tj });
          c.cells.forEach((line, i) =>
            line.forEach((src, j) => {
              const text = formulaOf(src);
              const now =
                text === undefined
                  ? undefined
                  : this.hf.getCellFormula({ sheet: h, row: r1 - 1 + ti + i, col: c1 - 1 + tj + j });
              out[ti + i][tj + j] =
                text === undefined || now === undefined || now === c.hf[i][j]
                  ? cloneCell(src)
                  : withFormula(src, userFormula(text, now, this.hf));
            }),
          );
        }
      }
    } catch (err) {
      // 엔진에 붙인 것을 모델 내용으로 되돌린다.
      this.hf.setCellContents(
        { sheet: h, row: r1 - 1, col: c1 - 1 },
        out.map((line, i) => line.map((_, j) => engineContent(this.input(sheet, r1 + i, c1 + j)))),
      );
      throw err;
    }
    this.setCells(sheet, r1, c1, out);
    return { row: r1, col: c1, row2: r1 + rows - 1, col2: c1 + cols - 1 };
  }

  // 잘라낸 범위를 (sheet, row, col)로 옮긴다. 참조 고치기는 엔진의 moveCells에 맡긴다.
  // 다른 시트로는 옮기지 않는다(null): HyperFormula 3.5의 moveCells는 시트를 넘을 때 시트 이름 없는 참조를
  // 잘못 고친다(옮긴 셀의 =B1이 새 시트의 B1을, 옮긴 셀을 가리키던 =A1이 원래 시트의 새 주소를 가리킨다).
  private move(c: Copied, sheet: number, row: number, col: number): CellRange | null {
    if (sheet !== c.sheet) return null;
    const range = { row, col, row2: row + c.rows - 1, col2: col + c.cols - 1 };
    if (row !== c.row || col !== c.col) {
      const from = this.hfIds.get(c.sheet)!;
      const source = {
        start: { sheet: from, row: c.row - 1, col: c.col - 1 },
        end: { sheet: from, row: c.row - 2 + c.rows, col: c.col - 2 + c.cols },
      };
      const dest = { sheet: this.hfIds.get(sheet)!, row: row - 1, col: col - 1 };
      if (!this.hf.isItPossibleToMoveCells(source, dest)) return null;
      this.structural(
        () => this.hf.moveCells(source, dest),
        (draft) => {
          const src = draft.get(c.sheet)!;
          const dst = draft.get(sheet)!;
          const block = Array.from({ length: c.rows }, (_, i) =>
            Array.from({ length: c.cols }, (_, j) => src[c.row - 1 + i]?.[c.col - 1 + j] ?? { cell: null }),
          );
          for (let i = 0; i < c.rows; i++) {
            const line = src[c.row - 1 + i];
            if (!line) continue;
            for (let j = 0; j < c.cols; j++) if (c.col - 1 + j < line.length) line[c.col - 1 + j] = { cell: null };
          }
          block.forEach((cells, i) => {
            const r = row - 1 + i;
            while (dst.length <= r) dst.push([]);
            const line = dst[r];
            cells.forEach((t, j) => {
              while (line.length <= col - 1 + j) line.push({ cell: null });
              line[col - 1 + j] = t;
            });
          });
        },
        [c.sheet, sheet],
      );
    }
    c.cut = false;
    this.snapshot(c, sheet, row, col, c.rows, c.cols);
    return range;
  }

  // 엔진과 상관없는 변경(열 설정·틀 고정·시트 순서).
  private metaEdit(changes: Map<number, KgtmSheet>, order: number[] = this.order): void {
    const b: Snap = { order: this.order, sheets: new Map() };
    const a: Snap = { order, sheets: new Map() };
    for (const [id, s] of changes) {
      b.sheets.set(id, cloneSheet(this.data.get(id)!));
      a.sheets.set(id, cloneSheet(s));
      this.data.set(id, s);
    }
    this.order = order;
    this.push({ kind: 'snap', before: b, after: a, content: new Set() });
  }

  // 구조 편집 전·후 상태로 모델과 엔진을 맞춘다.
  private restore(snap: Snap, content: Set<number>): void {
    for (const [id, s] of snap.sheets) {
      if (s !== null || !this.data.has(id)) continue;
      this.hf.removeSheet(this.hfIds.get(id)!);
      this.hfIds.delete(id);
      this.data.delete(id);
    }
    for (const [id, s] of snap.sheets) {
      if (s === null) continue;
      const cur = this.data.get(id);
      if (!cur) {
        this.hf.addSheet(s.name);
        this.hfIds.set(id, this.hf.getSheetId(s.name)!);
      } else if (cur.name !== s.name) {
        this.hf.renameSheet(this.hfIds.get(id)!, s.name);
      }
      this.data.set(id, cloneSheet(s));
    }
    this.hf.batch(() => {
      for (const id of content) {
        const s = this.data.get(id);
        if (s) this.hf.setSheetContent(this.hfIds.get(id)!, s.rows.map((r) => r.map(engineContent)));
      }
    });
    this.order = [...snap.order];
  }

  private validSpan(sheet: number, at: number, count: number): boolean {
    return this.data.has(sheet) && Number.isInteger(at) && Number.isInteger(count) && at >= 1 && count >= 1;
  }

  private nameTaken(name: string, except?: number): boolean {
    const key = name.toLowerCase();
    for (const [id, s] of this.data) if (id !== except && s.name.toLowerCase() === key) return true;
    return false;
  }

  private checkName(name: string, except?: number): string | null {
    if (name === '') return '시트 이름을 입력해 주세요.';
    if (SHEET_NAME_CHARS.test(name)) return "시트 이름에는 : \\ / ? * [ ] ' 를 쓸 수 없어요.";
    if (this.nameTaken(name, except)) return '같은 이름의 시트가 이미 있어요.';
    return null;
  }

  // 끝의 빈 칸·빈 줄은 같은 내용으로 본다(범위를 넓혔다가 되돌린 경우).
  private normalizedText(): string {
    const doc = this.toDoc();
    for (const s of doc.sheets) trimRows(s.rows, isNullCell);
    return serializeKgtm(doc);
  }

  private refreshSheets(): void {
    const next = this.order.map((id) => ({ id, name: this.data.get(id)!.name }));
    const same =
      next.length === this.sheetList.length &&
      next.every((x, i) => x.id === this.sheetList[i].id && x.name === this.sheetList[i].name);
    if (!same) this.sheetList = next;
  }

  private changed(): void {
    this.version++;
    this.refreshSheets();
    this.notify();
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
