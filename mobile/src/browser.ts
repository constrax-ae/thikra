// A web page opened inside the app, over the chat, the way WhatsApp opens links: Safari's own view on the iPhone,
// a Chrome tab on Android, with Done to come straight back. Anything that is not a web address (tel:, sms:, a map app)
// still goes to the phone. An older build without the module falls back to the phone's browser.
import { Linking } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

const hasModule = !!requireOptionalNativeModule('ExpoWebBrowser');

export async function openWeb(url: string, tint?: string) {
  if (!hasModule || !/^https?:\/\//i.test(url)) { await Linking.openURL(url); return; }
  const WebBrowser = await import('expo-web-browser');
  await WebBrowser.openBrowserAsync(url, {
    controlsColor: tint,
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
    dismissButtonStyle: 'done',
  });
}
