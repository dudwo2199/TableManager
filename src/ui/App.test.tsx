import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App, { type AppDeps } from './App';
import { ExportError } from '../export/convert';
import type { ExportResult } from '../export/runner';
import type { Permission, Workspace } from '../platform/workspace';

afterEach(cleanup);

const handle = (name: string) => ({ name }) as unknown as FileSystemDirectoryHandle;
const WS_HANDLE = handle('ws');
const ASSETS_HANDLE = handle('assets');

function workspace(over: Partial<Workspace> = {}): Workspace {
  return {
    root: WS_HANDLE,
    listFile: 'PL_EXPORTER.xlsx',
    tables: ['PL_CHARACTER', 'PL_STAGE'],
    copyDir: '0_Common/TableDataJ',
    ...over,
  };
}

function okResult(name: string, over: Partial<ExportResult> = {}): ExportResult {
  return { name, ok: true, message: '완료', sheets: 1, rows: 3, warning: '', ...over };
}

interface Opts {
  supported?: boolean;
  saved?: Partial<Record<'workspace' | 'assets', FileSystemDirectoryHandle>>;
  perms?: Map<FileSystemDirectoryHandle, Permission>;
  ws?: Workspace;
  results?: ExportResult[];
}

function makeDeps(o: Opts = {}) {
  const saved = { ...o.saved };
  const perms = o.perms ?? new Map<FileSystemDirectoryHandle, Permission>();
  const ws = o.ws ?? workspace();
  const deps = {
    fsAccessSupported: vi.fn(() => o.supported ?? true),
    pickDirectory: vi.fn(async () => WS_HANDLE),
    loadHandle: vi.fn(async (k: 'workspace' | 'assets') => saved[k] ?? null),
    saveHandle: vi.fn(async (k: 'workspace' | 'assets', h: FileSystemDirectoryHandle | null) => {
      if (h) saved[k] = h;
    }),
    permissionOf: vi.fn(async (h: FileSystemDirectoryHandle) => perms.get(h) ?? 'granted'),
    requestPermission: vi.fn(async (h: FileSystemDirectoryHandle) => {
      perms.set(h, 'granted');
      return true;
    }),
    openWorkspace: vi.fn(async () => ws),
    workspaceFs: vi.fn((_w: Workspace, assets: FileSystemDirectoryHandle | null) => ({
      dataDirName: 'Data',
      readData: async () => null,
      writeExport: async () => {},
      copy: assets ? { dirName: 'TableDataJ', write: async () => {} } : null,
    })),
    exportAll: vi.fn(async (names: string[]) => o.results ?? names.map((n) => okResult(n))),
  };
  return deps as typeof deps & AppDeps;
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
    expect(await screen.findByRole('checkbox', { name: 'PL_CHARACTER' })).toBeTruthy();
    expect(deps.pickDirectory).toHaveBeenCalled();
    expect(deps.saveHandle).toHaveBeenCalledWith('workspace', WS_HANDLE);
  });

  it('권한이 granted면 바로 목록이 뜬다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    render(<App deps={deps} />);
    expect(await screen.findByRole('checkbox', { name: 'PL_STAGE' })).toBeTruthy();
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
    expect(deps.openWorkspace).not.toHaveBeenCalled();
    await user.click(btn);
    expect(await screen.findByRole('checkbox', { name: 'PL_CHARACTER' })).toBeTruthy();
    expect(deps.requestPermission).toHaveBeenCalledWith(WS_HANDLE);
  });

  it('Unity 에셋 폴더 권한이 prompt면 전용 버튼을 보이고 누르면 사라진다', async () => {
    const deps = makeDeps({
      saved: { workspace: WS_HANDLE, assets: ASSETS_HANDLE },
      perms: new Map([[ASSETS_HANDLE, 'prompt']]),
    });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    const btn = await screen.findByRole('button', { name: 'Unity 에셋 폴더 권한 다시 허락' });
    await user.click(btn);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Unity 에셋 폴더 권한 다시 허락' })).toBeNull());
    expect(deps.requestPermission).toHaveBeenCalledWith(ASSETS_HANDLE);
  });

  it('테이블은 처음에 모두 선택되고 전체 선택이 전체를 켜고 끈다', async () => {
    const user = userEvent.setup();
    render(<App deps={makeDeps({ saved: { workspace: WS_HANDLE } })} />);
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
    await user.click(await screen.findByRole('button', { name: '내보내기' }));
    expect(await screen.findByText('성공 1')).toBeTruthy();
    expect(screen.getByText('실패 1')).toBeTruthy();
    expect(screen.getByText('PL_STAGE — B7: 수식 오류 (#REF!)')).toBeTruthy();
    expect(screen.getByText(/시트 1개, 3행\./)).toBeTruthy();
    expect(screen.getByText(/Unity 폴더에도 복사했어요\./)).toBeTruthy();
    expect(deps.exportAll.mock.calls[0][0]).toEqual(['PL_CHARACTER', 'PL_STAGE']);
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
    await user.click(await screen.findByRole('button', { name: '내보내기' }));
    expect(await screen.findByText(/복사 실패: TableDataJ/)).toBeTruthy();
    expect(screen.getAllByText(/Unity 폴더에도 복사했어요\./)).toHaveLength(1);
  });

  it('복사 대상이 없으면 첫 문장만 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE }, ws: workspace({ copyDir: null }) });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    expect(await screen.findByText('exporter_settings.json에 복사 위치가 없어요. 복사는 건너뛰어요.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    await screen.findByText('성공 2');
    expect(screen.queryByText(/Unity 폴더에도/)).toBeNull();
  });

  it('copyDir은 있는데 에셋 폴더가 없으면 경로와 고르기 버튼을 보이고, 고르면 사라진다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.pickDirectory.mockResolvedValueOnce(ASSETS_HANDLE);
    const user = userEvent.setup();
    render(<App deps={deps} />);
    expect(await screen.findByText('Assets/0_Common/TableDataJ')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Unity 에셋 폴더 고르기' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Unity 에셋 폴더 고르기' })).toBeNull());
    expect(deps.saveHandle).toHaveBeenCalledWith('assets', ASSETS_HANDLE);
  });

  it('목록 파일 오류는 그 메시지로 보인다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    deps.openWorkspace.mockRejectedValueOnce(new ExportError('*EXPORTER.xlsx 목록 파일 없음'));
    render(<App deps={deps} />);
    expect(await screen.findByText('*EXPORTER.xlsx 목록 파일 없음')).toBeTruthy();
  });

  it('작업 폴더 바꾸기는 다시 고르고 목록을 다시 읽는다', async () => {
    const deps = makeDeps({ saved: { workspace: WS_HANDLE } });
    const user = userEvent.setup();
    render(<App deps={deps} />);
    await screen.findByRole('checkbox', { name: 'PL_STAGE' });
    deps.openWorkspace.mockResolvedValueOnce(workspace({ tables: ['NEW_TABLE'] }));
    await user.click(screen.getByRole('button', { name: '작업 폴더 바꾸기' }));
    expect(await screen.findByRole('checkbox', { name: 'NEW_TABLE' })).toBeTruthy();
    expect(within(document.body).queryByRole('checkbox', { name: 'PL_STAGE' })).toBeNull();
  });
});
