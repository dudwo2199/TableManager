import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TableModel } from '../../editor/model';
import type { KgtmCell, KgtmDoc } from '../../kgtm/types';
import StatusBar, { sheetStats, useNotice } from './StatusBar';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function docOf(rows: KgtmCell[][], name = 'S'): KgtmDoc {
  return { format: 'tablemanager-table', version: 1, sheets: [{ name, columns: [], frozen: { rows: 4, cols: 0 }, rows }] };
}

/** 1행 출력 표시, 3행 설명, 4행 필드명, 5행부터 데이터. */
const tableRows = (data: KgtmCell[][]): KgtmCell[][] => [[1, 1, 0], [], ['번호', '값', '메모'], ['id', 'value', 'memo'], ...data];

const text = () => screen.getByRole('status').textContent;

describe('sheetStats', () => {
  it('출력 열 수와 데이터 행 수를 실제로 센다(출력 열이 빈 행은 세지 않는다)', () => {
    const model = TableModel.open(docOf(tableRows([[1, 'a', 'x'], [null, null, '메모만'], [2, 'b'], []])));
    const s = sheetStats(model, model.sheets[0].id);
    expect(s.outputCols).toBe(2);
    expect(s.dataRows).toBe(2);
    expect(s.errors).toEqual([]);
  });

  it('출력 열 5행~의 수식 오류만 오류로 센다(출력 안 하는 열의 #REF!, 1~4행은 센 안 함)', () => {
    const model = TableModel.open(docOf(tableRows([[1, 2, '=D5'], [3, '=1/0', 0], ['=NOSUCH(1)', 4, 0]])));
    const sheet = model.sheets[0].id;
    // 출력 안 하는 열(C)의 수식을 #REF!로 만든다.
    model.deleteCols(sheet, 4, 1);
    expect(model.value(sheet, 5, 3)).toMatchObject({ kind: 'error' });
    expect(sheetStats(model, sheet).errors).toEqual([
      { row: 6, col: 2 },
      { row: 7, col: 1 },
    ]);
  });

  it('1~4행의 오류와 출력 안 하는 열의 오류는 세지 않는다', () => {
    const rows = tableRows([[1, 2, '=1/0']]);
    rows[2] = ['=1/0', 'x', 'y'];
    const model = TableModel.open(docOf(rows));
    expect(sheetStats(model, model.sheets[0].id).errors).toEqual([]);
  });
});

describe('StatusBar', () => {
  it('출력 열 N개 · 데이터 M행 · 오류 없음', () => {
    const model = TableModel.open(docOf(tableRows([[1, 'a'], [2, 'b'], [3, 'c']])));
    render(<StatusBar model={model} sheet={model.sheets[0].id} onGoTo={() => {}} />);
    expect(text()).toBe('출력 열 2개 · 데이터 3행 · 오류 없음');
  });

  it('오류가 있으면 오류 K개 버튼이고, 누르면 첫 오류 셀로 간다', async () => {
    const model = TableModel.open(docOf(tableRows([[1, 1], [2, '=1/0'], ['=NOSUCH(1)', 3]])));
    const onGoTo = vi.fn();
    render(<StatusBar model={model} sheet={model.sheets[0].id} onGoTo={onGoTo} />);
    expect(text()).toBe('출력 열 2개 · 데이터 3행 · 오류 2개');
    await userEvent.setup().click(screen.getByRole('button', { name: '오류 2개' }));
    expect(onGoTo).toHaveBeenCalledWith(6, 2);
  });

  it('모델이 바뀌면 숫자도 따라 바뀐다', () => {
    const model = TableModel.open(docOf(tableRows([[1, 1]])));
    const sheet = model.sheets[0].id;
    render(<StatusBar model={model} sheet={sheet} onGoTo={() => {}} />);
    expect(text()).toContain('데이터 1행');
    act(() => model.setCell(sheet, 6, 1, 9));
    expect(text()).toContain('데이터 2행');
    act(() => model.setCell(sheet, 6, 2, '=1/0'));
    expect(text()).toContain('오류 1개');
    act(() => void model.undo());
    expect(text()).toContain('오류 없음');
  });

  it('def 시트는 내보내지 않는다는 안내만 보인다', () => {
    const model = TableModel.open(docOf(tableRows([[1, '=1/0']]), 'def'));
    render(<StatusBar model={model} sheet={model.sheets[0].id} onGoTo={() => {}} />);
    expect(text()).toBe('내보내지 않는 시트예요');
  });

  it('안내 문구를 보인다', () => {
    const model = TableModel.open(docOf(tableRows([[1, 1]])));
    render(<StatusBar model={model} sheet={model.sheets[0].id} onGoTo={() => {}} notice="붙여넣지 못했어요: x" />);
    expect(text()).toContain('붙여넣지 못했어요: x');
  });
});

describe('useNotice', () => {
  it('문구를 띄우고 시간이 지나면 지운다', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useNotice(1000));
    act(() => result.current[1]('안녕'));
    expect(result.current[0]).toBe('안녕');
    act(() => void vi.advanceTimersByTime(1001));
    expect(result.current[0]).toBe('');
  });
});
