import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TableModel } from '../../editor/model';
import { isFlagged } from '../../export/convert';
import { useModelRevision } from './Grid';
import './grid.css';

const FLAG_ROW = 1;
const DATA_START_ROW = 5;

export interface SheetStats {
  /** 1행 출력 표시가 있는 열 수. */
  outputCols: number;
  /** 5행부터, 출력 열에 값이 하나라도 있는 행 수(내보내기가 만드는 행 수와 같다). */
  dataRows: number;
  /** 출력 열·5행~ 셀의 수식 오류(내보내기를 막는 것과 같은 기준). 행 순서, 같은 행은 열 순서. */
  errors: { row: number; col: number }[];
}

/** 시트의 출력 열 수·데이터 행 수·수식 오류 위치. 출력 안 하는 열과 1~4행은 세지 않는다. */
export function sheetStats(model: TableModel, sheet: number): SheetStats {
  const cols = model.colCount(sheet);
  const out: number[] = [];
  for (let c = 1; c <= cols; c++) if (isFlagged(model.value(sheet, FLAG_ROW, c))) out.push(c);
  const errors: SheetStats['errors'] = [];
  let dataRows = 0;
  const last = model.rowCount(sheet);
  for (let r = DATA_START_ROW; r <= last; r++) {
    let any = false;
    for (const c of out) {
      const v = model.value(sheet, r, c);
      if (v === null || (typeof v === 'string' && v.trim() === '')) continue;
      any = true;
      if (typeof v === 'object' && v.kind === 'error') errors.push({ row: r, col: c });
    }
    if (any) dataRows++;
  }
  return { outputCols: out.length, dataRows, errors };
}

/** 짧은 안내 문구. 몇 초 뒤 저절로 사라진다. */
export function useNotice(ms = 6000): [string, (text: string) => void] {
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback(
    (t: string) => {
      clearTimeout(timer.current);
      setText(t);
      timer.current = setTimeout(() => setText(''), ms);
    },
    [ms],
  );
  return [text, show];
}

export interface StatusBarProps {
  model: TableModel;
  sheet: number;
  /** 첫 오류 셀로 간다. */
  onGoTo: (row: number, col: number) => void;
  /** 붙여넣기 거절 같은 짧은 안내. */
  notice?: string;
}

/** `출력 열 N개 · 데이터 M행 · 오류 K개`. 오류 개수를 누르면 첫 오류 셀로 간다. */
export default function StatusBar({ model, sheet, onGoTo, notice }: StatusBarProps) {
  const rev = useModelRevision(model);
  const name = model.sheets.find((s) => s.id === sheet)?.name ?? '';
  const skipped = name.trim().toLowerCase() === 'def';
  // rev: 모델 내용이 바뀌면 다시 센다.
  const cur = useMemo(() => {
    void rev;
    return sheetStats(model, sheet);
  }, [model, sheet, rev]);
  const first = cur.errors[0];

  return (
    <div className="status-bar" role="status">
      {notice && <p className="st-notice">{notice}</p>}
      {skipped ? (
        <p className="st-item">내보내지 않는 시트예요</p>
      ) : (
        <>
          <p className="st-item">{`출력 열 ${cur.outputCols}개`}</p>
          <span className="st-sep" aria-hidden="true">
            {' · '}
          </span>
          <p className="st-item">{`데이터 ${cur.dataRows}행`}</p>
          <span className="st-sep" aria-hidden="true">
            {' · '}
          </span>
          {first ? (
            <button type="button" className="st-item st-err" onClick={() => onGoTo(first.row, first.col)}>
              {`오류 ${cur.errors.length}개`}
            </button>
          ) : (
            <p className="st-item st-ok">오류 없음</p>
          )}
        </>
      )}
    </div>
  );
}
