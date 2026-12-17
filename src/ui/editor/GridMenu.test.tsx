import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TableModel } from '../../editor/model';
import type { KgtmCell, KgtmDoc } from '../../kgtm/types';
import Grid, { type Selection } from './Grid';
import StatusBar, { useNotice } from './StatusBar';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const VIEWPORT = { width: 800, height: 300 };

function docOf(rows: KgtmCell[][], rows2: KgtmCell[][] = []): KgtmDoc {
  const sheet = (name: string, r: KgtmCell[][]) => ({ name, columns: [], frozen: { rows: 4, cols: 0 }, rows: r });
  return { format: 'tablemanager-table', version: 1, sheets: [sheet('S', rows), sheet('T', rows2)] };
}

const tableRows = (data: KgtmCell[][]): KgtmCell[][] => [[1, 1, 0], [], ['번호', '값', '메모'], ['id', 'value', 'memo'], ...data];

function Editor({ model }: { model: TableModel }) {
  const [sheet, setSheet] = useState(model.sheets[0].id);
  const [sel, setSel] = useState<Selection>({ row: 5, col: 1, row2: 5, col2: 1 });
  const [notice, show] = useNotice();
  return (
    <>
      <button type="button" onClick={() => setSheet(model.sheets[1].id)}>
        T로
      </button>
      <Grid model={model} sheet={sheet} selection={sel} onSelect={setSel} onNotice={show} viewport={VIEWPORT} />
      <StatusBar model={model} sheet={sheet} onGoTo={(row, col) => setSel({ row, col, row2: row, col2: col })} notice={notice} />
    </>
  );
}

function setup(rows: KgtmCell[][], rows2: KgtmCell[][] = []) {
  const model = TableModel.open(docOf(rows, rows2));
  render(<Editor model={model} />);
  return { model, sheet: model.sheets[0].id, user: userEvent.setup() };
}

const cell = (addr: string) => document.querySelector<HTMLTableCellElement>(`td[data-addr="${addr}"]`)!;
const rowHead = (r: number) => document.querySelector<HTMLElement>(`th[data-row="${r}"]`)!;
const colHead = (c: number) => document.querySelector<HTMLElement>(`th[data-col="${c}"]`)!;
const editor = () => document.querySelector<HTMLInputElement>('input.grid-editor')!;
const items = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map((b) => b.textContent);
const choose = (name: string) => userEvent.click(screen.getByRole('menuitem', { name }));
const status = () => screen.getByRole('status').textContent;

function fakeClipboard(text = '') {
  const store = new Map<string, string>([['text/plain', text]]);
  return {
    setData: (type: string, value: string) => void store.set(type, value),
    getData: (type: string) => store.get(type) ?? '',
    text: () => store.get('text/plain') ?? '',
  };
}

describe('행 번호 메뉴', () => {
  it('메뉴 항목', async () => {
    const { user } = setup(tableRows([['a'], ['b']]));
    await user.pointer({ keys: '[MouseRight]', target: rowHead(5) });
    expect(items()).toEqual(['위에 행 삽입', '아래에 행 삽입', '행 삭제', '여기까지 틀 고정', '틀 고정 풀기']);
  });

  it('위에 행 삽입 / 아래에 행 삽입 / 행 삭제는 각각 되돌리기 하나', async () => {
    const { user, model, sheet } = setup(tableRows([['a'], ['b']]));
    await user.pointer({ keys: '[MouseRight]', target: rowHead(5) });
    await choose('위에 행 삽입');
    expect([5, 6, 7].map((r) => model.input(sheet, r, 1))).toEqual([null, 'a', 'b']);
    model.undo();
    expect(model.input(sheet, 5, 1)).toBe('a');

    await user.pointer({ keys: '[MouseRight]', target: rowHead(5) });
    await choose('아래에 행 삽입');
    expect([5, 6, 7].map((r) => model.input(sheet, r, 1))).toEqual(['a', null, 'b']);
    expect(model.canUndo).toBe(true);
    model.undo();

    await user.pointer({ keys: '[MouseRight]', target: rowHead(5) });
    await choose('행 삭제');
    expect([5, 6].map((r) => model.input(sheet, r, 1))).toEqual(['b', null]);
    model.undo();
    expect(model.input(sheet, 5, 1)).toBe('a');
    model.undo();
    expect(model.canUndo).toBe(false);
  });

  it('고른 여러 행 위에서 열면 그 행 수만큼 삽입·삭제한다', async () => {
    const { user, model, sheet } = setup(tableRows([['a'], ['b'], ['c']]));
    // 5행을 오른쪽 클릭해 한 줄을 고르고 메뉴를 닫은 뒤, 6행까지 넓힌다.
    await user.pointer({ keys: '[MouseRight]', target: rowHead(5) });
    await user.keyboard('{Escape}');
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await user.pointer({ keys: '[MouseRight]', target: rowHead(5) });
    await choose('행 삭제');
    expect([5, 6].map((r) => model.input(sheet, r, 1))).toEqual(['c', null]);
  });

  it('여기까지 틀 고정 / 틀 고정 풀기', async () => {
    const { user, model, sheet } = setup(tableRows([['a'], ['b']]));
    await user.pointer({ keys: '[MouseRight]', target: rowHead(6) });
    await choose('여기까지 틀 고정');
    expect(model.frozen(sheet)).toEqual({ rows: 6, cols: 0 });
    await user.pointer({ keys: '[MouseRight]', target: rowHead(6) });
    await choose('틀 고정 풀기');
    expect(model.frozen(sheet)).toEqual({ rows: 0, cols: 0 });
  });

  it('오른쪽 클릭하면 그 행을 고른다', async () => {
    const { user } = setup(tableRows([['a'], ['b']]));
    await user.pointer({ keys: '[MouseRight]', target: rowHead(6) });
    expect(cell('A6').classList.contains('sel')).toBe(true);
    expect(cell('B6').classList.contains('sel')).toBe(true);
    expect(cell('A5').classList.contains('sel')).toBe(false);
  });
});

describe('열 머리 메뉴', () => {
  it('메뉴 항목', async () => {
    const { user } = setup(tableRows([['a', 'b']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(2) });
    expect(items()).toEqual(['왼쪽에 열 삽입', '오른쪽에 열 삽입', '열 삭제', '열 설정…', '여기까지 틀 고정']);
  });

  it('왼쪽·오른쪽에 열 삽입, 열 삭제(참조 자동 보정)', async () => {
    const { user, model, sheet } = setup(tableRows([['a', 'b', '=B5']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(2) });
    await choose('왼쪽에 열 삽입');
    expect([1, 2, 3, 4].map((c) => model.input(sheet, 5, c))).toEqual(['a', null, 'b', '=C5']);
    model.undo();
    await user.pointer({ keys: '[MouseRight]', target: colHead(2) });
    await choose('오른쪽에 열 삽입');
    expect([1, 2, 3, 4].map((c) => model.input(sheet, 5, c))).toEqual(['a', 'b', null, '=B5']);
    model.undo();
    await user.pointer({ keys: '[MouseRight]', target: colHead(1) });
    await choose('열 삭제');
    expect([1, 2].map((c) => model.input(sheet, 5, c))).toEqual(['b', '=A5']);
  });

  it('여기까지 틀 고정은 그 열까지 고정한다', async () => {
    const { user, model, sheet } = setup(tableRows([['a', 'b']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(2) });
    await choose('여기까지 틀 고정');
    expect(model.frozen(sheet)).toEqual({ rows: 4, cols: 2 });
    model.undo();
    expect(model.frozen(sheet)).toEqual({ rows: 4, cols: 0 });
  });

  it('열 설정…: 너비와 이미지 타입·폴더를 한 번에 저장한다(되돌리기 하나)', async () => {
    const { user, model, sheet } = setup(tableRows([['a', 'b']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(2) });
    await choose('열 설정…');
    const dlg = screen.getByRole('dialog', { name: 'B열 설정' });
    expect((within(dlg).getByLabelText('이미지 폴더') as HTMLInputElement).disabled).toBe(true);
    await user.type(within(dlg).getByLabelText('너비'), '160');
    await user.selectOptions(within(dlg).getByLabelText('타입'), '이미지');
    await user.type(within(dlg).getByLabelText('이미지 폴더'), 'Icons');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(model.columns(sheet)[1]).toEqual({ width: 160, type: 'image', imageDir: 'Icons' });
    model.undo();
    expect(model.columns(sheet)).toEqual([]);
  });

  it('열 설정…: 너비가 잘못이면 오류 문구를 보이고 저장하지 않는다', async () => {
    const { user, model, sheet } = setup(tableRows([['a']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(1) });
    await choose('열 설정…');
    await user.type(screen.getByLabelText('너비'), '5');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('alert').textContent).toContain('너비는');
    expect(model.columns(sheet)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('열 설정…: 이미지 폴더는 Assets 기준으로 정리해 저장한다', async () => {
    const { user, model, sheet } = setup(tableRows([['a']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(1) });
    await choose('열 설정…');
    await user.selectOptions(screen.getByLabelText('타입'), '이미지');
    await user.type(screen.getByLabelText('이미지 폴더'), 'Assets/Icons/');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(model.columns(sheet)[0]).toEqual({ type: 'image', imageDir: 'Icons' });
  });

  it('열 설정…: 이미지 폴더가 Assets 밖이면 오류 문구를 보이고 저장하지 않는다', async () => {
    const { user, model, sheet } = setup(tableRows([['a']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(1) });
    await choose('열 설정…');
    await user.selectOptions(screen.getByLabelText('타입'), '이미지');
    await user.type(screen.getByLabelText('이미지 폴더'), '../x');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('alert').textContent).toContain('이미지 폴더는 Assets 안의 상대 경로로');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(model.columns(sheet)).toEqual([]);
  });

  it('열 설정…: 이미지 폴더에 Assets만 적으면 비운 것과 같다', async () => {
    const { user, model, sheet } = setup(tableRows([['a']]));
    await user.pointer({ keys: '[MouseRight]', target: colHead(1) });
    await choose('열 설정…');
    await user.selectOptions(screen.getByLabelText('타입'), '이미지');
    await user.type(screen.getByLabelText('이미지 폴더'), 'Assets');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(model.columns(sheet)[0]).toEqual({ type: 'image' });
  });

  it('열 설정…: 일반으로 바꾸면 이미지 설정이 지워진다', async () => {
    const { user, model, sheet } = setup(tableRows([['a']]));
    model.setColumn(sheet, 1, { width: 120, type: 'image', imageDir: 'X' });
    await user.pointer({ keys: '[MouseRight]', target: colHead(1) });
    await choose('열 설정…');
    await user.selectOptions(screen.getByLabelText('타입'), '일반');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(model.columns(sheet)[0]).toEqual({ width: 120 });
  });
});

describe('열 머리 경계 끌기', () => {
  it('끄는 동안 너비가 바뀌어 보이고, 놓으면 한 번에 저장된다', () => {
    const { model, sheet } = setup(tableRows([['a', 'b']]));
    const handle = colHead(1).querySelector('.col-resize')!;
    fireEvent.mouseDown(handle, { clientX: 100, button: 0 });
    fireEvent.mouseMove(window, { clientX: 150 });
    expect(document.querySelectorAll('col')[1].getAttribute('style')).toContain('150px');
    expect(model.canUndo).toBe(false);
    fireEvent.mouseMove(window, { clientX: 180 });
    fireEvent.mouseUp(window, { clientX: 180 });
    expect(model.columns(sheet)[0]).toEqual({ width: 180 });
    expect(document.querySelectorAll('col')[1].getAttribute('style')).toContain('180px');
    model.undo();
    expect(model.columns(sheet)).toEqual([]);
  });

  it('너무 좁게는 못 줄이고, 그대로 놓으면 저장하지 않는다', () => {
    const { model, sheet } = setup(tableRows([['a']]));
    const handle = colHead(1).querySelector('.col-resize')!;
    fireEvent.mouseDown(handle, { clientX: 100, button: 0 });
    fireEvent.mouseUp(window, { clientX: 100 });
    expect(model.canUndo).toBe(false);
    fireEvent.mouseDown(handle, { clientX: 100, button: 0 });
    fireEvent.mouseUp(window, { clientX: -500 });
    expect(model.columns(sheet)[0]).toEqual({ width: 30 });
  });
});

describe('붙여넣기·잘라내기 거절 안내', () => {
  it('다른 시트로 잘라내 붙이면 안내하고 아무것도 바꾸지 않는다', async () => {
    const { user, model } = setup(tableRows([[5]]));
    await user.click(cell('A5'));
    const cb = fakeClipboard();
    fireEvent.cut(editor(), { clipboardData: cb });
    await user.click(screen.getByRole('button', { name: 'T로' }));
    await user.click(cell('A5'));
    fireEvent.paste(editor(), { clipboardData: cb });
    expect(status()).toContain('다른 시트로는 잘라내 붙일 수 없어요. 복사한 뒤 원본을 지워 주세요.');
    expect(model.canUndo).toBe(false);
    expect(model.input(model.sheets[0].id, 5, 1)).toBe(5);
  });

  it('엔진이 붙이기를 거부하면 이유와 함께 안내한다', async () => {
    const { user, model } = setup(tableRows([[5]]));
    vi.spyOn(model, 'pasteValues').mockImplementation(() => {
      throw new Error('엔진 거부');
    });
    await user.click(cell('A5'));
    fireEvent.paste(editor(), { clipboardData: fakeClipboard('1\t2') });
    expect(status()).toContain('붙여넣지 못했어요: 그 자리에는 붙일 수 없어요 (엔진 거부)');
  });

  it('같은 시트로 옮길 수 없는 잘라내기도 안내한다', async () => {
    const { user, model } = setup(tableRows([[5]]));
    await user.click(cell('A5'));
    const cb = fakeClipboard();
    fireEvent.cut(editor(), { clipboardData: cb });
    vi.spyOn(model, 'pasteInternal').mockReturnValue(null);
    await user.click(cell('B9'));
    fireEvent.paste(editor(), { clipboardData: cb });
    expect(status()).toContain('붙여넣지 못했어요:');
  });

  it('잘 붙으면 안내가 없다', async () => {
    const { user } = setup(tableRows([[5]]));
    await user.click(cell('A5'));
    fireEvent.paste(editor(), { clipboardData: fakeClipboard('7') });
    expect(status()).not.toContain('못했어요');
  });
});

describe('상태줄과 그리드 연결', () => {
  it('오류 개수를 누르면 그 셀을 고른다', async () => {
    const { user } = setup(tableRows([[1, 1], [2, '=1/0']]));
    await user.click(screen.getByRole('button', { name: '오류 1개' }));
    expect(cell('B6').classList.contains('active')).toBe(true);
  });
});
