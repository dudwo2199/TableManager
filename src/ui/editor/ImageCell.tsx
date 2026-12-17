// 이미지 열 셀: 값이 가리키는 이미지의 썸네일과 이름을 보이고, 못 찾으면 표시한다.
import { useEffect, useReducer, useState } from 'react';
import { imageProblem } from '../../assets/library';
import type { LibrarySource } from '../../assets/source';

export const THUMB_SIZE = 22;

export interface ImageCellProps {
  source: LibrarySource | null;
  value: string;
  imageDir?: string;
}

type Shown =
  | { kind: 'ok'; url: string | null }
  | { kind: 'missing' | 'duplicate'; title: string }
  /** 색인을 읽지 못했다: 확인할 수 없으니 이름만 보이고 이유는 풍선 도움말로. */
  | { kind: 'error'; title: string };

/** 해석 결과와 그것을 낸 입력. 입력이 지금과 다르면 아직 해석 중이다. */
interface Result {
  source: LibrarySource;
  value: string;
  dir: string;
  gen: number;
  shown: Shown;
}

export default function ImageCell({ source, value, imageDir }: ImageCellProps) {
  const dir = imageDir ?? '';
  // 새 색인을 받을 때마다 올린다(다시 get·resolve).
  const [gen, bump] = useReducer((x: number) => x + 1, 0);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => source?.subscribe(bump), [source]);

  useEffect(() => {
    if (!source) return;
    let alive = true;
    const done = (shown: Shown) => {
      if (alive) setResult({ source, value, dir, gen, shown });
    };
    (async () => {
      const lib = await source.get();
      const st = await lib.resolve(value, dir);
      if (!alive) return;
      if (st.kind === 'ok') {
        const url = await lib.thumbnail(st.entry, st.slice, THUMB_SIZE);
        done({ kind: 'ok', url });
      } else {
        done({ kind: st.kind, title: imageProblem(value, st)! });
      }
    })().catch((e: unknown) =>
      done({ kind: 'error', title: `이미지 확인 실패: ${e instanceof Error ? e.message : String(e)}` }),
    );
    return () => {
      alive = false;
    };
  }, [source, value, dir, gen]);

  let state: string;
  let shown: Shown | null = null;
  if (!source) state = 'off';
  else if (result && result.source === source && result.value === value && result.dir === dir && result.gen === gen) {
    shown = result.shown;
    state = shown.kind;
  } else {
    // 아직 해석 중이어도 이미 아는 결과(만들어 둔 썸네일 등)면 바로 보여 스크롤할 때 깜빡이지 않게 한다.
    shown = peekShown(source, value, dir);
    state = shown?.kind ?? 'loading';
  }

  return (
    <span className="img-cell" data-image={state} title={shown && 'title' in shown ? shown.title : undefined}>
      {/* 썸네일 자리는 늘 잡아 두어 이름이 움직이지 않는다. */}
      <span className="img-thumb">
        {shown?.kind === 'ok' && shown.url !== null && <img src={shown.url} alt="" width={THUMB_SIZE} height={THUMB_SIZE} />}
      </span>
      <span className="img-name">{value}</span>
    </span>
  );
}

/** 기다리지 않고 알 수 있는 결과. 썸네일을 아직 만들지 않았거나 조각을 읽어야 하면 null. */
function peekShown(source: LibrarySource, value: string, dir: string): Shown | null {
  const lib = source.peek();
  const st = lib?.peekResolve(value, dir);
  if (!lib || !st) return null;
  if (st.kind !== 'ok') return { kind: st.kind, title: imageProblem(value, st)! };
  const url = lib.peekThumbnail(st.entry, st.slice, THUMB_SIZE);
  return url === null ? null : { kind: 'ok', url };
}
