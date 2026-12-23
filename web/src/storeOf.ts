// TAM-02: which app store an invitation opened on this device should offer.

/** Which store this device uses, if any: an iPad that says "Macintosh" is told apart by its touch screen. */
export function storeOf(ua: string, touchPoints = 0): 'ios' | 'android' | null {
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && touchPoints > 1)) return 'ios';
  return null;
}
