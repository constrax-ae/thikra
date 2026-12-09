import { callingCode, guessCountry, type CountryCode } from '../../core/phone.ts';
import { isArabic } from './i18n';

/**
 * Where this phone seems to be: its time zone first, then the region in its locale. It decides which country a
 * number written the local way ("055 789 8998") belongs to — on the sign-in screen and wherever contacts are
 * looked up — so it lives on its own, outside both. (The web's counterpart is web/src/country.ts.)
 */
let cached: CountryCode | undefined;
export function deviceCountry(): CountryCode {
  if (!cached) {
    const o = Intl.DateTimeFormat().resolvedOptions();
    cached = guessCountry({ languages: [o.locale], timeZone: o.timeZone, fallback: isArabic ? 'SA' : 'AE' });
  }
  return cached;
}

/** "050 123 4567" → "+971501234567" in this phone's country; "+…" and "00…" stay as typed (New chat, Change number). */
export function withCountry(v: string): string {
  const digits = v.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  return `+${callingCode(deviceCountry())}${digits.replace(/^0+/, '')}`;
}
