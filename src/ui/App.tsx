import { useCallback, useEffect, useState } from 'react';
import './app.css';
import { exportAll as realExportAll } from '../export/runner';
import { loadHandle as realLoad, saveHandle as realSave, type HandleKey } from '../platform/handleStore';
import {
  fsAccessSupported as realSupported,
  permissionOf as realPermissionOf,
  requestPermission as realRequest,
} from '../platform/workspace';
import {
  openFolder as realOpenFolder,
  projectExportFs as realProjectExportFs,
  type OpenedFolder,
  type ProjectFolder,
} from '../platform/project';
import { copyDirError } from '../project/settings';
import ExportPanel, { type AssetsState, type ExportTarget, type RunOutcome } from './ExportPanel';
import ImportDialog, { defaultImportDeps, type ImportDeps } from './ImportDialog';

export interface AppDeps {
  fsAccessSupported: typeof realSupported;
  pickDirectory(): Promise<FileSystemDirectoryHandle>;
  loadHandle(key: HandleKey): Promise<FileSystemDirectoryHandle | null>;
  saveHandle(key: HandleKey, h: FileSystemDirectoryHandle | null): Promise<void>;
  permissionOf: typeof realPermissionOf;
  requestPermission: typeof realRequest;
  openFolder: typeof realOpenFolder;
  importDeps: ImportDeps;
  projectExportFs: typeof realProjectExportFs;
  exportAll: typeof realExportAll;
}

const defaultDeps: AppDeps = {
  fsAccessSupported: realSupported,
  pickDirectory: () =>
    (
      window as unknown as {
        showDirectoryPicker(o: { mode: 'readwrite' }): Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker({ mode: 'readwrite' }),
  loadHandle: realLoad,
  saveHandle: realSave,
  permissionOf: realPermissionOf,
  requestPermission: realRequest,
  openFolder: realOpenFolder,
  importDeps: defaultImportDeps,
  projectExportFs: realProjectExportFs,
  exportAll: realExportAll,
};

type View =
  | { kind: 'loading' }
  | { kind: 'unsupported' }
  | { kind: 'pick'; error: string }
  | { kind: 'regrant'; handle: FileSystemDirectoryHandle; error: string }
  | { kind: 'folder'; folder: OpenedFolder; importing: boolean; revision: number };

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

function isAbort(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}

export default function App({ deps = defaultDeps }: { deps?: AppDeps }) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [assetsHandle, setAssetsHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [assetsGranted, setAssetsGranted] = useState(false);
  const [running, setRunning] = useState(false);

  // 실패해도 작업 폴더 화면에는 영향이 없다: 에셋 폴더만 고르지 않은 상태로 남는다.
  const loadAssets = useCallback(async () => {
    try {
      const h = await deps.loadHandle('assets');
      const granted = h !== null && (await deps.permissionOf(h)) === 'granted';
      setAssetsHandle(h);
      setAssetsGranted(granted);
    } catch {
      setAssetsHandle(null);
      setAssetsGranted(false);
    }
  }, [deps]);

  const open = useCallback(
    async (root: FileSystemDirectoryHandle) => {
      try {
        const folder = await deps.openFolder(root);
        await loadAssets();
        setView((v) => ({
          kind: 'folder',
          folder,
          importing: false,
          revision: (v.kind === 'folder' ? v.revision : 0) + 1,
        }));
      } catch (e) {
        setView({ kind: 'pick', error: errText(e) });
      }
    },
    [deps, loadAssets],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!deps.fsAccessSupported()) {
        setView({ kind: 'unsupported' });
        return;
      }
      const h = await deps.loadHandle('workspace');
      if (cancelled) return;
      if (h === null) {
        setView({ kind: 'pick', error: '' });
      } else if ((await deps.permissionOf(h)) === 'granted') {
        if (!cancelled) await open(h);
      } else if (!cancelled) {
        setView({ kind: 'regrant', handle: h, error: '' });
      }
    })().catch((e) => {
      if (!cancelled) setView({ kind: 'pick', error: errText(e) });
    });
    return () => {
      cancelled = true;
    };
  }, [deps, open]);

  // 사용자 클릭 안에서 호출된다: 제스처가 필요한 호출을 먼저 한다.
  async function pickWorkspace() {
    try {
      const h = await deps.pickDirectory();
      await deps.saveHandle('workspace', h);
      await open(h);
    } catch (e) {
      if (!isAbort(e)) setView({ kind: 'pick', error: errText(e) });
    }
  }

  async function regrantWorkspace(h: FileSystemDirectoryHandle) {
    try {
      if (await deps.requestPermission(h)) await open(h);
      else setView({ kind: 'regrant', handle: h, error: '권한이 허락되지 않았어요.' });
    } catch (e) {
      setView({ kind: 'regrant', handle: h, error: errText(e) });
    }
  }

  async function pickAssets() {
    try {
      const h = await deps.pickDirectory();
      await deps.saveHandle('assets', h);
      setAssetsHandle(h);
      setAssetsGranted(true);
    } catch (e) {
      if (!isAbort(e)) window.alert(errText(e));
    }
  }

  async function regrantAssets() {
    if (assetsHandle === null) return;
    try {
      setAssetsGranted(await deps.requestPermission(assetsHandle));
    } catch {
      setAssetsGranted(false);
    }
  }

  async function run(names: string[], onProgress: Parameters<typeof deps.exportAll>[2]): Promise<RunOutcome> {
    if (view.kind !== 'folder' || view.folder.kind !== 'project') return { results: [] };
    const fs = deps.projectExportFs(view.folder, assetsGranted ? assetsHandle : null);
    return { results: await deps.exportAll(names, fs, onProgress) };
  }

  const assets: AssetsState = {
    ready: assetsHandle !== null && assetsGranted,
    needsPermission: assetsHandle !== null && !assetsGranted,
  };
  const assetsWarning =
    assetsHandle !== null && assetsHandle.name !== 'Assets'
      ? `고른 폴더(${assetsHandle.name})가 Assets가 아니에요. Unity 프로젝트의 Assets 폴더를 다시 골라 주세요.`
      : '';

  return (
    <div className="app">
      <header className="app-head">
        <h1>TableManager</h1>
        {view.kind === 'folder' && (
          <button type="button" className="btn" disabled={running} onClick={() => void pickWorkspace()}>
            작업 폴더 바꾸기
          </button>
        )}
      </header>
      <main className="app-main">
        {view.kind === 'loading' && <p className="note">불러오는 중…</p>}
        {view.kind === 'unsupported' && <p className="note">Edge 또는 Chrome에서 열어 주세요.</p>}
        {view.kind === 'pick' && (
          <div className="center">
            {view.error !== '' && <p className="error-text">{view.error}</p>}
            <button type="button" className="btn-primary" onClick={() => void pickWorkspace()}>
              작업 폴더 고르기
            </button>
          </div>
        )}
        {view.kind === 'regrant' && (
          <div className="center">
            {view.error !== '' && <p className="error-text">{view.error}</p>}
            <button type="button" className="btn-primary" onClick={() => void regrantWorkspace(view.handle)}>
              권한 다시 허락
            </button>
          </div>
        )}
        {view.kind === 'folder' && view.folder.kind === 'legacy' && (
          <ImportDialog
            key={view.revision}
            folder={view.folder}
            deps={deps.importDeps}
            onDone={() => void open(view.folder.root)}
          />
        )}
        {view.kind === 'folder' && view.folder.kind === 'project' && !view.importing && (
          <>
            <div className="project-head">
              <div>
                <h2 className="panel-title">{view.folder.root.name}</h2>
                <p className="note">{`테이블 ${view.folder.settings.tables.length}개`}</p>
                {view.folder.settingsError !== null && <p className="error-text">{view.folder.settingsError}</p>}
              </div>
              <button
                type="button"
                className="btn"
                disabled={running}
                onClick={() => setView({ ...view, importing: true })}
              >
                엑셀에서 가져오기
              </button>
            </div>
            <ExportPanel
              key={view.revision}
              workspace={exportTarget(view.folder)}
              assets={assets}
              assetsWarning={assetsWarning}
              onRunningChange={setRunning}
              onPickAssets={() => void pickAssets()}
              onRegrantAssets={() => void regrantAssets()}
              onRun={run}
            />
          </>
        )}
        {view.kind === 'folder' && view.folder.kind === 'project' && view.importing && (
          <ImportDialog
            key={view.revision}
            folder={view.folder}
            deps={deps.importDeps}
            onDone={() => void open(view.folder.root)}
          />
        )}
      </main>
    </div>
  );
}
