// Runs first, before anything else in the app (see index.ts): gives React Native what the shared encryption code expects
// from a browser.
//
//  - crypto.getRandomValues: from expo-crypto (the platform's secure random source). Hermes has none of its own.
//  - crypto.subtle: core/webcrypto-lite.ts, the standard primitives from the audited @noble libraries in WebCrypto's
//    shape, checked byte for byte against real WebCrypto and against a browser in a two-device exchange.
//  - TextEncoder / TextDecoder: Hermes ships them; checked here so a missing one fails loudly at start-up rather than
//    deep inside a message.
import { getRandomValues } from 'expo-crypto';
import { installWebCryptoLite } from '../../../core/webcrypto-lite';

type CryptoLike = { getRandomValues?: <T extends ArrayBufferView | null>(a: T) => T; subtle?: unknown };
const g = globalThis as unknown as { crypto?: CryptoLike };
if (!g.crypto) (globalThis as unknown as { crypto: CryptoLike }).crypto = {};
if (typeof g.crypto!.getRandomValues !== 'function') {
  Object.defineProperty(g.crypto!, 'getRandomValues', { value: getRandomValues, configurable: true, enumerable: true });
}
installWebCryptoLite();
// crypto.randomUUID (the engine names reactions, deletes and other control messages with it): an RFC 4122 version-4 id
// from the same secure random source.
if (typeof (g.crypto as { randomUUID?: unknown }).randomUUID !== 'function') {
  Object.defineProperty(g.crypto!, 'randomUUID', {
    configurable: true, enumerable: true,
    value: () => {
      const b = getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
      const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    },
  });
}

if (typeof TextEncoder === 'undefined' || typeof TextDecoder === 'undefined') {
  throw new Error('This JavaScript engine has no TextEncoder/TextDecoder; the encryption needs both.');
}
