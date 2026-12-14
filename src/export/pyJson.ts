export type JsonValue = null | boolean | number | string | JsonValue[] | Map<string, JsonValue> | { [k: string]: JsonValue };

/** Python repr/int 규칙에 맞춘 숫자 문자열. 정수는 int처럼 전체 자릿수로 쓴다. */
export function formatPyNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`유한하지 않은 숫자는 직렬화할 수 없습니다: ${n}`);
  if (Number.isInteger(n)) return BigInt(n).toString();

  const [mant, expStr] = n.toExponential().split('e');
  const e = parseInt(expStr, 10);
  const neg = mant.startsWith('-');
  const digits = mant.replace('-', '').replace('.', '');
  const sign = neg ? '-' : '';

  if (e >= -4 && e < 16) {
    if (e >= 0) {
      return `${sign}${digits.slice(0, e + 1).padEnd(e + 1, '0')}${digits.length > e + 1 ? '.' + digits.slice(e + 1) : ''}`;
    }
    return `${sign}0.${'0'.repeat(-e - 1)}${digits}`;
  }
  const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  const absE = Math.abs(e);
  return `${sign}${m}e${e < 0 ? '-' : '+'}${absE < 10 ? '0' : ''}${absE}`;
}

/** Python json.dumps(v, ensure_ascii=False, separators=(",", ":")) 와 같은 결과. */
export function toPyJson(v: JsonValue): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return formatPyNumber(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(toPyJson).join(',')}]`;
  if (v instanceof Map) {
    return `{${[...v].map(([k, x]) => `${JSON.stringify(k)}:${toPyJson(x)}`).join(',')}}`;
  }
  return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}:${toPyJson(x)}`).join(',')}}`;
}
