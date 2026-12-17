import { useEffect, useRef } from 'react';
import type { LibrarySource } from '../../assets/source';
import type { TableModel } from '../../editor/model';
import FormulaBar from './FormulaBar';
import Grid, { useModelRevision, type Selection } from './Grid';
import SheetTabs from './SheetTabs';
import StatusBar, { useNotice } from './StatusBar';
import './grid.css';

export interface TableEditorProps {
  model: TableModel;
  /** 보고 있는 시트. 없어진 시트면 가까운 시트를 대신 보이고 onSheet로 알린다. */
  sheet: number;
  selection: Selection;
  onSheet: (id: number) => void;
  onSelect: (sel: Selection) => void;
  /** 값이 바뀔 때마다 찾기 창을 연다. */
  findRequest: number;
  /** 그리드나 수식줄에 확정 전 글자(원래 값과 다른)가 있는지가 바뀔 때 불린다. */
  onDraft?: (pending: boolean) => void;
  /** 이미지 열 셀이 쓸 색인 공급. 없으면 이름만 보인다. */
  images?: LibrarySource | null;
  /** 이미지 고르기 창의 [Unity 에셋 폴더 고르기]. */
  onPickAssets?: () => void;
  /** 저장된 에셋 폴더의 권한을 다시 받아야 하면 true. */
  assetsNeedPermission?: boolean;
  /** 이미지 고르기 창의 [권한 다시 허락]. */
  onRegrantAssets?: () => void;
}

/** 테이블 하나의 편집 화면: 수식줄, 그리드, 시트 탭과 상태줄. */
export default function TableEditor({
  model,
  sheet,
  selection,
  onSheet,
  onSelect,
  findRequest,
  onDraft,
  images = null,
  onPickAssets,
  assetsNeedPermission = false,
  onRegrantAssets,
}: TableEditorProps) {
  useModelRevision(model);
  const [notice, showNotice] = useNotice();
  const wrap = useRef<HTMLDivElement>(null);
  // 보던 시트가 몇 번째였는지. 되돌리기로 그 시트가 없어지면 그 자리(없으면 끝)의 시트를 보인다.
  const lastIndex = useRef(0);
  const sheets = model.sheets;
  const index = sheets.findIndex((s) => s.id === sheet);
  const active = index >= 0 ? sheet : sheets[Math.min(lastIndex.current, sheets.length - 1)].id;

  useEffect(() => {
    const i = sheets.findIndex((s) => s.id === active);
    if (i >= 0) lastIndex.current = i;
    if (active !== sheet) onSheet(active);
  });

  const drafts = useRef({ grid: false, bar: false });
  const reportDraft = (which: 'grid' | 'bar') => (pending: boolean) => {
    drafts.current[which] = pending;
    onDraft?.(drafts.current.grid || drafts.current.bar);
  };

  const goTo = (row: number, col: number) => {
    onSelect({ row, col, row2: row, col2: col });
    wrap.current?.querySelector<HTMLInputElement>('.grid-editor')?.focus({ preventScroll: true });
  };

  return (
    <div className="table-editor" ref={wrap}>
      <FormulaBar model={model} sheet={active} selection={selection} onDraft={reportDraft('bar')} />
      <Grid
        model={model}
        sheet={active}
        selection={selection}
        onSelect={onSelect}
        onNotice={showNotice}
        findRequest={findRequest}
        onDraft={reportDraft('grid')}
        images={images}
        onPickAssets={onPickAssets}
        assetsNeedPermission={assetsNeedPermission}
        onRegrantAssets={onRegrantAssets}
      />
      <div className="sheet-bar">
        <SheetTabs model={model} sheet={active} onSheet={onSheet} onNotice={showNotice} />
        <StatusBar model={model} sheet={active} onGoTo={goTo} notice={notice} />
      </div>
    </div>
  );
}
