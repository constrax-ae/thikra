// Development only: sign a QA test account in by itself, so the simulator can be driven end to end without typing.
//
// Runs only when ALL of these hold, otherwise it does nothing:
//   - a development build (__DEV__), never a release build;
//   - the server is on this Mac (localhost / 127.0.0.1);
//   - EXPO_PUBLIC_DEV_PHONE is set when the bundler starts (e.g. EXPO_PUBLIC_DEV_PHONE=+923001110001 npx expo start);
//   - the server hands back a test code (`devCode`), which only a local development server does.
// It goes through the normal sign-in calls, so nothing about sessions is bypassed.
import { api } from '../api';
import { API_URL } from '../config';

const phone = (process.env.EXPO_PUBLIC_DEV_PHONE ?? '').trim();
const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API_URL);

export async function devSignIn(): Promise<boolean> {
  if (!__DEV__ || !local || !/^\+\d{8,15}$/.test(phone)) return false;
  try {
    const r = await api<{ devCode?: string }>('/auth/request', { body: { phone } });
    if (!r.devCode) return false;
    const v = await api<{ needPin?: boolean }>('/auth/verify', { body: { phone, code: r.devCode, name: 'QA', lang: 'en' } });
    if (v.needPin) return false;
    console.log(`[dev sign-in] signed in ${phone}`);
    return true;
  } catch (e) {
    console.warn('[dev sign-in] failed', e);
    return false;
  }
}

/** Development only: the screen to open once signed in (EXPO_PUBLIC_DEV_ROUTE=/devices or /chat/8), so a screen can be
 *  checked on the simulator without tapping to it. Same conditions as above: a development build on this Mac's server. */
export const devStartRoute = (): string | null => {
  const r = (process.env.EXPO_PUBLIC_DEV_ROUTE ?? '').trim();
  return __DEV__ && local && /^\/[a-z0-9/[\]-]*$/i.test(r) ? r : null;
};
