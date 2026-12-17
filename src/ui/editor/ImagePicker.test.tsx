import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ImageLibrary, PngEntry } from '../../assets/library';
import type { SpriteSlice } from '../../assets/meta';
import type { LibrarySource } from '../../assets/source';
import ImagePicker from './ImagePicker';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const entry = (name: string, dir: string, meta = false): PngEntry => ({
  name,
  dir,
  file: {} as FileSystemFileHandle,
  meta: meta ? ({} as FileSystemFileHandle) : null,
});

const slice = (name: string): SpriteSlice => ({ name, left: 0, top: 0, width: 8, height: 8 });

/** Task 2 모양의 가짜 색인: Icons/a.png(조각 1개), Icons/Sub/b.png, Other/a.png. */
function fakeLibrary(entries: PngEntry[] = [entry('a.png', 'Icons', true), entry('b.png', 'Icons/Sub'), entry('a.png', 'Other')]) {
  const table: Record<string, SpriteSlice[]> = { 'Icons/a.png': [slice('a_0')] };
  const lib = {
    entries,
    find: (name: string, imageDir = '') =>
      entries.filter((e) => e.name === name && (imageDir === '' || e.dir === imageDir || e.dir.startsWith(imageDir + '/'))),
    slices: vi.fn(async (e: PngEntry) => table[`${e.dir}/${e.name}`] ?? []),
    thumbnail: vi.fn(async (e: PngEntry, s: SpriteSlice | null): Promise<string | null> => `blob:${e.dir}/${e.name}#${s?.name ?? ''}`),
  };
  return lib as typeof lib & ImageLibrary;
}

function fakeSource(lib: ImageLibrary | Error = fakeLibrary()) {
  const subs = new Set<() => void>();
  const source: LibrarySource = {
    get: vi.fn(async () => {
      if (lib instanceof Error) throw lib;
      return lib;
    }),
    refresh: vi.fn(async () => {
      if (lib instanceof Error) throw lib;
      return lib;
    }),
    peek: () => (lib instanceof Error ? null : lib),
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
  return source;
}

function open(props: Partial<Parameters<typeof ImagePicker>[0]> = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  const onPickAssets = vi.fn();
  render(
    <ImagePicker
      source={fakeSource()}
      imageDir="Icons"
      current={null}
      onPick={onPick}
      onClose={onClose}
      onPickAssets={onPickAssets}
      {...props}
    />,
  );
  return { onPick, onClose, onPickAssets, user: userEvent.setup() };
}

const names = () => screen.queryAllByRole('option').map((o) => o.getAttribute('aria-label'));

describe('ImagePicker', () => {
  it('이미지 폴더와 그 하위의 PNG만 보인다', async () => {
    open();
    expect(screen.getByRole('dialog', { name: '이미지 고르기' })).toBeTruthy();
    await act(async () => {});
    expect(names()).toEqual(['a.png', 'b.png']);
    expect(screen.getByRole('treeitem', { name: 'Icons' }).getAttribute('aria-selected')).toBe('true');
  });

  it('검색은 대소문자를 무시하고 부분 일치로 찾는다', async () => {
    const { user } = open();
    await act(async () => {});
    await user.type(screen.getByLabelText('이름 검색'), 'B');
    expect(names()).toEqual(['b.png']);
  });

  it('이미지 폴더가 있으면 그 폴더가 뿌리라 밖의 폴더·PNG는 보이지 않는다', async () => {
    open();
    await act(async () => {});
    expect(screen.queryByRole('treeitem', { name: 'Assets' })).toBeNull();
    expect(screen.queryByRole('treeitem', { name: 'Other' })).toBeNull();
    expect(screen.getAllByRole('treeitem').map((t) => t.getAttribute('aria-label'))).toEqual(['Icons', 'Sub']);
    expect(names()).toEqual(['a.png', 'b.png']);
    // 다른 폴더의 같은 이름(Other/a.png)은 겹침으로 세지 않는다.
    expect(screen.getAllByRole('option').map((o) => o.querySelector('.ip-dir')?.textContent ?? null)).toEqual([null, null]);
  });

  it('이미지 폴더 안에서만 같은 이름을 센다', async () => {
    const lib = fakeLibrary([entry('x.png', 'Icons'), entry('x.png', 'Other'), entry('y.png', 'Icons'), entry('y.png', 'Icons/Sub')]);
    open({ source: fakeSource(lib), imageDir: 'icons' });
    await act(async () => {});
    expect(names()).toEqual(['x.png', 'y.png', 'y.png']);
    expect(screen.getAllByRole('option').map((o) => o.querySelector('.ip-dir')?.textContent ?? null)).toEqual([
      null,
      'Icons',
      'Icons/Sub',
    ]);
  });

  it('폴더를 누르면 그 폴더와 하위만 보인다', async () => {
    const { user } = open({ imageDir: '' });
    await act(async () => {});
    expect(names()).toEqual(['a.png', 'a.png', 'b.png']);
    await user.click(screen.getByRole('treeitem', { name: 'Other' }));
    expect(names()).toEqual(['a.png']);
    await user.click(screen.getByRole('treeitem', { name: 'Assets' }));
    expect(names()).toEqual(['a.png', 'a.png', 'b.png']);
    // 같은 이름은 폴더 경로를 흐리게 보인다.
    expect(screen.getAllByRole('option').map((o) => o.querySelector('.ip-dir')?.textContent ?? null)).toEqual([
      'Icons',
      'Other',
      null,
    ]);
  });

  it('조각을 펼쳐 고르고 [고르기]를 누르면 name#slice로 고른다', async () => {
    const { user, onPick } = open();
    await act(async () => {});
    const pick = screen.getByRole('button', { name: '고르기' }) as HTMLButtonElement;
    expect(pick.disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: '조각 1개' }));
    await act(async () => {});
    await user.click(screen.getByRole('option', { name: 'a_0' }));
    expect(pick.disabled).toBe(false);
    await user.click(pick);
    expect(onPick).toHaveBeenCalledWith('a.png#a_0');
  });

  it('항목을 더블클릭하면 바로 고른다', async () => {
    const { user, onPick } = open();
    await act(async () => {});
    await user.dblClick(screen.getByRole('option', { name: 'b.png' }));
    expect(onPick).toHaveBeenCalledWith('b.png');
  });

  it('[선택 안 함]은 null, Esc는 닫기, Enter는 고른 항목', async () => {
    const { user, onPick, onClose } = open({ current: 'b.png' });
    await act(async () => {});
    // 처음 포커스는 검색 상자다.
    expect(document.activeElement).toBe(screen.getByLabelText('이름 검색'));
    await user.keyboard('{Enter}');
    expect(onPick).toHaveBeenLastCalledWith('b.png');
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '선택 안 함' }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it('current에 해당하는 항목이 처음부터 고른 상태다', async () => {
    open({ current: 'b.png' });
    await act(async () => {});
    expect(screen.getByRole('option', { name: 'b.png' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: 'a.png' }).getAttribute('aria-selected')).toBe('false');
  });

  it('current의 조각이 있으면 그 파일을 펼치고 조각을 고른다', async () => {
    open({ current: 'a.png#a_0' });
    await act(async () => {});
    await act(async () => {});
    expect(screen.getByRole('option', { name: 'a_0' }).getAttribute('aria-selected')).toBe('true');
  });

  it('보이는 항목의 64px 썸네일을 그린다', async () => {
    const lib = fakeLibrary();
    open({ source: fakeSource(lib) });
    await act(async () => {});
    await act(async () => {});
    expect(lib.thumbnail).toHaveBeenCalledWith(expect.objectContaining({ name: 'b.png' }), null, 64);
    const img = screen.getByRole('option', { name: 'b.png' }).querySelector('img')!;
    expect(img.getAttribute('src')).toBe('blob:Icons/Sub/b.png#');
  });

  it('이미지 폴더에 PNG가 없으면 Assets를 고르고 안내한다', async () => {
    open({ imageDir: 'Nope' });
    await act(async () => {});
    expect(screen.getByText('이미지 폴더(Nope)에 PNG가 없어요.')).toBeTruthy();
    expect(screen.getByRole('treeitem', { name: 'Assets' }).getAttribute('aria-selected')).toBe('true');
    expect(names()).toHaveLength(3);
  });

  it('이미지 폴더에 PNG가 없으면 셀이 찾을 수 없으니 [고르기]·더블클릭·Enter로 고르지 않는다', async () => {
    const { user, onPick } = open({ imageDir: 'Nope', current: 'b.png' });
    await act(async () => {});
    const pick = screen.getByRole('button', { name: '고르기' }) as HTMLButtonElement;
    await user.click(screen.getByRole('option', { name: 'b.png' }));
    expect(pick.disabled).toBe(true);
    await user.dblClick(screen.getByRole('option', { name: 'b.png' }));
    await user.keyboard('{Enter}');
    expect(onPick).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '선택 안 함' }));
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it('source가 null이면 안내와 에셋 폴더 고르기 버튼을 보인다', async () => {
    const { user, onPickAssets } = open({ source: null });
    expect(screen.getByText('Unity 에셋 폴더를 골라 주세요.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Unity 에셋 폴더 고르기' }));
    expect(onPickAssets).toHaveBeenCalled();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('에셋 폴더 권한이 풀렸으면 다시 허락 버튼과 바꾸기 버튼을 보인다', async () => {
    const onRegrantAssets = vi.fn();
    const { user, onPickAssets } = open({ source: null, needsPermission: true, onRegrantAssets });
    expect(screen.getByText('Unity 에셋 폴더 권한을 다시 허락해 주세요.')).toBeTruthy();
    expect(screen.queryByText('Unity 에셋 폴더를 골라 주세요.')).toBeNull();
    await user.click(screen.getByRole('button', { name: '권한 다시 허락' }));
    expect(onRegrantAssets).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Unity 에셋 폴더 바꾸기' }));
    expect(onPickAssets).toHaveBeenCalled();
  });

  it('훑는 중에는 안내를 보인다', () => {
    const source = fakeSource();
    source.get = () => new Promise(() => {});
    open({ source });
    expect(screen.getByText('이미지 폴더를 읽고 있어요…')).toBeTruthy();
  });

  it('훑기가 실패하면 오류를 보이고 [새로 고침]으로 다시 시도한다', async () => {
    const source = fakeSource(new Error('권한 없음'));
    const { user } = open({ source });
    await act(async () => {});
    expect(screen.getByText('이미지 폴더를 읽지 못했어요 (권한 없음)')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '새로 고침' }));
    expect(source.refresh).toHaveBeenCalled();
  });
});

describe('ImagePicker 새로 고침', () => {
  /** 늦게 끝나는 Promise. */
  function later<T>() {
    let release!: (v: T) => void;
    const p = new Promise<T>((r) => (release = r));
    return { p, release };
  }

  it('새 색인 알림을 받으면 다시 읽고, 옛 색인의 늦은 결과가 새 결과를 지우지 않는다', async () => {
    const old = fakeLibrary();
    const thumbLate = later<string | null>();
    const slicesLate = later<SpriteSlice[]>();
    old.thumbnail.mockImplementation(async (e: PngEntry) => (e.name === 'b.png' ? thumbLate.p : `blob:old/${e.name}`));
    old.slices.mockImplementation(() => slicesLate.p);
    const fresh = fakeLibrary([entry('a.png', 'Icons', true), entry('c.png', 'Icons')]);
    fresh.thumbnail.mockImplementation(async (e: PngEntry) => `blob:new/${e.name}`);

    let lib: ImageLibrary = old;
    const subs = new Set<() => void>();
    const source: LibrarySource = {
      get: vi.fn(async () => lib),
      refresh: vi.fn(async () => {
        lib = fresh;
        subs.forEach((fn) => fn());
        return fresh;
      }),
      peek: () => lib,
      subscribe: (fn) => {
        subs.add(fn);
        return () => subs.delete(fn);
      },
    };
    const { user } = open({ source });
    await act(async () => {});
    expect(names()).toEqual(['a.png', 'b.png']);

    await user.click(screen.getByRole('button', { name: '새로 고침' }));
    await act(async () => {});
    await act(async () => {});
    expect(source.refresh).toHaveBeenCalled();
    expect(names()).toEqual(['a.png', 'c.png']);
    const thumbOf = (name: string) => screen.getByRole('option', { name }).querySelector('img')?.getAttribute('src');
    expect(thumbOf('a.png')).toBe('blob:new/a.png');
    expect(screen.getByRole('button', { name: '조각 1개' })).toBeTruthy();

    // 옛 색인의 결과가 이제야 도착한다.
    await act(async () => {
      thumbLate.release('blob:old/b.png');
      slicesLate.release([]);
    });
    expect(thumbOf('a.png')).toBe('blob:new/a.png');
    expect(thumbOf('c.png')).toBe('blob:new/c.png');
    expect(screen.getByRole('button', { name: '조각 1개' })).toBeTruthy();
  });

  it('스크롤한 뒤 새로 고침해도 목록 맨 위가 보인다', async () => {
    const many = Array.from({ length: 200 }, (_, i) => entry(`i${String(i).padStart(3, '0')}.png`, 'Icons'));
    const source = fakeSource(fakeLibrary(many));
    const { user } = open({ source });
    await act(async () => {});
    const list = () => document.querySelector<HTMLElement>('.ip-list')!;
    Object.defineProperty(list(), 'scrollTop', { value: 2000, configurable: true, writable: true });
    fireEvent.scroll(list());
    expect(names()).not.toContain('i000.png');

    await user.click(screen.getByRole('button', { name: '새로 고침' }));
    await act(async () => {});
    expect(names()).toContain('i000.png');
  });

  it('검색으로 고른 항목이 가려지면 [고르기]가 꺼진다', async () => {
    const { user, onPick } = open({ current: 'b.png' });
    await act(async () => {});
    const pick = screen.getByRole('button', { name: '고르기' }) as HTMLButtonElement;
    expect(pick.disabled).toBe(false);
    await user.type(screen.getByLabelText('이름 검색'), 'a');
    expect(pick.disabled).toBe(true);
    await user.keyboard('{Enter}');
    expect(onPick).not.toHaveBeenCalled();
  });
});
