import { useRef, useState } from 'react';
import type { TableModel } from '../../editor/model';
import ContextMenu, { type MenuItem } from './ContextMenu';
import { useModelRevision } from './Grid';
import './grid.css';

export interface SheetTabsProps {
  model: TableModel;
  /** 지금 보는 시트. */
  sheet: number;
  onSheet: (id: number) => void;
  /** 다른 곳을 눌러 이름 바꾸기를 닫았는데 이름이 안 될 때 그 까닭(상태줄에 띄운다). */
  onNotice?: (text: string) => void;
}

const isSkipped = (name: string) => name.trim().toLowerCase() === 'def';

/** 시트 탭: 클릭 전환, `+` 추가, 더블클릭·오른쪽 클릭 메뉴로 이름 바꾸기·삭제·순서 바꾸기. */
export default function SheetTabs({ model, sheet, onSheet, onNotice }: SheetTabsProps) {
  useModelRevision(model);
  const sheets = model.sheets;
  const [renaming, setRenaming] = useState<{ id: number; text: string; error: string } | null>(null);
  // 입력 칸이 닫히며 나는 blur가 방금 끝낸(Esc·확정) 이름 바꾸기를 다시 하지 않게 한다.
  const closing = useRef(false);
  const [menu, setMenu] = useState<{ x: number; y: number; id: number } | null>(null);

  const add = () => {
    const id = model.addSheet();
    if (typeof id === 'number') onSheet(id);
  };

  // 이름을 바꾼다. 안 되면 오류 문구를 보이고 입력을 이어 간다.
  const finishRename = () => {
    if (!renaming) return;
    const err = model.renameSheet(renaming.id, renaming.text);
    if (err) setRenaming({ ...renaming, error: err });
    else {
      closing.current = true;
      setRenaming(null);
    }
  };

  const remove = (id: number) => {
    const i = sheets.findIndex((s) => s.id === id);
    const name = sheets[i].name;
    if (!window.confirm(`'${name}' 시트를 지울까요? 되돌리기로 살릴 수 있어요.`)) return;
    if (!model.removeSheet(id)) return;
    if (id === sheet) onSheet(model.sheets[Math.min(i, model.sheets.length - 1)].id);
  };

  const menuItems = (id: number): MenuItem[] => {
    const i = sheets.findIndex((s) => s.id === id);
    return [
      { label: '이름 바꾸기', onSelect: () => {
          closing.current = false;
          setRenaming({ id, text: sheets[i].name, error: '' });
        },
      },
      { label: '삭제', disabled: sheets.length <= 1, onSelect: () => remove(id) },
      { label: '왼쪽으로', disabled: i <= 0, onSelect: () => void model.moveSheet(id, i - 1) },
      { label: '오른쪽으로', disabled: i >= sheets.length - 1, onSelect: () => void model.moveSheet(id, i + 1) },
    ];
  };

  return (
    <div className="sheet-tabs" role="tablist" aria-label="시트">
      {sheets.map((s) => {
        const on = s.id === sheet;
        if (renaming?.id === s.id) {
          return (
            <span key={s.id} className="tab on renaming">
              <input
                autoFocus
                className="tab-input"
                aria-label="시트 이름"
                aria-invalid={renaming.error !== '' ? 'true' : undefined}
                value={renaming.text}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setRenaming({ ...renaming, text: e.target.value, error: '' })}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    finishRename();
                  } else if (e.key === 'Escape') {
                    closing.current = true;
                    setRenaming(null);
                  }
                }}
                // 다른 곳을 누르면 이름이 되면 바꾸고, 안 되면 그대로 두고 닫으며 까닭을 알린다.
                onBlur={() => {
                  if (!closing.current) {
                    const err = model.renameSheet(renaming.id, renaming.text);
                    if (err) onNotice?.(`시트 이름을 바꾸지 않았어요: ${err}`);
                  }
                  closing.current = false;
                  setRenaming(null);
                }}
              />
              {renaming.error !== '' && (
                <span className="tab-error" role="alert">
                  {renaming.error}
                </span>
              )}
            </span>
          );
        }
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={on}
            className={on ? 'tab on' : 'tab'}
            onClick={() => onSheet(s.id)}
            onDoubleClick={() => {
              closing.current = false;
              setRenaming({ id: s.id, text: s.name, error: '' });
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, id: s.id });
            }}
          >
            {s.name}
            {isSkipped(s.name) && <span className="tab-note"> (내보내지 않음)</span>}
          </button>
        );
      })}
      <button type="button" className="tab-add" aria-label="시트 추가" onClick={add}>
        +
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.id)} onClose={() => setMenu(null)} />}
    </div>
  );
}
