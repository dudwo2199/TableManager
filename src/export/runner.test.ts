/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ExportError } from './convert';
import { exportAll, exportOne, type ExportFs, type Progress } from './runner';

const FIX = join(__dirname, '../../tests/fixtures');

function load(name: string): ArrayBuffer {
  const b = readFileSync(join(FIX, 'xlsx', `${name}.xlsx`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}
function golden(name: string): string {
  return readFileSync(join(FIX, 'expected', `${name}.json`), 'utf8');
}

interface Fake {
  fs: ExportFs;
  written: Map<string, string>;
  copied: Map<string, string>;
}

function makeFs(
  files: Record<string, ArrayBuffer>,
  opts: { writeThrows?: unknown; copy?: 'none' | 'ok' | 'fail'; readThrows?: unknown } = {},
): Fake {
  const written = new Map<string, string>();
  const copied = new Map<string, string>();
  const copyMode = opts.copy ?? 'ok';
  const fs: ExportFs = {
    dataDirName: 'Data',
    readData: async (f) => {
      if (opts.readThrows !== undefined) throw opts.readThrows;
      return files[f] ?? null;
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
    const { fs, written, copied } = makeFs({ 'PL_CHARACTER.xlsx': load('PL_CHARACTER') });
    const r = await exportOne('PL_CHARACTER', fs);
    expect(r).toMatchObject({ name: 'PL_CHARACTER', ok: true, message: '완료', sheets: 1, warning: '' });
    expect(r.rows).toBeGreaterThan(0);
    expect(written.get('PL_CHARACTER.json')).toBe(golden('PL_CHARACTER'));
    expect(copied.get('PL_CHARACTER.json')).toBe(golden('PL_CHARACTER'));
  });
  it('복사 대상 없음', async () => {
    const { fs, written } = makeFs({ 'PL_STAGE.xlsx': load('PL_STAGE') }, { copy: 'none' });
    const r = await exportOne('PL_STAGE', fs);
    expect(r.ok).toBe(true);
    expect(r.warning).toBe('');
    expect(written.size).toBe(1);
  });
  it('없는 파일', async () => {
    const r = await exportOne('NOPE', makeFs({}).fs);
    expect(r).toEqual({ name: 'NOPE', ok: false, message: 'Data/NOPE.xlsx 파일 없음', sheets: 0, rows: 0, warning: '' });
  });
  it('깨진 파일', async () => {
    const r = await exportOne('BAD', makeFs({ 'BAD.xlsx': new Uint8Array([1, 2, 3]).buffer }).fs);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('파일을 열 수 없음 (다른 프로그램에서 사용 중?)');
  });
  it('시트 오류: 저장·복사 안 함', async () => {
    const { fs, written, copied } = makeFs({ 'ERR_EMPTY_FIELD.xlsx': load('ERR_EMPTY_FIELD') });
    const r = await exportOne('ERR_EMPTY_FIELD', fs);
    expect(r).toMatchObject({ ok: false, message: 'Main — C열: 필드명(4행)이 비어 있음', sheets: 0, rows: 0, warning: '' });
    expect(written.size).toBe(0);
    expect(copied.size).toBe(0);
  });
  it('저장 실패', async () => {
    const { fs, copied } = makeFs(
      { 'PL_STAGE.xlsx': load('PL_STAGE') },
      { writeThrows: new Error('디스크 가득') },
    );
    const r = await exportOne('PL_STAGE', fs);
    expect(r).toMatchObject({ ok: false, message: 'JSON 저장 실패: 디스크 가득', sheets: 0, rows: 0 });
    expect(copied.size).toBe(0);
  });
  it('복사 실패는 경고', async () => {
    const { fs } = makeFs({ 'PL_STAGE.xlsx': load('PL_STAGE') }, { copy: 'fail' });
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
      'BAD.xlsx': new Uint8Array([1, 2, 3]).buffer,
      'PL_STAGE.xlsx': load('PL_STAGE'),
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
