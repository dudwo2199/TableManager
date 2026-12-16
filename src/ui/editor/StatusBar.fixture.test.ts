/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TableModel } from '../../editor/model';
import { isFlagged } from '../../export/convert';
import { importXlsx } from '../../xlsx/importXlsx';
import { sheetStats } from './StatusBar';

const FIX = join(__dirname, '../../../tests/fixtures');

describe('상태줄 숫자: 골든 PL_CHARACTER', () => {
  const b = readFileSync(join(FIX, 'xlsx', 'PL_CHARACTER.xlsx'));
  const { doc, cached } = importXlsx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  const model = TableModel.open(doc);
  const expected = JSON.parse(readFileSync(join(FIX, 'expected', 'PL_CHARACTER.json'), 'utf8')) as Record<string, unknown[]>;

  for (const s of model.sheets) {
    if (s.name.trim().toLowerCase() === 'def') continue;
    it(`${s.name}: 데이터 행 수는 내보낸 JSON 행 수, 출력 열 수는 1행 표시 수, 오류 없음`, () => {
      const stats = sheetStats(model, s.id);
      const data = cached.find((c) => c.name === s.name)!;
      let flagged = 0;
      for (let c = 1; c <= data.colCount; c++) if (isFlagged(data.cell(1, c))) flagged++;
      expect(stats.dataRows).toBe(expected[s.name].length);
      expect(stats.outputCols).toBe(flagged);
      expect(stats.outputCols).toBeGreaterThan(0);
      expect(stats.errors).toEqual([]);
    });
  }
});
