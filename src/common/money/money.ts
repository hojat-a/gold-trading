/**
 * Monetary amounts are integers in the smallest unit of each asset and are handled as `bigint`
 * end to end (stored as BSON int64). Floating point never touches a balance.
 *
 *   IRR  -> Rial        (no sub-unit)
 *   GOLD -> milligram   (0.001 g, the "soot" used by the Iranian gold market)
 */
export const MG_PER_GRAM = 1000n;
const GRAM_DECIMALS = 3;

export type RoundingMode = 'UP' | 'DOWN';

/** Parses a decimal gram string such as "1", "0.5" or "12.345" into milligrams, exactly. */
export function parseGramsToMg(grams: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(grams);
  if (!match) {
    throw new RangeError(
      `"${grams}" is not a valid gram amount (non-negative decimal, max ${GRAM_DECIMALS} decimals)`,
    );
  }
  const [, whole, fraction = ''] = match;
  return BigInt(whole) * MG_PER_GRAM + BigInt(fraction.padEnd(GRAM_DECIMALS, '0'));
}

/** Formats milligrams as a fixed 3-decimal gram string, e.g. 1250n -> "1.250". */
export function formatMgAsGrams(mg: bigint): string {
  const sign = mg < 0n ? '-' : '';
  const abs = mg < 0n ? -mg : mg;
  const fraction = (abs % MG_PER_GRAM).toString().padStart(GRAM_DECIMALS, '0');
  return `${sign}${abs / MG_PER_GRAM}.${fraction}`;
}

/** Integer division of non-negative operands with an explicit rounding direction. */
export function divideRounded(dividend: bigint, divisor: bigint, mode: RoundingMode): bigint {
  if (divisor <= 0n) throw new RangeError('divisor must be positive');
  if (dividend < 0n) throw new RangeError('dividend must be non-negative');
  const quotient = dividend / divisor;
  return mode === 'UP' && dividend % divisor !== 0n ? quotient + 1n : quotient;
}

/**
 * Rial value of a gold quantity at a per-gram price.
 * The caller picks the rounding direction for the (rare) sub-Rial remainder.
 */
export function rialValueOf(
  quantityMg: bigint,
  pricePerGramRial: bigint,
  rounding: RoundingMode,
): bigint {
  return divideRounded(quantityMg * pricePerGramRial, MG_PER_GRAM, rounding);
}

/** Normalises whatever the driver hands back for an int64 (bigint, number, Long) to bigint. */
export function toBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RangeError(`unsafe integer: ${value}`);
    return BigInt(value);
  }
  if (value !== null && value !== undefined && typeof value.toString === 'function') {
    const text = value.toString();
    if (/^-?\d+$/.test(text)) return BigInt(text);
  }
  throw new TypeError(`cannot convert ${String(value)} to bigint`);
}
