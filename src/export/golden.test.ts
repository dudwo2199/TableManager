/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeDoc } from '../formula/engine';
import { parseKgtm, serializeKgtm } from '../kgtm/format';
import { importXlsx } from '../xlsx/importXlsx';
import { convertTable, ExportError } from './convert';

const FIX = join(__dirname, '../../tests/fixtures');

function viaKgtm(name: string): ReturnType<typeof convertTable> {
  const b = readFileSync(join(FIX, 'xlsx', `${name}.xlsx`));
  const data = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const { doc } = importXlsx(data);
  return convertTable(computeDoc(parseKgtm(serializeKgtm(doc))));
}

describe('골든: xlsx → 가져오기 → .kgtm → 계산 → JSON', () => {
  for (const name of ['PL_CHARACTER', 'PL_STAGE', 'EDGE']) {
    it(`${name}.json과 바이트 단위로 같다`, () => {
      const expected = readFileSync(join(FIX, 'expected', `${name}.json`), 'utf8');
      expect(viaKgtm(name).json).toBe(expected);
    });
  }

  const errors = JSON.parse(readFileSync(join(FIX, 'expected', 'errors.json'), 'utf8')) as Record<string, string>;
  for (const [name, message] of Object.entries(errors)) {
    it(`${name} 오류 메시지가 errors.json과 같다`, () => {
      expect(() => viaKgtm(name)).toThrow(ExportError);
      expect(() => viaKgtm(name)).toThrow(message);
    });
  }
});
