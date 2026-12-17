// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSpriteMeta, pngSize, toSlices } from './meta';

const fixture = (name: string) =>
  readFileSync(new URL(`../../tests/fixtures/unity/${name}`, import.meta.url), 'utf8');

describe('parseSpriteMeta', () => {
  it('실제 Multiple .meta에서 조각 8개를 읽는다', () => {
    const rects = parseSpriteMeta(fixture('ColorIcons.png.meta'));
    expect(rects).toHaveLength(8);
    expect(rects[0]).toEqual({ name: 'ColorIcons_0', x: 0, y: 256, width: 128, height: 128 });
    expect(rects[7].name).toBe('ColorIcons_7');
  });

  it('Single인데 옛 조각 목록이 남은 .meta는 빈 목록이다', () => {
    expect(parseSpriteMeta(fixture('single.png.meta'))).toEqual([]);
  });

  it('조각 사이의 중첩 목록(outline)이 있어도 두 조각을 모두 읽는다', () => {
    const text = [
      'TextureImporter:',
      '  spriteMode: 2',
      '  spriteSheet:',
      '    serializedVersion: 2',
      '    sprites:',
      '    - serializedVersion: 2',
      '      name: a',
      '      rect:',
      '        serializedVersion: 2',
      '        x: 1',
      '        y: 2',
      '        width: 3',
      '        height: 4',
      '      pivot: {x: 9, y: 9}',
      '      outline:',
      '      - - {x: 1, y: 2}',
      '        - {x: 3, y: 4}',
      '      physicsShape: []',
      '    - serializedVersion: 2',
      '      name: b',
      '      rect:',
      '        serializedVersion: 2',
      '        x: 5',
      '        y: 6',
      '        width: 7',
      '        height: 8',
      '    outline: []',
      '    nameFileIdTable:',
      '      zzz: 1',
    ].join('\n');
    expect(parseSpriteMeta(text)).toEqual([
      { name: 'a', x: 1, y: 2, width: 3, height: 4 },
      { name: 'b', x: 5, y: 6, width: 7, height: 8 },
    ]);
  });

  it('따옴표 이름을 벗기고 #은 그대로 둔다', () => {
    const mk = (n: string) =>
      [
        '  spriteMode: 2',
        '  spriteSheet:',
        '    sprites:',
        '    - serializedVersion: 2',
        `      name: ${n}`,
        '      rect:',
        '        x: 0',
        '        y: 0',
        '        width: 1',
        '        height: 1',
      ].join('\r\n');
    expect(parseSpriteMeta(mk("'a b'"))[0].name).toBe('a b');
    expect(parseSpriteMeta(mk('"c#d"'))[0].name).toBe('c#d');
  });

  it('rect가 없거나 숫자가 아닌 조각만 버린다', () => {
    const text = [
      '  spriteMode: 2',
      '  spriteSheet:',
      '    sprites:',
      '    - serializedVersion: 2',
      '      name: norect',
      '      pivot: {x: 0, y: 0}',
      '    - serializedVersion: 2',
      '      name: bad',
      '      rect:',
      '        x: abc',
      '        y: 0',
      '        width: 1',
      '        height: 1',
      '    - serializedVersion: 2',
      '      name: ok',
      '      rect:',
      '        x: 0',
      '        y: 0',
      '        width: 1',
      '        height: 1',
    ].join('\n');
    expect(parseSpriteMeta(text).map((r) => r.name)).toEqual(['ok']);
  });
});

describe('toSlices', () => {
  it('Unity의 아래 기준 y를 위 기준 top으로 바꾼다', () => {
    const rects = parseSpriteMeta(fixture('ColorIcons.png.meta'));
    const slices = toSlices(rects, 384);
    expect(slices[0]).toEqual({ name: 'ColorIcons_0', left: 0, top: 0, width: 128, height: 128 });
    expect(slices[6].top).toBe(256);
  });
});

describe('pngSize', () => {
  const png = (w: number, h: number) => {
    const b = new Uint8Array(24);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const v = new DataView(b.buffer);
    v.setUint32(8, 13);
    b.set([0x49, 0x48, 0x44, 0x52], 12);
    v.setUint32(16, w);
    v.setUint32(20, h);
    return b;
  };
  it('IHDR에서 가로·세로를 읽는다', () => {
    expect(pngSize(png(384, 200))).toEqual({ width: 384, height: 200 });
  });
  it('서명이 틀리거나 짧으면 null이다', () => {
    const bad = png(1, 1);
    bad[0] = 0;
    expect(pngSize(bad)).toBeNull();
    expect(pngSize(png(1, 1).slice(0, 23))).toBeNull();
  });
});
