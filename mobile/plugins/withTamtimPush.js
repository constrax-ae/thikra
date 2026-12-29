// Puts the app's own Firebase service (modules/tamtim-push) in place of expo-notifications' one, so chat messages are drawn
// as WhatsApp draws them. Android delivers a push to only one service, so expo's is removed from the merged manifest;
// ours hands it everything else.
const { withAndroidManifest } = require('expo/config-plugins');

const EXPO = 'expo.modules.notifications.service.ExpoFirebaseMessagingService';
const OURS = 'family.tamtim.push.TamtimMessagingService';

module.exports = function withTamtimPush(config) {
  return withAndroidManifest(config, cfg => {
    const m = cfg.modResults.manifest;
    m.$['xmlns:tools'] = m.$['xmlns:tools'] || 'http://schemas.android.com/tools';
    const app = m.application[0];
    app.service = (app.service || []).filter(s => ![EXPO, OURS].includes(s.$['android:name']));
    app.service.push({ $: { 'android:name': EXPO, 'tools:node': 'remove' } });
    app.service.push({
      // Lint cannot follow the class into expo-notifications (it does extend Service, through ExpoFirebaseMessagingService)
      // and stopped every release build on "must extend android.app.Service".
      $: { 'android:name': OURS, 'android:exported': 'false', 'tools:ignore': 'Instantiatable' },
      'intent-filter': [{ action: [{ $: { 'android:name': 'com.google.firebase.MESSAGING_EVENT' } }] }],
    });
    return cfg;
  });
};
