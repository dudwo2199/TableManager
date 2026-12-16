import { describe, expect, it } from 'vitest';
import { formatTemporal, parseTemporal, temporalKind } from './temporal';

describe('temporalKind', () => {
  it.each([
    ['General', null],
    ['0.00', null],
    ['yyyy-mm-dd', 'datetime'],
    ['m/d/yy', 'datetime'],
    ['hh:mm', 'datetime'],
    ['[h]:mm:ss', 'duration'],
    ['[mm]:ss', 'duration'],
    ['"day" 0', null],
    ['[Red]0.00', null],
    ['[$-412]yyyy-mm-dd', 'datetime'],
    ['0;[Red]-0', null],
    [undefined, null],
  ])('%s -> %s', (fmt, expected) => {
    expect(temporalKind(fmt)).toBe(expected);
  });
});

describe('formatTemporal datetime', () => {
  it.each([
    [45658, '2025-01-01T00:00:00'],
    [45658.5, '2025-01-01T12:00:00'],
    [0.5, '12:00:00'],
    [0, '00:00:00'],
    [30, '1900-01-30T00:00:00'],
    [61, '1900-03-01T00:00:00'],
    [45658.000005787, '2025-01-01T00:00:00.500000'],
    [-1, '1899-12-29T00:00:00'],
    [-0.5, '1899-12-29T12:00:00'],
  ])('%s -> %s', (v, expected) => {
    expect(formatTemporal(v, 'datetime')).toBe(expected);
  });
});

describe('formatTemporal 연도 범위', () => {
  it('9999년을 넘으면 openpyxl처럼 #VALUE!', () => {
    expect(formatTemporal(2958465, 'datetime')).toBe('9999-12-31T00:00:00');
    expect(formatTemporal(2958466, 'datetime')).toBe('#VALUE!');
    expect(formatTemporal(3000000.5, 'datetime')).toBe('#VALUE!');
  });
});

describe('formatTemporal duration', () => {
  it.each([
    [1.5, '1 day, 12:00:00'],
    [2.25, '2 days, 6:00:00'],
    [0.5, '12:00:00'],
    [1.0000173611, '1 day, 0:00:01.500000'],
    [0, '0:00:00'],
    [-0.5, '-1 day, 12:00:00'],
    [-1.5, '-2 days, 12:00:00'],
    [-1, '-1 day, 0:00:00'],
  ])('%s -> %s', (v, expected) => {
    expect(formatTemporal(v, 'duration')).toBe(expected);
  });
});

describe('parseTemporal(formatTemporal의 반대)', () => {
  it.each([
    [45000, 'datetime'],
    [45000.5, 'datetime'],
    [45000.25 + 0.123 / 86400, 'datetime'],
    [0.75, 'datetime'],
    [0, 'datetime'],
    [1, 'datetime'],
    [59, 'datetime'],
    [61, 'datetime'],
    [0.5, 'duration'],
    [1.5, 'duration'],
    [3, 'duration'],
    [-0.25, 'duration'],
    [-1.5, 'duration'],
  ] as const)('%s (%s) 왕복', (serial, kind) => {
    const text = formatTemporal(serial, kind);
    const back = parseTemporal(text, kind);
    expect(back).not.toBeNull();
    expect(formatTemporal(back!, kind)).toBe(text);
    expect(back).toBeCloseTo(serial, 9);
  });

  it('형식이 맞지 않으면 null', () => {
    for (const t of ['', 'abc', '2023-03-15', '2023-13-01T00:00:00', '2023-02-30T00:00:00', '25:00:00', '1 days, 1:00:00'])
      expect(parseTemporal(t, 'datetime'), t).toBeNull();
    expect(parseTemporal('2023-03-15T12:00:00', 'duration')).toBeNull();
    expect(parseTemporal('1 days, 1:00:00', 'duration')).toBeNull();
  });
});
