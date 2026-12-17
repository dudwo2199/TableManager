// Unity .png.meta의 스프라이트 조각과 PNG 크기를 읽는 순수 함수. YAML 라이브러리 없이 줄 단위로 읽는다.

/** Unity 기준 조각 사각형. y는 그림 아래에서 위로 잰다. */
export interface SpriteRect {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 위 기준(화면 좌표) 조각 사각형. */
export interface SpriteSlice {
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

const NUM = /^-?\d+(\.\d+)?$/;

const indentOf = (line: string) => line.length - line.trimStart().length;

/** 값 문자열의 따옴표·주석을 정리한다. */
function scalar(raw: string): string {
  const v = raw.trim();
  if (v.startsWith("'")) {
    const end = v.lastIndexOf("'");
    return end > 0 ? v.slice(1, end).replace(/''/g, "'") : v.slice(1);
  }
  if (v.startsWith('"')) {
    const end = v.lastIndexOf('"');
    return end > 0 ? v.slice(1, end) : v.slice(1);
  }
  return v.replace(/\s+#.*$/, '');
}

/** 항목 한 개(줄 묶음, 첫 줄의 "- "는 공백으로 바뀐 상태)에서 조각을 만든다. 못 만들면 null. */
function readItem(lines: string[], itemIndent: number): SpriteRect | null {
  const keyIndent = itemIndent + 2;
  let name: string | null = null;
  const rect: Record<string, string> = {};
  let inRect = false;
  for (const line of lines) {
    if (line.trim() === '') continue;
    const ind = indentOf(line);
    const t = line.trim();
    if (ind === keyIndent) {
      inRect = false;
      const m = /^([A-Za-z_][\w]*):\s*(.*)$/.exec(t);
      if (!m) continue;
      if (m[1] === 'name') name = scalar(m[2]);
      else if (m[1] === 'rect') {
        inRect = true;
        // rect: {x: 0, y: 0, width: 1, height: 1} 한 줄 형태
        const flow = /^\{(.*)\}$/.exec(m[2].trim());
        if (flow) {
          for (const part of flow[1].split(',')) {
            const kv = /^\s*(\w+)\s*:\s*(.*?)\s*$/.exec(part);
            if (kv) rect[kv[1]] = kv[2];
          }
          inRect = false;
        }
      }
    } else if (inRect && ind > keyIndent) {
      const m = /^(x|y|width|height):\s*(.*)$/.exec(t);
      if (m && ind === keyIndent + 2) rect[m[1]] = scalar(m[2]);
    }
  }
  if (name === null || name === '') return null;
  const vals: number[] = [];
  for (const k of ['x', 'y', 'width', 'height']) {
    const s = rect[k];
    if (s === undefined || !NUM.test(s)) return null;
    vals.push(Number(s));
  }
  return { name, x: vals[0], y: vals[1], width: vals[2], height: vals[3] };
}

/** .meta 텍스트에서 Multiple 모드(spriteMode 2)의 조각 목록을 읽는다. 아니면 []. */
export function parseSpriteMeta(text: string): SpriteRect[] {
  const lines = text.split(/\r?\n/);
  const modeLine = lines.find((l) => /^\s*spriteMode:/.test(l));
  if (!modeLine || modeLine.split(':')[1].trim() !== '2') return [];

  const sheetAt = lines.findIndex((l) => /^\s*spriteSheet:\s*$/.test(l));
  if (sheetAt < 0) return [];
  const sheetIndent = indentOf(lines[sheetAt]);

  let spritesAt = -1;
  for (let i = sheetAt + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    if (indentOf(lines[i]) <= sheetIndent) break; // spriteSheet 블록 끝
    if (/^\s*sprites:\s*$/.test(lines[i])) {
      spritesAt = i;
      break;
    }
  }
  if (spritesAt < 0) return [];
  const spritesIndent = indentOf(lines[spritesAt]);

  const out: SpriteRect[] = [];
  let itemIndent = -1;
  let cur: string[] | null = null;
  const flush = () => {
    if (cur) {
      const r = readItem(cur, itemIndent);
      if (r) out.push(r);
    }
    cur = null;
  };
  for (let i = spritesAt + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    const ind = indentOf(line);
    const isDash = line.trimStart().startsWith('- ') || line.trim() === '-';
    if (itemIndent < 0) {
      // 첫 항목이 목록의 들여쓰기를 정한다. "- "가 아니면 목록이 없는 것이다.
      if (!isDash || ind < spritesIndent) break;
      itemIndent = ind;
    }
    if (ind < itemIndent || (ind === itemIndent && !isDash)) break; // 목록 끝
    if (ind === itemIndent && isDash) {
      flush();
      cur = [' '.repeat(ind) + '  ' + line.trimStart().slice(1).trimStart()];
    } else if (cur) {
      cur.push(line);
    }
  }
  flush();
  return out;
}

/** PNG 머리글(서명 + IHDR)에서 가로·세로를 읽는다. 아니면 null. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return null;
  // IHDR 이름 확인
  const ihdr = [0x49, 0x48, 0x44, 0x52];
  for (let i = 0; i < 4; i++) if (bytes[12 + i] !== ihdr[i]) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

/** Unity의 아래 기준 y를 위 기준 top으로 바꾼다. */
export function toSlices(rects: SpriteRect[], imageHeight: number): SpriteSlice[] {
  return rects.map((r) => ({
    name: r.name,
    left: r.x,
    top: imageHeight - r.y - r.height,
    width: r.width,
    height: r.height,
  }));
}
