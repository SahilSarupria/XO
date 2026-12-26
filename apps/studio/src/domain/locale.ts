import { useSyncExternalStore } from 'react';

/**
 * U10 — the language Studio speaks and how it writes numbers and dates. Both are the person's own convenience, kept in local
 * storage (which may be unavailable; the defaults are never stored), like the theme.
 *
 * - Language: English, or Hindi. Hindi covers what `tr` is given; anything without a Hindi line stays in English rather than
 *   being guessed.
 * - Formats: Indian (12,34,567; 1.5 lakh, 2.3 crore; 19 Dec 2026 — the day before the month), or the device's own. The default
 *   is Indian when the device says it is in India (an Indian language or region, or an Indian time zone), else the device's.
 *
 * Every number, amount and date Studio shows goes through the functions here, so one choice changes all of them.
 */
export type Language = 'en' | 'hi';
export type Formats = 'indian' | 'device';
export interface LocaleChoice {
  readonly language: Language;
  readonly formats: Formats;
}

const KEY = 'xo.studio.locale';
const listeners = new Set<() => void>();

function deviceLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages !== undefined && navigator.languages.length > 0 ? navigator.languages : [navigator.language ?? ''];
}
function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    return '';
  }
}
/** The device is in India: an Indian region or language, or an Indian time zone. */
export function deviceIsIndian(langs: readonly string[] = deviceLanguages(), tz: string = deviceTimeZone()): boolean {
  return (
    tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta' || langs.some((l) => /-IN$/i.test(l) || /^(hi|mr|bn|ta|te|gu|kn|ml|pa|or)\b/i.test(l))
  );
}

export function defaultChoice(): LocaleChoice {
  return { language: 'en', formats: deviceIsIndian() ? 'indian' : 'device' };
}

function stored(): LocaleChoice {
  const d = defaultChoice();
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return d;
    const v = JSON.parse(raw) as Partial<LocaleChoice>;
    return {
      language: v.language === 'hi' || v.language === 'en' ? v.language : d.language,
      formats: v.formats === 'indian' || v.formats === 'device' ? v.formats : d.formats,
    };
  } catch {
    return d;
  }
}

let current: LocaleChoice = { language: 'en', formats: 'indian' };
let loaded = false;
function choice(): LocaleChoice {
  if (!loaded) {
    loaded = true;
    current = stored();
    applyLang();
  }
  return current;
}
function applyLang(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = current.language === 'hi' ? 'hi' : 'en';
}

/** Read once at start-up (main.tsx), so <html lang> is right before first paint. */
export function initLocale(): void {
  loaded = false;
  choice();
}

export function getLocale(): LocaleChoice {
  return choice();
}

export function setLocale(next: Partial<LocaleChoice>): void {
  current = { ...choice(), ...next };
  applyLang();
  try {
    const d = defaultChoice();
    if (current.language === d.language && current.formats === d.formats) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // a private window or a blocked store: the choice holds for this visit
  }
  listeners.forEach((l) => l());
}

export function useLocale(): [LocaleChoice, (next: Partial<LocaleChoice>) => void] {
  const c = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    choice,
    choice,
  );
  return [c, setLocale];
}

/**
 * The BCP 47 tag numbers and dates are written with. Indian formats: hi-IN in Hindi, en-IN in English — both group by lakh and
 * crore and put the day before the month; the digits stay 0–9 (the Latin digits are the default for hi-IN). Device formats:
 * the device's own (undefined lets the browser decide), in Hindi too.
 */
export function formatTag(c: LocaleChoice = choice()): string | undefined {
  if (c.formats === 'indian') return c.language === 'hi' ? 'hi-IN' : 'en-IN';
  return undefined;
}

const safe = <T>(f: () => T, fallback: T): T => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

/** A count or quantity: 12,34,567 in Indian formats. */
export function formatNumber(n: number, opts: Intl.NumberFormatOptions = {}, c: LocaleChoice = choice()): string {
  return safe(() => new Intl.NumberFormat(formatTag(c), opts).format(n), String(n));
}

/** An amount of money in its currency (₹12,34,567.50 in Indian formats). `minor` is in the currency's smallest unit (paise). */
export function formatMoney(amount: number, currency: string | undefined, opts: { minor?: boolean; fractionDigits?: number } = {}): string {
  const major = opts.minor === true ? amount / 100 : amount;
  const digits = opts.fractionDigits ?? (Number.isInteger(major) ? 0 : 2);
  if (currency === undefined || currency === '')
    return formatNumber(major, { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 2) });
  // with the device's formats, rupees are still grouped the way India writes them (₹1,23,456), as they always were here
  const tag = formatTag() ?? (currency === 'INR' ? (choice().language === 'hi' ? 'hi-IN' : 'en-IN') : undefined);
  return safe(
    () =>
      new Intl.NumberFormat(tag, {
        style: 'currency',
        currency,
        minimumFractionDigits: digits,
        maximumFractionDigits: Math.max(digits, 2),
      }).format(major),
    `${major.toFixed(2)} ${currency}`,
  );
}

const SCALE_WORDS: Readonly<Record<Language, { lakh: string; crore: string }>> = {
  en: { lakh: 'lakh', crore: 'crore' },
  hi: { lakh: 'लाख', crore: 'करोड़' },
};

/**
 * A large number said the Indian way, for headlines and summaries: 1.5 lakh, 2.3 crore. Below a lakh it is written in full;
 * with device formats it is the device's compact form (1.5M).
 */
export function formatLarge(n: number): string {
  const c = choice();
  if (c.formats !== 'indian')
    return safe(() => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n), String(n));
  const abs = Math.abs(n);
  const w = SCALE_WORDS[c.language];
  const one = (v: number) => formatNumber(v, { maximumFractionDigits: v < 10 ? 2 : 1 });
  if (abs >= 1e7) return `${one(n / 1e7)} ${w.crore}`;
  if (abs >= 1e5) return `${one(n / 1e5)} ${w.lakh}`;
  return formatNumber(n, { maximumFractionDigits: 2 });
}

const at = (iso: string | number | Date): Date | undefined => {
  const d = iso instanceof Date ? iso : new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** A date: 19 Dec 2026 in Indian formats. `year: false` leaves the year out. */
export function formatDate(
  iso: string | number | Date,
  opts: { year?: boolean; month?: 'short' | 'long' } = {},
  c: LocaleChoice = choice(),
): string {
  const d = at(iso);
  if (d === undefined) return String(iso);
  return safe(
    () =>
      d.toLocaleDateString(formatTag(c), {
        day: 'numeric',
        month: opts.month ?? 'short',
        ...(opts.year === false ? {} : { year: 'numeric' }),
      }),
    d.toISOString().slice(0, 10),
  );
}

/** A month: Dec 2026. */
/** Days written as YYYY-MM-DD inside a sentence XO sent, as the reader writes dates. */
export const datesInWords = (s: string): string => s.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDate(d));

export function formatMonth(iso: string | number | Date): string {
  const d = at(iso);
  if (d === undefined) return String(iso);
  return safe(() => d.toLocaleDateString(formatTag(), { month: 'short', year: 'numeric', timeZone: 'UTC' }), d.toISOString().slice(0, 7));
}

/** A moment: 19 Dec 2026, 3:45 pm in Indian formats. */
export function formatDateTime(iso: string | number | Date): string {
  const d = at(iso);
  if (d === undefined) return String(iso);
  return safe(() => d.toLocaleString(formatTag(), { dateStyle: 'medium', timeStyle: 'short' }), d.toISOString());
}

/** A time of day: 3:45 pm. */
export function formatTime(iso: string | number | Date): string {
  const d = at(iso);
  if (d === undefined) return String(iso);
  return safe(() => d.toLocaleTimeString(formatTag(), { hour: 'numeric', minute: '2-digit' }), d.toISOString().slice(11, 16));
}
