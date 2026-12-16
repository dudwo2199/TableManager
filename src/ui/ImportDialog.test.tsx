import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ImportDialog, { type ImportDeps } from './ImportDialog';
import type { KgtmDoc } from '../kgtm/types';
import type { OpenedFolder } from '../platform/project';
import { parseSettings, type ProjectSettings } from '../project/settings';
import type { ImportReport } from '../xlsx/importReport';

afterEach(cleanup);

const ROOT = { name: 'GameData' } as unknown as FileSystemDirectoryHandle;
const BUF = new ArrayBuffer(8);
const NO_REPORT: ImportReport = { mismatches: [], unsupported: [] };

function legacy(tables = ['PL_A', 'PL_B']): OpenedFolder {
  return { kind: 'legacy', root: ROOT, tables, copyDir: '0_Common/TableDataJ' };
}

function project(over: { settings?: Partial<ProjectSettings>; settingsError?: string | null } = {}): OpenedFolder {
  return {
    kind: 'project',
    root: ROOT,
    settings: { ...parseSettings('{}'), tables: ['OLD'], ...over.settings },
    settingsError: over.settingsError ?? null,
  };
}

function makeDeps(o: { missing?: string[]; existing?: string[]; confirm?: boolean; report?: ImportReport; picked?: string[] } = {}) {
  return {
    readDataXlsx: vi.fn(async (_r: unknown, _d: string, name: string) => ((o.missing ?? []).includes(name) ? null : BUF)),
    tableExists: vi.fn(async (_p: unknown, name: string) => (o.existing ?? []).includes(name)),
    writeTable: vi.fn(async () => {}),
    writeSettings: vi.fn(async () => {}),
    confirmOverwrite: vi.fn(async () => o.confirm ?? true),
    pickXlsx: vi.fn(async () => (o.picked ?? []).map((name) => ({ name, data: BUF }))),
    importXlsx: vi.fn(() => ({ doc: {} as KgtmDoc, cached: [] })),
    buildImportReport: vi.fn(() => o.report ?? NO_REPORT),
  } satisfies Record<string, unknown> as unknown as ImportDeps & Record<keyof ImportDeps, ReturnType<typeof vi.fn>>;
}

describe('ImportDialog', () => {
  it('엑셀 파일을 지우지 않는다는 문구가 보인다', () => {
    render(<ImportDialog folder={legacy()} deps={makeDeps()} onDone={() => {}} />);
    expect(screen.getByText('엑셀 파일은 지우지 않아요.')).toBeTruthy();
  });

  it('legacy: 테이블이 모두 체크되어 있고 모두 가져오면 두 번 쓰고 설정은 한 번 쓴다', async () => {
    const deps = makeDeps();
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<ImportDialog folder={legacy()} deps={deps} onDone={onDone} />);
    expect((screen.getByRole('checkbox', { name: 'PL_A' }) as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole('button', { name: '모두 가져오기' }));
    expect(await screen.findByText('성공 2')).toBeTruthy();
    expect(deps.writeTable).toHaveBeenCalledTimes(2);
    expect(deps.writeSettings).toHaveBeenCalledTimes(1);
    const written = deps.writeSettings.mock.calls[0][1] as ProjectSettings;
    expect(written.tables).toEqual(['PL_A', 'PL_B']);
    expect(written.unity.copyDir).toBe('0_Common/TableDataJ');
    await user.click(screen.getByRole('button', { name: '확인' }));
    expect(onDone).toHaveBeenCalledWith(written, ['PL_A', 'PL_B']);
  });

  it('xlsx가 없는 테이블은 실패로 남고 settings.tables에는 성공한 것만 들어간다', async () => {
    const deps = makeDeps({ missing: ['PL_X'] });
    const user = userEvent.setup();
    render(<ImportDialog folder={legacy(['PL_A', 'PL_X'])} deps={deps} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: '모두 가져오기' }));
    expect(await screen.findByText('Data/PL_X.xlsx 파일 없음')).toBeTruthy();
    expect(screen.getByText('성공 1')).toBeTruthy();
    expect(screen.getByText('실패 1')).toBeTruthy();
    expect(deps.writeTable).toHaveBeenCalledTimes(1);
    expect((deps.writeSettings.mock.calls[0][1] as ProjectSettings).tables).toEqual(['PL_A']);
  });

  it('이미 있는 .kgtm은 한 번에 묻고, 거절하면 아무것도 쓰지 않는다', async () => {
    const deps = makeDeps({ existing: ['PL_A', 'PL_B'], confirm: false });
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<ImportDialog folder={legacy()} deps={deps} onDone={onDone} />);
    await user.click(screen.getByRole('button', { name: '모두 가져오기' }));
    expect(await screen.findByText(/아무것도 쓰지 않았어요/)).toBeTruthy();
    expect(deps.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(deps.confirmOverwrite).toHaveBeenCalledWith(['PL_A', 'PL_B']);
    expect(deps.writeTable).not.toHaveBeenCalled();
    expect(deps.writeSettings).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('덮어쓰기를 허락하면 쓴다', async () => {
    const deps = makeDeps({ existing: ['PL_A'], confirm: true });
    const user = userEvent.setup();
    render(<ImportDialog folder={legacy()} deps={deps} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: '모두 가져오기' }));
    await screen.findByText('성공 2');
    expect(deps.confirmOverwrite).toHaveBeenCalledWith(['PL_A']);
    expect(deps.writeTable).toHaveBeenCalledTimes(2);
  });

  it('보고서에 모르는 함수 이름과 셀, 다른 계산값이 보인다', async () => {
    const report: ImportReport = {
      mismatches: [{ sheet: 'Main', cell: 'C3', excel: '10', engine: '12' }],
      unsupported: [{ name: 'XLOOKUP', cells: ['Main!B2', 'Sub!D4'] }],
    };
    const user = userEvent.setup();
    render(<ImportDialog folder={legacy(['PL_A'])} deps={makeDeps({ report })} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: '모두 가져오기' }));
    expect(await screen.findByText('XLOOKUP')).toBeTruthy();
    expect(screen.getByText(/Main!B2, Sub!D4/)).toBeTruthy();
    expect(screen.getByText('C3')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
  });

  it('읽지 못한 tablemanager.json은 덮어쓰지 않고 안내한다', async () => {
    const deps = makeDeps({ picked: ['NEW_T'] });
    const user = userEvent.setup();
    render(<ImportDialog folder={project({ settingsError: 'tablemanager.json 형식이 맞지 않아요: JSON으로 읽을 수 없어요' })} deps={deps} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: '엑셀 파일 고르기' }));
    await user.click(await screen.findByRole('button', { name: '모두 가져오기' }));
    expect(await screen.findByText(/tablemanager.json 형식이 맞지 않아 목록을 갱신하지 못했어요/)).toBeTruthy();
    expect(deps.writeTable).toHaveBeenCalledTimes(1);
    expect(deps.writeSettings).not.toHaveBeenCalled();
  });

  it('잘못된 테이블 이름은 읽고 쓰기 전에 실패로 처리한다', async () => {
    const deps = makeDeps({ picked: ['', 'a/b', 'c:d', 'GOOD'] });
    const user = userEvent.setup();
    render(<ImportDialog folder={project()} deps={deps} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: '엑셀 파일 고르기' }));
    await user.click(await screen.findByRole('button', { name: '모두 가져오기' }));
    expect(await screen.findByText('성공 1')).toBeTruthy();
    expect(screen.getByText('실패 3')).toBeTruthy();
    expect(screen.getByText('테이블 이름이 비어 있어요')).toBeTruthy();
    expect(screen.getAllByText(/테이블 이름에 쓸 수 없는 글자가 있어요/)).toHaveLength(2);
    expect(deps.writeTable).toHaveBeenCalledTimes(1);
    expect(deps.writeTable.mock.calls[0][1]).toBe('GOOD');
    expect(deps.tableExists).toHaveBeenCalledTimes(1);
  });

  it('project: 고른 파일의 새 이름을 기존 tables 뒤에 더해 저장한다', async () => {
    const deps = makeDeps({ picked: ['OLD', 'NEW_T'], existing: ['OLD'] });
    const user = userEvent.setup();
    render(<ImportDialog folder={project()} deps={deps} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: '엑셀 파일 고르기' }));
    await user.click(await screen.findByRole('button', { name: '모두 가져오기' }));
    await screen.findByText('성공 2');
    expect((deps.writeSettings.mock.calls[0][1] as ProjectSettings).tables).toEqual(['OLD', 'NEW_T']);
    expect(deps.readDataXlsx).not.toHaveBeenCalled();
  });
});
