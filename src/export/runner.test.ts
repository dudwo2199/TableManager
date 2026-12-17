/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseKgtm } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';
import { importXlsx } from '../xlsx/importXlsx';
import { ExportError } from './convert';
import type { LibrarySource } from '../assets/source';
import { ImageLibrary } from '../assets/library';
import { createLibrarySource } from '../assets/source';
import { dir, handle } from '../platform/fakeFs.testutil';
import { exportAll, exportOne, type ExportFs, type Progress } from './runner';

const FIX = join(__dirname, '../../tests/fixtures');

function load(name: string): KgtmDoc {
  const b = readFileSync(join(FIX, 'xlsx', `${name}.xlsx`));
  return importXlsx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).doc;
}

const BROKEN = Symbol('broken');
function golden(name: string): string {
  return readFileSync(join(FIX, 'expected', `${name}.json`), 'utf8');
}

interface Fake {
  fs: ExportFs;
  written: Map<string, string>;
  copied: Map<string, string>;
}

function makeFs(
  files: Record<string, KgtmDoc | typeof BROKEN>,
  opts: { writeThrows?: unknown; copy?: 'none' | 'ok' | 'fail'; readThrows?: unknown; images?: LibrarySource | null } = {},
): Fake {
  const written = new Map<string, string>();
  const copied = new Map<string, string>();
  const copyMode = opts.copy ?? 'ok';
  const fs: ExportFs = {
    images: opts.images ?? null,
    dataDirName: 'Data',
    readTable: async (n) => {
      if (opts.readThrows !== undefined) throw opts.readThrows;
      const f = files[n];
      if (f === BROKEN) return parseKgtm('{');
      return f ?? null;
    },
    writeExport: async (f, t) => {
      if (opts.writeThrows !== undefined) throw opts.writeThrows;
      written.set(f, t);
    },
    copy:
      copyMode === 'none'
        ? null
        : {
            dirName: 'Client',
            write: async (f, t) => {
              if (copyMode === 'fail') throw new Error('x');
              copied.set(f, t);
            },
          },
  };
  return { fs, written, copied };
}

describe('exportOne', () => {
  it('성공', async () => {
    const { fs, written, copied } = makeFs({ PL_CHARACTER: load('PL_CHARACTER') });
    const r = await exportOne('PL_CHARACTER', fs);
    expect(r).toMatchObject({ name: 'PL_CHARACTER', ok: true, message: '완료', sheets: 1, warning: '' });
    expect(r.rows).toBeGreaterThan(0);
    expect(written.get('PL_CHARACTER.json')).toBe(golden('PL_CHARACTER'));
    expect(copied.get('PL_CHARACTER.json')).toBe(golden('PL_CHARACTER'));
  });
  it('복사 대상 없음', async () => {
    const { fs, written } = makeFs({ PL_STAGE: load('PL_STAGE') }, { copy: 'none' });
    const r = await exportOne('PL_STAGE', fs);
    expect(r.ok).toBe(true);
    expect(r.warning).toBe('');
    expect(written.size).toBe(1);
  });
  it('없는 파일', async () => {
    const r = await exportOne('NOPE', makeFs({}).fs);
    expect(r).toEqual({ name: 'NOPE', ok: false, message: 'Data/NOPE.kgtm 파일 없음', sheets: 0, rows: 0, warning: '' });
  });
  it('깨진 파일', async () => {
    const r = await exportOne('BAD', makeFs({ BAD: BROKEN }).fs);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^테이블 파일을 읽을 수 없음: /);
  });
  it('출력 열의 수식 오류는 위치와 함께 실패', async () => {
    const doc = structuredClone(load('PL_STAGE'));
    // 데이터 5행 D열(출력 열)을 =1/0으로 바꾼다(앞 열이 이 셀을 참조하면 오류가 번지므로 마지막 출력 열).
    doc.sheets[0].rows[4][3] = '=1/0';
    const { fs, written } = makeFs({ DIV: doc });
    const r = await exportOne('DIV', fs);
    expect(r.ok).toBe(false);
    expect(r.message).toBe(`${doc.sheets[0].name} — D5: 수식 오류 (#DIV/0!)`);
    expect(written.size).toBe(0);
  });
  it('시트 오류: 저장·복사 안 함', async () => {
    const { fs, written, copied } = makeFs({ ERR_EMPTY_FIELD: load('ERR_EMPTY_FIELD') });
    const r = await exportOne('ERR_EMPTY_FIELD', fs);
    expect(r).toMatchObject({ ok: false, message: 'Main — C열: 필드명(4행)이 비어 있음', sheets: 0, rows: 0, warning: '' });
    expect(written.size).toBe(0);
    expect(copied.size).toBe(0);
  });
  it('저장 실패', async () => {
    const { fs, copied } = makeFs(
      { PL_STAGE: load('PL_STAGE') },
      { writeThrows: new Error('디스크 가득') },
    );
    const r = await exportOne('PL_STAGE', fs);
    expect(r).toMatchObject({ ok: false, message: 'JSON 저장 실패: 디스크 가득', sheets: 0, rows: 0 });
    expect(copied.size).toBe(0);
  });
  it('복사 실패는 경고', async () => {
    const { fs } = makeFs({ PL_STAGE: load('PL_STAGE') }, { copy: 'fail' });
    const r = await exportOne('PL_STAGE', fs);
    expect(r.ok).toBe(true);
    expect(r.message).toBe('완료');
    expect(r.warning).toBe('복사 실패: Client');
    expect(r.sheets).toBeGreaterThan(0);
  });
  it('예상 못한 예외', async () => {
    const r = await exportOne('X', makeFs({}, { readThrows: new Error('boom') }).fs);
    expect(r).toMatchObject({ ok: false, message: '예기치 않은 오류: boom', sheets: 0, rows: 0, warning: '' });
  });
  it('읽기에서 ExportError가 나면 그 메시지로 실패 처리', async () => {
    const msg = '파일을 열 수 없음 (다른 프로그램에서 사용 중?)';
    const r = await exportOne('X', makeFs({}, { readThrows: new ExportError(msg) }).fs);
    expect(r).toMatchObject({ ok: false, message: msg });
  });
  it('Error가 아닌 예외', async () => {
    const r = await exportOne('X', makeFs({}, { readThrows: 'str' }).fs);
    expect(r.message).toBe('예기치 않은 오류: str');
  });
});

describe('exportAll', () => {
  it('순서대로, 실패해도 계속, 진행 콜백', async () => {
    const { fs } = makeFs({
      BAD: BROKEN,
      PL_STAGE: load('PL_STAGE'),
    });
    const events: Progress[] = [];
    const results = await exportAll(['BAD', 'PL_STAGE'], fs, (p) => events.push(p));
    expect(results.map((r) => [r.name, r.ok])).toEqual([
      ['BAD', false],
      ['PL_STAGE', true],
    ]);
    expect(events.map((e) => `${e.type}:${e.index}`)).toEqual(['table:0', 'done:0', 'table:1', 'done:1']);
    const first = events[0];
    if (first.type === 'table') expect(first.name).toBe('BAD');
    const done = events[3];
    if (done.type === 'done') expect(done.result).toBe(results[1]);
  });
});

describe('이미지 검사', () => {
  const imgDoc = (values: (string | null)[], image = true): KgtmDoc => ({
    format: 'tablemanager-table',
    version: 1,
    sheets: [
      {
        name: 'S',
        columns: [{}, image ? { type: 'image' } : {}],
        frozen: { rows: 0, cols: 0 },
        rows: [[null, 1], [null, null], [null, null], [null, 'icon'], ...values.map((v) => [null, v])],
      },
    ],
  });
  const header = new Uint8Array(24);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const source = (get: () => Promise<ImageLibrary>): LibrarySource => ({
    get,
    refresh: get,
    peek: () => null,
    subscribe: () => () => {},
  });
  const okSource = () =>
    source(() => ImageLibrary.scan(handle(dir({ Icons: dir({ 'a.png': header }), Other: dir({ 'a.png': header }) }))));

  it('images가 null이면 건너뜀 경고, image 열이 없으면 경고 없음', async () => {
    const a = await exportOne('T', makeFs({ T: imgDoc(['a.png']) }).fs);
    expect(a).toMatchObject({ ok: true, warning: '이미지 확인 건너뜀 (Unity 에셋 폴더를 골라 주세요)' });
    const b = await exportOne('T', makeFs({ T: imgDoc(['a.png'], false) }).fs);
    expect(b).toMatchObject({ ok: true, warning: '' });
  });
  it('images가 있으면 경고가 줄로 붙고 JSON은 그대로', async () => {
    const withCheck = makeFs({ T: imgDoc(['a.png', 'zzz.png']) }, { images: okSource() });
    const r = await exportOne('T', withCheck.fs);
    expect(r.ok).toBe(true);
    expect(r.warning).toBe('S!B5: 같은 이름 이미지 2개 (Icons, Other)\nS!B6: 이미지 없음 (zzz.png)');
    const without = makeFs({ T: imgDoc(['a.png', 'zzz.png']) });
    await exportOne('T', without.fs);
    expect(withCheck.written.get('T.json')).toBe(without.written.get('T.json'));
  });
  it('get이 실패해도 ok', async () => {
    const { fs } = makeFs({ T: imgDoc(['a.png']) }, { images: source(() => Promise.reject(new Error('권한 없음'))) });
    const r = await exportOne('T', fs);
    expect(r).toMatchObject({ ok: true, warning: '이미지 확인 실패: 권한 없음' });
  });
  it('복사 실패가 첫 줄', async () => {
    const { fs } = makeFs({ T: imgDoc(['zzz.png']) }, { images: okSource(), copy: 'fail' });
    const r = await exportOne('T', fs);
    expect(r.warning).toBe('복사 실패: Client\nS!B5: 이미지 없음 (zzz.png)');
  });

  it('exportAll은 표가 둘이어도 색인을 한 번만 새로 훑고 그 결과로 검사한다', async () => {
    let files: Record<string, Uint8Array> = {};
    let scans = 0;
    const scan = (h: FileSystemDirectoryHandle) => {
      scans++;
      return ImageLibrary.scan(h);
    };
    const src = createLibrarySource(handle(dir({})), (_h) => scan(handle(dir({ Icons: dir({ ...files }) }))));
    // 처음 색인에는 a.png가 없다.
    await src.get();
    expect(scans).toBe(1);
    files = { 'a.png': header };
    const { fs } = makeFs({ A: imgDoc(['a.png']), B: imgDoc(['a.png']) }, { images: src });
    const results = await exportAll(['A', 'B'], fs);
    expect(scans).toBe(2);
    expect(results.map((r) => r.warning)).toEqual(['', '']);
    await exportAll(['A', 'B'], fs);
    expect(scans).toBe(3);
  });
  it('exportAll에서 새로 훑기가 실패하면 image 열이 있는 표마다 실패 경고', async () => {
    const { fs } = makeFs(
      { A: imgDoc(['a.png']), B: imgDoc(['a.png'], false), C: imgDoc(['a.png']) },
      { images: source(() => Promise.reject(new Error('권한 없음'))) },
    );
    const results = await exportAll(['A', 'B', 'C'], fs);
    expect(results.map((r) => [r.ok, r.warning])).toEqual([
      [true, '이미지 확인 실패: 권한 없음'],
      [true, ''],
      [true, '이미지 확인 실패: 권한 없음'],
    ]);
  });
  it('image 열이 없으면 exportAll은 훑지 않는다', async () => {
    const refresh = vi.fn(() => Promise.reject(new Error('x')));
    const src: LibrarySource = { get: refresh, refresh, peek: () => null, subscribe: () => () => {} };
    const { fs } = makeFs({ A: imgDoc(['a.png'], false) }, { images: src });
    await exportAll(['A'], fs);
    expect(refresh).not.toHaveBeenCalled();
  });
});
