import * as XLSX from 'xlsx';
import { ExportError } from '../export/convert';
import type { RawCell, SheetData } from '../export/sheet';
import { temporalKind } from '../export/temporal';

const LIST_SHEET = '목록';
const LIST_START_ROW = 2;
const LIST_COLUMN = 2;

// SheetJS는 xlsx가 아닌 바이트도 텍스트로 읽어 버리므로 zip 서명(PK)을 먼저 확인한다.
function open(data: ArrayBuffer, forImport = false): XLSX.WorkBook {
  const head = new Uint8Array(data, 0, Math.min(2, data.byteLength));
  if (head.length < 2 || head[0] !== 0x50 || head[1] !== 0x4b) {
    throw new Error('not xlsx');
  }
  return XLSX.read(data, {
    type: 'array',
    cellDates: false,
    cellNF: true,
    cellFormula: forImport,
    cellStyles: forImport, // 열 너비(!cols)는 이 옵션이 있어야 읽힌다
  });
}

function mapCell(c: XLSX.CellObject | undefined): RawCell {
  if (!c) return null;
  switch (c.t) {
    case 's':
      return typeof c.v === 'string' ? c.v : String(c.v ?? '');
    case 'b':
      return Boolean(c.v);
    case 'e':
      return { kind: 'error', code: String(c.w ?? '') };
    case 'n': {
      const kind = temporalKind(typeof c.z === 'string' ? c.z : undefined);
      const v = c.v as number;
      return kind ? { kind, serial: v } : v;
    }
    default:
      return null;
  }
}

export function toSheetData(name: string, ws: XLSX.WorkSheet): SheetData {
  const ref = ws['!ref'];
  const range = ref ? XLSX.utils.decode_range(ref) : null;
  return {
    name,
    rowCount: range ? range.e.r + 1 : 0,
    colCount: range ? range.e.c + 1 : 0,
    cell(row, col) {
      return mapCell(ws[XLSX.utils.encode_cell({ r: row - 1, c: col - 1 })]);
    },
  };
}

// 통합 문서를 열고 1904 날짜 체계를 거부한다. 가져오기도 같은 규칙을 쓴다.
export function openWorkbook(data: ArrayBuffer, forImport = false): XLSX.WorkBook {
  let wb: XLSX.WorkBook;
  try {
    wb = open(data, forImport);
  } catch {
    throw new ExportError('파일을 열 수 없음 (다른 프로그램에서 사용 중?)');
  }
  if (wb.Workbook?.WBProps?.date1904) {
    throw new ExportError('1904 날짜 체계는 지원하지 않음');
  }
  return wb;
}

// 차트 시트는 셀이 없어 빈 배열로 내보내지므로 건너뛴다.
export function worksheetNames(wb: XLSX.WorkBook): string[] {
  return wb.SheetNames.filter((n) => wb.Sheets[n]['!type'] !== 'chart');
}

export function readXlsxSheets(data: ArrayBuffer): SheetData[] {
  const wb = openWorkbook(data);
  return worksheetNames(wb).map((n) => toSheetData(n, wb.Sheets[n]));
}

// 목록 시트의 B2부터 첫 빈 칸까지. 앞뒤 공백을 지우고 중복은 처음 것만 남긴다.
export function readTableList(data: ArrayBuffer, fileName: string): string[] {
  let wb: XLSX.WorkBook;
  try {
    wb = open(data);
  } catch {
    throw new ExportError(`${fileName} 파일을 열 수 없음 (다른 프로그램에서 사용 중?)`);
  }
  if (!wb.SheetNames.includes(LIST_SHEET)) {
    throw new ExportError(`${fileName}에 '${LIST_SHEET}' 시트 없음`);
  }
  const sheet = toSheetData(LIST_SHEET, wb.Sheets[LIST_SHEET]);
  const names: string[] = [];
  for (let row = LIST_START_ROW; ; row++) {
    const v = sheet.cell(row, LIST_COLUMN);
    const name = v === null ? '' : typeof v === 'object' ? '' : String(v).trim();
    if (!name) break;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}
