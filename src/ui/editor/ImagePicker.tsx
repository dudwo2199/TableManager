// 이미지 고르기 창: Unity 에셋 색인에서 PNG(또는 조각)를 골라 이미지 열 셀 값(name 또는 name#slice)을 정한다.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseImageRef } from '../../assets/imageRef';
import type { ImageLibrary, PngEntry } from '../../assets/library';
import type { SpriteSlice } from '../../assets/meta';
import type { LibrarySource } from '../../assets/source';
import './grid.css';

export interface ImagePickerProps {
  /** 에셋 색인 공급. null이면 에셋 폴더를 먼저 고르라고 안내한다. */
  source: LibrarySource | null;
  /** 열의 이미지 폴더(Assets 기준). 처음에 이 폴더를 연다. */
  imageDir?: string;
  /** 지금 셀 값. 해당하는 항목을 처음부터 고른 상태로 둔다. */
  current: string | null;
  /** 고른 값(name 또는 name#slice). [선택 안 함]이면 null. */
  onPick(value: string | null): void;
  onClose(): void;
  /** [Unity 에셋 폴더 고르기]·[Unity 에셋 폴더 바꾸기]. */
  onPickAssets?(): void;
  /** 저장된 에셋 폴더는 있지만 권한을 다시 받아야 하면 true. */
  needsPermission?: boolean;
  /** [권한 다시 허락]. */
  onRegrantAssets?(): void;
}

export const PICK_THUMB = 64;
/** 목록 칸 크기(px). 고정 크기라 스크롤 위치로 보이는 범위를 바로 센다. */
const CELL_W = 96;
const CELL_H = 124;
const OVERSCAN = 1;
/** 크기를 잴 수 없을 때(테스트) 쓰는 목록 크기. */
const FALLBACK = { width: 480, height: 336 };

const entryKey = (e: PngEntry) => `${e.dir}/${e.name}`;

interface Item {
  key: string;
  entry: PngEntry;
  slice: SpriteSlice | null;
  /** 셀에 넣을 값. */
  value: string;
}

/** 훑기 결과와 그것을 낸 요청. 요청이 지금과 다르면 아직 읽는 중이다. */
interface Load {
  source: LibrarySource;
  n: number;
  lib: ImageLibrary | null;
  error: string | null;
}

/** 색인 하나에 딸린 비동기 결과(썸네일·조각). 색인이 바뀌면 버린다. */
interface PerLib<T> {
  lib: ImageLibrary | null;
  map: Map<string, T>;
}

const parentOf = (dir: string) => (dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '');
const baseOf = (dir: string) => (dir === '' ? 'Assets' : dir.slice(dir.lastIndexOf('/') + 1));
const under = (dir: string, folder: string) => folder === '' || dir === folder || dir.startsWith(folder + '/');
/** dir이 소문자 폴더 base 안(하위 포함)인지. 대소문자를 무시한다(ImageLibrary.find와 같다). */
const inDir = (dir: string, base: string) => {
  if (base === '') return true;
  const d = dir.toLowerCase();
  return d === base || d.startsWith(base + '/');
};

/** 폴더와 그 위 폴더들(Assets 포함). */
function ancestors(dir: string): string[] {
  const out = [''];
  let d = dir;
  while (d !== '') {
    out.push(d);
    d = parentOf(d);
  }
  return out;
}

export default function ImagePicker({
  source,
  imageDir,
  current,
  onPick,
  onClose,
  onPickAssets,
  needsPermission = false,
  onRegrantAssets,
}: ImagePickerProps) {
  // ---- 색인 읽기 ----
  // refresh: [새로 고침]으로 다시 훑는 요청. 새 색인 알림을 받으면 다시 get한다.
  const [ask, setAsk] = useState({ n: 0, refresh: false });
  const [load, setLoad] = useState<Load | null>(null);

  useEffect(() => source?.subscribe(() => setAsk((a) => ({ n: a.n + 1, refresh: false }))), [source]);

  useEffect(() => {
    if (!source) return;
    let alive = true;
    (ask.refresh ? source.refresh() : source.get()).then(
      (lib) => {
        if (alive) setLoad({ source, n: ask.n, lib, error: null });
      },
      (e: unknown) => {
        if (alive) setLoad({ source, n: ask.n, lib: null, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      alive = false;
    };
  }, [source, ask]);

  const ready = load !== null && load.source === source && load.n === ask.n ? load : null;
  const lib = ready?.lib ?? null;
  const refresh = () => setAsk((a) => ({ n: a.n + 1, refresh: true }));

  // ---- 폴더 ----
  // 뿌리: 셀과 내보내기 검사는 imageDir(대소문자 무시, 하위 포함) 안에서만 찾으니 그 폴더만 보인다.
  // imageDir에 PNG가 없으면 Assets 전체를 보이되 아무것도 고를 수 없다(골라도 셀이 찾지 못한다).
  const start = useMemo(() => {
    const want = (imageDir ?? '').toLowerCase();
    if (want === '' || !lib) return { dir: '', missing: false };
    const hit = lib.entries.find((e) => inDir(e.dir, want));
    if (!hit) return { dir: '', missing: true };
    return { dir: hit.dir.split('/').slice(0, want.split('/').length).join('/'), missing: false };
  }, [lib, imageDir]);

  /** 뿌리 안의 PNG들. */
  const scoped = useMemo(
    () => (lib?.entries ?? []).filter((e) => inDir(e.dir, start.dir.toLowerCase())),
    [lib, start.dir],
  );

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const e of scoped) for (const d of ancestors(e.dir)) if (inDir(d.toLowerCase(), start.dir.toLowerCase())) set.add(d);
    return [...set].sort();
  }, [scoped, start.dir]);

  const [folderPick, setFolderPick] = useState<string | null>(null);
  const folder = folderPick !== null && folders.includes(folderPick) ? folderPick : start.dir;
  const [openDirs, setOpenDirs] = useState<Set<string> | null>(null);
  const opened = useMemo(() => openDirs ?? new Set(ancestors(start.dir)), [openDirs, start.dir]);
  const toggleDir = (d: string) =>
    setOpenDirs(() => {
      const next = new Set(opened);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });

  const treeRows = useMemo(() => {
    const kids = new Map<string, string[]>();
    for (const d of folders) {
      if (d === '') continue;
      const p = parentOf(d);
      kids.set(p, [...(kids.get(p) ?? []), d]);
    }
    const out: { dir: string; level: number; hasKids: boolean }[] = [];
    const walk = (d: string, level: number) => {
      const ks = kids.get(d) ?? [];
      out.push({ dir: d, level, hasKids: ks.length > 0 });
      if (opened.has(d)) for (const k of ks) walk(k, level + 1);
    };
    if (folders.length > 0) walk(start.dir, 1);
    return out;
  }, [folders, opened, start.dir]);

  // ---- 조각·썸네일(보이는 것만 읽는다) ----
  const [slices, setSlices] = useState<PerLib<SpriteSlice[]>>({ lib: null, map: new Map() });
  const [thumbs, setThumbs] = useState<PerLib<string | null>>({ lib: null, map: new Map() });
  const asked = useRef<{ lib: ImageLibrary | null; slices: Set<string>; thumbs: Set<string> }>({
    lib: null,
    slices: new Set(),
    thumbs: new Set(),
  });
  // 이미 부탁한 것(색인마다 따로).
  const askedOf = (l: ImageLibrary) => {
    if (asked.current.lib !== l) asked.current = { lib: l, slices: new Set(), thumbs: new Set() };
    return asked.current;
  };
  const slicesOf = (e: PngEntry) => (slices.lib === lib ? slices.map.get(entryKey(e)) : undefined);
  // 가장 최근에 받은 색인. 읽는 중(null)에도 지우지 않아, 같은 색인을 다시 받으면 결과를 그대로 쓴다.
  const latestLib = useRef<ImageLibrary | null>(null);
  if (lib) latestLib.current = lib;
  // 옛 색인의 결과가 늦게 와도 새 색인의 결과를 지우지 않게 버린다.
  const put = <T,>(set: (f: (s: PerLib<T>) => PerLib<T>) => void, l: ImageLibrary, key: string, v: T) => {
    if (l !== latestLib.current) return;
    set((s) => ({ lib: l, map: new Map(s.lib === l ? s.map : []).set(key, v) }));
  };

  const loadSlices = (l: ImageLibrary, e: PngEntry): Promise<SpriteSlice[]> => {
    const a = askedOf(l);
    const key = entryKey(e);
    const p = l.slices(e);
    if (!a.slices.has(key)) {
      a.slices.add(key);
      p.then(
        (list) => put(setSlices, l, key, list),
        () => put(setSlices, l, key, []),
      );
    }
    return p;
  };

  // ---- 고른 것·펼친 것 ----
  // chosen이 undefined면 아직 손대지 않아 current로 고른다.
  const [chosen, setChosen] = useState<{ key: string; value: string } | null | undefined>(undefined);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!lib) return;
    if (chosen !== undefined || !current) return;
    const ref = parseImageRef(current);
    const e = lib.find(ref.file, start.dir)[0];
    if (!e) return;
    let alive = true;
    const pick = (key: string, value: string) => setChosen((c) => (c === undefined ? { key, value } : c));
    if (ref.slice === null) pick(entryKey(e), e.name);
    else {
      const name = ref.slice;
      loadSlices(lib, e).then(
        (list) => {
          if (!alive) return;
          if (list.some((s) => s.name === name)) {
            setExpanded((x) => new Set(x).add(entryKey(e)));
            pick(`${entryKey(e)}#${name}`, current);
          } else pick(entryKey(e), e.name);
        },
        () => {},
      );
    }
    return () => {
      alive = false;
    };
    // 색인을 받을 때만 돈다(고른 뒤에는 다시 고르지 않는다).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib]);

  // ---- 목록 ----
  // 같은 이름은 뿌리 안에서만 센다(셀이 겹친다고 보는 범위).
  const dupNames = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of scoped) count.set(e.name, (count.get(e.name) ?? 0) + 1);
    return count;
  }, [scoped]);

  const files = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scoped
      .filter((e) => under(e.dir, folder) && (q === '' || e.name.toLowerCase().includes(q)))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
  }, [scoped, folder, query]);

  const items: Item[] = [];
  for (const e of files) {
    items.push({ key: entryKey(e), entry: e, slice: null, value: e.name });
    if (!expanded.has(entryKey(e))) continue;
    for (const s of slicesOf(e) ?? []) items.push({ key: `${entryKey(e)}#${s.name}`, entry: e, slice: s, value: `${e.name}#${s.name}` });
  }

  // ---- 가상 목록 ----
  const listRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const read = () =>
      setSize((s) => (s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }));
    read();
    // 목록이 다시 생기면(새로 고침·오류 뒤) 스크롤은 처음 위치다. 남은 값을 맞춘다.
    setScrollTop(el.scrollTop);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lib]);
  const vp = size.width > 0 && size.height > 0 ? size : FALLBACK;
  const cols = Math.max(1, Math.floor(vp.width / CELL_W));
  const totalRows = Math.ceil(items.length / cols);
  const rowFrom = Math.max(0, Math.floor(scrollTop / CELL_H) - OVERSCAN);
  const rowTo = Math.min(totalRows, Math.ceil((scrollTop + vp.height) / CELL_H) + OVERSCAN);
  const visible = items.slice(rowFrom * cols, rowTo * cols);
  const visibleSig = visible.map((it) => it.key).join('\n');
  // 목록이 바뀌면(검색·폴더) 맨 위부터 보인다.
  const toTop = () => {
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  useEffect(() => {
    if (!lib) return;
    const a = askedOf(lib);
    for (const it of visible) {
      if (!a.thumbs.has(it.key)) {
        a.thumbs.add(it.key);
        lib.thumbnail(it.entry, it.slice, PICK_THUMB).then(
          (url) => put(setThumbs, lib, it.key, url),
          () => put(setThumbs, lib, it.key, null),
        );
      }
      // 조각 수를 알아야 [조각 N개]를 보인다. .meta가 있는 것만 읽는다.
      if (!it.slice && it.entry.meta && !a.slices.has(entryKey(it.entry))) loadSlices(lib, it.entry).catch(() => {});
    }
    // 보이는 항목이 바뀔 때만 돈다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib, visibleSig]);

  // 검색·폴더로 가려진 항목은 고르지 않는다(보이지 않는 것을 Enter·[고르기]로 고르지 않게).
  const selected = chosen && items.some((it) => it.key === chosen.key) ? chosen : null;
  // imageDir에 PNG가 없으면 어느 것을 골라도 셀이 찾지 못하니 [선택 안 함]만 된다.
  const canPick = !start.missing;
  const pickSelected = () => {
    if (selected && canPick) onPick(selected.value);
  };

  const toggleSlices = (e: PngEntry) =>
    setExpanded((x) => {
      const next = new Set(x);
      const k = entryKey(e);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  // ---- 그리기 ----
  let body;
  if (!source && needsPermission) {
    body = (
      <div className="ip-empty">
        <p className="note">Unity 에셋 폴더 권한을 다시 허락해 주세요.</p>
        {onRegrantAssets && (
          <button type="button" className="btn" onClick={onRegrantAssets}>
            권한 다시 허락
          </button>
        )}
        {onPickAssets && (
          <button type="button" className="btn" onClick={onPickAssets}>
            Unity 에셋 폴더 바꾸기
          </button>
        )}
      </div>
    );
  } else if (!source) {
    body = (
      <div className="ip-empty">
        <p className="note">Unity 에셋 폴더를 골라 주세요.</p>
        {onPickAssets && (
          <button type="button" className="btn" onClick={onPickAssets}>
            Unity 에셋 폴더 고르기
          </button>
        )}
      </div>
    );
  } else if (!ready) {
    body = <p className="note ip-empty">이미지 폴더를 읽고 있어요…</p>;
  } else if (ready.error !== null) {
    body = (
      <p className="error-text ip-empty" role="alert">
        {`이미지 폴더를 읽지 못했어요 (${ready.error})`}
      </p>
    );
  } else {
    body = (
      <div className="ip-body">
        <div className="ip-tree" role="tree" aria-label="폴더">
          {treeRows.map(({ dir, level, hasKids }) => (
            <div
              key={dir}
              role="treeitem"
              aria-label={baseOf(dir)}
              aria-level={level}
              aria-selected={dir === folder}
              aria-expanded={hasKids ? opened.has(dir) : undefined}
              className={dir === folder ? 'ip-dir-row on' : 'ip-dir-row'}
              style={{ paddingLeft: 6 + (level - 1) * 14 }}
              title={dir === '' ? 'Assets' : `Assets/${dir}`}
              onClick={() => {
                setFolderPick(dir);
                toTop();
              }}
            >
              <span
                className="ip-twist"
                aria-hidden="true"
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (hasKids) toggleDir(dir);
                }}
              >
                {hasKids ? (opened.has(dir) ? '▾' : '▸') : ''}
              </span>
              {baseOf(dir)}
            </div>
          ))}
        </div>
        <div className="ip-list" ref={listRef} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
          {items.length === 0 ? (
            <p className="note ip-none">PNG가 없어요.</p>
          ) : (
            <div className="ip-canvas" role="listbox" aria-label="이미지" style={{ height: totalRows * CELL_H }}>
              {visible.map((it, i) => {
                const at = rowFrom * cols + i;
                const url = thumbs.lib === lib ? thumbs.map.get(it.key) : undefined;
                const count = it.slice ? 0 : (slicesOf(it.entry)?.length ?? 0);
                const isOn = selected?.key === it.key;
                const label = it.slice ? it.slice.name : it.entry.name;
                return (
                  <div
                    key={it.key}
                    className={it.slice ? 'ip-cell ip-slice' : 'ip-cell'}
                    style={{ left: (at % cols) * CELL_W, top: Math.floor(at / cols) * CELL_H, width: CELL_W, height: CELL_H }}
                  >
                    <div
                      role="option"
                      aria-label={label}
                      aria-selected={isOn}
                      className={isOn ? 'ip-item on' : 'ip-item'}
                      title={`${it.value}\n${it.entry.dir === '' ? 'Assets' : `Assets/${it.entry.dir}`}`}
                      onClick={() => setChosen({ key: it.key, value: it.value })}
                      onDoubleClick={() => {
                        if (canPick) onPick(it.value);
                      }}
                    >
                      <span className="ip-thumb">
                        {url && <img src={url} alt="" width={PICK_THUMB} height={PICK_THUMB} />}
                      </span>
                      <span className="ip-name">{label}</span>
                      {!it.slice && (dupNames.get(it.entry.name) ?? 0) > 1 && (
                        <span className="ip-dir">{it.entry.dir === '' ? 'Assets' : it.entry.dir}</span>
                      )}
                    </div>
                    {count > 0 && (
                      <button type="button" className="ip-slices" aria-expanded={expanded.has(it.key)} onClick={() => toggleSlices(it.entry)}>
                        {`조각 ${count}개`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="dlg-backdrop">
      <div
        className="dlg ip"
        role="dialog"
        tabIndex={-1}
        aria-label="이미지 고르기"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault();
            pickSelected();
          }
        }}
      >
        <h3 className="dlg-title">이미지 고르기</h3>
        <input
          className="ip-search"
          autoFocus
          aria-label="이름 검색"
          placeholder="이름 검색"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            toTop();
          }}
        />
        {lib && start.missing && <p className="note ip-hint">{`이미지 폴더(${imageDir})에 PNG가 없어요.`}</p>}
        {body}
        <div className="dlg-actions">
          {source && (
            <button type="button" className="btn ip-refresh" onClick={refresh}>
              새로 고침
            </button>
          )}
          <button type="button" className="btn" onClick={() => onPick(null)}>
            선택 안 함
          </button>
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn-primary" disabled={!selected || !canPick} onClick={pickSelected}>
            고르기
          </button>
        </div>
      </div>
    </div>
  );
}
