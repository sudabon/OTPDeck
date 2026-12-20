import { describe, expect, test } from 'vitest';
import {
  isValidAlgorithm,
  isValidDigits,
  isValidOtpParams,
  isValidPeriod,
  parsePeriodInput,
} from '../../../src/core/otpParams';

describe('otpParams', () => {
  test('period は 1 以上の安全な整数だけを受け付ける', () => {
    expect(isValidPeriod(1)).toBe(true);
    expect(isValidPeriod(30)).toBe(true);
    expect(isValidPeriod(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isValidPeriod(0)).toBe(false);
    expect(isValidPeriod(-30)).toBe(false);
    expect(isValidPeriod(1.5)).toBe(false);
    expect(isValidPeriod(1e20)).toBe(false);
    expect(isValidPeriod(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(isValidPeriod(Number.NaN)).toBe(false);
    expect(isValidPeriod(Number.POSITIVE_INFINITY)).toBe(false);

    expect(parsePeriodInput('30')).toBe(30);
    expect(parsePeriodInput(' 60 ')).toBe(60);
    expect(parsePeriodInput('0')).toBeNull();
    expect(parsePeriodInput('-1')).toBeNull();
    expect(parsePeriodInput('1e20')).toBeNull();
    expect(parsePeriodInput('100000000000000000000')).toBeNull();
    expect(parsePeriodInput(String(Number.MAX_SAFE_INTEGER + 1))).toBeNull();
    expect(parsePeriodInput('30.5')).toBeNull();
    expect(parsePeriodInput('')).toBeNull();
  });

  test('algorithm, digits, OtpParams 全体の検証', () => {
    expect(isValidAlgorithm('SHA1')).toBe(true);
    expect(isValidAlgorithm('SHA256')).toBe(true);
    expect(isValidAlgorithm('SHA512')).toBe(true);
    expect(isValidAlgorithm('MD5')).toBe(false);

    expect(isValidDigits(6)).toBe(true);
    expect(isValidDigits(7)).toBe(true);
    expect(isValidDigits(8)).toBe(true);
    expect(isValidDigits(5)).toBe(false);

    expect(
      isValidOtpParams({
        secret: 'JBSWY3DPEHPK3PXP',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
      }),
    ).toBe(true);
    expect(
      isValidOtpParams({
        secret: 'JBSWY3DPEHPK3PXP',
        algorithm: 'SHA1',
        digits: 6,
        period: 1e20,
      }),
    ).toBe(false);
    expect(isValidOtpParams(null)).toBe(false);
  });
});
