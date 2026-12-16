import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TableModel } from '../../editor/model';
import type { KgtmDoc, KgtmSheet } from '../../kgtm/types';
import SheetTabs from './SheetTabs';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sheetOf = (name: string): KgtmSheet => ({ name, columns: [], frozen: { rows: 4, cols: 0 }, rows: [[1]] });
const docOf = (...names: string[]): KgtmDoc => ({
  format: 'tablemanager-table',
  version: 1,
  sheets: names.map(sheetOf),
});

function Harness({
  model,
  onSheet,
  onNotice,
}: {
  model: TableModel;
  onSheet?: (id: number) => void;
  onNotice?: (text: string) => void;
}) {
  const [sheet, setSheet] = useState(model.sheets[0].id);
  return (
    <SheetTabs
      model={model}
      sheet={sheet}
      onNotice={onNotice}
      onSheet={(id) => {
        setSheet(id);
        onSheet?.(id);
      }}
    />
  );
}

function setup(...names: string[]) {
  const model = TableModel.open(docOf(...names));
  const onSheet = vi.fn();
  const onNotice = vi.fn();
  render(<Harness model={model} onSheet={onSheet} onNotice={onNotice} />);
  return { model, onSheet, onNotice, user: userEvent.setup() };
}

const names = (model: TableModel) => model.sheets.map((s) => s.name);
const tab = (name: string | RegExp) => screen.getByRole('tab', { name });

describe('SheetTabs', () => {
  it('탭을 누르면 그 시트로 바뀐다', async () => {
    const { user, model, onSheet } = setup('PL_CHARACTER', 'Other');
    expect(tab('PL_CHARACTER').getAttribute('aria-selected')).toBe('true');
    await user.click(tab('Other'));
    expect(onSheet).toHaveBeenCalledWith(model.sheets[1].id);
    expect(tab('Other').getAttribute('aria-selected')).toBe('true');
  });

  it('def 시트 탭에는 (내보내지 않음)이 붙는다(대소문자·공백 무시)', () => {
    setup('PL_CHARACTER', ' DEF ');
    expect(tab(/DEF/).textContent).toContain('(내보내지 않음)');
    expect(tab('PL_CHARACTER').textContent).not.toContain('내보내지');
  });

  it('+를 누르면 시트가 하나 늘고 그 시트로 간다', async () => {
    const { user, model, onSheet } = setup('A');
    await user.click(screen.getByRole('button', { name: '시트 추가' }));
    expect(model.sheets).toHaveLength(2);
    expect(onSheet).toHaveBeenCalledWith(model.sheets[1].id);
    expect(model.canUndo).toBe(true);
  });

  it('더블클릭으로 이름을 바꾼다', async () => {
    const { user, model } = setup('A', 'B');
    await user.dblClick(tab('A'));
    const input = screen.getByLabelText('시트 이름');
    await user.clear(input);
    await user.type(input, 'Heroes{Enter}');
    expect(names(model)).toEqual(['Heroes', 'B']);
    expect(screen.queryByLabelText('시트 이름')).toBeNull();
    expect(tab('Heroes')).toBeTruthy();
  });

  it('이미 있는 이름(대소문자 달라도)이면 오류 문구를 보이고 이름은 그대로, 입력은 이어 간다', async () => {
    const { user, model } = setup('A', 'B');
    await user.dblClick(tab('A'));
    const input = screen.getByLabelText('시트 이름');
    await user.clear(input);
    await user.type(input, 'b{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('같은 이름의 시트가 이미 있어요.');
    expect(names(model)).toEqual(['A', 'B']);
    expect(screen.getByLabelText('시트 이름')).toBeTruthy();
    await user.type(screen.getByLabelText('시트 이름'), 'c{Enter}');
    expect(names(model)).toEqual(['bc', 'B']);
  });

  it('다른 곳을 눌러 닫을 때 이름이 안 되면 그대로 두고 그 까닭을 알린다', async () => {
    const { user, model, onNotice } = setup('A', 'B');
    await user.dblClick(tab('A'));
    const input = screen.getByLabelText('시트 이름');
    await user.clear(input);
    await user.type(input, 'b');
    await user.click(tab('B'));
    expect(names(model)).toEqual(['A', 'B']);
    expect(screen.queryByLabelText('시트 이름')).toBeNull();
    expect(onNotice).toHaveBeenCalledWith('시트 이름을 바꾸지 않았어요: 같은 이름의 시트가 이미 있어요.');
  });

  it('다른 곳을 눌러 닫을 때 이름이 되면 바꾸고 알리지 않는다', async () => {
    const { user, model, onNotice } = setup('A', 'B');
    await user.dblClick(tab('A'));
    const input = screen.getByLabelText('시트 이름');
    await user.clear(input);
    await user.type(input, 'C');
    await user.click(tab('B'));
    expect(names(model)).toEqual(['C', 'B']);
    expect(onNotice).not.toHaveBeenCalled();
  });

  it('Esc는 이름 바꾸기를 취소한다', async () => {
    const { user, model } = setup('A');
    await user.dblClick(tab('A'));
    await user.type(screen.getByLabelText('시트 이름'), 'zz{Escape}');
    expect(names(model)).toEqual(['A']);
    expect(screen.queryByLabelText('시트 이름')).toBeNull();
  });

  it('오른쪽 클릭 메뉴: [이름 바꾸기] [삭제] [왼쪽으로] [오른쪽으로]', async () => {
    const { user } = setup('A', 'B', 'C');
    await user.pointer({ keys: '[MouseRight]', target: tab('B') });
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual([
      '이름 바꾸기',
      '삭제',
      '왼쪽으로',
      '오른쪽으로',
    ]);
  });

  it('맨 왼쪽 시트는 [왼쪽으로], 맨 오른쪽 시트는 [오른쪽으로]가 꺼져 있다', async () => {
    const { user } = setup('A', 'B');
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    expect((screen.getByRole('menuitem', { name: '왼쪽으로' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('menuitem', { name: '오른쪽으로' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('[오른쪽으로] / [왼쪽으로]로 순서를 바꾼다(되돌리기 하나)', async () => {
    const { user, model } = setup('A', 'B', 'C');
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    await user.click(screen.getByRole('menuitem', { name: '오른쪽으로' }));
    expect(names(model)).toEqual(['B', 'A', 'C']);
    await user.pointer({ keys: '[MouseRight]', target: tab('C') });
    await user.click(screen.getByRole('menuitem', { name: '왼쪽으로' }));
    expect(names(model)).toEqual(['B', 'C', 'A']);
    model.undo();
    expect(names(model)).toEqual(['B', 'A', 'C']);
  });

  it('[이름 바꾸기] 메뉴로 이름 입력 칸이 열린다', async () => {
    const { user, model } = setup('A');
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    await user.click(screen.getByRole('menuitem', { name: '이름 바꾸기' }));
    const input = screen.getByLabelText('시트 이름') as HTMLInputElement;
    expect(input.value).toBe('A');
    await user.type(input, 'X{Enter}');
    expect(names(model)).toEqual(['AX']);
  });

  it('[삭제]는 확인한 뒤에만 지우고, 보던 시트를 지우면 이웃 시트로 간다', async () => {
    const { user, model, onSheet } = setup('A', 'B');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    expect(names(model)).toEqual(['A', 'B']);
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    await user.click(screen.getByRole('menuitem', { name: '삭제' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(names(model)).toEqual(['B']);
    expect(onSheet).toHaveBeenCalledWith(model.sheets[0].id);
    model.undo();
    expect(names(model)).toEqual(['A', 'B']);
  });

  it('시트가 하나뿐이면 [삭제]가 꺼져 있다', async () => {
    const { user } = setup('A');
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    expect((screen.getByRole('menuitem', { name: '삭제' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Esc나 바깥 클릭으로 메뉴가 닫힌다', async () => {
    const { user } = setup('A', 'B');
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    await user.pointer({ keys: '[MouseRight]', target: tab('A') });
    await user.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
