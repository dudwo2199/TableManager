import { checkImages, hasImageOutput } from '../assets/check';
import type { LibrarySource } from '../assets/source';
import { computeDoc } from '../formula/engine';
import { KgtmFormatError } from '../kgtm/format';
import type { KgtmDoc } from '../kgtm/types';
import { convertTable, ExportError } from './convert';

export interface ExportFs {
  /** 이미지 색인. 에셋 폴더를 고르지 않았으면 null. */
  images: LibrarySource | null;
  dataDirName: string;
  /** 없으면 null. 형식이 틀리면 KgtmFormatError를 던진다. */
  readTable(name: string): Promise<KgtmDoc | null>;
  writeExport(fileName: string, text: string): Promise<void>;
  copy: null | { dirName: string; write(fileName: string, text: string): Promise<void> };
}

export interface ExportResult {
  name: string;
  ok: boolean;
  message: string;
  sheets: number;
  rows: number;
  /** 여러 줄이면 \n으로 잇는다. 복사 실패가 있으면 첫 줄. */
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
  let doc: KgtmDoc | null;
  try {
    doc = await fs.readTable(name);
  } catch (e) {
    if (e instanceof KgtmFormatError) return fail(name, `테이블 파일을 읽을 수 없음: ${e.message}`);
    if (e instanceof ExportError) return fail(name, e.message);
    throw e;
  }
  if (doc === null) return fail(name, `${fs.dataDirName}/${name}.kgtm 파일 없음`);

  let converted: ReturnType<typeof convertTable>;
  let sheets: ReturnType<typeof computeDoc>;
  try {
    sheets = computeDoc(doc);
    converted = convertTable(sheets);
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

  const warnings: string[] = [];
  if (fs.copy !== null) {
    try {
      await fs.copy.write(fileName, converted.json);
    } catch {
      warnings.push(`복사 실패: ${fs.copy.dirName}`);
    }
  }
  // 이미지 검사는 JSON을 다 쓴 뒤에 한다. 실패해도 내보내기는 성공이다.
  if (hasImageOutput(doc, sheets)) {
    if (fs.images === null) {
      warnings.push('이미지 확인 건너뜀 (Unity 에셋 폴더를 골라 주세요)');
    } else {
      try {
        warnings.push(...(await checkImages(doc, sheets, await fs.images.get())));
      } catch (e) {
        warnings.push(`이미지 확인 실패: ${errText(e)}`);
      }
    }
  }
  return { name, ok: true, message: '완료', sheets: converted.sheets, rows: converted.rows, warning: warnings.join('\n') };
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
