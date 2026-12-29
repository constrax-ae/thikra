// TAMTIM_GOOGLE_PAY=1 says Google approved the Android app for live Google Pay; the app reads it to show the button outside
// Stripe's test mode. (The iPhone app sells plans only through Apple's in-app purchase and has no Stripe, card or Apple Pay.)
module.exports = ({ config }) => ({ ...config, extra: { ...(config.extra || {}), googlePayLive: process.env.TAMTIM_GOOGLE_PAY === '1' } });
