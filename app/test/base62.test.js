const { encode } = require('../src/base62');

test('encodes 0 as "0"', () => {
  expect(encode(0)).toBe('0');
});

test('encodes 61 as "Z" (last single character)', () => {
  expect(encode(61)).toBe('Z');
});

test('encodes 62 as "10" (rolls over to two characters)', () => {
  expect(encode(62)).toBe('10');
});

test('different ids always give different codes', () => {
  const codes = new Set();
  for (let i = 1; i <= 1000; i++) codes.add(encode(i));
  expect(codes.size).toBe(1000);
});