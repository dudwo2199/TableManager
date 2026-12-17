import { memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ClipboardEvent, CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { clipboardText, fromTsv, toTsv, valueText } from '../../editor/clipboard';
import type { CopiedCells, TableModel } from '../../editor/model';
import { colLetter, isFlagged } from '../../export/convert';
import { cellFromInput, displayText, editText, editedCell } from '../../kgtm/format';
import type { KgtmCell } from '../../kgtm/types';
import type { LibrarySource } from '../../assets/source';
import ColumnDialog from './ColumnDialog';
import ContextMenu, { type MenuItem } from './ContextMenu';
import FindBar from './FindBar';
import ImageCell from './ImageCell';
import ImagePicker from './ImagePicker';
import './grid.css';

/** 고른 범위(1부터). (row, col)이 활성 셀, (row2, col2)가 반대쪽 끝. */
export interface Selection {
  row: number;
  col: number;
  row2: number;
  col2: number;
}

export const ROW_H = 30;
export const HEAD_H = 26;
export const ROW_HEAD_W = 52;
export const DEFAULT_COL_W = 100;
const MIN_COL_W = 30;
const OVERSCAN_ROWS = 5;
const OVERSCAN_COLS = 2;
const EXTRA_ROWS = 50;
const EXTRA_COLS = 5;
const BAND_ROWS = 4;
const BAND_TITLES = ['출력 여부', '예약', '설명', '필드명'];
const FALLBACK_VIEWPORT = { width: 1200, height: 800 };

/** 모델이 바뀔 때마다 다시 그린다. 바뀐 횟수를 돌려준다. */
export function useModelRevision(model: TableModel): number {
  const [rev, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => model.subscribe(bump), [model]);
  return rev;
}

export { valueText };

export function isFormulaCell(cell: KgtmCell): boolean {
  if (typeof cell === 'string') return cell.startsWith('=');
  return cell !== null && typeof cell === 'object' && typeof cell.v === 'string';
}

/** 편집한 글자를 셀에 쓴다. 편집 시작 글자(`editText`)와 같으면 아무것도 하지 않는다(false). */
export function commitText(model: TableModel, sheet: number, row: number, col: number, text: string): boolean {
  const prev = model.input(sheet, row, col);
  if (text === editText(prev)) return false;
  model.setCell(sheet, row, col, editedCell(prev, text));
  return true;
}

type Cell = { row: number; col: number };

/** 찾기: 보이는 값이나 수식 글자에 query가 든 셀(대소문자 무시, 행 순서). 빈 query는 없음. */
export function findCells(model: TableModel, sheet: number, query: string): Cell[] {
  const q = query.toLowerCase();
  const found: Cell[] = [];
  if (q === '') return found;
  const rows = model.rowCount(sheet);
  const cols = model.colCount(sheet);
  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= cols; c++) {
      const input = model.input(sheet, r, c);
      if (input === null) continue;
      const hit =
        valueText(model.value(sheet, r, c)).toLowerCase().includes(q) ||
        (isFormulaCell(input) && displayText(input).toLowerCase().includes(q));
      if (hit) found.push({ row: r, col: c });
    }
  }
  return found;
}

// 클립보드 글자가 복사할 때 넣은 글자와 같은가(앱마다 줄 끝·끝 줄바꿈이 달라질 수 있어 칸으로 비교).
const sameTsv = (a: string, b: string) => JSON.stringify(fromTsv(a)) === JSON.stringify(fromTsv(b));

interface Editing {
  sheet: number;
  row: number;
  col: number;
  /** enter: 글자를 쳐서 시작(화살표가 확정·이동). edit: F2·더블클릭(화살표는 글자 안에서 움직인다). */
  mode: 'enter' | 'edit';
  original: string;
  draft: string;
}

export interface GridProps {
  model: TableModel;
  sheet: number;
  selection: Selection;
  onSelect: (sel: Selection) => void;
  /**
   * 그리드 안의 편집 확정과 Delete로 셀 내용을 바꾼 뒤에만, 바뀐 범위로 불린다.
   * 되돌리기·다시 실행·수식줄 편집 등 모든 변경을 알아야 하면 `model.subscribe`를 쓴다.
   */
  onEdit?: (range: Selection) => void;
  /** 붙여넣기·잘라내기가 거절됐을 때 사용자에게 보일 짧은 문구(상태줄에 띄운다). */
  onNotice?: (text: string) => void;
  /** 보이는 영역 크기(px). 없으면 스크롤 영역을 잰다(테스트·고정 크기용). */
  viewport?: { width: number; height: number };
  /** 값이 바뀔 때마다 찾기 창을 연다(메뉴의 [찾기]). */
  findRequest?: number;
  /** 입력 중인(확정 전) 글자가 원래 값과 다른지가 바뀔 때 불린다(창 닫기 전 확인용). */
  onDraft?: (pending: boolean) => void;
  /** 이미지 열 셀이 이미지를 찾아볼 색인 공급. 없으면(null) 이름만 보인다. */
  images?: LibrarySource | null;
  /** 이미지 고르기 창의 [Unity 에셋 폴더 고르기]. */
  onPickAssets?: () => void;
  /** 저장된 에셋 폴더의 권한을 다시 받아야 하면 true. */
  assetsNeedPermission?: boolean;
  /** 이미지 고르기 창의 [권한 다시 허락]. */
  onRegrantAssets?: () => void;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

interface RowContext {
  model: TableModel;
  sheet: number;
  cols: number[];
  flagged: Map<number, boolean>;
  frozenRows: number;
  frozenCols: number;
  contentCols: number;
  lefts: number[];
  leftGap: boolean;
  rightGap: boolean;
  /** 보이는 열 가운데 이미지 열 → 이미지 폴더. */
  imageCols: Map<number, string | undefined>;
  images: LibrarySource | null;
}

interface RowProps {
  r: number;
  ctx: RowContext;
  /** 이 행에서 고른 열 범위(없으면 selFrom > selTo). */
  selFrom: number;
  selTo: number;
  /** 이 행의 활성 셀 열(없으면 0). */
  activeCol: number;
}

const rowClass = (r: number) => {
  const cls: string[] = [];
  if (r <= BAND_ROWS) cls.push('band');
  if (r === 3) cls.push('desc');
  if (r === BAND_ROWS) cls.push('band4');
  return cls.join(' ') || undefined;
};

/** 한 행. 스크롤할 때 계속 보이는 행은 다시 그리지 않는다. */
const GridRow = memo(function GridRow({ r, ctx, selFrom, selTo, activeCol }: RowProps) {
  const { model, sheet, cols, flagged, frozenRows, frozenCols, contentCols, lefts } = ctx;
  const fr = r <= frozenRows;
  const top = HEAD_H + (r - 1) * ROW_H;

  const renderCell = (c: number): ReactNode => {
    const input = model.input(sheet, r, c);
    const v = model.value(sheet, r, c);
    const out = flagged.get(c)!;
    const fc = c <= frozenCols;
    const selected = c >= selFrom && c <= selTo;
    const error = v !== null && typeof v === 'object' && v.kind === 'error';
    // 이미지 열의 데이터 행에서 계산값이 빈 글자가 아니면 이미지로 그린다. 글자가 아닌 값은 지금처럼 글자로.
    const image = r > BAND_ROWS && typeof v === 'string' && v.trim() !== '' && ctx.imageCols.has(c);
    let text = valueText(v);
    const cls: string[] = [];
    if (r === 1) {
      if (out) {
        text = '● 출력';
        cls.push('lit');
      } else if (c <= contentCols) text = '○ 안 함';
    }
    if (!out) cls.push('dim');
    if (isFormulaCell(input)) cls.push('fx');
    if (r !== 1 && (typeof v === 'number' || (v !== null && typeof v === 'object' && v.kind !== 'error'))) cls.push('num');
    if (error) cls.push('err');
    if (fr) cls.push('fr');
    if (fc) cls.push('fc');
    if (selected) cls.push('sel');
    if (c === activeCol) cls.push('active');
    const style: CSSProperties = {};
    if (fr) style.top = top;
    if (fc) style.left = ROW_HEAD_W + lefts[c - 1];
    return (
      <td
        key={c}
        data-row={r}
        data-col={c}
        data-addr={`${colLetter(c)}${r}`}
        className={cls.join(' ')}
        style={style}
        aria-invalid={error ? 'true' : undefined}
        aria-selected={selected ? 'true' : undefined}
      >
        {image ? (
          <ImageCell source={ctx.images} value={v as string} imageDir={ctx.imageCols.get(c)} />
        ) : (
          text
        )}
      </td>
    );
  };

  const headCls = ['rh'];
  if (fr) headCls.push('fr');
  if (selFrom <= selTo) headCls.push('on');
  return (
    <tr className={rowClass(r)}>
      <th
        scope="row"
        data-row={r}
        className={headCls.join(' ')}
        style={fr ? { top } : undefined}
        title={r <= BAND_ROWS ? BAND_TITLES[r - 1] : undefined}
      >
        {r}
      </th>
      {cols.slice(0, frozenCols).map(renderCell)}
      {ctx.leftGap && <td className="gap" aria-hidden="true" />}
      {cols.slice(frozenCols).map(renderCell)}
      {ctx.rightGap && <td className="gap" aria-hidden="true" />}
    </tr>
  );
});

export default function Grid({
  model,
  sheet,
  selection,
  onSelect,
  onEdit,
  onNotice,
  viewport,
  findRequest,
  onDraft,
  images = null,
  onPickAssets,
  assetsNeedPermission = false,
  onRegrantAssets,
}: GridProps) {
  const rev = useModelRevision(model);
  const scrollRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [measured, setMeasured] = useState({ width: 0, height: 0 });
  const [editing, setEditingState] = useState<Editing | null>(null);
  // 같은 이벤트 안에서(조합 끝내기 → 확정) 최신 값을 읽으려고 ref에도 둔다.
  const editingRef = useRef<Editing | null>(null);
  const setEditing = (e: Editing | null) => {
    editingRef.current = e;
    setEditingState(e);
  };
  const composing = useRef(false);
  const dragging = useRef(false);
  const reveal = useRef<'active' | 'end' | null>(null);
  // 그리드가 마지막으로 알린(또는 받은) 선택. 다른 선택이 들어오면 밖에서 옮긴 것이라 활성 셀이 보이게 한다.
  const known = useRef(selection);
  // 마지막으로 복사한 것(클립보드에 넣은 글자와 모델의 복사 기록). 붙일 글자가 같으면 툴 안에서 복사한 것으로 본다.
  const copied = useRef<{ text: string; clip: CopiedCells; cut: boolean; sheet: number } | null>(null);
  // 행 번호·열 머리 오른쪽 클릭 메뉴, 열 설정 창, 열 머리 경계를 끄는 중인 너비.
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [colDialog, setColDialog] = useState<number | null>(null);
  // 이미지 고르기 창을 연 셀(null이면 닫힘).
  const [picker, setPicker] = useState<{ sheet: number; row: number; col: number } | null>(null);
  const [dragW, setDragW] = useState<{ col: number; width: number } | null>(null);
  // 찾기 창(null이면 닫힘)과 찾는 글자.
  const [findQuery, setFindQuery] = useState<string | null>(null);
  const findRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (viewport) return;
    const el = scrollRef.current!;
    const read = () =>
      setMeasured((m) =>
        m.width === el.clientWidth && m.height === el.clientHeight ? m : { width: el.clientWidth, height: el.clientHeight },
      );
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewport]);
  const vp = viewport ?? (measured.width > 0 && measured.height > 0 ? measured : FALLBACK_VIEWPORT);

  // 확정 전 글자가 원래 값과 다른지 알린다. 그리드가 사라지면 없는 것으로 알린다.
  const draftPending = editing !== null && editing.draft !== editing.original;
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  useEffect(() => {
    onDraftRef.current?.(draftPending);
  }, [draftPending]);
  useEffect(() => () => onDraftRef.current?.(false), []);

  useEffect(() => {
    const up = () => {
      dragging.current = false;
    };
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);

  // ---- 크기·위치 ----
  // rev: 모델 내용이 바뀌면 다시 센다.
  const { totalRows, totalCols, contentCols, widths, lefts, frozenRows, frozenCols } = useMemo(() => {
    void rev;
    const frozen = model.frozen(sheet);
    const contentCols = model.colCount(sheet);
    const totalRows = Math.max(model.rowCount(sheet) + EXTRA_ROWS, frozen.rows, BAND_ROWS);
    const totalCols = Math.max(contentCols + EXTRA_COLS, frozen.cols);
    const columns = model.columns(sheet);
    const widths = Array.from({ length: totalCols }, (_, i) =>
      dragW?.col === i + 1 ? dragW.width : (columns[i]?.width ?? DEFAULT_COL_W),
    );
    const lefts = [0];
    for (const w of widths) lefts.push(lefts[lefts.length - 1] + w);
    return { totalRows, totalCols, contentCols, widths, lefts, frozenRows: frozen.rows, frozenCols: frozen.cols };
  }, [model, sheet, rev, dragW]);

  const rowStart = Math.max(frozenRows + 1, frozenRows + 1 + Math.floor(scroll.top / ROW_H) - OVERSCAN_ROWS);
  const rowEnd = Math.min(totalRows, Math.ceil((scroll.top + vp.height - HEAD_H) / ROW_H) + OVERSCAN_ROWS);

  let colStart = frozenCols + 1;
  const viewL = scroll.left + lefts[frozenCols];
  const viewR = scroll.left + vp.width - ROW_HEAD_W;
  while (colStart < totalCols && lefts[colStart] <= viewL) colStart++;
  let colEnd = colStart;
  while (colEnd < totalCols && lefts[colEnd] < viewR) colEnd++;
  colStart = Math.max(frozenCols + 1, colStart - OVERSCAN_COLS);
  colEnd = Math.min(totalCols, colEnd + OVERSCAN_COLS);

  const leftGap = colStart <= colEnd ? lefts[colStart - 1] - lefts[frozenCols] : 0;
  const rightGap = colStart <= colEnd ? lefts[totalCols] - lefts[colEnd] : 0;
  // 행 컴포넌트가 다시 그릴지 얕게 비교하므로, 보이는 열·모델 내용이 같으면 같은 객체를 쓴다.
  const ctx = useMemo<RowContext>(() => {
    void rev;
    const cols: number[] = [];
    for (let c = 1; c <= frozenCols; c++) cols.push(c);
    for (let c = colStart; c <= colEnd; c++) cols.push(c);
    const flagged = new Map<number, boolean>();
    for (const c of cols) flagged.set(c, isFlagged(model.value(sheet, 1, c)));
    const columns = model.columns(sheet);
    const imageCols = new Map<number, string | undefined>();
    for (const c of cols) if (columns[c - 1]?.type === 'image') imageCols.set(c, columns[c - 1].imageDir);
    return {
      model,
      sheet,
      cols,
      flagged,
      frozenRows,
      frozenCols,
      contentCols,
      lefts,
      leftGap: leftGap > 0,
      rightGap: rightGap > 0,
      imageCols,
      images,
    };
  }, [model, sheet, rev, colStart, colEnd, frozenRows, frozenCols, contentCols, lefts, leftGap, rightGap, images]);
  const { cols, flagged } = ctx;

  const rows: number[] = [];
  for (let r = 1; r <= frozenRows; r++) rows.push(r);
  for (let r = rowStart; r <= rowEnd; r++) rows.push(r);
  const topGap = (rowStart - frozenRows - 1) * ROW_H;
  const bottomGap = Math.max(0, totalRows - rowEnd) * ROW_H;
  const colSpan = 1 + cols.length + (leftGap > 0 ? 1 : 0) + (rightGap > 0 ? 1 : 0);

  const rMin = Math.min(selection.row, selection.row2);
  const rMax = Math.max(selection.row, selection.row2);
  const cMin = Math.min(selection.col, selection.col2);
  const cMax = Math.max(selection.col, selection.col2);

  // 키보드로 옮긴 셀이 보이게 스크롤한다.
  // 밖에서 바꾼 선택(상태줄의 오류로 가기 등)도 보이게 한다.
  useLayoutEffect(() => {
    let which = reveal.current;
    reveal.current = null;
    if (which === null && selection !== known.current) which = 'active';
    known.current = selection;
    const el = scrollRef.current;
    if (!which || !el) return;
    const r = which === 'active' ? selection.row : selection.row2;
    const c = which === 'active' ? selection.col : selection.col2;
    let top = el.scrollTop;
    let left = el.scrollLeft;
    if (r > frozenRows) {
      const y = (r - 1) * ROW_H;
      const minY = top + frozenRows * ROW_H;
      const maxY = top + vp.height - HEAD_H - ROW_H;
      if (y < minY) top = y - frozenRows * ROW_H;
      else if (y > maxY) top = y - (vp.height - HEAD_H - ROW_H);
    }
    if (c > frozenCols && c <= totalCols) {
      const x = lefts[c - 1];
      const minX = left + lefts[frozenCols];
      const maxX = left + vp.width - ROW_HEAD_W - widths[c - 1];
      if (x < minX) left = x - lefts[frozenCols];
      else if (x > maxX) left = x - (vp.width - ROW_HEAD_W - widths[c - 1]);
    }
    top = Math.max(0, top);
    left = Math.max(0, left);
    if (top !== el.scrollTop || left !== el.scrollLeft) {
      el.scrollTop = top;
      el.scrollLeft = left;
      setScroll({ top, left });
    }
  });

  // ---- 동작 ----
  const focusEditor = () => editorRef.current?.focus({ preventScroll: true });

  const select = (sel: Selection, show: 'active' | 'end' | null) => {
    reveal.current = show;
    known.current = sel;
    onSelect(sel);
  };

  const move = (dr: number, dc: number) => {
    const row = clamp(selection.row + dr, 1, totalRows);
    const col = clamp(selection.col + dc, 1, totalCols);
    select({ row, col, row2: row, col2: col }, 'active');
  };

  const extend = (dr: number, dc: number) => {
    const row2 = clamp(selection.row2 + dr, 1, totalRows);
    const col2 = clamp(selection.col2 + dc, 1, totalCols);
    select({ ...selection, row2, col2 }, 'end');
  };

  const startEdit = (mode: Editing['mode'], draft?: string) => {
    const { row, col } = selection;
    const original = editText(model.input(sheet, row, col));
    setEditing({ sheet, row, col, mode, original, draft: draft ?? original });
  };

  // 편집을 시작한 셀(시트)에 쓴다.
  const commit = () => {
    const cur = editingRef.current;
    if (!cur) return;
    const { sheet: s, row, col, draft } = cur;
    setEditing(null);
    if (commitText(model, s, row, col, draft)) onEdit?.({ row, col, row2: row, col2: col });
  };

  // 시트를 바꾸면 입력 중인 값은 원래 시트에 확정한다(다른 셀을 누를 때와 같이).
  useEffect(() => {
    if (editingRef.current && editingRef.current.sheet !== sheet) commit();
    // commit은 ref만 읽으므로 sheet가 바뀔 때만 돌면 된다.
  }, [sheet]);

  const clearRange = () => {
    let any = false;
    for (let r = rMin; r <= rMax && !any; r++) for (let c = cMin; c <= cMax && !any; c++) any = model.input(sheet, r, c) !== null;
    if (!any) return;
    model.setCells(
      sheet,
      rMin,
      cMin,
      Array.from({ length: rMax - rMin + 1 }, () => Array<KgtmCell>(cMax - cMin + 1).fill(null)),
    );
    onEdit?.({ row: rMin, col: cMin, row2: rMax, col2: cMax });
  };

  // ---- 복사·붙여넣기 ----
  // 편집 중에는 입력 칸의 기본 동작(글자 복사·붙여넣기)을 그대로 둔다.
  const copyOut = (e: ClipboardEvent<HTMLInputElement>, cut: boolean) => {
    if (editingRef.current) return;
    e.preventDefault();
    const texts: string[][] = [];
    for (let r = rMin; r <= rMax; r++) {
      const line: string[] = [];
      for (let c = cMin; c <= cMax; c++) line.push(clipboardText(model.input(sheet, r, c), model.value(sheet, r, c)));
      texts.push(line);
    }
    const text = toTsv(texts);
    e.clipboardData.setData('text/plain', text);
    copied.current = { text, clip: model.copyRange(sheet, selection, cut), cut, sheet };
  };

  const pasteIn = (e: ClipboardEvent<HTMLInputElement>) => {
    if (editingRef.current) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    const mem = copied.current;
    let range: Selection | null;
    const internal = !!mem && sameTsv(text, mem.text) && model.ownsCopy(mem.clip);
    try {
      // 툴 안에서 복사한 것이면 붙일 수 없을 때(옮길 수 없는 잘라내기)도 값으로 바꿔 붙이지 않는다.
      range = internal ? model.pasteInternal(mem!.clip, sheet, selection) : model.pasteValues(sheet, selection, fromTsv(text));
    } catch (err) {
      // 엔진이 거부했다(시트 크기를 넘는 자리 등). 모델은 바뀌지 않았다.
      onNotice?.(`붙여넣지 못했어요: 그 자리에는 붙일 수 없어요 (${err instanceof Error ? err.message : String(err)})`);
      return;
    }
    if (!range && internal) {
      onNotice?.(
        mem!.cut && mem!.sheet !== sheet
          ? '다른 시트로는 잘라내 붙일 수 없어요. 복사한 뒤 원본을 지워 주세요.'
          : '붙여넣지 못했어요: 그 자리로는 옮길 수 없어요.',
      );
    }
    if (!range) return;
    select(range, 'active');
    onEdit?.(range);
  };

  // ---- 행·열 메뉴, 열 너비 끌기 ----
  const done = (ok: boolean, what: string) => {
    if (!ok) onNotice?.(`${what}을 하지 못했어요.`);
  };

  const rowItems = (at: number, count: number): MenuItem[] => {
    const items: MenuItem[] = [
      { label: '위에 행 삽입', onSelect: () => done(model.insertRows(sheet, at, count), '행 삽입') },
      { label: '아래에 행 삽입', onSelect: () => done(model.insertRows(sheet, at + count, count), '행 삽입') },
      { label: '행 삭제', onSelect: () => done(model.deleteRows(sheet, at, count), '행 삭제') },
      { label: '여기까지 틀 고정', onSelect: () => model.setFrozen(sheet, at + count - 1, frozenCols) },
    ];
    if (frozenRows > 0) items.push({ label: '틀 고정 풀기', onSelect: () => model.setFrozen(sheet, 0, frozenCols) });
    return items;
  };

  const colItems = (at: number, count: number, clicked: number): MenuItem[] => {
    const items: MenuItem[] = [
      { label: '왼쪽에 열 삽입', onSelect: () => done(model.insertCols(sheet, at, count), '열 삽입') },
      { label: '오른쪽에 열 삽입', onSelect: () => done(model.insertCols(sheet, at + count, count), '열 삽입') },
      { label: '열 삭제', onSelect: () => done(model.deleteCols(sheet, at, count), '열 삭제') },
      { label: '열 설정…', onSelect: () => setColDialog(clicked) },
      { label: '여기까지 틀 고정', onSelect: () => model.setFrozen(sheet, frozenRows, at + count - 1) },
    ];
    if (frozenCols > 0) items.push({ label: '틀 고정 풀기', onSelect: () => model.setFrozen(sheet, frozenRows, 0) });
    return items;
  };

  // ---- 이미지 고르기 ----
  /** 이미지 열의 데이터 행(5행부터) 셀인지. */
  const isImageCell = (row: number, col: number) => row > BAND_ROWS && model.columns(sheet)[col - 1]?.type === 'image';

  // 고른 값은 앞에 '를 붙여 글자로 넣는다(=로 시작하는 이름도 수식이 되지 않게). 되돌리기 하나.
  const pickImage = (value: string | null) => {
    const at = picker;
    setPicker(null);
    focusEditor();
    if (!at) return;
    const next = value === null ? null : cellFromInput("'" + value);
    const prev = model.input(at.sheet, at.row, at.col);
    if (prev === next) return;
    model.setCell(at.sheet, at.row, at.col, next);
    onEdit?.({ row: at.row, col: at.col, row2: at.row, col2: at.col });
  };

  const pickerCurrent = (at: { sheet: number; row: number; col: number }) => {
    const v = model.value(at.sheet, at.row, at.col);
    return typeof v === 'string' && v.trim() !== '' ? v : null;
  };

  const onHeaderMenu = (e: MouseEvent) => {
    // 이미지 열 데이터 셀: [이미지 고르기…]. 다른 셀은 브라우저 메뉴 그대로.
    const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-row]');
    if (td) {
      const row = Number(td.dataset.row);
      const col = Number(td.dataset.col);
      if (!isImageCell(row, col)) return;
      e.preventDefault();
      commit();
      const inside = row >= rMin && row <= rMax && col >= cMin && col <= cMax;
      if (!inside) select({ row, col, row2: row, col2: col }, null);
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [{ label: '이미지 고르기…', onSelect: () => setPicker({ sheet, row, col }) }],
      });
      return;
    }
    const th = (e.target as HTMLElement).closest<HTMLElement>('th[data-row], th[data-col]');
    if (!th) return;
    e.preventDefault();
    commit();
    let items: MenuItem[];
    if (th.dataset.row !== undefined) {
      const r = Number(th.dataset.row);
      const whole = cMin === 1 && cMax >= totalCols && r >= rMin && r <= rMax;
      if (!whole) select({ row: r, col: 1, row2: r, col2: totalCols }, null);
      items = whole ? rowItems(rMin, rMax - rMin + 1) : rowItems(r, 1);
    } else {
      const c = Number(th.dataset.col);
      const whole = rMin === 1 && rMax >= totalRows && c >= cMin && c <= cMax;
      if (!whole) select({ row: 1, col: c, row2: totalRows, col2: c }, null);
      items = whole ? colItems(cMin, cMax - cMin + 1, c) : colItems(c, 1, c);
    }
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const startResize = (e: MouseEvent, c: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widths[c - 1];
    const widthAt = (x: number) => Math.max(MIN_COL_W, Math.round(startW + x - startX));
    const move = (ev: globalThis.MouseEvent) => setDragW({ col: c, width: widthAt(ev.clientX) });
    const up = (ev: globalThis.MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setDragW(null);
      const w = widthAt(ev.clientX);
      if (w !== startW) model.setColumn(sheet, c, { width: w });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ---- 찾기 ----
  // 같은 모델 내용·시트·글자면 다시 찾지 않는다(글자를 바꿀 때 첫 셀로 가며 찾은 결과를 그리기에도 쓴다).
  const findCache = useRef<{ model: TableModel; sheet: number; rev: number; query: string; found: Cell[] } | null>(null);
  const matchesFor = (query: string): Cell[] => {
    const c = findCache.current;
    if (c && c.model === model && c.sheet === sheet && c.rev === rev && c.query === query) return c.found;
    const found = findCells(model, sheet, query);
    findCache.current = { model, sheet, rev, query, found };
    return found;
  };
  const matches = findQuery ? matchesFor(findQuery) : [];
  const current = matches.findIndex((m) => m.row === selection.row && m.col === selection.col);

  const openFind = () => {
    if (findQuery === null) setFindQuery('');
    else {
      findRef.current?.focus();
      findRef.current?.select();
    }
  };

  // 메뉴의 [찾기]: 값이 바뀔 때만 연다(처음 값은 무시).
  const findAsked = useRef(findRequest);
  useEffect(() => {
    if (findRequest === findAsked.current) return;
    findAsked.current = findRequest;
    commit();
    openFind();
    // findRequest가 바뀔 때만 돈다.
  }, [findRequest]);

  const closeFind = () => {
    setFindQuery(null);
    focusEditor();
  };

  const goTo = (m: Cell | undefined) => {
    if (m) select({ row: m.row, col: m.col, row2: m.row, col2: m.col }, 'active');
  };

  // 글자를 바꾸면 첫 셀로 간다.
  const changeQuery = (q: string) => {
    setFindQuery(q);
    goTo(matchesFor(q)[0]);
  };

  // 활성 셀 다음(이전) 찾은 셀로, 끝에서는 처음(끝)으로 돌아간다.
  const findNext = (dir: 1 | -1) => {
    if (matches.length === 0) return;
    const { row, col } = selection;
    const after = (m: Cell) => m.row > row || (m.row === row && m.col > col);
    const before = (m: Cell) => m.row < row || (m.row === row && m.col < col);
    if (dir === 1) goTo(matches.find(after) ?? matches[0]);
    else goTo(matches.filter(before).pop() ?? matches[matches.length - 1]);
  };

  const ARROWS: Record<string, [number, number]> = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const arrow = ARROWS[e.key];
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    // 저장(Ctrl+S)은 화면이 맡는다. 그 전에 입력 중인 값을 확정해 저장에 들어가게 한다.
    if (ctrl && e.key.toLowerCase() === 's') {
      commit();
      return;
    }
    if (ctrl && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      commit();
      openFind();
      return;
    }
    if (editing) {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
        move(e.shiftKey ? -1 : 1, 0);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        commit();
        move(0, e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditing(null);
      } else if (arrow && editing.mode === 'enter') {
        e.preventDefault();
        commit();
        move(arrow[0], arrow[1]);
      }
      return;
    }
    if (ctrl) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        model.undo();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        model.redo();
      }
      return;
    }
    if (arrow) {
      e.preventDefault();
      if (e.shiftKey) extend(arrow[0], arrow[1]);
      else move(arrow[0], arrow[1]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      move(0, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      move(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === 'F2') {
      e.preventDefault();
      startEdit('edit');
    } else if (e.key === 'Delete') {
      e.preventDefault();
      clearRange();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      startEdit('enter', '');
    }
  };

  const cellAt = (e: MouseEvent): { row: number; col: number } | null => {
    const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-row]');
    if (!td) return null;
    return { row: Number(td.dataset.row), col: Number(td.dataset.col) };
  };

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const at = cellAt(e);
    if (!at) return;
    e.preventDefault();
    if (composing.current) {
      // 한글 조합 중이면 먼저 조합을 끝낸다(blur → 조합 확정 → onBlur에서 원래 셀에 확정).
      // 늦게 오는 compositionend·input이 새 셀로 들어가지 않게 한다.
      composing.current = false;
      editorRef.current?.blur();
    }
    commit();
    if (e.shiftKey) select({ ...selection, row2: at.row, col2: at.col }, null);
    else select({ row: at.row, col: at.col, row2: at.row, col2: at.col }, null);
    dragging.current = true;
    focusEditor();
  };

  const onMouseOver = (e: MouseEvent) => {
    if (!dragging.current) return;
    const at = cellAt(e);
    if (at && (at.row !== selection.row2 || at.col !== selection.col2)) {
      select({ ...selection, row2: at.row, col2: at.col }, null);
    }
  };

  // 이미지 열 데이터 셀은 고르기 창을 연다(F2·글자 입력은 그대로 편집).
  const onDoubleClick = (e: MouseEvent) => {
    const at = cellAt(e);
    if (!at) return;
    if (isImageCell(at.row, at.col)) {
      commit();
      setPicker({ sheet, row: at.row, col: at.col });
    } else startEdit('edit');
  };

  // ---- 그리기 ----
  const stickyLeft = (c: number) => ROW_HEAD_W + lefts[c - 1];
  const renderRow = (r: number) => {
    const inRange = r >= rMin && r <= rMax;
    return (
      <GridRow
        key={r}
        r={r}
        ctx={ctx}
        selFrom={inRange ? cMin : 0}
        selTo={inRange ? cMax : -1}
        activeCol={r === selection.row ? selection.col : 0}
      />
    );
  };

  const colHead = (c: number) => {
    const cls = ['ch'];
    if (flagged.get(c)) cls.push('out');
    if (c <= frozenCols) cls.push('fc');
    if (c >= cMin && c <= cMax) cls.push('on');
    return (
      <th
        key={c}
        scope="col"
        data-col={c}
        className={cls.join(' ')}
        style={c <= frozenCols ? { left: stickyLeft(c) } : undefined}
      >
        {colLetter(c)}
        <span
          className="col-resize"
          aria-hidden="true"
          onMouseDown={(e) => startResize(e, c)}
        />
      </th>
    );
  };

  // 편집 칸은 활성 셀 위에 둔다(편집하지 않을 때는 보이지 않지만 포커스를 받아 글자 입력·IME를 받는다).
  const er = clamp(selection.row, 1, totalRows);
  const ec = clamp(selection.col, 1, totalCols);
  const editorFrozen = er <= frozenRows || ec <= frozenCols;
  const editorStyle: CSSProperties = {
    top: HEAD_H + (er - 1) * ROW_H + (er <= frozenRows ? scroll.top : 0),
    left: ROW_HEAD_W + lefts[ec - 1] + (ec <= frozenCols ? scroll.left : 0),
    width: widths[ec - 1],
    height: ROW_H,
    zIndex: editorFrozen ? 3 : 0,
  };

  const tableWidth = ROW_HEAD_W + lefts[totalCols];

  return (
    <div className="grid-wrap">
      {findQuery !== null && (
        <FindBar
          inputRef={findRef}
          query={findQuery}
          current={current}
          count={matches.length}
          onQuery={changeQuery}
          onNext={() => findNext(1)}
          onPrev={() => findNext(-1)}
          onClose={closeFind}
        />
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => {
            setMenu(null);
            focusEditor();
          }}
        />
      )}
      {colDialog !== null && (
        <ColumnDialog
          model={model}
          sheet={sheet}
          col={colDialog}
          defaultWidth={DEFAULT_COL_W}
          onClose={() => {
            setColDialog(null);
            focusEditor();
          }}
        />
      )}
      {picker !== null && (
        <ImagePicker
          source={images}
          imageDir={model.columns(picker.sheet)[picker.col - 1]?.imageDir}
          current={pickerCurrent(picker)}
          onPick={pickImage}
          onClose={() => {
            setPicker(null);
            focusEditor();
          }}
          onPickAssets={onPickAssets}
          needsPermission={assetsNeedPermission}
          onRegrantAssets={onRegrantAssets}
        />
      )}
      <div
        className="grid"
        data-testid="grid-scroll"
        ref={scrollRef}
        onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })}
      >
        <div className="grid-canvas" style={{ width: tableWidth }}>
          <table
            className="g"
            style={{ width: tableWidth }}
            aria-rowcount={totalRows}
            aria-colcount={totalCols}
            onContextMenu={onHeaderMenu}
          >
            <colgroup>
              <col style={{ width: ROW_HEAD_W }} />
              {cols.slice(0, frozenCols).map((c) => (
                <col key={c} style={{ width: widths[c - 1] }} />
              ))}
              {leftGap > 0 && <col style={{ width: leftGap }} />}
              {cols.slice(frozenCols).map((c) => (
                <col key={c} style={{ width: widths[c - 1] }} />
              ))}
              {rightGap > 0 && <col style={{ width: rightGap }} />}
            </colgroup>
            <thead>
              <tr>
                <th className="corner" aria-hidden="true" />
                {cols.slice(0, frozenCols).map(colHead)}
                {leftGap > 0 && <th className="gap" aria-hidden="true" />}
                {cols.slice(frozenCols).map(colHead)}
                {rightGap > 0 && <th className="gap" aria-hidden="true" />}
              </tr>
            </thead>
            <tbody onMouseDown={onMouseDown} onMouseOver={onMouseOver} onDoubleClick={onDoubleClick}>
              {rows.slice(0, frozenRows).map(renderRow)}
              {topGap > 0 && (
                <tr className="gap-row" style={{ height: topGap }} aria-hidden="true">
                  <td colSpan={colSpan} />
                </tr>
              )}
              {rows.slice(frozenRows).map(renderRow)}
              {bottomGap > 0 && (
                <tr className="gap-row" style={{ height: bottomGap }} aria-hidden="true">
                  <td colSpan={colSpan} />
                </tr>
              )}
            </tbody>
          </table>
          <input
            ref={editorRef}
            className={editing ? 'grid-editor on' : 'grid-editor'}
            style={editorStyle}
            aria-label={`${colLetter(ec)}${er} 셀 편집`}
            autoComplete="off"
            spellCheck={false}
            value={editing ? editing.draft : ''}
            onChange={(e) => {
              const draft = e.target.value;
              const cur = editingRef.current;
              if (cur) setEditing({ ...cur, draft });
              else
                setEditing({
                  sheet,
                  row: selection.row,
                  col: selection.col,
                  mode: 'enter',
                  original: editText(model.input(sheet, selection.row, selection.col)),
                  draft,
                });
            }}
            onKeyDown={onKeyDown}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onBlur={commit}
            onCopy={(e) => copyOut(e, false)}
            onCut={(e) => copyOut(e, true)}
            onPaste={pasteIn}
          />
        </div>
      </div>
    </div>
  );
}
