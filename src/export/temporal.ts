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

// `.ffffff`(마이크로초 6자리, formatTemporal은 밀리초까지만 쓴다) → 밀리초.
const fracMs = (f: string | undefined) => (f ? Math.round(Number(f) / 1000) : 0);

/**
 * formatTemporal이 쓴 글자를 일련번호로 되돌린다(그 kind의 형식이 아니면 null).
 * 되돌린 값을 다시 formatTemporal하면 같은 글자가 되는 것만 받는다(없는 날짜·범위 밖 시각 등은 null).
 */
export function parseTemporal(text: string, kind: TemporalKind): number | null {
  const candidates: number[] = [];
  if (kind === 'duration') {
    const m = /^(?:(-?\d+) days?, )?(\d+):(\d{2}):(\d{2})(?:\.(\d{6}))?$/.exec(text);
    if (!m) return null;
    const total = Number(m[1] ?? 0) * DAY_MS + Number(m[2]) * 3600000 + Number(m[3]) * 60000 + Number(m[4]) * 1000;
    candidates.push((total + fracMs(m[5])) / DAY_MS);
  } else {
    const time = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d{6}))?$/.exec(text);
    const full = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{6}))?$/.exec(text);
    if (time) {
      const ms = Number(time[1]) * 3600000 + Number(time[2]) * 60000 + Number(time[3]) * 1000 + fracMs(time[4]);
      candidates.push(ms / DAY_MS);
    } else if (full) {
      const [, y, mo, d, h, mi, s, f] = full;
      const day = Math.round((Date.UTC(Number(y), Number(mo) - 1, Number(d)) - EPOCH_MS) / DAY_MS);
      const frac = (Number(h) * 3600000 + Number(mi) * 60000 + Number(s) * 1000 + fracMs(f)) / DAY_MS;
      // formatTemporal은 0 < 일련번호 < 60에서 하루를 더해 쓴다(1900-02-29가 없어서). 그 경우를 먼저 본다.
      candidates.push(day - 1 + frac, day + frac);
    } else return null;
  }
  return candidates.find((v) => formatTemporal(v, kind) === text) ?? null;
}
