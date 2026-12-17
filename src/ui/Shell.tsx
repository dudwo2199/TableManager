import { useEffect, useReducer, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import type { LibrarySource } from '../assets/source';
import { TableModel } from '../editor/model';
import type { ExportResult, Progress } from '../export/runner';
import { serializeKgtm } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';
import type {
  launchedTableName as realLaunchedTableName,
  openFolder as realOpenFolder,
  readTable as realReadTable,
  tableExists as realTableExists,
  tableStamp as realTableStamp,
  writeSettings as realWriteSettings,
  writeTable as realWriteTable,
  FileStamp,
  ProjectFolder,
} from '../platform/project';
import { sameStamp } from '../platform/project';
import { copyDirError } from '../project/settings';
import ExportPanel, { type AssetsState, type ExportTarget, type RunOutcome } from './ExportPanel';
import ImportDialog, { nameError, type ImportDeps } from './ImportDialog';
import ContextMenu, { type MenuItem } from './editor/ContextMenu';
import type { Selection } from './editor/Grid';
import TableEditor from './editor/TableEditor';

export interface ShellDeps {
  readTable: typeof realReadTable;
  writeTable: typeof realWriteTable;
  writeSettings: typeof realWriteSettings;
  tableExists: typeof realTableExists;
  tableStamp: typeof realTableStamp;
  openFolder: typeof realOpenFolder;
  launchedTableName: typeof realLaunchedTableName;
  importDeps: ImportDeps;
}

export interface ShellProps {
  folder: ProjectFolder;
  deps: ShellDeps;
  assets: AssetsState;
  /** 고른 에셋 폴더에 대한 경고. 없으면 빈 문자열. */
  assetsWarning: string;
  onPickAssets(): void;
  onRegrantAssets(): void;
  /** 에셋 폴더 이미지 색인 공급. 에셋 폴더가 없거나 권한이 없으면 null. */
  images: LibrarySource | null;
  /** 고른 테이블을 내보낸다(저장은 끝난 뒤). */
  onExport(folder: ProjectFolder, names: string[], onProgress: (p: Progress) => void): Promise<ExportResult[]>;
  /** 작업 폴더를 다시 고른다. 저장 안 한 편집이 있으면 Shell이 먼저 묻는다. */
  onChangeWorkspace(): void;
  /** 파일 연결(더블클릭)로 들어온 `.kgtm`. id가 바뀔 때마다 한 번 처리한다. */
  launch?: { id: number; file: FileSystemFileHandle } | null;
  /** launch를 받아 처리하기 시작했음을 알린다(다시 처리하지 않게 비운다). */
  onLaunchTaken?(): void;
}

type Entry =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'open'; model: TableModel; sheet: number; selection: Selection };

type OpenEntry = Extract<Entry, { kind: 'open' }>;

/** 파일 연결로 들어온 파일이 열린 작업 폴더 안에 없을 때의 안내. */
export const OUTSIDE_FOLDER_NOTICE = '작업 폴더 밖의 파일이에요. 작업 폴더를 먼저 열어 주세요.';

const START: Selection = { row: 1, col: 1, row2: 1, col2: 1 };
const SAVE_FAILED_EXPORT = '저장 실패로 내보내지 않음';
const CHANGED_ELSEWHERE = '다른 곳에서 이 테이블 파일이 바뀌었어요. 덮어쓸까요?';
const NOT_OVERWRITTEN = '다른 곳에서 바뀐 파일을 덮어쓰지 않았어요';

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function exportTarget(p: ProjectFolder): ExportTarget {
  const error = copyDirError(p.settings);
  const dir = p.settings.unity.copyDir;
  return {
    rootName: p.root.name,
    exportDir: p.settings.exportDir,
    tables: p.settings.tables,
    copyDir: error === null && dir !== '' ? dir : null,
    copyDirError: error,
  };
}

/** 새 테이블: 기본 시트 하나, 1~4행은 비어 있다. */
function emptyTable(): KgtmDoc {
  return {
    format: 'tablemanager-table',
    version: 1,
    sheets: [{ name: 'Sheet1', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] }],
  };
}

function openEntry(model: TableModel): OpenEntry {
  return { kind: 'open', model, sheet: model.sheets[0].id, selection: START };
}

/**
 * 편집 화면 전체: 위 메뉴·저장·내보내기, 왼쪽 테이블 목록, 가운데 편집기.
 * 연 테이블은 메모리에 남아(목록에서 오가도 편집 유지) 저장할 때 `.kgtm`에 쓴다.
 */
export default function Shell({
  folder: initialFolder,
  deps,
  assets,
  assetsWarning,
  onPickAssets,
  onRegrantAssets,
  images,
  onExport,
  onChangeWorkspace,
  launch,
  onLaunchTaken,
}: ShellProps) {
  const [folder, setFolderState] = useState(initialFolder);
  const folderRef = useRef(folder);
  const setFolder = (f: ProjectFolder) => {
    folderRef.current = f;
    setFolderState(f);
  };
  // 연 테이블들. 비동기 저장·읽기가 최신 값을 보게 ref에 두고, 바뀌면 다시 그린다.
  const entries = useRef(new Map<string, Entry>());
  const unsubscribe = useRef(new Map<string, () => void>());
  const loads = useRef(new Map<string, number>());
  const saving = useRef(new Map<string, Promise<string | null>>());
  // 읽거나 저장한 때의 파일 표시. 저장 전에 다시 보고 다르면 다른 곳에서 바뀐 것이다.
  const stamps = useRef(new Map<string, FileStamp | null>());
  // 그리드·수식줄에 확정 전 글자가 있는지(창을 닫기 전에 묻는다).
  const draftPending = useRef(false);
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [current, setCurrentState] = useState<string | null>(null);
  const currentRef = useRef<string | null>(null);
  const setCurrent = (name: string | null) => {
    currentRef.current = name;
    setCurrentState(name);
  };
  const [alert, setAlert] = useState('');
  const [modal, setModal] = useState<'export' | 'import' | null>(null);
  const [creating, setCreating] = useState<{ name: string; error: string; busy: boolean } | null>(null);
  const [menu, setMenu] = useState<{ which: 'file' | 'edit'; x: number; y: number } | null>(null);
  const [findRequest, setFindRequest] = useState(0);

  const setEntry = (name: string, entry: Entry | null) => {
    const prev = entries.current.get(name);
    if (prev?.kind === 'open' && (entry?.kind !== 'open' || entry.model !== prev.model)) {
      unsubscribe.current.get(name)?.();
      unsubscribe.current.delete(name);
    }
    if (entry === null) entries.current.delete(name);
    else entries.current.set(name, entry);
    if (entry?.kind === 'open' && !unsubscribe.current.has(name)) {
      unsubscribe.current.set(name, entry.model.subscribe(rerender));
    }
    rerender();
  };

  useEffect(
    () => () => {
      for (const off of unsubscribe.current.values()) off();
      unsubscribe.current.clear();
    },
    [],
  );

  const anyDirty = () => [...entries.current.values()].some((e) => e.kind === 'open' && e.model.dirty);

  /** 목록·가져오기가 준 이름으로 연 테이블의 이름을 찾는다(대소문자 무시). */
  const entryName = (name: string): string | undefined => {
    if (entries.current.has(name)) return name;
    const lower = name.toLowerCase();
    return [...entries.current.keys()].find((k) => k.toLowerCase() === lower);
  };

  /** 연 테이블을 메모리에서 지운다. 읽는 중이던 것은 끝나도 넣지 않는다. */
  const drop = (name: string) => {
    loads.current.set(name, (loads.current.get(name) ?? 0) + 1);
    stamps.current.delete(name);
    setEntry(name, null);
  };

  // 파일을 읽어 연다. 형식이 틀리거나 없으면 빈 표로 열지 않고 까닭을 보인다.
  const load = async (name: string) => {
    const token = (loads.current.get(name) ?? 0) + 1;
    loads.current.set(name, token);
    setEntry(name, { kind: 'loading' });
    let entry: Entry;
    let stamp: FileStamp | null = null;
    try {
      const f = folderRef.current;
      // 표시를 먼저 읽는다: 그 뒤에 바뀌면 저장할 때 알아챈다.
      stamp = await deps.tableStamp(f, name);
      const doc = await deps.readTable(f, name);
      if (doc === null) {
        entry = { kind: 'error', message: `${f.settings.dataDir}/${name}.kgtm 파일이 없어요` };
      } else {
        try {
          entry = openEntry(TableModel.open(doc));
        } catch (e) {
          entry = { kind: 'error', message: `계산 엔진이 이 테이블을 읽지 못했어요 (${errText(e)})` };
        }
      }
    } catch (e) {
      entry = { kind: 'error', message: errText(e) };
    }
    if (loads.current.get(name) !== token) return;
    if (entry.kind === 'open') stamps.current.set(name, stamp);
    else stamps.current.delete(name);
    setEntry(name, entry);
  };

  const select = (name: string) => {
    setCurrent(name);
    setAlert('');
    const e = entries.current.get(name);
    if (!e || e.kind === 'error') void load(name);
  };

  /** 저장 안 한 편집이 있으면 쓴다. 실패하면 까닭, 아니면 null. 편집 내용은 실패해도 그대로 남는다. */
  const save = async (name: string): Promise<string | null> => {
    // 앞선 저장이 모두 끝날 때까지 기다린다(같은 파일을 두 곳에서 동시에 쓰지 않게).
    let pending: Promise<string | null> | undefined;
    while ((pending = saving.current.get(name))) await pending;
    const e = entries.current.get(name);
    if (e?.kind !== 'open' || !e.model.dirty) return null;
    const { model } = e;
    const doc = model.toDoc();
    const text = serializeKgtm(doc);
    const run = (async () => {
      try {
        const f = folderRef.current;
        if (stamps.current.has(name)) {
          const now = await deps.tableStamp(f, name);
          if (!sameStamp(stamps.current.get(name) ?? null, now) && !window.confirm(CHANGED_ELSEWHERE)) return NOT_OVERWRITTEN;
        }
        await deps.writeTable(f, name, doc);
        try {
          stamps.current.set(name, await deps.tableStamp(f, name));
        } catch {
          // 표시를 못 읽으면 다음 저장 때 묻지 않는다(쓰기는 끝났다).
          stamps.current.delete(name);
        }
        // 쓰는 동안 더 고쳤으면 그 편집은 저장 안 한 채로 둔다.
        if (serializeKgtm(model.toDoc()) === text) model.markSaved();
        return null;
      } catch (err) {
        return errText(err);
      }
    })();
    saving.current.set(name, run);
    try {
      return await run;
    } finally {
      if (saving.current.get(name) === run) saving.current.delete(name);
    }
  };

  const saveCurrent = async () => {
    const name = currentRef.current;
    if (name === null) return;
    const err = await save(name);
    setAlert(err === null ? '' : `저장하지 못했어요: ${err}. 편집 내용은 그대로 있어요.`);
  };

  // Ctrl+S는 어디서 눌러도 보고 있는 테이블을 저장한다(그리드·수식줄은 먼저 입력을 확정한다).
  const saveCurrentRef = useRef(saveCurrent);
  saveCurrentRef.current = saveCurrent;
  const modalRef = useRef(modal);
  modalRef.current = modal;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (modalRef.current === null) void saveCurrentRef.current();
      }
    };
    // 저장 안 한 편집이 있으면 창을 닫기 전에 브라우저가 묻게 한다.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!anyDirty() && !draftPending.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  // 내보낼 테이블 중 저장 안 한 것은 먼저 저장한다. 저장이 실패한 테이블은 내보내지 않는다.
  const runExport = async (names: string[], onProgress: (p: Progress) => void): Promise<RunOutcome> => {
    const byName = new Map<string, ExportResult>();
    let done = 0;
    const toExport: string[] = [];
    for (const name of names) {
      if ((await save(name)) === null) {
        toExport.push(name);
        continue;
      }
      const result: ExportResult = { name, ok: false, message: SAVE_FAILED_EXPORT, sheets: 0, rows: 0, warning: '' };
      byName.set(name, result);
      onProgress({ type: 'done', index: done++, result });
    }
    if (toExport.length > 0) {
      const results = await onExport(folderRef.current, toExport, (p) =>
        onProgress(p.type === 'done' ? { ...p, index: done++ } : { ...p, index: done }),
      );
      for (const r of results) byName.set(r.name, r);
    }
    return { results: names.flatMap((n) => byName.get(n) ?? []) };
  };

  // 가져오기가 끝나면 목록을 다시 읽고, 덮어쓴 테이블은 다시 연다(저장 안 한 편집이 있으면 묻는다).
  const finishImport = async (imported: string[]) => {
    setModal(null);
    try {
      const f = await deps.openFolder(folderRef.current.root);
      if (f.kind === 'project') setFolder(f);
    } catch (e) {
      setAlert(`테이블 목록을 다시 읽지 못했어요: ${errText(e)}`);
    }
    for (const importedName of imported) {
      const name = entryName(importedName);
      if (name === undefined) continue;
      const e = entries.current.get(name)!;
      if (
        e.kind === 'open' &&
        e.model.dirty &&
        !window.confirm(
          `'${name}'에 저장하지 않은 편집이 있는데 가져오기로 파일이 바뀌었어요. 가져온 내용으로 다시 열까요?\n취소하면 편집이 남고, 저장하면 가져온 내용을 덮어써요.`,
        )
      ) {
        continue;
      }
      if (name === currentRef.current) void load(name);
      else drop(name);
    }
  };

  const startCreate = () => {
    setMenu(null);
    setCreating({ name: '', error: '', busy: false });
  };

  const createTable = async () => {
    if (!creating || creating.busy) return;
    const name = creating.name.trim();
    const f = folderRef.current;
    const fail = (error: string) => setCreating({ name: creating.name, error, busy: false });
    if (f.settingsError !== null) {
      fail('tablemanager.json 형식이 맞지 않아 목록에 새 테이블을 넣을 수 없어요. 파일을 고친 뒤 폴더를 다시 열어 주세요.');
      return;
    }
    const bad = nameError(name);
    if (bad !== null) return fail(bad);
    if (f.settings.tables.some((t) => t.toLowerCase() === name.toLowerCase())) return fail('같은 이름의 테이블이 이미 있어요');
    setCreating({ ...creating, error: '', busy: true });
    const doc = emptyTable();
    try {
      if (await deps.tableExists(f, name)) return fail(`${f.settings.dataDir}/${name}.kgtm 파일이 이미 있어요`);
      await deps.writeTable(f, name, doc);
    } catch (e) {
      return fail(`만들지 못했어요: ${errText(e)}`);
    }
    let stamp: FileStamp | null | undefined;
    try {
      stamp = await deps.tableStamp(f, name);
    } catch {
      stamp = undefined;
    }
    const settings = { ...f.settings, tables: [...f.settings.tables, name] };
    try {
      await deps.writeSettings(f, settings);
    } catch (e) {
      return fail(`${name}.kgtm은 만들었지만 tablemanager.json을 쓰지 못했어요: ${errText(e)}`);
    }
    setFolder({ ...f, settings });
    setCreating(null);
    if (stamp === undefined) stamps.current.delete(name);
    else stamps.current.set(name, stamp);
    setEntry(name, openEntry(TableModel.open(doc)));
    setCurrent(name);
    setAlert('');
  };

  // 연결된 파일 열기: 작업 폴더의 데이터 폴더 안 테이블이면 연다. 이미 연 테이블은 편집을 그대로 두고 보여 줄 뿐이다.
  const selectRef = useRef(select);
  selectRef.current = select;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!launch) return;
    onLaunchTaken?.();
    (async () => {
      const f = folderRef.current;
      let name: string | null;
      try {
        name = await deps.launchedTableName(f, launch.file);
      } catch (e) {
        if (alive.current) setAlert(`파일을 열지 못했어요: ${errText(e)}`);
        return;
      }
      if (!alive.current) return;
      if (name === null) {
        setAlert(OUTSIDE_FOLDER_NOTICE);
        return;
      }
      const lower = name.toLowerCase();
      const listed = f.settings.tables.find((t) => t.toLowerCase() === lower);
      if (listed === undefined) {
        setAlert(`${name}.kgtm은 이 작업 폴더의 테이블 목록에 없어요. 엑셀에서 가져오기나 새 테이블로 목록에 넣어 주세요.`);
        return;
      }
      selectRef.current(listed);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch?.id]);

  const changeWorkspace = () => {
    if (anyDirty() && !window.confirm('저장하지 않은 테이블이 있어요. 작업 폴더를 바꾸면 그 편집이 사라져요. 바꿀까요?')) return;
    onChangeWorkspace();
  };

  const cur = current === null ? undefined : entries.current.get(current);
  const curOpen = cur?.kind === 'open' ? cur : null;
  const focusGrid = () => document.querySelector<HTMLInputElement>('.shell .grid-editor')?.focus({ preventScroll: true });

  const updateCurrent = (patch: Partial<Pick<OpenEntry, 'sheet' | 'selection'>>) => {
    if (current === null) return;
    const e = entries.current.get(current);
    if (e?.kind === 'open') setEntry(current, { ...e, ...patch });
  };

  const menuItems = (which: 'file' | 'edit'): MenuItem[] =>
    which === 'file'
      ? [
          { label: '새 테이블', onSelect: startCreate },
          { label: '엑셀에서 가져오기', onSelect: () => setModal('import') },
          { label: '저장', disabled: curOpen === null, onSelect: () => void saveCurrent() },
          { label: '작업 폴더 바꾸기', onSelect: changeWorkspace },
        ]
      : [
          {
            label: '되돌리기',
            disabled: !curOpen?.model.canUndo,
            onSelect: () => {
              curOpen?.model.undo();
              focusGrid();
            },
          },
          {
            label: '다시 실행',
            disabled: !curOpen?.model.canRedo,
            onSelect: () => {
              curOpen?.model.redo();
              focusGrid();
            },
          },
          { label: '찾기', disabled: curOpen === null, onSelect: () => setFindRequest((n) => n + 1) },
        ];

  const openMenu = (which: 'file' | 'edit', e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu((m) => (m?.which === which ? null : { which, x: r.left, y: r.bottom + 4 }));
  };

  const tables = folder.settings.tables;
  const exportBlocked = folder.settingsError !== null;

  return (
    <>
      <div className="shell" inert={modal !== null} aria-hidden={modal !== null ? true : undefined}>
        <header className="shell-head">
          <h1>TableManager</h1>
          <nav className="shell-menu" aria-label="메뉴">
            {(['file', 'edit'] as const).map((which) => (
              <button
                key={which}
                type="button"
                className="menu-btn"
                aria-haspopup="menu"
                aria-expanded={menu?.which === which}
                onClick={(e) => openMenu(which, e)}
              >
                {which === 'file' ? '파일' : '편집'}
              </button>
            ))}
          </nav>
          <div className="shell-actions">
            <button type="button" className="btn" disabled={curOpen === null} onClick={() => void saveCurrent()}>
              저장
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={exportBlocked}
              title={exportBlocked ? 'tablemanager.json을 고친 뒤 폴더를 다시 열어 주세요.' : undefined}
              onClick={() => setModal('export')}
            >
              내보내기
            </button>
          </div>
        </header>

        <div className="shell-body">
          <aside className="side">
            <div className="side-block">
              <p className="side-label">작업 폴더</p>
              <p className="side-folder">{folder.root.name}</p>
              {folder.settingsError !== null && <p className="error-text side-error">{folder.settingsError}</p>}
            </div>
            <div className="side-block">
              <p className="side-label" id="side-tables-label">
                테이블
              </p>
              <ul className="side-tables" aria-labelledby="side-tables-label">
                {tables.map((name) => {
                  const e = entries.current.get(name);
                  const dirty = e?.kind === 'open' && e.model.dirty;
                  return (
                    <li key={name}>
                      <button
                        type="button"
                        className="side-table"
                        aria-current={name === current ? 'true' : undefined}
                        onClick={() => select(name)}
                      >
                        <span className="side-name">{name}</span>
                        {dirty && <span className="dirty-dot" role="img" aria-label="저장 안 한 변경" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {tables.length === 0 && <p className="note side-note">테이블이 없어요.</p>}
            </div>
            <div className="side-actions">
              {creating && (
                <form
                  className="side-new"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void createTable();
                  }}
                >
                  <input
                    className="side-input"
                    aria-label="새 테이블 이름"
                    placeholder="테이블 이름"
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    value={creating.name}
                    onChange={(e) => setCreating({ ...creating, name: e.target.value, error: '' })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setCreating(null);
                    }}
                  />
                  {creating.error !== '' && <p className="error-text">{creating.error}</p>}
                  <div className="side-new-actions">
                    <button type="submit" className="btn" disabled={creating.busy}>
                      만들기
                    </button>
                    <button type="button" className="btn" onClick={() => setCreating(null)}>
                      취소
                    </button>
                  </div>
                </form>
              )}
              <button type="button" className="side-btn" onClick={startCreate}>
                새 테이블
              </button>
              <button type="button" className="side-btn" onClick={() => setModal('import')}>
                엑셀에서 가져오기
              </button>
            </div>
          </aside>

          <main className="shell-main">
            {alert !== '' && (
              <p className="shell-alert error-text" role="alert">
                {alert}
              </p>
            )}
            {current === null && (
              <p className="note shell-empty">
                {tables.length === 0
                  ? '[새 테이블]이나 [엑셀에서 가져오기]로 테이블을 만들어 주세요.'
                  : '왼쪽에서 테이블을 고르세요.'}
              </p>
            )}
            {cur?.kind === 'loading' && <p className="note shell-empty">불러오는 중…</p>}
            {cur?.kind === 'error' && <p className="error-text shell-empty">{`열 수 없어요: ${cur.message}`}</p>}
            {curOpen && (
              <TableEditor
                key={current}
                model={curOpen.model}
                sheet={curOpen.sheet}
                selection={curOpen.selection}
                onSheet={(sheet) => updateCurrent({ sheet })}
                onSelect={(selection) => updateCurrent({ selection })}
                findRequest={findRequest}
                images={images}
                onPickAssets={onPickAssets}
                assetsNeedPermission={assets.needsPermission}
                onRegrantAssets={onRegrantAssets}
                onDraft={(pending) => {
                  draftPending.current = pending;
                }}
              />
            )}
          </main>
        </div>
        {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.which)} onClose={() => setMenu(null)} />}
      </div>

      {modal === 'export' && (
        <div className="modal-backdrop">
          <ExportPanel
            workspace={exportTarget(folder)}
            assets={assets}
            assetsWarning={assetsWarning}
            onPickAssets={onPickAssets}
            onRegrantAssets={onRegrantAssets}
            onRun={runExport}
            onClose={() => setModal(null)}
          />
        </div>
      )}
      {modal === 'import' && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-label="엑셀에서 가져오기">
            <ImportDialog folder={folder} deps={deps.importDeps} onDone={(_s, imported) => void finishImport(imported)} />
          </div>
        </div>
      )}
    </>
  );
}
