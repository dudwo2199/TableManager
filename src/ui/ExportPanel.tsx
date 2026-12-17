import { useState } from 'react';
import type { ExportResult, Progress } from '../export/runner';

export interface AssetsState {
  /** 저장된 에셋 폴더 핸들이 있고 쓸 수 있으면 true */
  ready: boolean;
  /** 저장된 핸들은 있지만 권한을 다시 받아야 하면 true */
  needsPermission: boolean;
}

export interface RunOutcome {
  results: ExportResult[];
}

/** 실행을 시작할 때 정해진다: 복사됨 / 에셋 폴더가 없어 건너뜀 / 복사 위치 없음. */
type CopyState = 'done' | 'skipped-no-assets' | 'not-configured';

/** 내보내기 화면이 보여 줄 작업 폴더 정보. */
export interface ExportTarget {
  rootName: string;
  exportDir: string;
  tables: string[];
  /** Assets 기준 상대 경로. 복사하지 않으면 null. */
  copyDir: string | null;
  /** copyDir을 쓸 수 없을 때의 안내. 없으면 null. */
  copyDirError: string | null;
}

interface Props {
  workspace: ExportTarget;
  assets: AssetsState;
  /** 고른 에셋 폴더에 대한 경고. 없으면 빈 문자열. */
  assetsWarning: string;
  onPickAssets(): void;
  onRegrantAssets(): void;
  onRun(names: string[], onProgress: (p: Progress) => void): Promise<RunOutcome>;
  /** 창 닫기(내보내는 동안에는 닫지 않는다). */
  onClose(): void;
}

/** 내보내기 창(시안 Export.dc.html). */
export default function ExportPanel({
  workspace,
  assets,
  assetsWarning,
  onPickAssets,
  onRegrantAssets,
  onRun,
  onClose,
}: Props) {
  const tables = workspace.tables;
  const [selected, setSelected] = useState<Set<string>>(() => new Set(tables));
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [results, setResults] = useState<ExportResult[]>([]);
  const [copyState, setCopyState] = useState<CopyState>('not-configured');
  const [total, setTotal] = useState(0);
  const [doneCount, setDoneCount] = useState(0);

  const allSelected = tables.length > 0 && tables.every((t) => selected.has(t));

  function toggle(name: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(tables));
  }

  async function run() {
    const names = tables.filter((t) => selected.has(t));
    if (names.length === 0) {
      setMessage('내보낼 테이블을 고르세요.');
      return;
    }
    setMessage('');
    setResults([]);
    setTotal(names.length);
    setDoneCount(0);
    setCopyState(workspace.copyDir === null ? 'not-configured' : assets.ready ? 'done' : 'skipped-no-assets');
    setRunning(true);
    try {
      const outcome = await onRun(names, (p) => {
        if (p.type === 'done') {
          setDoneCount(p.index + 1);
          setResults((prev) => [...prev, p.result]);
        }
      });
      setResults(outcome.results);
      setDoneCount(outcome.results.length);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const okCount = results.filter((r) => r.ok).length;
  const failCount = results.length - okCount;
  const copyDir = workspace.copyDir;

  return (
    <section
      className="panel modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !running) onClose();
      }}
    >
      <header className="dialog-head">
        <h2 id="export-title">JSON 내보내기</h2>
        <button type="button" className="icon-btn" aria-label="닫기" disabled={running} onClick={onClose}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M2 2l10 10M12 2L2 12" />
          </svg>
        </button>
      </header>
      <div className="panel-body">
        <div className="col-left">
          <fieldset className="tables">
            <legend>내보낼 테이블</legend>
            <label className="check check-all">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} />
              전체 선택
            </label>
            {tables.map((t) => (
              <label key={t} className="check">
                <input type="checkbox" checked={selected.has(t)} onChange={() => toggle(t)} />
                {t}
              </label>
            ))}
          </fieldset>

          <div className="settings">
            <div>
              <p className="label">저장 위치</p>
              <p className="path">{`${workspace.rootName}/${workspace.exportDir}`}</p>
            </div>
            <div>
              <p className="label">Unity로 복사</p>
              {copyDir === null ? (
                <p className={workspace.copyDirError === null ? 'note' : 'error-text'}>
                  {workspace.copyDirError ?? 'tablemanager.json에 Unity 복사 위치(unity.copyDir)가 없어요. 복사는 건너뛰어요.'}
                </p>
              ) : (
                <p className="path wrap">{`Assets/${copyDir}`}</p>
              )}
            </div>
            {/* 에셋 폴더는 복사와 이미지 확인이 함께 쓴다. 복사 위치가 없어도 늘 보인다. */}
            <div>
              <p className="label">Unity 에셋 폴더</p>
              {assets.needsPermission ? (
                <button type="button" className="btn" onClick={onRegrantAssets}>
                  Unity 에셋 폴더 권한 다시 허락
                </button>
              ) : !assets.ready ? (
                <button type="button" className="btn" onClick={onPickAssets}>
                  Unity 에셋 폴더 고르기
                </button>
              ) : null}
              {(assets.ready || assets.needsPermission) && (
                <button type="button" className="btn" disabled={running} onClick={onPickAssets}>
                  Unity 에셋 폴더 바꾸기
                </button>
              )}
              {assetsWarning !== '' && <p className="error-text">{assetsWarning}</p>}
            </div>
          </div>
        </div>

        <div className="col-right">
          <div className="result-head">
            <p className="label">결과</p>
            {results.length > 0 && (
              <p className="counts">
                <span className="ok">성공 {okCount}</span>
                <span className="sep"> / </span>
                <span className="fail">실패 {failCount}</span>
              </p>
            )}
          </div>
          <div
            className="progress"
            role="progressbar"
            aria-label="진행"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={doneCount}
          >
            <div className="progress-fill" style={{ width: total === 0 ? '0%' : `${(doneCount / total) * 100}%` }} />
          </div>
          <div aria-live="polite" className="results">
            {message !== '' && <p className="error-text">{message}</p>}
            <ul className="result-list">
              {results.map((r) => (
                <li key={r.name} className={r.ok ? 'item' : 'item item-fail'}>
                  <div className="item-head">
                    <span className="item-name">{r.name}.json</span>
                    <span className={r.ok ? 'ok' : 'fail'}>{r.ok ? '완료' : '실패'}</span>
                  </div>
                  {r.ok ? (
                    <span className="item-sub">{successLine(r, copyState)}</span>
                  ) : (
                    <span className="item-msg">{r.message}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <footer className="panel-foot">
        <button type="button" className="btn-primary" disabled={running} onClick={() => void run()}>
          내보내기
        </button>
      </footer>
    </section>
  );
}

/** 경고는 이 줄 수까지만 보인다. */
const MAX_WARN_LINES = 20;

function successLine(r: ExportResult, copy: CopyState): string {
  const lines = r.warning === '' ? [] : r.warning.split('\n');
  // 복사가 실패했으면 그 경고가 첫 줄이라 복사 문구를 붙이지 않는다.
  const copyFailed = lines[0]?.startsWith('복사 실패: ') ?? false;
  let head = `시트 ${r.sheets}개, ${r.rows}행.`;
  if (copy === 'done' && !copyFailed) head += ' Unity 폴더에도 복사했어요.';
  else if (copy === 'skipped-no-assets') head += ' Unity 폴더에는 복사하지 않았어요(에셋 폴더 권한 필요).';
  if (lines.length === 0) return head;
  const shown = lines.length > MAX_WARN_LINES ? [...lines.slice(0, MAX_WARN_LINES), `… 외 ${lines.length - MAX_WARN_LINES}개`] : lines;
  return `${head}\n${shown.join('\n')}`;
}
