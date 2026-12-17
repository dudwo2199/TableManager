import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App, { type AppDeps, type LaunchQueueLike } from './App';
import { KgtmFormatError } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';
import { ExportError } from '../export/convert';
import type { ExportResult, Progress } from '../export/runner';
import type { OpenedFolder, ProjectFolder } from '../platform/project';
import type { ImportDeps } from './ImportDialog';
import type { Permission } from '../platform/workspace';
import type { LibrarySource } from '../assets/source';
import { copyDirError, type ProjectSettings } from '../project/settings';

afterEach(cleanup);

const handle = (name: string) => ({ name }) as unknown as FileSystemDirectoryHandle;
const WS_HANDLE = handle('GameData');
const ASSETS_HANDLE = handle('Assets');

function project(over: { root?: FileSystemDirectoryHandle; tables?: string[]; copyDir?: string } = {}): ProjectFolder {
  const copyDir = over.copyDir ?? '0_Common/TableDataJ';
  const settings: ProjectSettings = {
    version: 1,
    dataDir: 'Data',
    exportDir: 'Export',
    tables: over.tables ?? ['PL_CHARACTER', 'PL_STAGE'],
    unity: { copyDir, mapDir: copyDir },
  };
  return { kind: 'project', root: over.root ?? WS_HANDLE, settings, settingsError: null };
}

function okResult(name: string, over: Partial<ExportResult> = {}): ExportResult {
  return { name, ok: true, message: '완료', sheets: 1, rows: 3, warning: '', ...over };
}

interface Opts {
  supported?: boolean;
  saved?: Partial<Record<'workspace' | 'assets', FileSystemDirectoryHandle>>;
  perms?: Map<FileSystemDirectoryHandle, Permission>;
  folder?: ProjectFolder;
  results?: ExportResult[];
  assetsLoadFails?: boolean;
}

function makeDeps(o: Opts = {}) {
  const saved = { ...o.saved };
  const perms = o.perms ?? new Map<FileSystemDirectoryHandle, Permission>();
  const folder = o.folder ?? project();
  const deps = {
    fsAccessSupported: vi.fn(() => o.supported ?? true),
    pickDirectory: vi.fn(async () => WS_HANDLE),
    loadHandle: vi.fn(async (k: 'workspace' | 'assets') => {
      if (k === 'assets' && o.assetsLoadFails) throw new Error('idb 실패');
      return saved[k] ?? null;
    }),
    saveHandle: vi.fn(async (k: 'workspace' | 'assets', h: FileSystemDirectoryHandle | null) => {
      if (h) saved[k] = h;
    }),
    permissionOf: vi.fn(async (h: FileSystemDirectoryHandle) => perms.get(h) ?? 'granted'),
    requestPermission: vi.fn(async (h: FileSystemDirectoryHandle) => {
      perms.set(h, 'granted');
      return true;
    }),
    openFolder: vi.fn(async (): Promise<OpenedFolder> => folder),
    importDeps: {} as ImportDeps,
    readTable: vi.fn(async (_p?: ProjectFolder, _name?: string): Promise<KgtmDoc | null> => null),
    writeTable: vi.fn(async () => {}),
    writeSettings: vi.fn(async () => {}),
    tableExists: vi.fn(async () => false),
    tableStamp: vi.fn(async () => null),
    projectExportFs: vi.fn((_p: ProjectFolder, assets: FileSystemDirectoryHandle | null) => ({
      images: null,
      dataDirName: 'Data',
      readTable: async () => null,
      writeExport: async () => {},
      copy: assets ? { dirName: 'TableDataJ', write: async () => {} } : null,
    })),
    exportAll: vi.fn(async (names: string[], _fs?: unknown, _onProgress?: (p: Progress) => void) => o.results ?? names.map((n) => okResult(n))),
    // 색인을 훑지 않는 가짜(이미지 열이 없으면 쓰이지 않는다).
    createLibrarySource: vi.fn(
      (_assets: FileSystemDirectoryHandle): LibrarySource => ({
        get: () => new Promise(() => {}),
        refresh: () => new Promise(() => {}),
        peek: () => null,
        subscribe: () => () => {},
      }),
    ),
  };
  return deps as typeof deps & AppDeps;
}

/** 편집 화면의 테이블 목록 단추. */
const tableButton = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });

/** 머리띠의 [내보내기]로 내보내기 창을 띄운다. 창이 떠 있는 동안 뒤 화면은 가려진다. */
async function openExport(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '내보내기' }));
  return screen.getByRole('dialog', { name: 'JSON 내보내기' });
}

describe('App', () => {
  it('File System Access가 없으면 안내만 보인다', async () => {
    render(<App deps={makeDeps({ supported: false })} />);
    expect(await screen.findByText(/Edge 또는 Chrome에서 열어 주세요/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('저장된 작업 폴더가 없으면 고르기 버튼만 보이고, 누르면 저장 후 목록이 뜬다', async () => {
    const deps = makeDeps();
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await user.click(await screen.findByRole('button', { name: '작업 폴더 고르기' }));
    expect(await tableButton('PL_CHARACTER')).toBeTruthy();
    expect(deps.pickDirectory).toHaveBeenCalled();
    expect(deps.saveHandle).toHaveBeenCalledWith('workspace', WS_HANDLE);
  });

  it('권한이 granted면 바로 목록이 뜬다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    render(<App deps={deps} />);
    expect(await tableButton('PL_STAGE')).toBeTruthy();
    expect(deps.requestPermission).not.toHaveBeenCalled();
  });

  it('권한이 prompt면 목록을 읽지 않고 다시 허락 버튼을 보인다', async () => {
    const deps = makeDeps({
      saved: { workspace: WS_HANDLE },
      perms: new Map([[WS_HANDLE, 'prompt']]),
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    const btn = await screen.findByRole('button', { name: '권한 다시 허락' });
    expect(deps.openFolder).not.toHaveBeenCalled();
    await user.click(btn);
    expect(await tableButton('PL_CHARACTER')).toBeTruthy();
    expect(deps.requestPermission).toHaveBeenCalledWith(WS_HANDLE);
  });


  it('project 폴더는 폴더 이름과 테이블 목록, 가져오기 버튼을 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.openFolder.mockResolvedValueOnce({
      kind: 'project',
      root: WS_HANDLE,
      settings: { version: 1, dataDir: 'Data', exportDir: 'Export', tables: ['A', 'B', 'C'], unity: { copyDir: '', mapDir: '' } },
      settingsError: null,
    });
    render(<App deps={deps} />);
    expect(await screen.findByText('GameData')).toBeTruthy();
    const list = screen.getByRole('list', { name: '테이블' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['A', 'B', 'C']);
    expect(screen.getByRole('button', { name: '엑셀에서 가져오기' })).toBeTruthy();
  });
});

describe('App (프로젝트 폴더 내보내기 화면)', () => {
  it('Unity 에셋 폴더 권한이 prompt면 전용 버튼을 보이고 누르면 사라진다', async () => {
    const deps = makeDeps({
      saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE },
      perms: new Map([[ASSETS_HANDLE, 'prompt']]),
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    const btn = await screen.findByRole('button', { name: 'Unity 에셋 폴더 권한 다시 허락' });
    await user.click(btn);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Unity 에셋 폴더 권한 다시 허락' })).toBeNull());
    expect(deps.requestPermission).toHaveBeenCalledWith(ASSETS_HANDLE);
  });

  it('테이블은 처음에 모두 선택되고 전체 선택이 전체를 켜고 끈다', async () => {
    const user = userEvent.setup();
    render(<App deps={makeDeps({ saved: { workspace: WS_HANDLE } })} />);
    await openExport(user);
    const all = (await screen.findByRole('checkbox', { name: '전체 선택' })) as HTMLInputElement;
    const a = screen.getByRole('checkbox', { name: 'PL_CHARACTER' }) as HTMLInputElement;
    const b = screen.getByRole('checkbox', { name: 'PL_STAGE' }) as HTMLInputElement;
    expect([all.checked, a.checked, b.checked]).toEqual([true, true, true]);
    await user.click(b);
    expect(all.checked).toBe(false);
    await user.click(all);
    expect([a.checked, b.checked]).toEqual([true, true]);
    await user.click(all);
    expect([all.checked, a.checked, b.checked]).toEqual([false, false, false]);
  });

  it('아무것도 선택하지 않고 내보내면 안내를 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(await screen.findByRole('checkbox', { name: '전체 선택' }));
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    expect(screen.getByText('내보낼 테이블을 고르세요.')).toBeTruthy();
    expect(deps.exportAll).not.toHaveBeenCalled();
  });

  it('내보내기는 목록 순서대로 선택된 이름을 넘기고 결과를 보인다', async () => {
    const deps = makeDeps({
      saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE },
      results: [
        okResult('PL_CHARACTER'),
        { name: 'PL_STAGE', ok: false, message: 'PL_STAGE — B7: 수식 오류 (#REF!)', sheets: 0, rows: 0, warning: '' },
      ],
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    expect(await screen.findByText('성공 1')).toBeTruthy();
    expect(screen.getByText('실패 1')).toBeTruthy();
    expect(screen.getByText('PL_STAGE — B7: 수식 오류 (#REF!)')).toBeTruthy();
    expect(screen.getByText(/시트 1개, 3행\./)).toBeTruthy();
    expect(screen.getByText(/Unity 폴더에도 복사했어요\./)).toBeTruthy();
    expect(deps.exportAll.mock.calls[0][0]).toEqual(['PL_CHARACTER', 'PL_STAGE']);
    expect(deps.projectExportFs).toHaveBeenCalledWith(expect.objectContaining({ kind: 'project' }), ASSETS_HANDLE, expect.anything());
    // 선택 유지, 다시 내보내기 가능
    expect((screen.getByRole('checkbox', { name: 'PL_STAGE' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('button', { name: '내보내기' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('경고가 있으면 복사 문구 대신 경고를 보인다', async () => {
    const deps = makeDeps({
      saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE },
      results: [okResult('PL_CHARACTER', { warning: '복사 실패: TableDataJ' }), okResult('PL_STAGE')],
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    expect(await screen.findByText(/복사 실패: TableDataJ/)).toBeTruthy();
    expect(screen.getAllByText(/Unity 폴더에도 복사했어요\./)).toHaveLength(1);
  });

  it('이미지 경고가 있어도 복사 문구는 남고, 경고는 20줄까지 보이고 나머지는 개수로 줄인다', async () => {
    const lines = Array.from({ length: 25 }, (_, i) => `S!B${i + 5}: 이미지 없음 (x${i}.png)`);
    const deps = makeDeps({
      saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE },
      results: [okResult('PL_CHARACTER', { warning: lines.join('\n') }), okResult('PL_STAGE')],
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    const item = (await screen.findByText(/S!B5: 이미지 없음/)).textContent!;
    expect(item.split('\n')).toEqual(['시트 1개, 3행. Unity 폴더에도 복사했어요.', ...lines.slice(0, 20), '… 외 5개']);
    expect(screen.getAllByText(/Unity 폴더에도 복사했어요\./)).toHaveLength(2);
  });

  it('복사하지 않았을 때도 이미지 경고와 함께 그 문구를 보인다', async () => {
    const deps = makeDeps({
      saved: { workspace: WS_HANDLE },
      results: [okResult('PL_CHARACTER', { warning: '이미지 확인 건너뜀 (Unity 에셋 폴더를 골라 주세요)' }), okResult('PL_STAGE')],
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    const item = (await screen.findByText(/이미지 확인 건너뜀/)).textContent!;
    expect(item).toBe(
      '시트 1개, 3행. Unity 폴더에는 복사하지 않았어요(에셋 폴더 권한 필요).\n이미지 확인 건너뜀 (Unity 에셋 폴더를 골라 주세요)',
    );
  });

  it('복사 대상이 없으면 첫 문장만 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE }, folder: project({ copyDir: '' }) });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    expect(await screen.findByText('tablemanager.json에 Unity 복사 위치(unity.copyDir)가 없어요. 복사는 건너뛰어요.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    await screen.findByText('성공 2');
    expect(screen.queryByText(/Unity 폴더에도/)).toBeNull();
  });

  it('copyDir은 있는데 에셋 폴더가 없으면 경로와 고르기 버튼을 보이고, 고르면 사라진다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.pickDirectory.mockResolvedValueOnce(ASSETS_HANDLE);
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    expect(await screen.findByText('Assets/0_Common/TableDataJ')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Unity 에셋 폴더 고르기' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Unity 에셋 폴더 고르기' })).toBeNull());
    expect(deps.saveHandle).toHaveBeenCalledWith('assets', ASSETS_HANDLE);
  });

  it('목록 파일 오류는 그 메시지로 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.openFolder.mockRejectedValueOnce(new ExportError('*EXPORTER.xlsx 목록 파일 없음'));
    render(<App deps={deps} />);
    expect(await screen.findByText('*EXPORTER.xlsx 목록 파일 없음')).toBeTruthy();
  });

  it('작업 폴더 바꾸기는 다시 고르고 목록을 다시 읽는다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await tableButton('PL_STAGE');
    deps.openFolder.mockResolvedValueOnce(project({ tables: ['NEW_TABLE'] }));
    await user.click(screen.getByRole('button', { name: '파일' }));
    await user.click(screen.getByRole('menuitem', { name: '작업 폴더 바꾸기' }));
    expect(await tableButton('NEW_TABLE')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^PL_STAGE/ })).toBeNull();
  });

  it('copyDir은 있는데 에셋 폴더가 준비되지 않았으면 복사하지 않았다고 알린다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    await screen.findByText('성공 2');
    expect(screen.getAllByText(/Unity 폴더에는 복사하지 않았어요\(에셋 폴더 권한 필요\)\./)).toHaveLength(2);
    expect(screen.queryByText(/Unity 폴더에도 복사했어요/)).toBeNull();
  });

  it('복사 여부는 실행을 시작할 때 정해져 스트리밍 중에도 맞게 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    deps.exportAll.mockImplementationOnce(async (names, _fs, onProgress) => {
      const first = okResult(names[0]);
      onProgress?.({ type: 'done', index: 0, result: first });
      await gate;
      return [first, okResult(names[1])];
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    expect(await screen.findByText(/Unity 폴더에는 복사하지 않았어요/)).toBeTruthy();
    release();
    await screen.findByText('성공 2');
  });

  it('복사 위치가 없으면 복사 관련 문구가 하나도 없다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE }, folder: project({ copyDir: '' }) });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    await screen.findByText('성공 2');
    expect(screen.queryByText(/복사하지 않았어요/)).toBeNull();
    expect(screen.queryByText(/복사했어요/)).toBeNull();
  });

  it('고른 에셋 폴더 이름이 Assets가 아니면 경고를 보이지만 받아들인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.pickDirectory.mockResolvedValueOnce(handle('Other'));
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(await screen.findByRole('button', { name: 'Unity 에셋 폴더 고르기' }));
    expect(
      await screen.findByText('고른 폴더(Other)가 Assets가 아니에요. Unity 프로젝트의 Assets 폴더를 다시 골라 주세요.'),
    ).toBeTruthy();
    expect(deps.saveHandle).toHaveBeenCalledWith('assets', expect.objectContaining({ name: 'Other' }));
    expect(screen.queryByRole('button', { name: 'Unity 에셋 폴더 고르기' })).toBeNull();
  });

  it('고른 에셋 폴더를 [Unity 에셋 폴더 바꾸기]로 다시 고를 수 있다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.pickDirectory.mockResolvedValueOnce(handle('TableDataJ')).mockResolvedValueOnce(handle('Assets'));
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    await user.click(await screen.findByRole('button', { name: 'Unity 에셋 폴더 고르기' }));
    await screen.findByText(/고른 폴더\(TableDataJ\)가 Assets가 아니에요/);
    await user.click(screen.getByRole('button', { name: 'Unity 에셋 폴더 바꾸기' }));
    await waitFor(() => expect(screen.queryByText(/Assets가 아니에요/)).toBeNull());
    expect(deps.saveHandle).toHaveBeenLastCalledWith('assets', expect.objectContaining({ name: 'Assets' }));
  });

  it('에셋 폴더 권한이 풀린 상태에서도 [Unity 에셋 폴더 바꾸기]가 보인다', async () => {
    const perms = new Map<FileSystemDirectoryHandle, Permission>([[ASSETS_HANDLE, 'prompt']]);
    const deps = makeDeps({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE }, perms });
    render(<App deps={deps} />);
    await openExport(userEvent.setup());
    expect(await screen.findByRole('button', { name: 'Unity 에셋 폴더 권한 다시 허락' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unity 에셋 폴더 바꾸기' })).toBeTruthy();
  });

  it('복사 위치가 없어도 에셋 폴더 고르기·바꾸기·경고 줄은 늘 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE }, folder: project({ copyDir: '' }) });
    deps.pickDirectory.mockResolvedValueOnce(handle('Other'));
    const user = userEvent.setup();
    render(<App deps={deps} />);
    const dlg = await openExport(user);
    await user.click(await within(dlg).findByRole('button', { name: 'Unity 에셋 폴더 고르기' }));
    expect(await within(dlg).findByText(/고른 폴더\(Other\)가 Assets가 아니에요/)).toBeTruthy();
    expect(within(dlg).getByRole('button', { name: 'Unity 에셋 폴더 바꾸기' })).toBeTruthy();
    expect(within(dlg).queryByText(/^Assets\//)).toBeNull();
  });

  it('복사 위치가 없어도 에셋 폴더 권한이 풀렸으면 다시 허락할 수 있다', async () => {
    const perms = new Map<FileSystemDirectoryHandle, Permission>([[ASSETS_HANDLE, 'prompt']]);
    const deps = makeDeps({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE }, perms, folder: project({ copyDir: '' }) });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    const dlg = await openExport(user);
    await user.click(await within(dlg).findByRole('button', { name: 'Unity 에셋 폴더 권한 다시 허락' }));
    expect(deps.requestPermission).toHaveBeenCalledWith(ASSETS_HANDLE);
    await waitFor(() => expect(within(dlg).queryByRole('button', { name: 'Unity 에셋 폴더 권한 다시 허락' })).toBeNull());
  });

  it('이름이 Assets인 폴더에는 경고가 없다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE } });
    render(<App deps={deps} />);
    await openExport(userEvent.setup());
    expect(screen.queryByText(/Assets가 아니에요/)).toBeNull();
  });

  it('내보내는 동안에는 내보내기 창을 닫을 수 없다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    deps.exportAll.mockImplementationOnce(async (names) => {
      await gate;
      return names.map((n) => okResult(n));
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await openExport(user);
    const close = screen.getByRole('button', { name: '닫기' }) as HTMLButtonElement;
    expect(close.disabled).toBe(false);
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    await waitFor(() => expect(close.disabled).toBe(true));
    release();
    await screen.findByText('성공 2');
    expect(close.disabled).toBe(false);
    await user.click(close);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('저장 위치에 작업 폴더 이름을 쓴다', async () => {
    const user = userEvent.setup();
    render(<App deps={makeDeps({ saved: { workspace: WS_HANDLE } })} />);
    await openExport(user);
    expect(await screen.findByText('GameData/Export')).toBeTruthy();
    cleanup();
    const other = handle('MyData');
    render(<App deps={makeDeps({ saved: { workspace: other }, folder: project({ root: other }) })} />);
    await openExport(user);
    expect(await screen.findByText('MyData/Export')).toBeTruthy();
  });

  it('copyDir 형식 오류는 안내 메시지로 보인다', async () => {
    const folder = project({ copyDir: 'D:/x' });
    const msg = copyDirError(folder.settings)!;
    const deps = makeDeps({ saved: { workspace: WS_HANDLE }, folder });
    render(<App deps={deps} />);
    await openExport(userEvent.setup());
    expect(await screen.findByText(msg)).toBeTruthy();
  });

  it('에셋 핸들을 읽다 실패해도 작업 폴더 화면은 그대로 열린다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE }, assetsLoadFails: true });
    render(<App deps={deps} />);
    expect(await tableButton('PL_STAGE')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '작업 폴더 고르기' })).toBeNull();
    await openExport(userEvent.setup());
    expect(screen.getByRole('button', { name: 'Unity 에셋 폴더 고르기' })).toBeTruthy();
  });

  it('에셋 핸들을 다 읽은 뒤에 화면이 열려 고르기 버튼이 깜빡이지 않는다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE } });
    render(<App deps={deps} />);
    await openExport(userEvent.setup());
    expect(screen.getByRole('checkbox', { name: 'PL_STAGE' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unity 에셋 폴더 고르기' })).toBeNull();
  });
});

describe('App (.kgtm 파일 연결)', () => {
  const doc = (v: number): KgtmDoc => ({
    format: 'tablemanager-table',
    version: 1,
    sheets: [{ name: 'S', columns: [], frozen: { rows: 4, cols: 0 }, rows: [[1], [], ['번호'], ['id'], [v]] }],
  });
  const FILE = { kind: 'file', name: 'PL_STAGE.kgtm' } as unknown as FileSystemFileHandle;

  function setup(over: { name?: string | null; read?: (name: string) => Promise<KgtmDoc | null> } = {}) {
    let consumer: ((p: { files: readonly FileSystemHandle[] }) => void) | null = null;
    const launchQueue: LaunchQueueLike = { setConsumer: (c) => (consumer = c) };
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.launchQueue = launchQueue;
    deps.launchedTableName = vi.fn(async () => (over.name === undefined ? 'PL_STAGE' : over.name));
    deps.readTable.mockImplementation(async (_p, name = '') => (over.read ? over.read(name) : doc(name === 'PL_STAGE' ? 200 : 100)));
    render(<App deps={deps} />);
    const launch = (f: readonly FileSystemHandle[] = [FILE]) => act(() => consumer!({ files: f }));
    return { deps, launch, user: userEvent.setup() };
  }
  const cellA5 = () => document.querySelector<HTMLTableCellElement>('td[data-addr="A5"]');

  it('데이터 폴더 안 테이블 파일을 열면 그 테이블이 열린다', async () => {
    const { deps, launch } = setup();
    await tableButton('PL_STAGE');
    await launch();
    await waitFor(() => expect(cellA5()?.textContent).toBe('200'));
    expect(deps.readTable).toHaveBeenCalledWith(expect.anything(), 'PL_STAGE');
  });

  it('앱이 작업 폴더를 열기 전에 들어온 파일은 폴더가 열린 뒤에 열린다', async () => {
    const { launch } = setup();
    await launch(); // 목록이 뜨기 전
    await waitFor(() => expect(cellA5()?.textContent).toBe('200'));
  });

  it('작업 폴더 밖의 파일이면 안내만 보이고 열지 않는다', async () => {
    const { deps, launch } = setup({ name: null });
    await tableButton('PL_STAGE');
    await launch();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '작업 폴더 밖의 파일이에요. 작업 폴더를 먼저 열어 주세요.');
    expect(deps.readTable).not.toHaveBeenCalled();
  });

  it('작업 폴더가 아직 없으면(고르기 화면) 같은 안내를 보인다', async () => {
    let consumer: ((p: { files: readonly FileSystemHandle[] }) => void) | null = null;
    const deps = makeDeps();
    deps.launchQueue = { setConsumer: (c) => (consumer = c) };
    render(<App deps={deps} />);
    await screen.findByRole('button', { name: '작업 폴더 고르기' });
    act(() => consumer!({ files: [FILE] }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '작업 폴더 밖의 파일이에요. 작업 폴더를 먼저 열어 주세요.');
  });

  it('고르기 화면에서 들어온 파일은 폴더를 고른 뒤 열린다', async () => {
    let consumer: ((p: { files: readonly FileSystemHandle[] }) => void) | null = null;
    const deps = makeDeps();
    deps.launchQueue = { setConsumer: (c) => (consumer = c) };
    deps.launchedTableName = vi.fn(async () => 'PL_STAGE');
    deps.readTable.mockImplementation(async () => doc(200));
    const user = userEvent.setup();
    render(<App deps={deps} />);
    const pick = await screen.findByRole('button', { name: '작업 폴더 고르기' });
    act(() => consumer!({ files: [FILE] }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    await user.click(pick);
    await waitFor(() => expect(cellA5()?.textContent).toBe('200'));
    expect(deps.readTable).toHaveBeenCalledTimes(1);
  });

  it('파일 연결 소비자는 StrictMode와 다시 그리기에도 한 번만 등록한다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    const setConsumer = vi.fn();
    deps.launchQueue = { setConsumer };
    const { rerender } = render(
      <StrictMode>
        <App deps={deps} />
      </StrictMode>,
    );
    await tableButton('PL_STAGE');
    rerender(
      <StrictMode>
        <App deps={{ ...deps }} />
      </StrictMode>,
    );
    expect(setConsumer).toHaveBeenCalledTimes(1);
  });

  it('목록에 없는 테이블 파일은 열지 않고 알린다', async () => {
    const { deps, launch } = setup({ name: 'NOPE' });
    await tableButton('PL_STAGE');
    await launch();
    expect((await screen.findByRole('alert')).textContent).toContain('NOPE.kgtm');
    expect(deps.readTable).not.toHaveBeenCalled();
  });

  it('형식이 틀린 파일은 오류를 보이고 빈 표로 열지 않으며 쓰지도 않는다', async () => {
    const { deps, launch } = setup({
      read: async () => {
        throw new KgtmFormatError('sheets 형식이 맞지 않아요');
      },
    });
    await tableButton('PL_STAGE');
    await launch();
    expect(await screen.findByText(/열 수 없어요: sheets 형식이 맞지 않아요/)).toBeTruthy();
    expect(screen.queryByLabelText('수식')).toBeNull();
    expect(deps.writeTable).not.toHaveBeenCalled();
  });

  it('저장 안 한 편집이 있는 테이블이 열려 있어도 편집은 남고, 같은 파일을 다시 열어도 다시 읽지 않는다', async () => {
    const { deps, launch, user } = setup();
    await user.click(await tableButton('PL_CHARACTER'));
    await user.click(await screen.findByLabelText(/셀 편집$/));
    await user.keyboard('x{Enter}');
    expect(within(await tableButton('PL_CHARACTER')).getByLabelText('저장 안 한 변경')).toBeTruthy();

    await launch();
    await waitFor(() => expect(cellA5()?.textContent).toBe('200'));
    expect(within(await tableButton('PL_CHARACTER')).getByLabelText('저장 안 한 변경')).toBeTruthy();

    deps.launchedTableName = vi.fn(async () => 'PL_CHARACTER');
    await launch();
    await waitFor(() => expect(within(screen.getByRole('button', { name: /^PL_CHARACTER/ })).getByLabelText('저장 안 한 변경')).toBeTruthy());
    expect(deps.readTable.mock.calls.filter((c) => c[1] === 'PL_CHARACTER')).toHaveLength(1);
    expect(deps.writeTable).not.toHaveBeenCalled();
  });

  it('.kgtm이 아닌 파일은 무시한다', async () => {
    const { deps, launch } = setup();
    await tableButton('PL_STAGE');
    await launch([{ kind: 'file', name: 'a.txt' } as unknown as FileSystemHandle, { kind: 'directory', name: 'x.kgtm' } as unknown as FileSystemHandle]);
    expect(deps.launchedTableName).not.toHaveBeenCalled();
  });
});

describe('App (이미지 색인 공급)', () => {
  const FILE = { kind: 'file', name: 'PL_STAGE.kgtm' } as unknown as FileSystemFileHandle;
  const imageDoc: KgtmDoc = {
    format: 'tablemanager-table',
    version: 1,
    sheets: [{ name: 'S', columns: [{ type: 'image' }], frozen: { rows: 4, cols: 0 }, rows: [[1], [], ['아이콘'], ['icon'], ['a.png']] }],
  };

  function fakeSource() {
    const lib = {
      // 고르기 창이 읽는 빈 색인.
      entries: [],
      find: () => [],
      slices: async () => [],
      resolve: vi.fn(async () => ({ kind: 'missing' as const })),
      thumbnail: vi.fn(),
      dispose: vi.fn(),
      peekResolve: () => null,
      peekThumbnail: () => null,
    };
    const source = {
      get: async () => lib,
      refresh: async () => lib,
      peek: () => lib,
      subscribe: () => () => {},
    } as unknown as LibrarySource;
    return { source, lib };
  }

  /** 파일 연결로 이미지 열이 있는 테이블을 연다. */
  async function openImageTable(o: Opts) {
    let consumer: ((p: { files: readonly FileSystemHandle[] }) => void) | null = null;
    const deps = makeDeps(o);
    const made: ReturnType<typeof fakeSource>[] = [];
    deps.createLibrarySource = vi.fn(() => {
      const s = fakeSource();
      made.push(s);
      return s.source;
    });
    deps.launchQueue = { setConsumer: (c) => (consumer = c) };
    deps.launchedTableName = vi.fn(async () => 'PL_STAGE');
    deps.readTable.mockImplementation(async () => imageDoc);
    render(<App deps={deps} />);
    await tableButton('PL_STAGE');
    act(() => consumer!({ files: [FILE] }));
    await waitFor(() => expect(document.querySelector('td[data-addr="A5"] .img-cell')).not.toBeNull());
    return { deps, made, user: userEvent.setup() };
  }
  const imgState = () => document.querySelector<HTMLElement>('td[data-addr="A5"] .img-cell')!.dataset.image;

  it('에셋 폴더 권한이 있으면 색인 공급을 만들어 그리드와 내보내기에 넘긴다', async () => {
    const { deps, made, user } = await openImageTable({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE } });
    expect(deps.createLibrarySource).toHaveBeenCalledWith(ASSETS_HANDLE);
    await waitFor(() => expect(imgState()).toBe('missing'));
    expect(made[0].lib.resolve).toHaveBeenCalledWith('a.png', '');
    const dlg = await openExport(user);
    await user.click(within(dlg).getByRole('button', { name: '내보내기' }));
    await screen.findByText('성공 2');
    expect(deps.projectExportFs).toHaveBeenCalledWith(expect.objectContaining({ kind: 'project' }), ASSETS_HANDLE, made[0].source);
  });

  it('에셋 폴더 권한이 없으면 null이라 이미지 칸은 off다', async () => {
    const perms = new Map<FileSystemDirectoryHandle, Permission>([[ASSETS_HANDLE, 'prompt']]);
    const { deps } = await openImageTable({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE }, perms });
    expect(imgState()).toBe('off');
    expect(deps.createLibrarySource).not.toHaveBeenCalled();
  });

  it('에셋 폴더 권한이 풀렸으면 이미지 고르기 창에서 다시 허락할 수 있다', async () => {
    const perms = new Map<FileSystemDirectoryHandle, Permission>([[ASSETS_HANDLE, 'prompt']]);
    const { deps, user } = await openImageTable({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE }, perms });
    await user.dblClick(document.querySelector<HTMLElement>('td[data-addr="A5"]')!);
    const dlg = await screen.findByRole('dialog', { name: '이미지 고르기' });
    expect(within(dlg).getByText('Unity 에셋 폴더 권한을 다시 허락해 주세요.')).toBeTruthy();
    expect(within(dlg).getByRole('button', { name: 'Unity 에셋 폴더 바꾸기' })).toBeTruthy();
    await user.click(within(dlg).getByRole('button', { name: '권한 다시 허락' }));
    expect(deps.requestPermission).toHaveBeenCalledWith(ASSETS_HANDLE);
    await waitFor(() => expect(deps.createLibrarySource).toHaveBeenCalledWith(ASSETS_HANDLE));
    await waitFor(() => expect(within(dlg).queryByText('Unity 에셋 폴더 권한을 다시 허락해 주세요.')).toBeNull());
    expect(await within(dlg).findByText('PNG가 없어요.')).toBeTruthy();
  });

  it('에셋 폴더를 새로 고르면 색인 공급을 새로 만들고 이전 색인은 버린다', async () => {
    const other = handle('Assets');
    const { deps, made, user } = await openImageTable({ saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE } });
    await waitFor(() => expect(imgState()).toBe('missing'));
    deps.pickDirectory.mockResolvedValueOnce(other);
    const dlg = await openExport(user);
    await user.click(within(dlg).getByRole('button', { name: 'Unity 에셋 폴더 바꾸기' }));
    await waitFor(() => expect(deps.createLibrarySource).toHaveBeenLastCalledWith(other));
    expect(made[0].lib.dispose).toHaveBeenCalled();
  });
});
