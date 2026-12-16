import type { Ref } from 'react';

export interface FindBarProps {
  query: string;
  /** 활성 셀이 찾은 셀 중 몇 번째인지(0부터, 아니면 -1). */
  current: number;
  count: number;
  onQuery: (query: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
  inputRef?: Ref<HTMLInputElement>;
}

/** 그리드 위 찾기 창. Enter 다음, Shift+Enter 이전, Esc 닫기. */
export default function FindBar({ query, current, count, onQuery, onNext, onPrev, onClose, inputRef }: FindBarProps) {
  let status = '';
  if (query !== '') {
    if (count === 0) status = '찾는 값이 없어요';
    else status = current >= 0 ? `${current + 1}/${count}` : `${count}개`;
  }
  return (
    <div className="find-bar" role="search">
      <input
        ref={inputRef}
        className="find-input"
        aria-label="찾기"
        placeholder="값이나 수식에서 찾기"
        autoComplete="off"
        spellCheck={false}
        autoFocus
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.shiftKey) onPrev();
            else onNext();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            e.currentTarget.select();
          }
        }}
      />
      <span className={count === 0 && query !== '' ? 'find-status none' : 'find-status'} aria-live="polite">
        {status}
      </span>
      <button type="button" className="find-btn" aria-label="이전 찾기" disabled={count === 0} onClick={onPrev}>
        ↑
      </button>
      <button type="button" className="find-btn" aria-label="다음 찾기" disabled={count === 0} onClick={onNext}>
        ↓
      </button>
      <button type="button" className="find-btn" aria-label="찾기 닫기" onClick={onClose}>
        ✕
      </button>
    </div>
  );
}
