import { readXlsxSheets } from '../xlsx/readXlsx';
import { convertTable, ExportError } from './convert';

export interface ExportFs {
  dataDirName: string;
  readData(fileName: string): Promise<ArrayBuffer | null>;
  writeExport(fileName: string, text: string): Promise<void>;
  copy: null | { dirName: string; write(fileName: string, text: string): Promise<void> };
}

export interface ExportResult {
  name: string;
  ok: boolean;
  message: string;
  sheets: number;
  rows: number;
  warning: string;
}

export type Progress =
  | { type: 'table'; index: number; name: string }
  | { type: 'done'; index: number; result: ExportResult };

function fail(name: string, message: string): ExportResult {
  return { name, ok: false, message, sheets: 0, rows: 0, warning: '' };
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function exportOneInner(name: string, fs: ExportFs): Promise<ExportResult> {
  let data: ArrayBuffer | null;
  try {
    data = await fs.readData(`${name}.xlsx`);
  } catch (e) {
    if (e instanceof ExportError) return fail(name, e.message);
    throw e;
  }
  if (data === null) return fail(name, `${fs.dataDirName}/${name}.xlsx 파일 없음`);

  let converted: ReturnType<typeof convertTable>;
  try {
    converted = convertTable(readXlsxSheets(data));
  } catch (e) {
    if (e instanceof ExportError) return fail(name, e.message);
    throw e;
  }

  const fileName = `${name}.json`;
  try {
    await fs.writeExport(fileName, converted.json);
  } catch (e) {
    return fail(name, `JSON 저장 실패: ${errText(e)}`);
  }

  let warning = '';
  if (fs.copy !== null) {
    try {
      await fs.copy.write(fileName, converted.json);
    } catch {
      warning = `복사 실패: ${fs.copy.dirName}`;
    }
  }
  return { name, ok: true, message: '완료', sheets: converted.sheets, rows: converted.rows, warning };
}

export async function exportOne(name: string, fs: ExportFs): Promise<ExportResult> {
  try {
    return await exportOneInner(name, fs);
  } catch (e) {
    return fail(name, `예기치 않은 오류: ${errText(e)}`);
  }
}

export async function exportAll(
  names: string[],
  fs: ExportFs,
  onProgress?: (p: Progress) => void,
): Promise<ExportResult[]> {
  const results: ExportResult[] = [];
  for (let index = 0; index < names.length; index++) {
    const name = names[index];
    onProgress?.({ type: 'table', index, name });
    const result = await exportOne(name, fs);
    results.push(result);
    onProgress?.({ type: 'done', index, result });
  }
  return results;
}
