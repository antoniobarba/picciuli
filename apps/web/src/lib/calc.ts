/**
 * A small calculator for the amount fields: typing `12.50+8.30` gives `20.8`.
 *
 * Everything is exact: literals and intermediate values are rationals — a
 * BigInt numerator and denominator — so no floating point is ever involved.
 * Only a division whose decimal expansion does not fit is rounded, and that
 * rounds half-up (see `evaluateExpression`).
 */

import { roundDecimal, type MoneyFormat } from './money';

/**
 * A result whose decimal expansion ends within `EXACT_PLACES` digits is kept
 * exactly; a longer or non-terminating one is rounded half-up to
 * `ROUND_PLACES` digits instead (`1/3` → `0.333333`).
 */
const EXACT_PLACES = 10;
const ROUND_PLACES = 6;

/** Thrown for text that is not a valid expression; never escapes `evaluateExpression`. */
class Invalid extends Error {}

interface Rational {
  n: bigint;
  /** Always positive. */
  d: bigint;
}

/**
 * Recursive-descent parser over `expression := term (('+' | '-') term)*`,
 * `term := factor (('*' | '/') factor)*`, unary `+`/`-` signs and
 * parentheses. Spaces are ignored. Returns `null` when the text holds no
 * applied binary operator — a plain amount such as `5` is not an expression.
 */
class Parser {
  private pos = 0;
  private sawBinary = false;

  constructor(private readonly text: string) {}

  evaluate(): Rational | null {
    const value = this.sum();
    this.skipSpaces();
    if (this.pos < this.text.length || !this.sawBinary) return null;
    return value;
  }

  private sum(): Rational {
    let value = this.product();
    for (;;) {
      this.skipSpaces();
      const op = this.peek();
      if (op !== '+' && op !== '-') return value;
      this.pos += 1;
      this.sawBinary = true;
      const term = this.product();
      value =
        op === '+'
          ? { n: value.n * term.d + term.n * value.d, d: value.d * term.d }
          : { n: value.n * term.d - term.n * value.d, d: value.d * term.d };
    }
  }

  private product(): Rational {
    let value = this.unary();
    for (;;) {
      this.skipSpaces();
      const op = this.peek();
      if (op !== '*' && op !== '/') return value;
      this.pos += 1;
      this.sawBinary = true;
      const factor = this.unary();
      if (op === '*') {
        value = { n: value.n * factor.n, d: value.d * factor.d };
      } else {
        if (factor.n === 0n) throw new Invalid();
        const n = value.n * factor.d;
        const d = value.d * factor.n;
        value = d < 0n ? { n: -n, d: -d } : { n, d };
      }
    }
  }

  private unary(): Rational {
    this.skipSpaces();
    const op = this.peek();
    if (op === '+') {
      this.pos += 1;
      return this.unary();
    }
    if (op === '-') {
      this.pos += 1;
      const value = this.unary();
      return { n: -value.n, d: value.d };
    }
    return this.primary();
  }

  private primary(): Rational {
    this.skipSpaces();
    if (this.peek() === '(') {
      this.pos += 1;
      const value = this.sum();
      this.skipSpaces();
      if (this.peek() !== ')') throw new Invalid();
      this.pos += 1;
      return value;
    }
    return this.number();
  }

  private number(): Rational {
    const match = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(this.text.slice(this.pos));
    if (!match) throw new Invalid();
    const literal = match[0]!;
    this.pos += literal.length;
    const [integer = '', fraction = ''] = literal.split('.');
    return { n: BigInt(integer + fraction), d: 10n ** BigInt(fraction.length) };
  }

  private skipSpaces(): void {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos]!)) this.pos += 1;
  }

  private peek(): string | undefined {
    return this.pos < this.text.length ? this.text[this.pos] : undefined;
  }
}

/** A non-negative rational as a plain decimal string, exact when it fits. */
function plainText(value: Rational): string {
  const sign = value.n < 0n ? '-' : '';
  const n = value.n < 0n ? -value.n : value.n;
  if (value.d === 1n) return `${sign}${n}`;
  const exactPower = 10n ** BigInt(EXACT_PLACES);
  const exact = n * exactPower;
  if (exact % value.d === 0n) return decimalText(sign, exact / value.d, exactPower, EXACT_PLACES);
  const scale = 10n ** BigInt(ROUND_PLACES);
  const scaled = n * scale;
  let rounded = scaled / value.d;
  if ((scaled % value.d) * 2n >= value.d) rounded += 1n;
  return decimalText(sign, rounded, scale, ROUND_PLACES);
}

function decimalText(sign: string, scaled: bigint, power: bigint, places: number): string {
  const integer = (scaled / power).toString();
  const fraction = (scaled % power).toString().padStart(places, '0').replace(/0+$/, '');
  return fraction ? `${sign}${integer}.${fraction}` : `${sign}${integer}`;
}

/**
 * Evaluate an expression of decimal literals with `+ - * /`, parentheses and
 * unary signs; spaces are ignored. Returns a plain decimal string such as
 * `20.8` or `-2.5`, compatible with `parseAmount`, or `null` when the text
 * is not an expression (no operator applied) or is not valid — plain amounts
 * such as `5` are left alone.
 *
 * `+`, `-` and `*` are exact. Division keeps its exact decimal expansion
 * when that ends within ten digits (`10/4` → `2.5`, `1/8` → `0.125`);
 * otherwise it rounds half-up to six digits (`1/3` → `0.333333`,
 * `2/3` → `0.666667`). Dividing by zero is invalid. Literals use `.` as the
 * decimal separator; grouping separators are not part of an expression.
 */
export function evaluateExpression(text: string): string | null {
  let value: Rational | null;
  try {
    value = new Parser(text).evaluate();
  } catch (error) {
    if (error instanceof Invalid) return null;
    throw error;
  }
  return value === null ? null : plainText(value);
}

/**
 * Parse amount text that may be a calculator expression: an expression such
 * as `12.50+8.30` is evaluated and its result rounded half-up to the
 * currency's decimal places, then parsed. Any other text parses as before.
 */
export function parseMoneyText(text: string, money: MoneyFormat): number {
  const evaluated = evaluateExpression(text);
  if (evaluated === null) return money.parse(text);
  return money.parse(roundDecimal(evaluated, money.digits));
}
