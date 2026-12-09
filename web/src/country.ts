import { guessCountry, listCountries, type CountryCode } from '../../core/phone';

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
