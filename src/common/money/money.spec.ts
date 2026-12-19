import { divideRounded, formatMgAsGrams, parseGramsToMg, rialValueOf, toBigInt } from './money';

describe('money', () => {
  describe('parseGramsToMg', () => {
    it.each([
      ['1', 1000n],
      ['0.001', 1n],
      ['0.5', 500n],
      ['12.345', 12345n],
      ['10.10', 10100n],
      ['0', 0n],
    ])('parses %s', (input, expected) => {
      expect(parseGramsToMg(input)).toBe(expected);
    });

    it.each(['', '1.2345', '-1', '1e3', 'abc', '1.', '.5', ' 1', '1,5'])(
      'rejects "%s"',
      (input) => {
        expect(() => parseGramsToMg(input)).toThrow(RangeError);
      },
    );

    it('does not suffer from floating point error', () => {
      // 0.1 + 0.2 !== 0.3 with floats
      expect(parseGramsToMg('0.1') + parseGramsToMg('0.2')).toBe(parseGramsToMg('0.3'));
    });
  });

  describe('formatMgAsGrams', () => {
    it.each([
      [0n, '0.000'],
      [1n, '0.001'],
      [1250n, '1.250'],
      [10000n, '10.000'],
      [-1500n, '-1.500'],
    ])('formats %s', (input, expected) => {
      expect(formatMgAsGrams(input)).toBe(expected);
    });

    it('round-trips', () => {
      expect(formatMgAsGrams(parseGramsToMg('987654.321'))).toBe('987654.321');
    });
  });

  describe('divideRounded', () => {
    it('rounds in the requested direction', () => {
      expect(divideRounded(10n, 3n, 'DOWN')).toBe(3n);
      expect(divideRounded(10n, 3n, 'UP')).toBe(4n);
    });

    it('does not round exact results', () => {
      expect(divideRounded(9n, 3n, 'UP')).toBe(3n);
    });

    it('rejects invalid operands', () => {
      expect(() => divideRounded(1n, 0n, 'UP')).toThrow(RangeError);
      expect(() => divideRounded(-1n, 2n, 'UP')).toThrow(RangeError);
    });
  });

  describe('rialValueOf', () => {
    it('is exact when the price divides evenly', () => {
      expect(rialValueOf(1500n, 75_000_000n, 'UP')).toBe(112_500_000n);
      expect(rialValueOf(1500n, 75_000_000n, 'DOWN')).toBe(112_500_000n);
    });

    it('rounds the sub-Rial remainder as asked', () => {
      // 1 mg at 75,000,001 Rial/g = 75,000.001 Rial
      expect(rialValueOf(1n, 75_000_001n, 'UP')).toBe(75_001n);
      expect(rialValueOf(1n, 75_000_001n, 'DOWN')).toBe(75_000n);
    });

    it('keeps precision beyond Number.MAX_SAFE_INTEGER', () => {
      expect(rialValueOf(1_000_000_000n, 9_007_199_254_740_993n, 'DOWN')).toBe(
        9_007_199_254_740_993_000_000n,
      );
    });
  });

  describe('toBigInt', () => {
    it('accepts bigint, safe numbers and Long-like objects', () => {
      expect(toBigInt(5n)).toBe(5n);
      expect(toBigInt(5)).toBe(5n);
      expect(toBigInt({ toString: () => '-42' })).toBe(-42n);
    });

    it('rejects anything lossy', () => {
      expect(() => toBigInt(1.5)).toThrow(RangeError);
      expect(() => toBigInt(2 ** 60)).toThrow(RangeError);
      expect(() => toBigInt(null)).toThrow(TypeError);
      expect(() => toBigInt('abc')).toThrow(TypeError);
    });
  });
});
