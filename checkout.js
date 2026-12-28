// Checkout flag for Actions Audit (hq#1456, hq#2535). Off in production.
// test: config says "test", or the host is a Cloudflare Pages preview. Opens only
//       Stripe test-mode links.
// live: only when config says "live". Opens only live links, on every host, and
//       never falls back to a test link.
// Two plans share the flag: the audit (with the launch code) and the Deep Dive
// (never with the launch code). The code, and every [data-launch] line on the page,
// need launchOffer: true as well. A plan with no link for the mode stays closed.
// The opened link also names the page the box is on (hq#2779), as Stripe's
// client_reference_id. It comes from the page path only: never the referrer, the
// query string, cookies or storage. decide() returns the plain link, so the links
// written into the pages stay plain and work without this script.
(function (root) {
  "use strict";

  var SITE = "actions-audit-site";
  // Stripe takes letters, numbers, dashes and underscores, up to 200 characters.
  var PAGE_NAME = /^[A-Za-z0-9_-]{1,200}$/;

  var TEST_LINK = /^https:\/\/buy\.stripe\.com\/test_[A-Za-z0-9]+$/;
  // A test link has an underscore after "test", so it can never match this one.
  var LIVE_LINK = /^https:\/\/buy\.stripe\.com\/[A-Za-z0-9]+$/;
  var LINKS = {
    test: { audit: "testPaymentLink", "deep-dive": "deepDiveTestPaymentLink" },
    live: { audit: "livePaymentLink", "deep-dive": "deepDiveLivePaymentLink" }
  };

  function decide(config, hostname, plan) {
    var cfg = config || {};
    var which = plan || "audit";
    // A branch or commit preview has a label in front of the project's own
    // pages.dev name. The bare <project>.pages.dev is production and stays off.
    var preview = /^[a-z0-9-]+\.[a-z0-9-]+\.pages\.dev$/i.test(hostname || "");
    var mode = cfg.checkout === "live" ? "live" : (cfg.checkout === "test" || preview) ? "test" : "";
    if (!Object.prototype.hasOwnProperty.call(LINKS.test, which)) return { state: "off", reason: "unknown plan" };
    if (!mode) return { state: "off" };
    var key = LINKS[mode][which];
    var link = typeof cfg[key] === "string" ? cfg[key] : "";
    if (!(mode === "live" ? LIVE_LINK : TEST_LINK).test(link)) return { state: "off", reason: "no " + mode + " link" };
    var href = link;
    if (which === "audit" && cfg.launchOffer === true && cfg.launchCode && /^[A-Z0-9]{3,20}$/.test(cfg.launchCode)) {
      href += "?prefilled_promo_code=" + encodeURIComponent(cfg.launchCode);
    }
    return { state: mode, href: href };
  }

  // "/actions-audit-site/guides/example/" is "guides-example" and the root is
  // "home". A path Stripe would not accept gives "", and the buy link stays plain.
  function pageName(pathname) {
    if (typeof pathname !== "string" || pathname.charAt(0) !== "/") return "";
    var parts = pathname.split("/").filter(Boolean);
    if (parts[0] === SITE) parts.shift();
    if (parts[parts.length - 1] === "index.html") parts.pop();
    var name = parts.length ? parts.join("-") : "home";
    return PAGE_NAME.test(name) ? name : "";
  }

  // href is always one decide() has already checked.
  function withPage(href, pathname) {
    var name = pageName(pathname);
    if (!name) return href;
    return href + (href.indexOf("?") === -1 ? "?" : "&") + "client_reference_id=" + name;
  }

  // A box may leave out a part: the one in the page's first section has no notices.
  function applyBox(box, result, pathname) {
    var on = result.state === "test" || result.state === "live";
    var show = function (name, visible) {
      var el = box.querySelector("[" + name + "]");
      if (el) el.hidden = !visible;
    };
    show("data-checkout-off", !on);
    show("data-checkout-on", on);
    show("data-checkout-test", result.state === "test");
    if (on) box.querySelector("[data-buy]").setAttribute("href", withPage(result.href, pathname));
  }

  function apply(doc, config, hostname, pathname) {
    var boxes = doc.querySelectorAll("[data-checkout]");
    for (var i = 0; i < boxes.length; i++) {
      applyBox(boxes[i], decide(config, hostname, boxes[i].getAttribute("data-checkout") || "audit"), pathname);
    }
    var offer = Boolean(config && config.launchOffer === true);
    var lines = doc.querySelectorAll("[data-launch]");
    for (var j = 0; j < lines.length; j++) lines[j].hidden = !offer;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { decide: decide, apply: apply, pageName: pageName };
  }
  if (root && root.document) {
    var run = function () { apply(root.document, root.AUDIT_CONFIG, root.location.hostname, root.location.pathname); };
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", run);
    else run();
  }
})(typeof window !== "undefined" ? window : null);
