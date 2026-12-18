import { useEffect, useRef } from 'react';
import './grid.css';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

export interface ContextMenuProps {
  /** 화면(뷰포트) 좌표. */
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

/** 오른쪽 클릭 메뉴. 항목을 누르거나 바깥을 누르거나 Esc를 누르면 닫힌다. ↑↓로 항목을 옮긴다. */
export default function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const buttons = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    buttons()[0]?.focus();
    // 메뉴를 연 오른쪽 클릭이 아직 window까지 올라가는 중에 이 effect가 돌 수 있다.
    // 그 이벤트는 열린 뒤의 이벤트가 아니므로 무시한다.
    const opening = window.event;
    const away = (e: Event) => {
      if (e === opening) return;
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('contextmenu', away);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('contextmenu', away);
      window.removeEventListener('blur', onClose);
    };
    // 열려 있는 동안 한 번만 건다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    if (list.length === 0) return;
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
    list[next].focus();
  };

  // 화면 밖으로 나가지 않게 한다(대략의 크기로).
  const left = Math.max(0, Math.min(x, window.innerWidth - 200));
  const top = Math.max(0, Math.min(y, window.innerHeight - 32 * items.length - 12));

  return (
    <div ref={ref} className="ctx-menu" role="menu" style={{ left, top }} onKeyDown={onKeyDown}>
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          className="ctx-item"
          disabled={it.disabled}
          onClick={() => {
            onClose();
            it.onSelect();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
