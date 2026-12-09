import { describe, expect, it } from 'vitest';
import { evaluateExpression, parseMoneyText } from './calc';
import { InputError, MoneyFormat, parseAmount } from './money';

describe('evaluateExpression', () => {
  it.each([
    ['0.1+0.2', '0.3'],
    ['12.50+8.30', '20.8'],
    ['3*1.11', '3.33'],
    ['10/4', '2.5'],
    ['2+3*4', '14'],
    ['4*2+3', '11'],
    ['(2+3)*4', '20'],
    ['2*(3+4)', '14'],
    ['100-120.8', '-20.8'],
    ['5-8', '-3'],
    ['-5+3', '-2'],
    ['2*-3', '-6'],
    ['10/-2', '-5'],
    ['12.50 + 8.30', '20.8'],
    ['(1+2)/3', '1'],
    ['2-2', '0'],
    ['.5+.25', '0.75'],
    ['5.*2', '10'],
  ])('evaluates %s to %s', (text, expected) => {
    expect(evaluateExpression(text)).toBe(expected);
  });

  it('keeps short decimal expansions of a division exact', () => {
    expect(evaluateExpression('1/8')).toBe('0.125');
    expect(evaluateExpression('1/1024')).toBe('0.0009765625');
  });

  it('rounds a non-terminating division half-up at six digits', () => {
    expect(evaluateExpression('1/3')).toBe('0.333333');
    expect(evaluateExpression('2/3')).toBe('0.666667');
    expect(evaluateExpression('1/7')).toBe('0.142857');
  });

  it.each(['5', '5.00', '-5', '+5', ' 5 ', '1,234.50'])('leaves the plain amount %s alone', (text) => {
    expect(evaluateExpression(text)).toBeNull();
  });

  it.each(['', '12+', 'a+b', '1..2+3', '(2+3', '2+3)', '1/0', '5 3', '**2', '1e3+1'])(
    'rejects %s',
    (text) => {
      expect(evaluateExpression(text)).toBeNull();
    },
  );

  it('returns text that parseAmount understands', () => {
    for (const text of ['12.50+8.30', '-5+3', '10/4', '2-2']) {
      const result = evaluateExpression(text);
      expect(result).not.toBeNull();
      expect(() => parseAmount(result!)).not.toThrow();
    }
    expect(parseAmount(evaluateExpression('12.50+8.30')!)).toBe(2080);
    expect(parseAmount(evaluateExpression('-5+3')!)).toBe(-200);
  });
});

describe('parseMoneyText', () => {
  const money = new MoneyFormat('€', 2);

  it.each([
    ['12.50', 1250],
    ['-5', -500],
    ['12,50', 1250],
    ['1.234,56', 123456],
  ])('parses the plain amount %s as before', (text, expected) => {
    expect(parseMoneyText(text, money)).toBe(expected);
  });

  it('evaluates an expression and rounds it to the currency digits', () => {
    expect(parseMoneyText('12.50+8.30', money)).toBe(2080);
    expect(parseMoneyText('-5+3', money)).toBe(-200);
    expect(parseMoneyText('1/3', money)).toBe(33);
    expect(parseMoneyText('1.005+0', money)).toBe(101);
    expect(parseMoneyText('10/4', new MoneyFormat('¥', 0))).toBe(3);
    expect(parseMoneyText('1/3', new MoneyFormat('$', 3))).toBe(333);
  });

  it.each(['12+', 'a+b', '1/0'])('still rejects %s as an amount', (text) => {
    expect(() => parseMoneyText(text, money)).toThrow(InputError);
  });
});
