import { describe, expect, it } from 'vitest';
import { formatTemporal, temporalKind } from './temporal';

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
