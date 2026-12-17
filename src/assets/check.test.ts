import { describe, expect, it } from 'vitest';
import { computeDoc } from '../formula/engine';
import type { KgtmCell, KgtmColumn, KgtmDoc, KgtmSheet } from '../kgtm/types';
import { dir, handle } from '../platform/fakeFs.testutil';
import { checkImages, hasImageOutput } from './check';
import { ImageLibrary } from './library';

function png(): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  return b;
}

const lib = () =>
  ImageLibrary.scan(
    handle(
      dir({
        Icons: dir({ 'a.png': png(), Sub: dir({ 'b.png': png() }) }),
        Other: dir({ 'a.png': png() }),
        'root.png': png(),
        Extra: dir({ 'root.png': png() }),
      }),
    ),
  );

function sheet(name: string, columns: KgtmColumn[], rows: KgtmCell[][]): KgtmSheet {
  return { name, columns, frozen: { rows: 0, cols: 0 }, rows };
}
const blank = (n: number): KgtmCell[] => Array<KgtmCell>(n).fill(null);
function docOf(...sheets: KgtmSheet[]): KgtmDoc {
  return { format: 'tablemanager-table', version: 1, sheets };
}
/** 1~4행(출력 표시·설명·필드명) 뒤에 5행부터 B열 값. */
function imgSheet(name: string, col: KgtmColumn, values: KgtmCell[], flag: KgtmCell = 1): KgtmSheet {
  const rows: KgtmCell[][] = [[null, flag], blank(2), blank(2), [null, 'icon'], ...values.map((v) => [null, v])];
  return sheet(name, [{}, col], rows);
}
const run = async (doc: KgtmDoc) => checkImages(doc, computeDoc(doc), await lib());

describe('checkImages', () => {
  it('없음·겹침·글자 아님을 시트, 행, 열 순서로 낸다', async () => {
    const doc = docOf(imgSheet('S', { type: 'image' }, ['a.png', 'zzz.png', null, '="b"&".png"', 3]));
    expect(await run(doc)).toEqual([
      'S!B5: 같은 이름 이미지 2개 (Icons, Other)',
      'S!B6: 이미지 없음 (zzz.png)',
      'S!B9: 이미지 이름이 글자가 아님 (3)',
    ]);
  });
  it('imageDir을 주면 겹침이 풀린다', async () => {
    const doc = docOf(imgSheet('S', { type: 'image', imageDir: 'Icons' }, ['a.png']));
    expect(await run(doc)).toEqual([]);
  });
  it('출력하지 않는 열, 1~4행, def 시트는 검사하지 않는다', async () => {
    const off = imgSheet('S', { type: 'image' }, ['zzz.png'], 0);
    const head = imgSheet('S2', { type: 'image' }, []);
    head.rows[1][1] = 'nope.png';
    head.rows[2][1] = 'nope.png';
    const def = imgSheet(' DEF ', { type: 'image' }, ['zzz.png']);
    expect(await run(docOf(off, head, def))).toEqual([]);
  });
  it('공백뿐인 값은 건너뛴다', async () => {
    expect(await run(docOf(imgSheet('S', { type: 'image' }, ['  '])))).toEqual([]);
  });
  it('Assets 바로 아래 겹침은 Assets로 표시', async () => {
    const doc = docOf(imgSheet('S', { type: 'image' }, ['root.png']));
    expect(await run(doc)).toEqual(['S!B5: 같은 이름 이미지 2개 (Assets, Extra)']);
  });
  it('참거짓도 글자가 아님', async () => {
    const doc = docOf(imgSheet('S', { type: 'image' }, [true]));
    expect(await run(doc)).toEqual(['S!B5: 이미지 이름이 글자가 아님 (TRUE)']);
  });
});

describe('checkImages 읽기 오류', () => {
  it('파일 하나의 .meta를 못 읽어도 그 셀은 없음으로, 나머지 경고는 그대로 낸다', async () => {
    const l = await lib();
    const a = l.entries.find((e) => e.dir === 'Icons' && e.name === 'a.png')!;
    const err = new Error('다시 가져오는 중');
    err.name = 'NotReadableError';
    a.meta = { getFile: async () => { throw err; } } as unknown as FileSystemFileHandle;
    const doc = docOf(imgSheet('S', { type: 'image', imageDir: 'Icons' }, ['a.png#a_0', 'zzz.png', 'a.png']));
    expect(await checkImages(doc, computeDoc(doc), l)).toEqual([
      'S!B5: 이미지 없음 (a.png#a_0)',
      'S!B6: 이미지 없음 (zzz.png)',
    ]);
  });
});

describe('hasImageOutput', () => {
  it('출력하는 image 열이 있을 때만 참', () => {
    const on = docOf(imgSheet('S', { type: 'image' }, []));
    const off = docOf(imgSheet('S', { type: 'image' }, [], 0));
    const plain = docOf(imgSheet('S', {}, []));
    const def = docOf(imgSheet('def', { type: 'image' }, []));
    expect(hasImageOutput(on, computeDoc(on))).toBe(true);
    expect(hasImageOutput(off, computeDoc(off))).toBe(false);
    expect(hasImageOutput(plain, computeDoc(plain))).toBe(false);
    expect(hasImageOutput(def, computeDoc(def))).toBe(false);
  });
});
