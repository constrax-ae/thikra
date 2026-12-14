import { callingCode, guessCountry, listCountries, type CountryCode } from '../../core/phone';

/**
 * Where this device seems to be: the country the user last signed in from, else the time zone, else the
 * language's region. It decides which country a number written the local way ("055 789 8998") belongs to —
 * on the sign-in screen and wherever contacts are looked up — so it lives on its own, outside both screens.
 */
export function initialCountry(lang: string): CountryCode {
  try {
    const saved = localStorage.getItem('country');
    if (saved && listCountries('en').some(c => c.code === saved)) return saved as CountryCode;
  } catch { /* private mode */ }
  return guessCountry({
    languages: navigator.languages ?? [navigator.language],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    fallback: lang === 'ar' ? 'SA' : 'US',
  });
}

/**
 * A number as a person types it, in a form the server will accept. "+..." and "00..." are already international;
 * anything else is read as a local number in this device's country, so "055 789 8998" reaches the right person
 * instead of being refused (the phone app's `withCountry`, same rule).
 */
export function withCountry(v: string, lang: string): string {
  const digits = v.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  return `+${callingCode(initialCountry(lang))}${digits.replace(/^0+/, '')}`;
}
