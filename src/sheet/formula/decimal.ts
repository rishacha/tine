/** Exact decimal arithmetic for money (§9.7).
 *
 *  A JS number cannot hold `0.1` — it holds the nearest binary fraction — so a ledger of
 *  cents drifts (0.1 + 0.2 is 0.30000000000000004) and a total stops being the total the
 *  user's entries add up to. `decimalSum` therefore reads each operand's **shortest
 *  round-trip spelling**, which is what the user typed (`String(0.1)` is "0.1", not the
 *  55-digit binary expansion), aligns them as scaled integers, and adds the digits. The
 *  result is built back from its digits too, so no division re-introduces drift.
 *
 *  Honest limits: a value with NO plain decimal spelling (an exponent like `1e21`,
 *  `Infinity`, `NaN`) has no exact decimal form, and the sum falls back to ordinary
 *  floating-point addition — reported as such rather than pretending. Multiplication and
 *  division stay floating-point: `round(x, n)` is the explicit rounding primitive for
 *  those (`functions/finance.ts`). */

/** A number's digits as a scaled integer, or `null` when it has no plain decimal form. */
function scaled(value: number): { units: bigint; places: number } | null {
  const text = String(value);
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const dot = text.indexOf(".");
  const places = dot < 0 ? 0 : text.length - dot - 1;
  return { units: BigInt(text.replace(".", "")), places };
}

/** Rebuild a Number from scaled units, digit by digit. */
function fromScaled(units: bigint, places: number): number {
  if (places === 0) return Number(units);
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(places + 1, "0");
  const cut = digits.length - places;
  return Number(`${negative ? "-" : ""}${digits.slice(0, cut)}.${digits.slice(cut)}`);
}

/** True when every value can be added as an exact decimal. */
export function decimalExact(values: readonly number[]): boolean {
  return values.every((value) => scaled(value) !== null);
}

/** The exact decimal sum (§9.7): `decimalSum([0.1, 0.2])` is `0.3`. Falls back to
 *  floating-point addition when any operand has no exact decimal form. */
export function decimalSum(values: readonly number[]): number {
  const parts = values.map(scaled);
  if (parts.some((part) => part === null)) return values.reduce((total, value) => total + value, 0);
  let places = 0;
  for (const part of parts) places = Math.max(places, part!.places);
  const scale = 10n ** BigInt(places);
  let units = 0n;
  for (const part of parts) units += part!.units * (scale / 10n ** BigInt(part!.places));
  return fromScaled(units, places);
}

/** Exact decimal addition of two numbers. */
export function decimalAdd(left: number, right: number): number {
  return decimalSum([left, right]);
}
