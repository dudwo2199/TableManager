import { colLetter } from '../export/convert';
import type { RawCell, SheetData } from '../export/sheet';
import { formatTemporal } from '../export/temporal';
import { computeDoc, unsupportedFunctions } from '../formula/engine';
import { isFormula } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';

export interface ImportReport {
  mismatches: { sheet: string; cell: string; excel: string; engine: string }[];
  unsupported: { name: string; cells: string[] }[];
}

function formulaText(cell: unknown): string | null {
  if (typeof cell === 'string') return isFormula(cell) ? cell : null;
  if (cell !== null && typeof cell === 'object' && 'v' in cell) {
    const v = (cell as { v: unknown }).v;
    return typeof v === 'string' && isFormula(v) ? v : null;
  }
  return null;
}

// 비교용 값. 숫자·날짜 serial은 유효숫자 15자리로 맞춘다.
function comparable(v: RawCell): string {
  if (v === null) return 'null';
  if (typeof v === 'number') return `n:${Number(v.toPrecision(15))}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'string') return `s:${v}`;
  if (v.kind === 'error') return `e:${v.code}`;
  return `${v.kind}:${Number(v.serial.toPrecision(15))}`;
}

// 사람이 읽는 표기.
function human(v: RawCell): string {
  if (v === null) return '';
  if (typeof v === 'object') return v.kind === 'error' ? v.code : formatTemporal(v.serial, v.kind);
  return String(v);
}

// 수식 셀만 엔진 계산값과 엑셀 캐시값을 비교하고, 엔진에 없는 함수를 쓴 셀을 모은다.
export function buildImportReport(doc: KgtmDoc, cached: SheetData[]): ImportReport {
  const computed = computeDoc(doc);
  const report: ImportReport = { mismatches: [], unsupported: [] };
  const unsupported = new Map<string, string[]>();
  doc.sheets.forEach((sheet, i) => {
    const cache = cached.find((c) => c.name === sheet.name) ?? cached[i];
    sheet.rows.forEach((row, r) => {
      row.forEach((cell, c) => {
        const f = formulaText(cell);
        if (f === null) return;
        const addr = `${colLetter(c + 1)}${r + 1}`;
        const names = unsupportedFunctions(f);
        for (const name of names) {
          const cells = unsupported.get(name) ?? [];
          cells.push(`${sheet.name}!${addr}`);
          unsupported.set(name, cells);
        }
        // 엔진이 모르는 함수를 쓴 셀은 미지원으로만 알리고 값 비교는 하지 않는다.
        if (names.length > 0) return;
        const engine = computed[i].cell(r + 1, c + 1);
        const excel = cache?.cell(r + 1, c + 1) ?? null;
        // 빈 문자열 결과와 빈 캐시는 같은 것으로 본다.
        const norm = (v: RawCell): RawCell => (v === '' ? null : v);
        if (comparable(norm(engine)) !== comparable(norm(excel))) {
          report.mismatches.push({ sheet: sheet.name, cell: addr, excel: human(excel), engine: human(engine) });
        }
      });
    });
  });
  report.unsupported = [...unsupported].map(([name, cells]) => ({ name, cells }));
  return report;
}
