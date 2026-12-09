// Which side a piece of text starts on, from its first letter (as the web's dir="auto" does). Neither phone does it by
// itself: English in an Arabic app sat on the right when its box was wider than the text (a reply bubble, an archive
// card, a poll question, a link title). iOS's writingDirection 'auto' only orders the letters, it does not move the
// line. React Native swaps 'left' and 'right' in a right-to-left layout, so the value is worked out for the screen's side.
import { I18nManager, Platform, type TextStyle } from 'react-native';

const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const LTR_CHAR = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;

/** True when the first letter of the text is Arabic or Hebrew; false for Latin; null when there is no letter. */
export function startsRtl(text: string | null | undefined): boolean | null {
  for (const ch of text ?? '') {
    if (RTL_CHAR.test(ch)) return true;
    if (LTR_CHAR.test(ch)) return false;
  }
  return null;
}

/** textAlign that puts the text on its own starting side, whatever the app's language (and, on iOS, its letter order). */
export function alignOwn(text: string | null | undefined): TextStyle {
  const order: TextStyle = Platform.OS === 'ios' ? { writingDirection: 'auto' } : {};
  const rtl = startsRtl(text);
  if (rtl === null) return order;
  // In a right-to-left layout React Native swaps left and right: 'left' there means the right edge.
  const physicalLeft = I18nManager.isRTL ? 'right' : 'left';
  const physicalRight = I18nManager.isRTL ? 'left' : 'right';
  return { ...order, textAlign: rtl ? physicalRight : physicalLeft };
}
