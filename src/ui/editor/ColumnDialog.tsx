import { useState } from 'react';
import { normalizeImageDir } from '../../assets/imageRef';
import type { TableModel } from '../../editor/model';
import { colLetter } from '../../export/convert';
import './grid.css';

export interface ColumnDialogProps {
  model: TableModel;
  sheet: number;
  col: number;
  /** 너비를 비웠을 때의 너비(안내용). */
  defaultWidth: number;
  onClose: () => void;
}

const MIN_W = 30;
const MAX_W = 1000;

/** 열 설정(너비, 타입: 일반/이미지, 이미지 폴더). 저장은 되돌리기 하나. */
export default function ColumnDialog({ model, sheet, col, defaultWidth, onClose }: ColumnDialogProps) {
  const cur = model.columns(sheet)[col - 1] ?? {};
  const [width, setWidth] = useState(cur.width === undefined ? '' : String(cur.width));
  const [image, setImage] = useState(cur.type === 'image');
  const [dir, setDir] = useState(cur.imageDir ?? '');
  const [error, setError] = useState('');

  const save = () => {
    const w = width.trim();
    let next: number | undefined;
    if (w !== '') {
      next = Number(w);
      if (!Number.isInteger(next) || next < MIN_W || next > MAX_W) {
        setError(`너비는 ${MIN_W}에서 ${MAX_W} 사이의 정수로 적어 주세요.`);
        return;
      }
    }
    let imageDir: string | undefined;
    if (image) {
      const norm = normalizeImageDir(dir);
      if ('error' in norm) {
        setError(norm.error);
        return;
      }
      imageDir = norm.dir === '' ? undefined : norm.dir;
    }
    model.setColumn(sheet, col, { width: next, type: image ? 'image' : undefined, imageDir });
    onClose();
  };

  return (
    <div className="dlg-backdrop">
      <div
        className="dlg"
        role="dialog"
        aria-label={`${colLetter(col)}열 설정`}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') onClose();
          else if (e.key === 'Enter') {
            e.preventDefault();
            save();
          }
        }}
      >
        <h3 className="dlg-title">{`${colLetter(col)}열 설정`}</h3>
        <label className="dlg-row">
          <span>너비</span>
          <input
            autoFocus
            inputMode="numeric"
            value={width}
            placeholder={String(defaultWidth)}
            aria-label="너비"
            onChange={(e) => setWidth(e.target.value)}
          />
        </label>
        <label className="dlg-row">
          <span>타입</span>
          <select aria-label="타입" value={image ? 'image' : 'plain'} onChange={(e) => setImage(e.target.value === 'image')}>
            <option value="plain">일반</option>
            <option value="image">이미지</option>
          </select>
        </label>
        <label className="dlg-row">
          <span>이미지 폴더</span>
          <input aria-label="이미지 폴더" value={dir} disabled={!image} onChange={(e) => setDir(e.target.value)} />
        </label>
        {error !== '' && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="dlg-actions">
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn-primary" onClick={save}>
            저장
          </button>
        </div>
      </div>
    </div>
  );
}
