// 내보낼 때 image 열의 값이 실제 이미지를 가리키는지 살핀다. 경고만 낼 뿐 내보내기를 막지 않는다.
import { colLetter, DATA_START_ROW, FLAG_ROW, isFlagged, SKIP_SHEET } from '../export/convert';
import type { SheetData } from '../export/sheet';
import { valueText } from '../editor/clipboard';
import type { KgtmDoc } from '../kgtm/types';
import { dirLabel, type ImageLibrary } from './library';

/** 출력(1행 표시) 중인 image 열 번호(1부터)들. def 시트는 건너뛴다. */
function imageColumns(doc: KgtmDoc, sheets: SheetData[], si: number): number[] {
  const sheet = sheets[si];
  const kgtm = doc.sheets[si];
  if (!sheet || !kgtm || sheet.name.trim().toLowerCase() === SKIP_SHEET) return [];
  const cols: number[] = [];
  kgtm.columns.forEach((c, i) => {
    if (c.type === 'image' && isFlagged(sheet.cell(FLAG_ROW, i + 1))) cols.push(i + 1);
  });
  return cols;
}

export function hasImageOutput(doc: KgtmDoc, sheets: SheetData[]): boolean {
  return sheets.some((_, si) => imageColumns(doc, sheets, si).length > 0);
}

export async function checkImages(doc: KgtmDoc, sheets: SheetData[], lib: ImageLibrary): Promise<string[]> {
  const out: string[] = [];
  for (let si = 0; si < sheets.length; si++) {
    const sheet = sheets[si];
    const cols = imageColumns(doc, sheets, si);
    if (cols.length === 0) continue;
    for (let r = DATA_START_ROW; r <= sheet.rowCount; r++) {
      for (const col of cols) {
        const v = sheet.cell(r, col);
        if (v === null || (typeof v === 'string' && v.trim() === '')) continue;
        const at = `${sheet.name}!${colLetter(col)}${r}`;
        if (typeof v !== 'string') {
          out.push(`${at}: 이미지 이름이 글자가 아님 (${valueText(v)})`);
          continue;
        }
        const imageDir = doc.sheets[si].columns[col - 1].imageDir ?? '';
        const st = await lib.resolve(v, imageDir);
        if (st.kind === 'missing') out.push(`${at}: 이미지 없음 (${v})`);
        else if (st.kind === 'duplicate') {
          out.push(`${at}: 같은 이름 이미지 ${st.dirs.length}개 (${st.dirs.map(dirLabel).join(', ')})`);
        }
      }
    }
  }
  return out;
}
