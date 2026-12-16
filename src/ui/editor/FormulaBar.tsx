import { useEffect, useRef, useState } from 'react';
import type { TableModel } from '../../editor/model';
import { colLetter } from '../../export/convert';
import { editText } from '../../kgtm/format';
import { commitText, isFormulaCell, useModelRevision, valueText, type Selection } from './Grid';
import './grid.css';

interface Draft {
  sheet: number;
  row: number;
  col: number;
  text: string;
}

export interface FormulaBarProps {
  model: TableModel;
  sheet: number;
  selection: Selection;
  /** 고치는 중인(확정 전) 글자가 원래 값과 다른지가 바뀔 때 불린다(창 닫기 전 확인용). */
  onDraft?: (pending: boolean) => void;
}

/** 셀 주소 / fx 원래 값 / 결과. 수식 칸에서 고치고 Enter(또는 다른 곳을 누르면) 확정, Esc 취소. */
export default function FormulaBar({ model, sheet, selection, onDraft }: FormulaBarProps) {
  useModelRevision(model);
  const { row, col } = selection;
  const [draft, setDraft] = useState<Draft | null>(null);
  const cell = model.input(sheet, row, col);
  const mine = draft && draft.sheet === sheet && draft.row === row && draft.col === col ? draft : null;
  const value = model.value(sheet, row, col);
  const error = value !== null && typeof value === 'object' && value.kind === 'error';

  const draftPending = draft !== null && draft.text !== editText(model.input(draft.sheet, draft.row, draft.col));
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  useEffect(() => {
    onDraftRef.current?.(draftPending);
  }, [draftPending]);
  useEffect(() => () => onDraftRef.current?.(false), []);

  // 고치기 시작한 셀에 쓴다(그 사이 다른 셀을 골라도).
  const commit = () => {
    if (!draft) return;
    setDraft(null);
    commitText(model, draft.sheet, draft.row, draft.col, draft.text);
  };

  return (
    <div className="formula-bar">
      <input className="fb-addr" aria-label="셀 주소" readOnly value={`${colLetter(col)}${row}`} />
      <span className="fb-fx" aria-hidden="true">
        fx
      </span>
      <input
        className="fb-input"
        aria-label="수식"
        autoComplete="off"
        spellCheck={false}
        value={mine ? mine.text : editText(cell)}
        onChange={(e) => setDraft({ sheet, row, col, text: e.target.value })}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          // 저장(Ctrl+S)은 화면이 맡는다. 그 전에 고친 값을 확정한다.
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') commit();
          else if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(null);
          }
        }}
        onBlur={commit}
      />
      {isFormulaCell(cell) && <span className={error ? 'fb-result err' : 'fb-result'}>결과 {valueText(value)}</span>}
    </div>
  );
}
