import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Shell, { type ShellDeps } from './Shell';
import type { ExportResult } from '../export/runner';
import { KgtmFormatError, serializeKgtm } from '../kgtm/format';
import type { KgtmCell, KgtmDoc } from '../kgtm/types';
import { dir, handle, touch, type Dir } from '../platform/fakeFs.testutil';
import { readTable, tableStamp, writeTable, type ProjectFolder } from '../platform/project';
import type { ProjectSettings } from '../project/settings';
import type { ImportDeps } from './ImportDialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ROOT = { name: 'GameData' } as unknown as FileSystemDirectoryHandle;

function project(over: { tables?: string[]; settingsError?: string | null } = {}): ProjectFolder {
  const settings: ProjectSettings = {
    version: 1,
    dataDir: 'Data',
    exportDir: 'Export',
    tables: over.tables ?? ['PL_CHARACTER', 'PL_STAGE'],
    unity: { copyDir: '', mapDir: '' },
  };
  return { kind: 'project', root: ROOT, settings, settingsError: over.settingsError ?? null };
}

const docOf = (rows: KgtmCell[][], sheet = 'S'): KgtmDoc => ({
  format: 'tablemanager-table',
  version: 1,
  sheets: [{ name: sheet, columns: [], frozen: { rows: 4, cols: 0 }, rows }],
});

const okResult = (name: string): ExportResult => ({ name, ok: true, message: '완료', sheets: 1, rows: 1, warning: '' });

type FileValue = KgtmDoc | Error | null;

function setup(opts: { files?: Record<string, FileValue>; folder?: ProjectFolder; importDeps?: Partial<ImportDeps> } = {}) {
  const files: Record<string, FileValue> = opts.files ?? {
    PL_CHARACTER: docOf([[1], [], ['번호'], ['id'], [100]]),
    PL_STAGE: docOf([[1], [], ['번호'], ['id'], [200]]),
  };
  const folder = opts.folder ?? project();
  const deps = {
    readTable: vi.fn(async (_p: ProjectFolder, name: string) => {
      const f = files[name];
      if (f instanceof Error) throw f;
      return f ? structuredClone(f) : null;
    }),
    writeTable: vi.fn(async (_p: ProjectFolder, _name: string, _doc: KgtmDoc) => {}),
    writeSettings: vi.fn(async (_p: ProjectFolder, _s: ProjectSettings) => {}),
    tableExists: vi.fn(async (_p: ProjectFolder, name: string) => name in files),
    tableStamp: vi.fn(async (_p: ProjectFolder, _name: string) => ({ lastModified: 1, size: 1 })),
    openFolder: vi.fn(async () => folder),
    importDeps: (opts.importDeps ?? {}) as ImportDeps,
  };
  const onExport = vi.fn(async (_f: ProjectFolder, names: string[]) => names.map(okResult));
  const onChangeWorkspace = vi.fn();
  render(
    <Shell
      folder={folder}
      deps={deps as typeof deps & ShellDeps}
      assets={{ ready: false, needsPermission: false }}
      assetsWarning=""
      onPickAssets={vi.fn()}
      onRegrantAssets={vi.fn()}
      images={null}
      onExport={onExport}
      onChangeWorkspace={onChangeWorkspace}
    />,
  );
  return { deps, files, folder, onExport, onChangeWorkspace, user: userEvent.setup() };
}

const tableButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
const dot = (name: string) => within(tableButton(name)).queryByLabelText('저장 안 한 변경');
const cell = (addr: string) => document.querySelector<HTMLTableCellElement>(`td[data-addr="${addr}"]`);
const address = () => (screen.getByLabelText('셀 주소') as HTMLInputElement).value;

/** 셀을 눌러 수식줄에 보이는 원래 값을 읽는다. */
async function inputAt(user: ReturnType<typeof userEvent.setup>, addr: string) {
  await user.click(cell(addr)!);
  return (screen.getByLabelText('수식') as HTMLInputElement).value;
}

async function openTable(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(tableButton(name));
  await screen.findByLabelText('수식');
}

/** 활성 셀(처음엔 A1)에 글자를 쳐서 확정한다. */
async function typeIn(user: ReturnType<typeof userEvent.setup>, text: string) {
  const editor = screen.getByLabelText(/셀 편집$/);
  await user.click(editor);
  await user.keyboard(text);
}

describe('Shell 목록과 열기', () => {
  it('작업 폴더 이름과 테이블 목록(settings.tables 순서)을 보인다', () => {
    setup({ folder: project({ tables: ['B_TABLE', 'A_TABLE'] }) });
    expect(screen.getByText('GameData')).toBeTruthy();
    const list = screen.getByRole('list', { name: '테이블' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['B_TABLE', 'A_TABLE']);
  });

  it('목록을 누르면 그 테이블을 읽어 편집 화면을 연다', async () => {
    const { user, deps } = setup();
    await openTable(user, 'PL_CHARACTER');
    expect(deps.readTable).toHaveBeenCalledWith(expect.objectContaining({ kind: 'project' }), 'PL_CHARACTER');
    expect(cell('A5')?.textContent).toBe('100');
    expect(screen.getByRole('tab', { name: 'S' })).toBeTruthy();
    expect(screen.getByText('오류 없음')).toBeTruthy();
  });

  it('셀을 고치면 목록에 저장 안 한 점이 생긴다', async () => {
    const { user } = setup();
    await openTable(user, 'PL_CHARACTER');
    expect(dot('PL_CHARACTER')).toBeNull();
    await typeIn(user, 'x{Enter}');
    expect(dot('PL_CHARACTER')).toBeTruthy();
    expect(dot('PL_STAGE')).toBeNull();
  });

  it('다른 테이블로 갔다 와도 편집 내용이 남아 있고 다시 읽지 않는다', async () => {
    const { user, deps } = setup();
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    await openTable(user, 'PL_STAGE');
    expect(cell('A5')?.textContent).toBe('200');
    await user.click(tableButton('PL_CHARACTER'));
    await screen.findByLabelText('수식');
    expect(await inputAt(user, 'A1')).toBe('x');
    expect(dot('PL_CHARACTER')).toBeTruthy();
    expect(deps.readTable.mock.calls.filter((c) => c[1] === 'PL_CHARACTER')).toHaveLength(1);
  });

  it('.kgtm 형식이 틀리면 그 테이블만 열 수 없다고 보이고 빈 표로 열지 않는다', async () => {
    const { user } = setup({
      files: { PL_CHARACTER: new KgtmFormatError('sheets 형식이 맞지 않아요'), PL_STAGE: docOf([[1]]) },
    });
    await user.click(tableButton('PL_CHARACTER'));
    expect(await screen.findByText('열 수 없어요: sheets 형식이 맞지 않아요')).toBeTruthy();
    expect(screen.queryByLabelText('수식')).toBeNull();
    expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true);
    await openTable(user, 'PL_STAGE');
    expect(screen.queryByText(/열 수 없어요/)).toBeNull();
  });

  it('.kgtm 파일이 없으면 열 수 없다고 보인다', async () => {
    const { user } = setup({ files: { PL_STAGE: docOf([[1]]) } });
    await user.click(tableButton('PL_CHARACTER'));
    expect(await screen.findByText('열 수 없어요: Data/PL_CHARACTER.kgtm 파일이 없어요')).toBeTruthy();
    expect(screen.queryByLabelText('수식')).toBeNull();
  });
});

describe('Shell 계산 엔진 오류', () => {
  it('계산 엔진이 테이블을 받지 못하면 한국어 안내 뒤에 원문을 붙인다', async () => {
    const doc: KgtmDoc = {
      format: 'tablemanager-table',
      version: 1,
      sheets: [
        { name: 'S', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] },
        { name: 's', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] },
      ],
    };
    const { user } = setup({ files: { PL_CHARACTER: doc, PL_STAGE: null } });
    await user.click(tableButton('PL_CHARACTER'));
    expect(await screen.findByText(/^열 수 없어요: 계산 엔진이 이 테이블을 읽지 못했어요 \(.+\)$/)).toBeTruthy();
  });
});

describe('Shell 저장', () => {
  it('Ctrl+S는 writeTable을 한 번 부르고 점이 사라진다', async () => {
    const { user, deps } = setup();
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(dot('PL_CHARACTER')).toBeNull());
    expect(deps.writeTable).toHaveBeenCalledTimes(1);
    const [, name, doc] = deps.writeTable.mock.calls[0];
    expect(name).toBe('PL_CHARACTER');
    expect(doc.sheets[0].rows[0][0]).toBe('x');
  });

  it('입력 중인 글자도 Ctrl+S에 확정해서 저장한다', async () => {
    const { user, deps } = setup();
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'y');
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(deps.writeTable).toHaveBeenCalledTimes(1));
    expect(deps.writeTable.mock.calls[0][2].sheets[0].rows[0][0]).toBe('y');
  });

  it('[저장] 버튼도 저장한다', async () => {
    const { user, deps } = setup();
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(dot('PL_CHARACTER')).toBeNull());
    expect(deps.writeTable).toHaveBeenCalledTimes(1);
  });

  it('writeTable이 실패하면 오류 문구를 보이고 점이 남는다', async () => {
    const { user, deps } = setup();
    deps.writeTable.mockRejectedValueOnce(new Error('디스크가 가득 찼어요'));
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    await user.keyboard('{Control>}s{/Control}');
    expect(await screen.findByText('저장하지 못했어요: 디스크가 가득 찼어요. 편집 내용은 그대로 있어요.')).toBeTruthy();
    expect(dot('PL_CHARACTER')).toBeTruthy();
    expect(await inputAt(user, 'A1')).toBe('x');
  });

  it('저장 안 한 테이블이 있으면 창을 닫을 때 beforeunload로 막는다', async () => {
    const { user, deps } = setup();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(deps.writeTable).toHaveBeenCalled());
    await waitFor(() => expect(dot('PL_CHARACTER')).toBeNull());
    const saved = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(saved);
    expect(saved.defaultPrevented).toBe(false);
  });

  it('그리드에 입력 중인(확정 전) 글자가 원래 값과 다르면 beforeunload로 막는다', async () => {
    const { user } = setup();
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'y');
    const typing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(typing);
    expect(typing.defaultPrevented).toBe(true);
    await user.keyboard('{Escape}');
    const cancelled = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cancelled);
    expect(cancelled.defaultPrevented).toBe(false);
  });

  it('수식줄에 고치는 중인 글자도 beforeunload로 막는다', async () => {
    const { user } = setup();
    await openTable(user, 'PL_CHARACTER');
    await user.click(screen.getByLabelText('수식'));
    await user.keyboard('5');
    const typing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(typing);
    expect(typing.defaultPrevented).toBe(true);
    await user.keyboard('{Escape}');
    const cancelled = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cancelled);
    expect(cancelled.defaultPrevented).toBe(false);
  });

  it('저장이 겹쳐도 파일은 한 번에 하나씩만 쓴다', async () => {
    const { user, deps } = setup();
    let inFlight = 0;
    let max = 0;
    const gates: (() => void)[] = [];
    deps.writeTable.mockImplementation(async () => {
      inFlight++;
      max = Math.max(max, inFlight);
      await new Promise<void>((r) => gates.push(r));
      inFlight--;
    });
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(gates).toHaveLength(1));
    await typeIn(user, 'y{Enter}');
    await user.keyboard('{Control>}s{/Control}');
    await user.keyboard('{Control>}s{/Control}');
    gates[0]();
    await waitFor(() => expect(gates).toHaveLength(2));
    gates[1]();
    await waitFor(() => expect(dot('PL_CHARACTER')).toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(deps.writeTable).toHaveBeenCalledTimes(2);
    expect(max).toBe(1);
  });

  it('저장 안 한 테이블이 있으면 작업 폴더를 바꾸기 전에 묻는다', async () => {
    const { user, onChangeWorkspace } = setup();
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.click(screen.getByRole('button', { name: '파일' }));
    await user.click(screen.getByRole('menuitem', { name: '작업 폴더 바꾸기' }));
    expect(confirm).toHaveBeenCalled();
    expect(onChangeWorkspace).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: '파일' }));
    await user.click(screen.getByRole('menuitem', { name: '작업 폴더 바꾸기' }));
    expect(onChangeWorkspace).toHaveBeenCalledTimes(1);
  });
});

describe('Shell 내보내기', () => {
  it('[내보내기]는 내보내기 창을 띄우고 닫을 수 있다', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    const dialog = screen.getByRole('dialog', { name: 'JSON 내보내기' });
    expect(within(dialog).getByRole('checkbox', { name: 'PL_STAGE' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('저장 안 한 테이블은 내보내기 전에 저장한다', async () => {
    const { user, deps, onExport } = setup();
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '내보내기' }));
    expect(await screen.findByText('성공 2')).toBeTruthy();
    expect(deps.writeTable).toHaveBeenCalledTimes(1);
    expect(deps.writeTable.mock.invocationCallOrder[0]).toBeLessThan(onExport.mock.invocationCallOrder[0]);
    expect(onExport.mock.calls[0][1]).toEqual(['PL_CHARACTER', 'PL_STAGE']);
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(dot('PL_CHARACTER')).toBeNull();
  });

  it('저장이 실패한 테이블은 내보내지 않고 결과에 그렇게 적는다', async () => {
    const { user, deps, onExport } = setup();
    deps.writeTable.mockRejectedValueOnce(new Error('잠김'));
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    await user.click(screen.getByRole('button', { name: '내보내기' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '내보내기' }));
    expect(await screen.findByText('저장 실패로 내보내지 않음')).toBeTruthy();
    expect(screen.getByText('성공 1')).toBeTruthy();
    expect(screen.getByText('실패 1')).toBeTruthy();
    expect(onExport.mock.calls[0][1]).toEqual(['PL_STAGE']);
    // 결과는 목록 순서
    const names = [...document.querySelectorAll('.result-list .item-name')].map((e) => e.textContent);
    expect(names).toEqual(['PL_CHARACTER.json', 'PL_STAGE.json']);
  });

  it('tablemanager.json이 깨졌으면 내보내기를 막고 그 오류를 보인다', () => {
    setup({ folder: project({ settingsError: 'tablemanager.json 형식이 맞지 않아요: 3행' }) });
    expect(screen.getByText('tablemanager.json 형식이 맞지 않아요: 3행')).toBeTruthy();
    expect((screen.getByRole('button', { name: '내보내기' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Shell 새 테이블', () => {
  it('이름을 넣으면 기본 시트 하나로 파일을 만들고 목록 끝에 더해 연다', async () => {
    const { user, deps } = setup();
    await user.click(screen.getByRole('button', { name: '새 테이블' }));
    await user.type(screen.getByLabelText('새 테이블 이름'), 'PL_ITEM{Enter}');
    await screen.findByLabelText('수식');
    expect(deps.writeTable).toHaveBeenCalledWith(expect.anything(), 'PL_ITEM', {
      format: 'tablemanager-table',
      version: 1,
      sheets: [{ name: 'Sheet1', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] }],
    });
    expect(deps.writeSettings.mock.calls[0][1].tables).toEqual(['PL_CHARACTER', 'PL_STAGE', 'PL_ITEM']);
    const list = screen.getByRole('list', { name: '테이블' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['PL_CHARACTER', 'PL_STAGE', 'PL_ITEM']);
    expect(dot('PL_ITEM')).toBeNull();
  });

  it('이미 있는 이름이나 쓸 수 없는 이름은 만들지 않는다', async () => {
    const { user, deps } = setup();
    await user.click(screen.getByRole('button', { name: '새 테이블' }));
    const input = screen.getByLabelText('새 테이블 이름');
    await user.type(input, 'pl_stage{Enter}');
    expect(await screen.findByText('같은 이름의 테이블이 이미 있어요')).toBeTruthy();
    await user.clear(input);
    await user.type(input, 'A/B{Enter}');
    expect(await screen.findByText(/쓸 수 없는 글자/)).toBeTruthy();
    expect(deps.writeTable).not.toHaveBeenCalled();
    expect(deps.writeSettings).not.toHaveBeenCalled();
  });

  it('tablemanager.json이 깨졌으면 새 테이블을 만들지 않는다', async () => {
    const { user, deps } = setup({ folder: project({ settingsError: '깨짐' }) });
    await user.click(screen.getByRole('button', { name: '새 테이블' }));
    await user.type(screen.getByLabelText('새 테이블 이름'), 'PL_ITEM{Enter}');
    expect(await screen.findByText(/tablemanager.json 형식이 맞지 않아/)).toBeTruthy();
    expect(deps.writeTable).not.toHaveBeenCalled();
  });
});

describe('Shell 편집 화면 연결', () => {
  it('시트를 더한 뒤 되돌리면 남은 시트로 돌아간다', async () => {
    const { user } = setup();
    await openTable(user, 'PL_CHARACTER');
    await user.click(screen.getByRole('button', { name: '시트 추가' }));
    expect(screen.getByRole('tab', { name: 'Sheet2' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('button', { name: '편집' }));
    await user.click(screen.getByRole('menuitem', { name: '되돌리기' }));
    expect(screen.queryByRole('tab', { name: 'Sheet2' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'S' }).getAttribute('aria-selected')).toBe('true');
    expect(cell('A5')?.textContent).toBe('100');
  });

  it('상태줄 오류를 누르면 그 셀로 간다', async () => {
    const { user } = setup({ files: { PL_CHARACTER: docOf([[1], [], ['번호'], ['id'], [1], [2], ['=1/0']]), PL_STAGE: null } });
    await openTable(user, 'PL_CHARACTER');
    await user.click(screen.getByRole('button', { name: '오류 1개' }));
    expect(address()).toBe('A7');
  });

  it('편집 메뉴의 찾기는 찾기 창을 연다', async () => {
    const { user } = setup();
    await openTable(user, 'PL_CHARACTER');
    await user.click(screen.getByRole('button', { name: '편집' }));
    await user.click(screen.getByRole('menuitem', { name: '찾기' }));
    expect(screen.getByRole('search')).toBeTruthy();
  });
});

describe('Shell 엑셀에서 가져오기', () => {
  function importDeps(files: Record<string, FileValue>, newDoc: KgtmDoc): Partial<ImportDeps> {
    return {
      pickXlsx: vi.fn(async () => [{ name: 'PL_CHARACTER', data: new ArrayBuffer(0) }]),
      tableExists: vi.fn(async () => true),
      confirmOverwrite: vi.fn(async () => true),
      importXlsx: vi.fn(() => ({ doc: newDoc, cached: new Map() })) as unknown as ImportDeps['importXlsx'],
      writeTable: vi.fn(async (_p, name, doc) => {
        files[name] = doc;
      }),
      writeSettings: vi.fn(async () => {}),
      buildImportReport: vi.fn(() => ({ mismatches: [], unsupported: [] })),
    };
  }

  async function runImport(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: '엑셀에서 가져오기' }));
    await user.click(await screen.findByRole('button', { name: '엑셀 파일 고르기' }));
    await user.click(await screen.findByRole('button', { name: '모두 가져오기' }));
    await user.click(await screen.findByRole('button', { name: '확인' }));
  }

  it('가져오기가 끝나면 목록을 다시 읽고, 열려 있던 테이블은 편집이 없으면 다시 연다', async () => {
    const files: Record<string, FileValue> = { PL_CHARACTER: docOf([[1], [], [], [], [100]]), PL_STAGE: docOf([[1]]) };
    const newDoc = docOf([[1], [], [], [], [999]]);
    const refreshed = project({ tables: ['PL_CHARACTER', 'PL_STAGE', 'PL_NEW'] });
    const { user, deps } = setup({ files, importDeps: importDeps(files, newDoc) });
    deps.openFolder.mockResolvedValue(refreshed);
    await openTable(user, 'PL_CHARACTER');
    await runImport(user);
    await waitFor(() => expect(cell('A5')?.textContent).toBe('999'));
    expect(deps.openFolder).toHaveBeenCalledWith(ROOT);
    expect(tableButton('PL_NEW')).toBeTruthy();
  });

  it('덮어쓴 테이블에 저장 안 한 편집이 있으면 묻고, 취소하면 편집을 남긴다', async () => {
    const files: Record<string, FileValue> = { PL_CHARACTER: docOf([[1], [], [], [], [100]]), PL_STAGE: docOf([[1]]) };
    const { user, deps } = setup({ files, importDeps: importDeps(files, docOf([[1], [], [], [], [999]])) });
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await runImport(user);
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0]).toContain('PL_CHARACTER');
    expect(await inputAt(user, 'A1')).toBe('x');
    expect(dot('PL_CHARACTER')).toBeTruthy();
    expect(deps.readTable.mock.calls.filter((c) => c[1] === 'PL_CHARACTER')).toHaveLength(1);
  });

  it('묻는 말에 확인하면 가져온 내용으로 다시 연다', async () => {
    const files: Record<string, FileValue> = { PL_CHARACTER: docOf([[1], [], [], [], [100]]), PL_STAGE: docOf([[1]]) };
    const { user } = setup({ files, importDeps: importDeps(files, docOf([[1], [], [], [], [999]])) });
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await runImport(user);
    await waitFor(() => expect(cell('A5')?.textContent).toBe('999'));
    expect(dot('PL_CHARACTER')).toBeNull();
  });
});

describe('Shell 가져오기와 이름 대소문자·읽는 중', () => {
  function deps2(files: Record<string, FileValue>, picked: string, newDoc: KgtmDoc): Partial<ImportDeps> {
    return {
      pickXlsx: vi.fn(async () => [{ name: picked, data: new ArrayBuffer(0) }]),
      tableExists: vi.fn(async (_p, name) => name in files),
      confirmOverwrite: vi.fn(async () => true),
      importXlsx: vi.fn(() => ({ doc: newDoc, cached: [] })) as unknown as ImportDeps['importXlsx'],
      writeTable: vi.fn(async (_p, name, doc) => {
        files[name] = doc;
      }),
      writeSettings: vi.fn(async () => {}),
      buildImportReport: vi.fn(() => ({ mismatches: [], unsupported: [] })),
    };
  }

  async function runImport(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: '엑셀에서 가져오기' }));
    await user.click(await screen.findByRole('button', { name: '엑셀 파일 고르기' }));
    await user.click(await screen.findByRole('button', { name: '모두 가져오기' }));
    await user.click(await screen.findByRole('button', { name: '확인' }));
  }

  it('목록의 PL_Character에 PL_CHARACTER.xlsx를 가져오면 목록은 하나, 편집이 있으면 묻는다', async () => {
    const files: Record<string, FileValue> = { PL_Character: docOf([[1], [], [], [], [100]]) };
    const { user, deps } = setup({
      files,
      folder: project({ tables: ['PL_Character'] }),
      importDeps: deps2(files, 'PL_CHARACTER', docOf([[1], [], [], [], [999]])),
    });
    await openTable(user, 'PL_Character');
    await typeIn(user, 'x{Enter}');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await runImport(user);
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0]).toContain('PL_Character');
    expect(Object.keys(files)).toEqual(['PL_Character']);
    expect((deps.importDeps.writeSettings as ReturnType<typeof vi.fn>).mock.calls[0][1].tables).toEqual(['PL_Character']);
    const list = screen.getByRole('list', { name: '테이블' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['PL_Character']);
    expect(dot('PL_Character')).toBeTruthy();
  });

  it('목록의 PL_Character에 PL_CHARACTER.xlsx를 가져오면 편집 없는 열린 테이블은 다시 연다', async () => {
    const files: Record<string, FileValue> = { PL_Character: docOf([[1], [], [], [], [100]]) };
    const { user } = setup({
      files,
      folder: project({ tables: ['PL_Character'] }),
      importDeps: deps2(files, 'PL_CHARACTER', docOf([[1], [], [], [], [999]])),
    });
    await openTable(user, 'PL_Character');
    await runImport(user);
    await waitFor(() => expect(cell('A5')?.textContent).toBe('999'));
  });

  it('읽는 중이던 테이블을 가져오기가 바꾸면, 늦게 끝난 옛 읽기를 버리고 다시 읽는다', async () => {
    const files: Record<string, FileValue> = {
      PL_CHARACTER: docOf([[1], [], [], [], [100]]),
      PL_STAGE: docOf([[1], [], [], [], [200]]),
    };
    const { user, deps } = setup({ files, importDeps: deps2(files, 'PL_STAGE', docOf([[1], [], [], [], [999]])) });
    let finish: (d: KgtmDoc) => void = () => {};
    deps.readTable.mockImplementationOnce(() => new Promise<KgtmDoc | null>((r) => (finish = r)));
    await user.click(tableButton('PL_STAGE'));
    await openTable(user, 'PL_CHARACTER');
    await runImport(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    finish(docOf([[1], [], [], [], [200]]));
    await new Promise((r) => setTimeout(r, 0));
    await openTable(user, 'PL_STAGE');
    await waitFor(() => expect(cell('A5')?.textContent).toBe('999'));
  });
});

describe('Shell 밖에서 바뀐 파일', () => {
  it('저장 전에 파일이 다른 곳에서 바뀌었으면 묻고, 취소하면 쓰지 않고 편집을 남긴다', async () => {
    const PROMPT = '다른 곳에서 이 테이블 파일이 바뀌었어요. 덮어쓸까요?';
    const data = dir({ 'PL_CHARACTER.kgtm': serializeKgtm(docOf([[1], [], [], [], [100]])) });
    const root = dir({ Data: data });
    const folder: ProjectFolder = { ...project({ tables: ['PL_CHARACTER'] }), root: handle(root) };
    const deps = {
      readTable,
      writeTable,
      tableStamp,
      writeSettings: vi.fn(async () => {}),
      tableExists: vi.fn(async () => true),
      openFolder: vi.fn(async () => folder),
      launchedTableName: vi.fn(async () => null),
      importDeps: {} as ImportDeps,
    };
    render(
      <Shell
        folder={folder}
        deps={deps as ShellDeps}
        assets={{ ready: false, needsPermission: false }}
        assetsWarning=""
        onPickAssets={vi.fn()}
        onRegrantAssets={vi.fn()}
        images={null}
        onExport={vi.fn(async () => [])}
        onChangeWorkspace={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    const file = () => (data as Dir).children.get('PL_CHARACTER.kgtm') as string;
    await openTable(user, 'PL_CHARACTER');
    await typeIn(user, 'x{Enter}');
    touch(data, 'PL_CHARACTER.kgtm', 'EXTERNAL');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.keyboard('{Control>}s{/Control}');
    expect(await screen.findByText(/^저장하지 못했어요: .*편집 내용은 그대로 있어요\.$/)).toBeTruthy();
    expect(confirm).toHaveBeenCalledWith(PROMPT);
    expect(file()).toBe('EXTERNAL');
    expect(dot('PL_CHARACTER')).toBeTruthy();

    confirm.mockReturnValue(true);
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(dot('PL_CHARACTER')).toBeNull());
    expect(file()).toContain('"x"');

    // 내가 저장한 뒤에는 다시 묻지 않는다.
    confirm.mockClear();
    await typeIn(user, 'y{Enter}');
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(dot('PL_CHARACTER')).toBeNull());
    expect(confirm).not.toHaveBeenCalled();
    expect(file()).toContain('"y"');
  });
});

describe('Shell 키보드', () => {
  it('Ctrl+S는 브라우저 저장 창을 막는다', async () => {
    const { user } = setup();
    await openTable(user, 'PL_CHARACTER');
    const ev = fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(ev).toBe(false);
  });
});
