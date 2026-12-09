// Must come first: the encryption needs crypto.getRandomValues, crypto.subtle and TextEncoder before any module uses them.
import './src/platform/crypto';
// Every screen is a route under app/ (Expo Router): app/_layout.tsx is the shell that App.tsx used to be.
import 'expo-router/entry';

// Development builds, on request: prove the encryption and its storage run on this engine (Metro log only). Opt-in
// (EXPO_PUBLIC_E2EE_SELFTEST=1) because it holds the JS thread for seconds on a slow emulator right at launch.
if (__DEV__ && process.env.EXPO_PUBLIC_E2EE_SELFTEST === '1') {
  import('./src/platform/e2eeSelfTest').then(m => m.e2eeSelfTest()).then(r => console.log(`[e2ee self-test] ${r.ok ? 'PASS' : 'FAIL'} in ${r.ms} ms — ${r.detail}`));
}
