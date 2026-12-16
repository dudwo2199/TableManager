/**
 * 엑셀과 주고받는 탭 구분 텍스트.
 * 탭·줄바꿈·따옴표가 든 칸은 `"…"`로 감싸고 안의 `"`는 `""`로 쓴다. 줄 끝은 엑셀처럼 `\r\n`(마지막 줄 뒤에도).
 */
export function toTsv(cells: string[][]): string {
  const field = (s: string) => (/[\t\r\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return cells.map((row) => `${row.map(field).join('\t')}\r\n`).join('');
}

/**
 * 탭 구분 텍스트를 칸으로 나눈다. 줄바꿈은 `\r\n`·`\n`(`\r` 하나도) 모두 받고, 끝의 줄바꿈 하나는 무시한다.
 * `"`로 시작하는 칸은 닫는 `"` 바로 뒤가 탭·줄바꿈·끝일 때만 감싼 칸으로 읽고, 아니면 글자 그대로 읽는다.
 */
export function fromTsv(text: string): string[][] {
  if (text === '') return [];
  const rows: string[][] = [[]];
  let i = 0;
  const n = text.length;
  const atBreak = (k: number) => k >= n || text[k] === '\t' || text[k] === '\n' || text[k] === '\r';

  for (;;) {
    let value: string | null = null;
    if (text[i] === '"') {
      let k = i + 1;
      let s = '';
      while (k < n) {
        if (text[k] === '"') {
          if (text[k + 1] === '"') {
            s += '"';
            k += 2;
            continue;
          }
          break;
        }
        s += text[k++];
      }
      if (k < n && atBreak(k + 1)) {
        value = s;
        i = k + 1;
      }
    }
    if (value === null) {
      let k = i;
      while (!atBreak(k)) k++;
      value = text.slice(i, k);
      i = k;
    }
    rows[rows.length - 1].push(value);

    if (i >= n) break;
    if (text[i] === '\t') {
      i++;
      continue;
    }
    // 줄바꿈
    i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
    if (i >= n) break; // 끝의 줄바꿈 하나
    rows.push([]);
  }
  return rows;
}
