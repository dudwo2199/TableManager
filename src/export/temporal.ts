// openpyxl 3.1.5 호환 날짜·시간·기간 판정과 서식 (openpyxl.styles.numbers / utils.datetime 이식).
export type TemporalKind = 'datetime' | 'duration';

const DURATION_RE =
  /\[hh?\](:mm(:ss(\.0*)?)?)?|\[mm?\](:ss(\.0*)?)?|\[ss?\](\.0*)?/i;
const STRIP_RE = /"[^"]*"|\[(?!(?:hh?|mm?|ss?)\])[^\]]*\]/gi;
const DATE_CHAR_RE = /(?<![_\\])[dmhysDMHYS]/;

export function temporalKind(numFmt: string | undefined): TemporalKind | null {
  if (!numFmt) return null;
  const fmt = numFmt.split(';')[0];
  if (DURATION_RE.test(fmt)) return 'duration';
  // 따옴표 문자열과 [h]류 외의 대괄호 구문을 지운 뒤 날짜 문자가 남는지 본다.
  const stripped = fmt.replace(STRIP_RE, '');
  return DATE_CHAR_RE.test(stripped) ? 'datetime' : null;
}

const DAY_MS = 86400000;
const EPOCH_MS = Date.UTC(1899, 11, 30);

const p2 = (n: number): string => String(n).padStart(2, '0');

function fraction(ms: number): string {
  return ms === 0 ? '' : '.' + String(ms * 1000).padStart(6, '0');
}

export function formatTemporal(serial: number, kind: TemporalKind): string {
  if (kind === 'duration') return formatDuration(serial);
  let day = Math.floor(serial);
  const ms = Math.round((serial - day) * DAY_MS);
  if (serial >= 0 && serial < 1 && ms < DAY_MS) {
    const h = Math.floor(ms / 3600000);
    const mi = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${p2(h)}:${p2(mi)}:${p2(s)}${fraction(ms % 1000)}`;
  }
  if (serial > 0 && serial < 60) day += 1;
  const d = new Date(EPOCH_MS + day * DAY_MS + ms);
  // openpyxl은 9999년을 넘는 날짜에서 ValueError를 내고, 기존 도구는 그 셀을 #VALUE!로 냈다.
  if (d.getUTCFullYear() > 9999) return '#VALUE!';
  const date = `${String(d.getUTCFullYear()).padStart(4, '0')}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
  return `${date}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}${fraction(d.getUTCMilliseconds())}`;
}

// Python str(timedelta(days=v)), 밀리초 정밀도.
function formatDuration(serial: number): string {
  const total = Math.round(serial * DAY_MS);
  const days = Math.floor(total / DAY_MS);
  const rem = total - days * DAY_MS;
  const h = Math.floor(rem / 3600000);
  const mi = Math.floor((rem % 3600000) / 60000);
  const s = Math.floor((rem % 60000) / 1000);
  const time = `${h}:${p2(mi)}:${p2(s)}${fraction(rem % 1000)}`;
  if (days === 0) return time;
  return `${days} ${Math.abs(days) === 1 ? 'day' : 'days'}, ${time}`;
}
