import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultChoice,
  deviceIsIndian,
  formatDate,
  formatDateTime,
  formatLarge,
  formatMoney,
  formatMonth,
  formatNumber,
  getLocale,
  initLocale,
  setLocale,
} from '../../src/domain/locale';
import { tr, trAround } from '../../src/i18n/tr';

afterEach(() => {
  window.localStorage.clear();
  initLocale();
});

describe('language and formats (U10)', () => {
  it('Indian formats group by lakh and crore and put the day before the month', () => {
    setLocale({ formats: 'indian', language: 'en' });
    expect(formatNumber(1234567)).toBe('12,34,567');
    expect(formatMoney(123456789, 'INR', { minor: true, fractionDigits: 2 })).toBe('₹12,34,567.89');
    expect(formatDate('2026-12-19T12:00:00.000Z')).toBe('19 Dec 2026');
    expect(formatDate('2026-12-19T12:00:00.000Z', { year: false })).toBe('19 Dec');
    expect(formatMonth(Date.UTC(2026, 11, 1))).toBe('Dec 2026');
    expect(formatDateTime('2026-12-19T12:00:00.000Z')).toMatch(/^19 Dec 2026, /);
  });

  it('says large numbers in lakh and crore, in the language chosen', () => {
    setLocale({ formats: 'indian', language: 'en' });
    expect(formatLarge(99999)).toBe('99,999');
    expect(formatLarge(150000)).toBe('1.5 lakh');
    expect(formatLarge(23000000)).toBe('2.3 crore');
    expect(formatLarge(1234567890)).toBe('123.5 crore');
    setLocale({ language: 'hi' });
    expect(formatLarge(150000)).toBe('1.5 लाख');
    expect(formatLarge(23000000)).toBe('2.3 करोड़');
    // Hindi keeps the digits 0–9 and the Indian grouping
    expect(formatNumber(1234567)).toBe('12,34,567');
    expect(formatDate('2026-12-19T12:00:00.000Z')).toBe('19 दिस॰ 2026');
  });

  it("the device's formats are its own, but rupees are still grouped the Indian way", () => {
    setLocale({ formats: 'device', language: 'en' });
    expect(formatMoney(1234567, 'INR')).toBe('₹12,34,567');
    expect(formatMoney(1234567, 'USD')).toBe(
      new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(1234567),
    );
    expect(formatNumber(1234567)).toBe(new Intl.NumberFormat(undefined).format(1234567));
  });

  it('an unreadable date or an unknown currency is shown as given, never as a crash', () => {
    expect(formatDate('not a date')).toBe('not a date');
    expect(formatMoney(12.5, 'NOPE')).toBe('12.50 NOPE');
  });

  it('defaults to Indian formats on a device in India, and keeps only a choice that differs from the default', () => {
    expect(deviceIsIndian(['en-IN'], 'UTC')).toBe(true);
    expect(deviceIsIndian(['hi'], 'UTC')).toBe(true);
    expect(deviceIsIndian(['en-US'], 'Asia/Kolkata')).toBe(true);
    expect(deviceIsIndian(['en-US', 'fr-FR'], 'Europe/Paris')).toBe(false);
    const d = defaultChoice();
    setLocale(d);
    expect(window.localStorage.getItem('xo.studio.locale')).toBeNull();
    setLocale({ language: 'hi' });
    expect(JSON.parse(window.localStorage.getItem('xo.studio.locale')!)).toEqual({ ...d, language: 'hi' });
    initLocale();
    expect(getLocale().language).toBe('hi');
    expect(document.documentElement.lang).toBe('hi');
  });

  it('a stored choice that is not one Studio knows is ignored', () => {
    window.localStorage.setItem('xo.studio.locale', JSON.stringify({ language: 'xx', formats: 'roman' }));
    initLocale();
    expect(getLocale()).toEqual(defaultChoice());
    window.localStorage.setItem('xo.studio.locale', '{not json');
    initLocale();
    expect(getLocale()).toEqual(defaultChoice());
  });

  it('tr says the Hindi where there is one, English where there is not, and fills in values', () => {
    expect(tr('Home')).toBe('Home');
    setLocale({ language: 'hi' });
    expect(tr('Home')).toBe('होम');
    expect(tr('A line with no Hindi yet')).toBe('A line with no Hindi yet');
    expect(tr('{n} days ago', { n: 3 })).toBe('3 दिन पहले');
    expect(tr('{done} of {total}', { done: 1, total: 4 })).toBe('4 में से 1');
    expect(trAround('A good first goal: {goal}.', 'goal')).toEqual(['पहले लक्ष्य के लिए अच्छा विकल्प: ', '।']);
  });
});
