// Production defaults. Checkout stays off until MC approves the public listing.
// The link below is Otto's Stripe test-mode Payment Link (hq#1456, 2026-11-27). It refuses
// real cards, and it opens only on a branch preview (<branch>.<project>.pages.dev).
// launchCode: EARLY200 is live in Stripe test mode ($200 off once; Otto, hq#1456, 2026-11-27).
// launchOffer: false hides the $390 line and keeps the code out of every link, previews
// included. Set true only once the code exists in the mode checkout is in (Otto, hq#2535).
// checkout: "live" | "test" | "live". checkout.js keeps the links apart:
//   test  opens the two test links only (https://buy.stripe.com/test_...). A branch
//         preview is in test mode by itself, unless checkout is "live".
//   live  opens livePaymentLink and deepDiveLivePaymentLink only (never test_). A
//         plan whose live link is empty stays closed.
// Set "live" only after MC's yes, together with contactInterim: false in
// terms/config.json. Steps: README, "Opening checkout".
window.AUDIT_CONFIG = {
  checkout: "live",
  testPaymentLink: "https://buy.stripe.com/test_6oU5kDfrh2tBgma8oP9Zm00",
  livePaymentLink: "https://buy.stripe.com/bJebJ1cgv2xB7G7cCm18c01",
  launchCode: "EARLY200",
  launchOffer: false,
  // The paid Deep Dive is off sale for launch (deepDivePrice is null in terms/config.json,
  // Otto, hq#2535), so the page has no box for these two links. Keep the live one empty.
  // The Deep Dive's test link: Otto's own Stripe test-mode Payment Link
  // (hq#1456, 2026-11-28, plink_1UgaRlFKctZGTcN0Anu3BKR3). Preview only, like the audit.
  // The launch code never applies to it.
  deepDiveTestPaymentLink: "https://buy.stripe.com/test_6oUdR9a6Xecj4DsgVl9Zm04",
  deepDiveLivePaymentLink: ""
};
