// Stripe (cards, Google Pay) is Android only: the iPhone app sells plans through Apple's in-app purchase alone (App Store
// Review Guideline 3.1.1), so Stripe's native library is left out of the iOS build. src/PayCards.tsx never loads it on iOS.
module.exports = {
  dependencies: {
    '@stripe/stripe-react-native': { platforms: { ios: null } },
  },
};
