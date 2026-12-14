import { expect, test } from 'vitest';
import { formatPyNumber, toPyJson } from './pyJson';

test.each([
  [0.1, '0.1'], [1e-5, '1e-05'], [0.0001, '0.0001'], [1.5e-7, '1.5e-07'],
  [123456789.123, '123456789.123'], [1.7976931348623157e308, BigInt(1.7976931348623157e308).toString()],
  [-0.5, '-0.5'], [3000000000000000.5, '3000000000000000.5'], [1e16 + 2.5, '10000000000000002'],
  [5, '5'], [1e21, '1000000000000000000000'], [-0, '0'],
])('formatPyNumber(%s)', (n, s) => expect(formatPyNumber(n)).toBe(s));

test('formatPyNumber rejects non-finite', () => {
  expect(() => formatPyNumber(NaN)).toThrow(Error);
  expect(() => formatPyNumber(Infinity)).toThrow(Error);
});

test('toPyJson', () => {
  expect(toPyJson({ a: [1, 'a"b\\c\n\t\u0001한글', true, null] }))
    .toBe('{"a":[1,"a\\"b\\\\c\\n\\t\\u0001한글",true,null]}');
});

test('toPyJson serializes Map in insertion order', () => {
  const m = new Map<string, number>([['b', 1], ['1', 2], ['a', 3]]);
  expect(toPyJson(m)).toBe('{"b":1,"1":2,"a":3}');
});
