import { useState } from 'react';
import { buildImportReport as realBuildImportReport, type ImportReport } from '../xlsx/importReport';
import { importXlsx as realImportXlsx } from '../xlsx/importXlsx';
import {
  readDataXlsx as realReadDataXlsx,
  tableExists as realTableExists,
  writeSettings as realWriteSettings,
  writeTable as realWriteTable,
  type OpenedFolder,
  type ProjectFolder,
} from '../platform/project';
import { settingsFromLegacy, type ProjectSettings } from '../project/settings';

export interface PickedXlsx {
  /** 확장자를 뗀 파일 이름 = 테이블 이름 */
  name: string;
  data: ArrayBuffer;
}

export interface ImportDeps {
  readDataXlsx: typeof realReadDataXlsx;
  tableExists: typeof realTableExists;
  writeTable: typeof realWriteTable;
  writeSettings: typeof realWriteSettings;
  confirmOverwrite(names: string[]): Promise<boolean>;
  /** project 폴더에서 xlsx 파일을 여러 개 고른다. 취소하면 빈 배열. */
  pickXlsx(): Promise<PickedXlsx[]>;
  importXlsx: typeof realImportXlsx;
  buildImportReport: typeof realBuildImportReport;
}

async function pickXlsxFiles(): Promise<PickedXlsx[]> {
  try {
    const handles = await (
      window as unknown as {
        showOpenFilePicker(o: unknown): Promise<{ getFile(): Promise<File> }[]>;
      }
    ).showOpenFilePicker({
      multiple: true,
      types: [{ description: '엑셀 파일', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }],
    });
    const out: PickedXlsx[] = [];
    for (const h of handles) {
      const file = await h.getFile();
      out.push({ name: file.name.replace(/\.xlsx$/i, ''), data: await file.arrayBuffer() });
    }
    return out;
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return [];
    throw e;
  }
}

export const defaultImportDeps: ImportDeps = {
  readDataXlsx: realReadDataXlsx,
  tableExists: realTableExists,
  writeTable: realWriteTable,
  writeSettings: realWriteSettings,
  confirmOverwrite: async (names) => window.confirm(`${names.length}개 테이블 파일이 이미 있어요. 덮어쓸까요?`),
  pickXlsx: pickXlsxFiles,
  importXlsx: realImportXlsx,
  buildImportReport: realBuildImportReport,
};

interface Props {
  folder: OpenedFolder;
  deps: ImportDeps;
  /** [확인]·[닫기]를 누르면 불린다. imported는 .kgtm을 쓴 테이블 이름(닫기는 빈 배열). */
  onDone(settings: ProjectSettings, imported: string[]): void;
}

interface Item {
  name: string;
  /** project 모드에서 고른 파일의 내용. legacy는 Data 폴더에서 읽는다. */
  data?: ArrayBuffer;
}

interface TableResult {
  name: string;
  ok: boolean;
  message: string;
  report?: ImportReport;
}

const BAD_NAME = /[/\\:*?"<>|]/;
const SETTINGS_BROKEN =
  'tablemanager.json 형식이 맞지 않아 가져올 수 없어요. 기본 Data 폴더에 쓰게 되거나 목록을 갱신할 수 없어서예요. 파일을 고친 뒤 폴더를 다시 열어 주세요.';

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const REPORT_ROWS = 50;

/** 테이블 이름이 파일 이름으로 쓸 수 있는지. 문제가 없으면 null. */
export function nameError(name: string): string | null {
  if (name.trim() === '') return '테이블 이름이 비어 있어요';
  if (BAD_NAME.test(name)) return '테이블 이름에 쓸 수 없는 글자가 있어요 ( / \\ : * ? " < > | )';
  return null;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ReportView({ report }: { report: ImportReport }) {
  const { mismatches, unsupported } = report;
  if (mismatches.length === 0 && unsupported.length === 0) {
    return <p className="item-sub">계산 결과가 엑셀과 모두 같아요.</p>;
  }
  return (
    <div className="report">
      {mismatches.length > 0 && (
        <>
          <p className="item-sub">엑셀과 계산 결과가 다른 셀 {mismatches.length}개</p>
          <table className="report-table">
            <thead>
              <tr>
                <th>시트</th>
                <th>셀</th>
                <th>엑셀</th>
                <th>여기서 계산</th>
              </tr>
            </thead>
            <tbody>
              {mismatches.slice(0, REPORT_ROWS).map((m) => (
                <tr key={`${m.sheet}!${m.cell}`}>
                  <td>{m.sheet}</td>
                  <td>{m.cell}</td>
                  <td>{m.excel}</td>
                  <td>{m.engine}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {mismatches.length > REPORT_ROWS && <p className="item-sub">외 {mismatches.length - REPORT_ROWS}개</p>}
        </>
      )}
      {unsupported.length > 0 && (
        <>
          <p className="item-sub">지원하지 않는 함수</p>
          <ul className="report-list">
            {unsupported.map((u) => (
              <li key={u.name}>
                <span className="item-name">{u.name}</span> — {u.cells.slice(0, REPORT_ROWS).join(', ')}
                {u.cells.length > REPORT_ROWS && ` 외 ${u.cells.length - REPORT_ROWS}개`}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export default function ImportDialog({ folder, deps, onDone }: Props) {
  const legacy = folder.kind === 'legacy';
  // 읽지 못한 tablemanager.json이면 dataDir이 기본값이라 엉뚱한 곳에 쓰게 된다.
  const blocked = folder.kind === 'project' && folder.settingsError !== null;
  const [items, setItems] = useState<Item[] | null>(() => (folder.kind === 'legacy' ? folder.tables.map((name) => ({ name })) : null));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(folder.kind === 'legacy' ? folder.tables : []));
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [results, setResults] = useState<TableResult[]>([]);
  const [total, setTotal] = useState(0);
  const [final, setFinal] = useState<ProjectSettings | null>(null);
  const [imported, setImported] = useState<string[]>([]);

  // legacy 폴더는 새 설정(Data/Export, 1단계 복사 위치)으로 만들어질 대상 폴더로 본다.
  const target: ProjectFolder =
    folder.kind === 'project'
      ? folder
      : { kind: 'project', root: folder.root, settings: settingsFromLegacy(folder.tables, folder.copyDir), settingsError: null };
  const base: ProjectSettings = folder.kind === 'project' ? folder.settings : settingsFromLegacy([], folder.copyDir);

  const list = items ?? [];
  const chosen = list.filter((i) => selected.has(i.name));
  const allSelected = list.length > 0 && chosen.length === list.length;

  function toggle(name: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  async function pick() {
    setError('');
    try {
      const picked = await deps.pickXlsx();
      if (picked.length === 0) return;
      // 목록에 대소문자만 다른 이름이 있으면 목록의 이름을 쓴다(목록에 둘이 생기지 않게).
      // 같은 이름(대소문자 무시)을 두 번 고르면 마지막 것만 쓴다.
      const listed = folder.kind === 'project' ? folder.settings.tables : [];
      const byName = new Map(
        picked.map((p) => [p.name.toLowerCase(), { name: listed.find((t) => sameName(t, p.name)) ?? p.name, data: p.data }]),
      );
      const next = [...byName.values()];
      setItems(next);
      setSelected(new Set(next.map((i) => i.name)));
    } catch (e) {
      setError(errText(e));
    }
  }

  async function importOne(item: Item): Promise<TableResult> {
    const bad = nameError(item.name);
    if (bad !== null) return { name: item.name, ok: false, message: bad };
    try {
      const data = item.data ?? (await deps.readDataXlsx(target.root, target.settings.dataDir, item.name));
      if (data === null) return { name: item.name, ok: false, message: `${target.settings.dataDir}/${item.name}.xlsx 파일 없음` };
      const { doc, cached } = deps.importXlsx(data);
      await deps.writeTable(target, item.name, doc);
      return { name: item.name, ok: true, message: '가져왔어요', report: deps.buildImportReport(doc, cached) };
    } catch (e) {
      return { name: item.name, ok: false, message: errText(e) };
    }
  }

  async function run() {
    if (blocked) return;
    if (chosen.length === 0) {
      setMessage('가져올 테이블을 고르세요.');
      return;
    }
    setMessage('');
    setError('');
    setRunning(true);
    try {
      // 이미 있는 .kgtm은 한 번에 묻는다. 이름이 잘못된 것은 아래에서 실패로 남기므로 묻지 않는다.
      const existing: string[] = [];
      for (const item of chosen) {
        if (nameError(item.name) === null && (await deps.tableExists(target, item.name))) existing.push(item.name);
      }
      if (existing.length > 0 && !(await deps.confirmOverwrite(existing))) {
        setMessage('덮어쓰지 않고 가져오기를 멈췄어요. 아무것도 쓰지 않았어요.');
        return;
      }

      setTotal(chosen.length);
      setResults([]);
      const done: TableResult[] = [];
      for (const item of chosen) {
        done.push(await importOne(item));
        setResults([...done]);
      }

      const okNames = done.filter((r) => r.ok).map((r) => r.name);
      const settings: ProjectSettings =
        folder.kind === 'legacy'
          ? settingsFromLegacy(okNames, folder.copyDir)
          : {
              ...folder.settings,
              tables: [...folder.settings.tables, ...okNames.filter((n) => !folder.settings.tables.some((t) => sameName(t, n)))],
            };
      setFinal(settings);
      setImported(okNames);
      if (okNames.length > 0) {
        try {
          await deps.writeSettings(target, settings);
        } catch (e) {
          setError(`tablemanager.json을 쓰지 못했어요: ${errText(e)}`);
        }
      }
      setFinished(true);
    } catch (e) {
      setError(errText(e));
    } finally {
      setRunning(false);
    }
  }

  const okCount = results.filter((r) => r.ok).length;
  const failCount = results.length - okCount;
  const label = allSelected ? '모두 가져오기' : `선택한 ${chosen.length}개 가져오기`;

  return (
    <section className="panel" aria-label="엑셀에서 가져오기">
      <div className="panel-body">
        <div className="col-left">
          <div>
            <h2 className="panel-title">엑셀에서 가져오기</h2>
            <p className="note">엑셀 파일은 지우지 않아요.</p>
            {legacy && <p className="note">{`${list.length}개 테이블을 .kgtm 파일로 바꿔요. 한 번만 하면 돼요.`}</p>}
          </div>
          {items === null ? (
            <button type="button" className="btn" disabled={running || blocked} onClick={() => void pick()}>
              엑셀 파일 고르기
            </button>
          ) : (
            <fieldset className="tables" disabled={running || finished}>
              <legend>테이블</legend>
              {list.map((i) => (
                <label key={i.name} className="check">
                  <input type="checkbox" aria-label={i.name} checked={selected.has(i.name)} onChange={() => toggle(i.name)} />
                  <span>{i.name}</span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <div className="col-right">
          {message !== '' && <p className="note">{message}</p>}
          {blocked && <p className="error-text">{SETTINGS_BROKEN}</p>}
          {error !== '' && <p className="error-text">{error}</p>}
          {total > 0 && (
            <div className="results">
              <div className="result-head">
                <p className="counts">
                  <span className="ok">{`성공 ${okCount}`}</span> <span className="sep">·</span> <span className="fail">{`실패 ${failCount}`}</span>
                </p>
              </div>
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={results.length}>
                <div className="progress-fill" style={{ width: `${(results.length / total) * 100}%` }} />
              </div>
              <ul className="result-list">
                {results.map((r) => (
                  <li key={r.name} className={r.ok ? 'item' : 'item item-fail'}>
                    <div className="item-head">
                      <span className="item-name">{r.name}</span>
                      <span className={r.ok ? 'ok' : 'fail'}>{r.ok ? '가져왔어요' : '실패'}</span>
                    </div>
                    {!r.ok && <span className="item-msg">{r.message}</span>}
                    {r.report && <ReportView report={r.report} />}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      <div className="panel-foot">
        {finished ? (
          <button type="button" className="btn-primary" onClick={() => onDone(final ?? base, imported)}>
            확인
          </button>
        ) : (
          <>
            {!legacy && (
              <button type="button" className="btn" disabled={running} onClick={() => onDone(base, [])}>
                닫기
              </button>
            )}
            {items !== null && (
              <button type="button" className="btn-primary" disabled={running || blocked} onClick={() => void run()}>
                {label}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
