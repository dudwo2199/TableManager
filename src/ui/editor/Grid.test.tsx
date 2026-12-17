import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TableModel } from '../../editor/model';
import type { KgtmCell, KgtmDoc } from '../../kgtm/types';
import type { LibrarySource } from '../../assets/source';
import FormulaBar from './FormulaBar';
import Grid, { type Selection } from './Grid';

afterEach(cleanup);

const VIEWPORT = { width: 800, height: 300 };

function docOf(rows: KgtmCell[][], frozen = { rows: 4, cols: 0 }): KgtmDoc {
  return { format: 'tablemanager-table', version: 1, sheets: [{ name: 'S', columns: [], frozen, rows }] };
}

/** 1행 출력 표시, 3행 설명, 4행 필드명, 5행부터 데이터. */
function tableRows(data: KgtmCell[][]): KgtmCell[][] {
  return [[1, 1, 0], [], ['번호', '값', '메모'], ['id', 'value', 'memo'], ...data];
}

function Editor({ model, start }: { model: TableModel; start?: Selection }) {
  const sheet = model.sheets[0].id;
  const [sel, setSel] = useState<Selection>(start ?? { row: 1, col: 1, row2: 1, col2: 1 });
  return (
    <>
      <FormulaBar model={model} sheet={sheet} selection={sel} />
      <Grid model={model} sheet={sheet} selection={sel} onSelect={setSel} viewport={VIEWPORT} />
    </>
  );
}

function setup(rows: KgtmCell[][], opts: { frozen?: { rows: number; cols: number }; start?: Selection } = {}) {
  const model = TableModel.open(docOf(rows, opts.frozen));
  const utils = render(<Editor model={model} start={opts.start} />);
  return { model, sheet: model.sheets[0].id, user: userEvent.setup(), ...utils };
}

const cell = (addr: string) => document.querySelector<HTMLTableCellElement>(`td[data-addr="${addr}"]`);
const rowNumbers = () =>
  [...document.querySelectorAll('tbody th[scope="row"]')].map((th) => Number(th.textContent));
const fx = () => screen.getByLabelText('수식') as HTMLInputElement;
const address = () => (screen.getByLabelText('셀 주소') as HTMLInputElement).value;

function scrollGrid(top: number, left = 0) {
  const el = screen.getByTestId('grid-scroll');
  Object.defineProperty(el, 'scrollTop', { value: top, configurable: true, writable: true });
  Object.defineProperty(el, 'scrollLeft', { value: left, configurable: true, writable: true });
  fireEvent.scroll(el);
}

describe('Grid 가상 스크롤', () => {
  const big = tableRows(Array.from({ length: 5000 }, (_, i) => [i, `=A${i + 5}*2`, `메모${i}`]));

  it('5000행 문서를 그려도 td 수가 200 미만이다', () => {
    setup(big);
    expect(document.querySelectorAll('td').length).toBeLessThan(200);
    expect(cell('A1')).not.toBeNull();
    expect(cell('A5000')).toBeNull();
  });

  it('맨 위에서는 1행부터 보이는 행 + 5행까지만 그린다', () => {
    setup(big);
    // 머리 26px, 행 30px, 보이는 높이 300px → 1~10행이 보이고 5행 여유로 15행까지.
    expect(rowNumbers()).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it('스크롤하면 고정한 1~4행과 보이는 행(위아래 5행 여유)만 그린다', () => {
    setup(big);
    scrollGrid(30 * 1000);
    // 고정 영역 아래 첫 행은 4 + 1 + 1000 = 1005행. 끝은 ceil((1000*30 + 274) / 30) = 1010행.
    const rows = rowNumbers();
    expect(rows.slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(rows.slice(4)).toEqual(Array.from({ length: 1015 - 1000 + 1 }, (_, i) => 1000 + i));
    expect(cell('B1005')?.textContent).toBe(String(1000 * 2));
  });

  it('내용 범위 + 50행, + 5열까지 빈 칸을 보여 준다', () => {
    setup(tableRows([[1, 2, 3]]));
    // 내용은 5행 × 3열 → 55행, 8열(H)까지.
    scrollGrid(26 + 55 * 30 - 300); // 끝까지 스크롤
    expect(Math.max(...rowNumbers())).toBe(55);
    expect(cell('H55')).not.toBeNull();
    expect(cell('I55')).toBeNull();
    expect([...document.querySelectorAll('thead th')].map((th) => th.textContent).filter(Boolean).pop()).toBe('H');
  });

  it('열도 보이는 만큼만 그린다', () => {
    const wide = [Array.from({ length: 200 }, (_, i) => i)];
    setup(wide);
    // 열 너비 100px, 보이는 폭 800 - 행 번호 52 → 8열 + 여유 2열.
    expect(cell('J1')).not.toBeNull();
    expect(cell('M1')).toBeNull();
    scrollGrid(0, 100 * 100);
    expect(cell('A1')).toBeNull();
    expect(cell('CW1')).not.toBeNull(); // 101열
  });

  it('frozen.cols만큼 왼쪽 열은 스크롤해도 그린다', () => {
    const wide = [Array.from({ length: 200 }, (_, i) => i)];
    setup(wide, { frozen: { rows: 4, cols: 2 } });
    scrollGrid(0, 100 * 100);
    expect(cell('A1')).not.toBeNull();
    expect(cell('B1')).not.toBeNull();
    expect(cell('C1')).toBeNull();
    expect(cell('A1')!.className).toContain('fc');
    expect(cell('A1')!.style.left).toBe('52px');
    expect(cell('B1')!.style.left).toBe('152px');
  });
});

describe('Grid 화면', () => {
  it('1행 값이 1인 열은 ● 출력, 아니면 ○ 안 함이고 흐리게', () => {
    setup(tableRows([[1, 2, 3]]));
    expect(cell('A1')!.textContent).toBe('● 출력');
    expect(cell('A1')!.className).toContain('lit');
    expect(cell('C1')!.textContent).toBe('○ 안 함');
    expect(cell('C5')!.className).toContain('dim');
    expect(cell('A5')!.className).not.toContain('dim');
    expect(screen.getByRole('columnheader', { name: 'A' }).className).toContain('out');
    expect(screen.getByRole('columnheader', { name: 'C' }).className).not.toContain('out');
  });

  it('4행 아래 굵은 선(band4), 1~4행은 머리 띠', () => {
    setup(tableRows([[1, 2, 3]]));
    const tr = (r: number) => cell(`A${r}`)!.parentElement!;
    expect(tr(1).className).toContain('band');
    expect(tr(4).className).toContain('band4');
    expect(tr(5).className).not.toContain('band');
  });

  it('수식 오류 셀은 aria-invalid="true"', () => {
    setup(tableRows([[1, '=1/0', '=A5+1']]));
    expect(cell('B5')!.getAttribute('aria-invalid')).toBe('true');
    expect(cell('B5')!.textContent).toBe('#DIV/0!');
    expect(cell('C5')!.getAttribute('aria-invalid')).toBeNull();
  });

  it('숫자는 오른쪽 정렬, 날짜는 formatTemporal로', () => {
    setup(tableRows([[1, { v: 45000.5, fmt: 'datetime' }, 'abc']]));
    expect(cell('A5')!.className).toContain('num');
    expect(cell('C5')!.className).not.toContain('num');
    expect(cell('B5')!.textContent).toBe('2023-03-15T12:00:00');
  });
});

describe('Grid 편집', () => {
  it('B5를 고르고 =A5+1 입력 후 Enter → 셀에 계산값, 수식줄에 =A5+1', async () => {
    const { user, model, sheet } = setup(tableRows([[10]]));
    await user.click(cell('B5')!);
    expect(address()).toBe('B5');
    await user.keyboard('=A5+1{Enter}');
    expect(cell('B5')!.textContent).toBe('11');
    expect(model.input(sheet, 5, 2)).toBe('=A5+1');
    expect(address()).toBe('B6');
    await user.click(cell('B5')!);
    expect(fx().value).toBe('=A5+1');
    expect(screen.getByText('결과 11')).toBeTruthy();
  });

  it('Esc 하면 값이 그대로', async () => {
    const { user, model, sheet } = setup(tableRows([[10]]));
    await user.click(cell('A5')!);
    await user.keyboard('999{Escape}');
    expect(cell('A5')!.textContent).toBe('10');
    expect(model.input(sheet, 5, 1)).toBe(10);
    expect(model.canUndo).toBe(false);
  });

  it('F2와 더블클릭은 원래 값으로 편집을 시작한다', async () => {
    const { user, model, sheet } = setup(tableRows([['ab']]));
    await user.click(cell('A5')!);
    await user.keyboard('{F2}c{Enter}');
    expect(model.input(sheet, 5, 1)).toBe('abc');
    await user.dblClick(cell('A5')!);
    await user.keyboard('d{Enter}');
    expect(model.input(sheet, 5, 1)).toBe('abcd');
  });

  it('고치지 않고 확정하면 되돌리기가 생기지 않는다', async () => {
    const { user, model } = setup(tableRows([['ab']]));
    await user.click(cell('A5')!);
    await user.keyboard('{F2}{Enter}');
    expect(model.canUndo).toBe(false);
  });

  it('Tab은 확정하고 오른쪽으로', async () => {
    const { user, model, sheet } = setup(tableRows([[1]]));
    await user.click(cell('A5')!);
    await user.keyboard('7{Tab}');
    expect(model.input(sheet, 5, 1)).toBe(7);
    expect(address()).toBe('B5');
  });

  it('화살표·Tab·Enter 이동, Shift+화살표 범위', async () => {
    const { user } = setup(tableRows([[1, 2, 3]]));
    await user.click(cell('B6')!);
    await user.keyboard('{ArrowRight}');
    expect(address()).toBe('C6');
    await user.keyboard('{ArrowUp}{ArrowLeft}{ArrowLeft}');
    expect(address()).toBe('A5');
    await user.keyboard('{Tab}{Enter}');
    expect(address()).toBe('B6');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(address()).toBe('B5');
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowUp}');
    expect(address()).toBe('A4'); // 맨 왼쪽에서 더 못 간다
    await user.keyboard('{Shift>}{ArrowDown}{ArrowRight}{/Shift}');
    expect(address()).toBe('A4');
    for (const a of ['A4', 'B4', 'A5', 'B5']) expect(cell(a)!.getAttribute('aria-selected')).toBe('true');
    expect(cell('C5')!.getAttribute('aria-selected')).toBeNull();
  });

  it('Delete는 고른 범위를 지운다(되돌리기 한 번)', async () => {
    const { user, model, sheet } = setup(tableRows([[1, 2, 3]]));
    await user.click(cell('A5')!);
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}{Delete}');
    expect(model.input(sheet, 5, 1)).toBeNull();
    expect(model.input(sheet, 5, 2)).toBeNull();
    expect(model.input(sheet, 5, 3)).toBe(3);
    await user.keyboard('{Control>}z{/Control}');
    expect(model.input(sheet, 5, 1)).toBe(1);
    expect(model.input(sheet, 5, 2)).toBe(2);
    await user.keyboard('{Control>}y{/Control}');
    expect(cell('A5')!.textContent).toBe('');
  });

  it('Shift+클릭으로 범위를 넓힌다', async () => {
    const { user } = setup(tableRows([[1, 2, 3]]));
    await user.click(cell('A5')!);
    await user.keyboard('{Shift>}');
    await user.click(cell('C6')!);
    await user.keyboard('{/Shift}');
    expect(cell('C6')!.getAttribute('aria-selected')).toBe('true');
    expect(address()).toBe('A5');
  });

  it('날짜 셀에 새 값을 넣으면 fmt를 유지한다(빈 값·글자는 일반 셀)', async () => {
    const { user, model, sheet } = setup(tableRows([[{ v: 45000, fmt: 'datetime' }, { v: 1, fmt: 'duration' }, { v: 2, fmt: 'duration' }]]));
    await user.click(cell('A5')!);
    await user.keyboard('45001{Tab}=0.5{Tab}abc{Enter}');
    expect(model.input(sheet, 5, 1)).toEqual({ v: 45001, fmt: 'datetime' });
    expect(model.input(sheet, 5, 2)).toEqual({ v: '=0.5', fmt: 'duration' });
    expect(model.input(sheet, 5, 3)).toBe('abc');
    expect(cell('A5')!.textContent).toBe('2023-03-16T00:00:00');
  });

  it('입력 모드에서 화살표는 확정하고 이동한다', async () => {
    const { user, model, sheet } = setup(tableRows([[1]]));
    await user.click(cell('A5')!);
    await user.keyboard('5{ArrowDown}');
    expect(model.input(sheet, 5, 1)).toBe(5);
    expect(address()).toBe('A6');
  });

  it('onEdit는 그리드가 바꾼 범위로 불린다', async () => {
    const model = TableModel.open(docOf(tableRows([[1, 2]])));
    const sheet = model.sheets[0].id;
    const onEdit = vi.fn();
    function Wrap() {
      const [sel, setSel] = useState<Selection>({ row: 5, col: 1, row2: 5, col2: 1 });
      return <Grid model={model} sheet={sheet} selection={sel} onSelect={setSel} onEdit={onEdit} viewport={VIEWPORT} />;
    }
    render(<Wrap />);
    const user = userEvent.setup();
    await user.click(cell('A5')!);
    await user.keyboard('3{Enter}');
    expect(onEdit).toHaveBeenLastCalledWith({ row: 5, col: 1, row2: 5, col2: 1 });
  });

  it('모델이 바뀌면(되돌리기 등) 다시 그린다', () => {
    const { model, sheet } = setup(tableRows([[1]]));
    act(() => model.setCell(sheet, 5, 1, 42));
    expect(cell('A5')!.textContent).toBe('42');
  });
});

describe('FormulaBar', () => {
  it('셀 주소, 원래 값, 결과를 보인다', () => {
    setup(tableRows([[2, '=A5*3']]), { start: { row: 5, col: 2, row2: 5, col2: 2 } });
    expect(address()).toBe('B5');
    expect(fx().value).toBe('=A5*3');
    expect(screen.getByText('결과 6')).toBeTruthy();
  });

  it('수식줄에서 고치고 Enter → 셀에 반영, Esc → 원래대로', async () => {
    const { user, model, sheet } = setup(tableRows([[2, '=A5*3']]), { start: { row: 5, col: 2, row2: 5, col2: 2 } });
    await user.clear(fx());
    await user.type(fx(), '=A5*4{Enter}');
    expect(model.input(sheet, 5, 2)).toBe('=A5*4');
    expect(cell('B5')!.textContent).toBe('8');
    await user.clear(fx());
    await user.type(fx(), 'zzz{Escape}');
    expect(fx().value).toBe('=A5*4');
    expect(model.input(sheet, 5, 2)).toBe('=A5*4');
  });
});

describe('Grid 글자 셀 편집(엑셀식 \' 입력)', () => {
  it.each([
    ['001', "'0010", '0010'],
    ["'=abc", "'=abcd", "'=abcd"],
    ['TRUE', "'TRUEX", 'TRUEX'],
  ])('%s 셀을 F2로 고쳐도 글자로 남는다', async (stored, shown, expected) => {
    const { user, model, sheet } = setup(tableRows([[stored]]));
    await user.click(cell('A5')!);
    await user.keyboard('{F2}');
    expect((screen.getByLabelText('A5 셀 편집') as HTMLInputElement).value).toBe(shown.slice(0, -1));
    await user.keyboard(`${shown.slice(-1)}{Enter}`);
    expect(model.input(sheet, 5, 1)).toBe(expected);
    expect(typeof model.input(sheet, 5, 1)).toBe('string');
  });

  it.each(['001', "'=abc", 'TRUE', 'abc'])('%s 셀을 고치지 않고 확정하면 아무것도 쓰지 않는다', async (stored) => {
    const { user, model } = setup(tableRows([[stored]]), { start: { row: 5, col: 1, row2: 5, col2: 1 } });
    await user.click(cell('A5')!);
    await user.keyboard('{F2}{Enter}');
    await user.click(cell('A5')!);
    await user.click(fx());
    await user.keyboard('{Enter}');
    expect(model.canUndo).toBe(false);
  });

  it('수식줄도 글자 셀을 \' 붙여 보인다', () => {
    setup(tableRows([['001']]), { start: { row: 5, col: 1, row2: 5, col2: 1 } });
    expect(fx().value).toBe("'001");
  });
});

describe('Grid 한글 조합·시트 전환', () => {
  const editor = () => document.querySelector<HTMLInputElement>('input.grid-editor')!;

  it('조합 중 Enter(isComposing)는 확정하지도 움직이지도 않는다', async () => {
    const { user, model, sheet } = setup(tableRows([[1]]));
    await user.click(cell('A5')!);
    await user.keyboard('가');
    fireEvent.keyDown(editor(), { key: 'Enter', isComposing: true });
    expect(model.input(sheet, 5, 1)).toBe(1);
    expect(address()).toBe('A5');
    expect(editor().value).toBe('가');
  });

  it('조합 중 다른 셀을 누르면 조합을 끝내고 원래 셀에 확정한다', async () => {
    const { user, model, sheet } = setup(tableRows([[1]]));
    await user.click(cell('A5')!);
    await user.keyboard('가');
    fireEvent.compositionStart(editor());
    const blur = vi.spyOn(editor(), 'blur');
    await user.click(cell('B6')!);
    expect(blur).toHaveBeenCalled();
    expect(model.input(sheet, 5, 1)).toBe('가');
    expect(model.input(sheet, 6, 2)).toBeNull();
    expect(address()).toBe('B6');
    expect(document.activeElement).toBe(editor());
    expect(editor().value).toBe('');
  });

  it('시트를 바꾸면 입력 중인 값을 원래 시트에 확정한다', async () => {
    const doc = docOf(tableRows([[1]]));
    doc.sheets.push({ name: 'T', columns: [], frozen: { rows: 4, cols: 0 }, rows: [] });
    const model = TableModel.open(doc);
    const [s1, s2] = model.sheets.map((s) => s.id);
    function Wrap() {
      const [sheet, setSheet] = useState(s1);
      const [sel, setSel] = useState<Selection>({ row: 5, col: 1, row2: 5, col2: 1 });
      return (
        <>
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => setSheet(s2)}>
            다음 시트
          </button>
          <Grid model={model} sheet={sheet} selection={sel} onSelect={setSel} viewport={VIEWPORT} />
        </>
      );
    }
    render(<Wrap />);
    const user = userEvent.setup();
    await user.click(cell('A5')!);
    await user.keyboard('77');
    await user.click(screen.getByText('다음 시트'));
    expect(model.input(s1, 5, 1)).toBe(77);
    expect(model.input(s2, 5, 1)).toBeNull();
    expect(editor().value).toBe('');
  });
});

/** 클립보드 이벤트용 가짜 clipboardData. */
function fakeClipboard(text = '') {
  const store = new Map<string, string>([['text/plain', text]]);
  return {
    setData: (type: string, value: string) => void store.set(type, value),
    getData: (type: string) => store.get(type) ?? '',
    text: () => store.get('text/plain') ?? '',
  };
}

describe('Grid 복사·붙여넣기', () => {
  const editor = () => document.querySelector<HTMLInputElement>('input.grid-editor')!;
  const sel = () => [...document.querySelectorAll('td.sel')].map((td) => td.getAttribute('data-addr'));

  it('복사하면 보이는 값을 탭 구분 텍스트로 클립보드에 넣는다', async () => {
    const { user } = setup(tableRows([[1, '=A5*2', 'a\tb']]));
    await user.click(cell('A5')!);
    await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{/Shift}');
    const cb = fakeClipboard();
    expect(fireEvent.copy(editor(), { clipboardData: cb })).toBe(false);
    expect(cb.text()).toBe('1\t2\t"a\tb"\r\n');
  });

  it('툴 안에서 복사한 수식은 상대 참조를 밀어 붙인다(되돌리기 하나), 붙인 범위를 고른다', async () => {
    const { user, model, sheet } = setup(tableRows([[1, '=A5*2'], [2], [3]]));
    await user.click(cell('B5')!);
    const cb = fakeClipboard();
    fireEvent.copy(editor(), { clipboardData: cb });
    await user.click(cell('B6')!);
    fireEvent.mouseDown(cell('B7')!, { shiftKey: true });
    expect(fireEvent.paste(editor(), { clipboardData: cb })).toBe(false);
    expect(model.input(sheet, 6, 2)).toBe('=A6*2');
    expect(model.input(sheet, 7, 2)).toBe('=A7*2');
    expect(cell('B7')!.textContent).toBe('6');
    expect(sel()).toEqual(['B6', 'B7']);
    model.undo();
    expect([model.input(sheet, 6, 2), model.input(sheet, 7, 2)]).toEqual([null, null]);
  });

  it('밖에서 온 텍스트는 칸마다 값으로: "1\\t\\t3" → 숫자 1, 빈 칸, 숫자 3', async () => {
    const { user, model, sheet } = setup(tableRows([['a', 'b', 'c']]));
    await user.click(cell('A5')!);
    fireEvent.paste(editor(), { clipboardData: fakeClipboard('1\t\t3') });
    expect([1, 2, 3].map((c) => model.input(sheet, 5, c))).toEqual([1, null, 3]);
    expect(sel()).toEqual(['A5', 'B5', 'C5']);
    expect(address()).toBe('A5');
  });

  it('복사한 뒤 클립보드 글자가 바뀌었으면 밖에서 온 것으로 붙인다', async () => {
    const { user, model, sheet } = setup(tableRows([['=B5', 7]]));
    await user.click(cell('A5')!);
    fireEvent.copy(editor(), { clipboardData: fakeClipboard() });
    await user.click(cell('A6')!);
    fireEvent.paste(editor(), { clipboardData: fakeClipboard('=C9') });
    expect(model.input(sheet, 6, 1)).toBe('=C9');
  });

  it('잘라내고 붙이면 옮긴다', async () => {
    const { user, model, sheet } = setup(tableRows([[5, '=A5+1']]));
    await user.click(cell('A5')!);
    const cb = fakeClipboard();
    expect(fireEvent.cut(editor(), { clipboardData: cb })).toBe(false);
    expect(cb.text()).toBe('5\r\n');
    expect(model.input(sheet, 5, 1)).toBe(5);
    await user.click(cell('A8')!);
    fireEvent.paste(editor(), { clipboardData: cb });
    expect(model.input(sheet, 5, 1)).toBeNull();
    expect(model.input(sheet, 8, 1)).toBe(5);
    expect(model.input(sheet, 5, 2)).toBe('=A8+1');
  });

  it('밖으로 복사할 때 다시 붙여도 종류가 그대로인 글자를 쓴다(글자 셀은 \', 날짜는 formatTemporal)', async () => {
    const { user } = setup(tableRows([['001', 'TRUE', { v: 45000.5, fmt: 'datetime' }, '=A5&"x"']]));
    await user.click(cell('A5')!);
    await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}');
    const cb = fakeClipboard();
    fireEvent.copy(editor(), { clipboardData: cb });
    expect(cb.text()).toBe("'001\t'TRUE\t2023-03-15T12:00:00\t001x\r\n");
  });

  it('툴 안의 복사인데 붙일 수 없으면(옮길 수 없는 잘라내기 등) 값으로 바꿔 붙이지 않는다', async () => {
    const { user, model } = setup(tableRows([[5]]));
    await user.click(cell('A5')!);
    const cb = fakeClipboard();
    fireEvent.cut(editor(), { clipboardData: cb });
    vi.spyOn(model, 'pasteInternal').mockReturnValue(null);
    const values = vi.spyOn(model, 'pasteValues');
    await user.click(cell('B9')!);
    fireEvent.paste(editor(), { clipboardData: cb });
    expect(values).not.toHaveBeenCalled();
    expect(model.canUndo).toBe(false);
  });

  it('엔진이 붙이기를 거부해도 이벤트 밖으로 오류가 나가지 않고 모델은 그대로', async () => {
    const { user, model, sheet } = setup(tableRows([[5]]));
    vi.spyOn(model, 'pasteValues').mockImplementation(() => {
      throw new Error('엔진 거부');
    });
    await user.click(cell('A5')!);
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.error);
      e.preventDefault();
    };
    window.addEventListener('error', onError);
    try {
      fireEvent.paste(editor(), { clipboardData: fakeClipboard('1\t2') });
    } catch (err) {
      errors.push(err);
    } finally {
      window.removeEventListener('error', onError);
    }
    expect(errors).toEqual([]);
    expect(model.input(sheet, 5, 1)).toBe(5);
    expect(address()).toBe('A5');
  });

  it('편집 중에는 입력 칸의 기본 복사·붙여넣기를 막지 않는다', async () => {
    const { user, model, sheet } = setup(tableRows([[1]]));
    await user.click(cell('A5')!);
    await user.keyboard('{F2}');
    expect(fireEvent.paste(editor(), { clipboardData: fakeClipboard('9\t9') })).toBe(true);
    expect(fireEvent.copy(editor(), { clipboardData: fakeClipboard() })).toBe(true);
    expect(model.input(sheet, 5, 2)).toBeNull();
  });
});

describe('Grid 찾기', () => {
  const rows = tableRows([
    ['KEY_HERO', '=A5', 1],
    ['x', 'y', '=LOWER("KEY_")&"hero"'],
    ['KEY_HERO_2', 'z', 3],
  ]);
  const findInput = () => screen.getByLabelText('찾기') as HTMLInputElement;

  it('Ctrl+F → KEY_HERO 입력: 전체 개수와 첫 셀 선택, Enter/Shift+Enter로 다음·이전', async () => {
    const { user } = setup(rows);
    await user.click(cell('A8')!);
    await user.keyboard('{Control>}f{/Control}');
    expect(document.activeElement).toBe(findInput());
    await user.keyboard('KEY_HERO');
    // A5(값), B5(=A5의 값), C6(값 key_hero), A7(KEY_HERO_2) — 행 순서
    expect(screen.getByText('1/4')).toBeTruthy();
    expect(address()).toBe('A5');
    await user.keyboard('{Enter}');
    expect(address()).toBe('B5');
    expect(screen.getByText('2/4')).toBeTruthy();
    await user.keyboard('{Enter}{Enter}{Enter}');
    expect(address()).toBe('A5');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(address()).toBe('A7');
    expect(screen.getByText('4/4')).toBeTruthy();
  });

  it('수식 글자에서도 찾는다, 없으면 안내', async () => {
    const { user } = setup(rows);
    await user.click(cell('A1')!);
    await user.keyboard('{Control>}f{/Control}');
    await user.keyboard('LOWER');
    expect(screen.getByText('1/1')).toBeTruthy();
    expect(address()).toBe('C6');
    await user.clear(findInput());
    await user.keyboard('없는값');
    expect(screen.getByText('찾는 값이 없어요')).toBeTruthy();
    expect(address()).toBe('C6');
  });

  it('다음·이전 버튼, Esc로 닫으면 그리드로 돌아간다', async () => {
    const { user } = setup(rows);
    await user.click(cell('A1')!);
    await user.keyboard('{Control>}f{/Control}hero');
    await user.click(screen.getByRole('button', { name: '다음 찾기' }));
    expect(address()).toBe('B5');
    await user.click(screen.getByRole('button', { name: '이전 찾기' }));
    expect(address()).toBe('A5');
    await user.click(findInput());
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('찾기')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('input.grid-editor'));
  });
});

describe('Grid 이미지 열', () => {
  /** 해석을 부른 값을 적어 두는 가짜 색인 공급. 모두 ok로 본다. */
  function fakeSource() {
    const lib = {
      resolve: vi.fn(async (value: string) => ({
        kind: 'ok' as const,
        entry: { name: value, dir: '', file: {} as FileSystemFileHandle, meta: null },
        slice: null,
      })),
      thumbnail: vi.fn(async () => 'blob:x'),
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

  function setupImages(rows: KgtmCell[][]) {
    const model = TableModel.open(docOf(rows));
    const sheet = model.sheets[0].id;
    model.setColumn(sheet, 1, { type: 'image', imageDir: 'Icons' });
    const { source, lib } = fakeSource();
    render(<Grid model={model} sheet={sheet} selection={{ row: 1, col: 1, row2: 1, col2: 1 }} onSelect={() => {}} viewport={VIEWPORT} images={source} />);
    return { model, sheet, lib };
  }

  const imgCell = (addr: string) => cell(addr)!.querySelector<HTMLElement>('.img-cell');

  it('image 열의 5행부터 ImageCell을 그리고, 1~4행과 일반 열은 글자 그대로다', async () => {
    setupImages([[1, 1], [], ['아이콘', '이름'], ['icon', 'name'], ['a.png', 'b.png']]);
    await act(async () => {});
    expect(imgCell('A5')!.dataset.image).toBe('ok');
    expect(imgCell('A5')!.querySelector('img')!.getAttribute('src')).toBe('blob:x');
    expect(imgCell('A4')).toBeNull();
    expect(cell('A4')!.textContent).toBe('icon');
    expect(imgCell('B5')).toBeNull();
    expect(cell('B5')!.textContent).toBe('b.png');
  });

  it('수식 셀은 계산값으로, 글자가 아닌 값은 글자로 그린다', async () => {
    const { lib } = setupImages([[1], [], ['아이콘'], ['icon'], ['a.png'], ['=A5'], [7]]);
    await act(async () => {});
    expect(imgCell('A6')!.textContent).toBe('a.png');
    expect(lib.resolve).toHaveBeenCalledWith('a.png', 'Icons');
    expect(imgCell('A7')).toBeNull();
    expect(cell('A7')!.textContent).toBe('7');
  });

  it('보이지 않는 행은 해석하지 않는다', async () => {
    const { lib } = setupImages([[1], [], ['아이콘'], ['icon'], ...Array.from({ length: 500 }, (_, i) => [`i${i}.png`])]);
    await act(async () => {});
    const asked = lib.resolve.mock.calls.map((c) => c[0]);
    expect(asked).toContain('i0.png');
    expect(asked).not.toContain('i400.png');
    expect(asked.length).toBeLessThan(50);
  });

  it('열을 이미지로 바꾸면 다시 그린다', async () => {
    const { model, sheet } = setupImages([[1, 1], [], ['a', 'b'], ['a', 'b'], ['a.png', 'b.png']]);
    await act(async () => {});
    expect(imgCell('B5')).toBeNull();
    act(() => model.setColumn(sheet, 2, { type: 'image' }));
    await act(async () => {});
    expect(imgCell('B5')!.dataset.image).toBe('ok');
  });
});

describe('Grid 이미지 고르기', () => {
  /** 고르기 창이 쓸 가짜 색인: Icons/a.png, Icons/=x.png. */
  function pickerSource() {
    const entries = ['a.png', '=x.png'].map((name) => ({ name, dir: 'Icons', file: {} as FileSystemFileHandle, meta: null }));
    const lib = {
      entries,
      find: (name: string) => entries.filter((e) => e.name === name),
      slices: async () => [],
      resolve: async (value: string) => ({ kind: 'ok' as const, entry: { ...entries[0], name: value }, slice: null }),
      thumbnail: async () => null,
      peekResolve: () => null,
      peekThumbnail: () => null,
    };
    return {
      get: async () => lib,
      refresh: async () => lib,
      peek: () => lib,
      subscribe: () => () => {},
    } as unknown as LibrarySource;
  }

  function setupPick(rows: KgtmCell[][]) {
    const model = TableModel.open(docOf(rows));
    const sheet = model.sheets[0].id;
    model.setColumn(sheet, 1, { type: 'image', imageDir: 'Icons' });
    const source = pickerSource();
    function Host() {
      const [sel, setSel] = useState<Selection>({ row: 1, col: 1, row2: 1, col2: 1 });
      return <Grid model={model} sheet={sheet} selection={sel} onSelect={setSel} viewport={VIEWPORT} images={source} />;
    }
    render(<Host />);
    return { model, sheet, user: userEvent.setup() };
  }

  const rows = (): KgtmCell[][] => [[1, 1], [], ['아이콘', '이름'], ['icon', 'name'], ['old.png', 'b']];

  it('이미지 열 5행 셀을 더블클릭하면 고르기 창이 열리고 편집하지 않는다', async () => {
    const { user } = setupPick(rows());
    await act(async () => {});
    await user.dblClick(cell('A5')!);
    expect(screen.getByRole('dialog', { name: '이미지 고르기' })).toBeTruthy();
    expect(document.querySelector('input.grid-editor.on')).toBeNull();
  });

  it('일반 열과 이미지 열의 4행은 더블클릭하면 지금처럼 편집이다', async () => {
    const { user } = setupPick(rows());
    await act(async () => {});
    await user.dblClick(cell('B5')!);
    expect(document.querySelector('input.grid-editor.on')).not.toBeNull();
    expect(screen.queryByRole('dialog', { name: '이미지 고르기' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.dblClick(cell('A4')!);
    expect(document.querySelector('input.grid-editor.on')).not.toBeNull();
    expect(screen.queryByRole('dialog', { name: '이미지 고르기' })).toBeNull();
  });

  it('F2는 이미지 열에서도 편집이다', async () => {
    const { user } = setupPick(rows());
    await act(async () => {});
    await user.click(cell('A5')!);
    await user.keyboard('{F2}');
    expect(document.querySelector('input.grid-editor.on')).not.toBeNull();
    expect(screen.queryByRole('dialog', { name: '이미지 고르기' })).toBeNull();
  });

  it('고르면 셀이 글자가 되고, 되돌리기 한 번에 원래 값으로 돌아간다', async () => {
    const { model, sheet, user } = setupPick(rows());
    await act(async () => {});
    await user.dblClick(cell('A5')!);
    await act(async () => {});
    await user.dblClick(screen.getByRole('option', { name: 'a.png' }));
    expect(screen.queryByRole('dialog', { name: '이미지 고르기' })).toBeNull();
    expect(model.input(sheet, 5, 1)).toBe('a.png');
    act(() => model.undo());
    expect(model.input(sheet, 5, 1)).toBe('old.png');
  });

  it('=로 시작하는 이름은 수식이 아니라 글자로 들어간다', async () => {
    const { model, sheet, user } = setupPick(rows());
    await act(async () => {});
    await user.dblClick(cell('A5')!);
    await act(async () => {});
    await user.dblClick(screen.getByRole('option', { name: '=x.png' }));
    expect(model.input(sheet, 5, 1)).toBe("'=x.png");
    expect(model.value(sheet, 5, 1)).toBe('=x.png');
  });

  it('[선택 안 함]은 셀을 비운다', async () => {
    const { model, sheet, user } = setupPick(rows());
    await act(async () => {});
    await user.dblClick(cell('A5')!);
    await act(async () => {});
    await user.click(screen.getByRole('button', { name: '선택 안 함' }));
    expect(model.input(sheet, 5, 1)).toBeNull();
  });

  it('오른쪽 메뉴의 [이미지 고르기…]는 이미지 열 5행 이상에서만 보인다', async () => {
    const { user } = setupPick(rows());
    await act(async () => {});
    fireEvent.contextMenu(cell('B5')!);
    expect(screen.queryByRole('menuitem', { name: '이미지 고르기…' })).toBeNull();
    fireEvent.contextMenu(cell('A4')!);
    expect(screen.queryByRole('menuitem', { name: '이미지 고르기…' })).toBeNull();
    fireEvent.contextMenu(cell('A5')!);
    await user.click(screen.getByRole('menuitem', { name: '이미지 고르기…' }));
    expect(screen.getByRole('dialog', { name: '이미지 고르기' })).toBeTruthy();
  });
});
