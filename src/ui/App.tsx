import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './app.css';
import { createLibrarySource as realCreateLibrarySource } from '../assets/source';
import { exportAll as realExportAll } from '../export/runner';
import { loadHandle as realLoad, saveHandle as realSave, type HandleKey } from '../platform/handleStore';
import {
  fsAccessSupported as realSupported,
  permissionOf as realPermissionOf,
  requestPermission as realRequest,
} from '../platform/workspace';
import {
  launchedTableName as realLaunchedTableName,
  openFolder as realOpenFolder,
  projectExportFs as realProjectExportFs,
  readTable as realReadTable,
  tableExists as realTableExists,
  tableStamp as realTableStamp,
  writeSettings as realWriteSettings,
  writeTable as realWriteTable,
  type OpenedFolder,
  type ProjectFolder,
} from '../platform/project';
import type { Progress } from '../export/runner';
import type { AssetsState } from './ExportPanel';
import ImportDialog, { defaultImportDeps } from './ImportDialog';
import Shell, { OUTSIDE_FOLDER_NOTICE, type ShellDeps } from './Shell';

/** 설치한 앱에서 파일을 더블클릭해 열 때 브라우저가 주는 큐(없는 브라우저도 있다). */
export interface LaunchQueueLike {
  setConsumer(consumer: (params: { files: readonly FileSystemHandle[] }) => void): void;
}

export interface AppDeps extends ShellDeps {
  launchQueue?: LaunchQueueLike | null;
  fsAccessSupported: typeof realSupported;
  pickDirectory(): Promise<FileSystemDirectoryHandle>;
  loadHandle(key: HandleKey): Promise<FileSystemDirectoryHandle | null>;
  saveHandle(key: HandleKey, h: FileSystemDirectoryHandle | null): Promise<void>;
  permissionOf: typeof realPermissionOf;
  requestPermission: typeof realRequest;
  projectExportFs: typeof realProjectExportFs;
  exportAll: typeof realExportAll;
  createLibrarySource: typeof realCreateLibrarySource;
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
  launchedTableName: realLaunchedTableName,
  launchQueue: typeof window === 'undefined' ? null : ((window as { launchQueue?: LaunchQueueLike }).launchQueue ?? null),
  importDeps: defaultImportDeps,
  readTable: realReadTable,
  writeTable: realWriteTable,
  writeSettings: realWriteSettings,
  tableExists: realTableExists,
  tableStamp: realTableStamp,
  projectExportFs: realProjectExportFs,
  exportAll: realExportAll,
  createLibrarySource: realCreateLibrarySource,
};

type View =
  | { kind: 'loading' }
  | { kind: 'unsupported' }
  | { kind: 'pick'; error: string }
  | { kind: 'regrant'; handle: FileSystemDirectoryHandle; error: string }
  | { kind: 'folder'; folder: OpenedFolder; revision: number };

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isAbort(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}

export default function App({ deps = defaultDeps }: { deps?: AppDeps }) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [assetsHandle, setAssetsHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [assetsGranted, setAssetsGranted] = useState(false);
  // 파일 연결로 들어온 파일. 작업 폴더가 열릴 때까지 들고 있다가 Shell이 연다.
  const [launch, setLaunch] = useState<{ id: number; file: FileSystemFileHandle } | null>(null);
  const launchSeq = useRef(0);

  // 소비자는 한 번만 등록한다(StrictMode 이중 실행·deps 변경에도).
  const consumerSet = useRef(false);
  useEffect(() => {
    if (consumerSet.current || !deps.launchQueue) return;
    consumerSet.current = true;
    deps.launchQueue.setConsumer((params) => {
      const file = params.files.find(
        (h): h is FileSystemFileHandle => h.kind === 'file' && h.name.toLowerCase().endsWith('.kgtm'),
      );
      if (file) setLaunch({ id: ++launchSeq.current, file });
    });
  }, [deps]);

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

  // 에셋 폴더 이미지 색인 공급. 핸들·권한이 바뀌면 새로 만들고, 이전 것이 읽어 둔 색인은 버린다.
  const images = useMemo(
    () => (assetsHandle !== null && assetsGranted ? deps.createLibrarySource(assetsHandle) : null),
    [deps, assetsHandle, assetsGranted],
  );
  useEffect(() => () => images?.peek()?.dispose(), [images]);

  function exportTables(folder: ProjectFolder, names: string[], onProgress: (p: Progress) => void) {
    return deps.exportAll(names, deps.projectExportFs(folder, assetsGranted ? assetsHandle : null, images), onProgress);
  }

  const assets: AssetsState = {
    ready: assetsHandle !== null && assetsGranted,
    needsPermission: assetsHandle !== null && !assetsGranted,
  };
  const assetsWarning =
    assetsHandle !== null && assetsHandle.name !== 'Assets'
      ? `고른 폴더(${assetsHandle.name})가 Assets가 아니에요. Unity 프로젝트의 Assets 폴더를 다시 골라 주세요.`
      : '';

  if (view.kind === 'folder' && view.folder.kind === 'project') {
    return (
      <Shell
        key={view.revision}
        folder={view.folder}
        deps={deps}
        assets={assets}
        assetsWarning={assetsWarning}
        onPickAssets={() => void pickAssets()}
        onRegrantAssets={() => void regrantAssets()}
        images={images}
        onExport={exportTables}
        onChangeWorkspace={() => void pickWorkspace()}
        launch={launch}
        onLaunchTaken={() => setLaunch(null)}
      />
    );
  }

  return (
    <div className="app">
      <header className="app-head">
        <h1>TableManager</h1>
        {view.kind === 'folder' && (
          <button type="button" className="btn" onClick={() => void pickWorkspace()}>
            작업 폴더 바꾸기
          </button>
        )}
      </header>
      <main className="app-main">
        {launch !== null && view.kind !== 'loading' && (
          <p className="error-text" role="alert">
            {OUTSIDE_FOLDER_NOTICE}
          </p>
        )}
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
      </main>
    </div>
  );
}
