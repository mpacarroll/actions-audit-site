// The main journey: someone with a surprise GitHub Actions bill, up to the buy button and no further.
// Never click a pay link or the email link here. All of the numbers below are made up.
"use strict";
const LIVE_LINK = /^https:\/\/buy\.stripe\.com\/(?!test_)[A-Za-z0-9]+/;

async function walk({ page, home, expect, shot }) {
  // 1. The home page, by keyboard first.
  await page.goto(home);
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement.className === "skip"), "the first Tab stop is not the skip link");
  await shot("1-home");

  // 2. The free calculator. Rates are read from the page, so a price change does not break this.
  await page.locator('main a[href$="/calculator/"]').first().click();
  const extra = () => page.locator("[data-extra]").innerText();
  const dollars = (mills) => "$" + (mills / 1000).toFixed(2);
  const rate = async (id) => Number(await page.locator(id).getAttribute("data-mills"));
  const included = Number(await page.locator("[data-plan] option").first().getAttribute("data-included")) * 1000;
  await page.locator("[data-clear]").click();
  expect((await extra()) === "$0.00", "Clear does not bring the estimate to $0.00");
  await page.fill("#m-linux", "10,000");
  const linux = 10000 * (await rate("#m-linux"));
  expect((await extra()).replace(",", "") === dollars(linux - included), "10,000 Linux minutes, typed with a comma, gives the wrong total");
  await page.fill("#m-macos", "0.5");
  expect((await extra()).replace(",", "") === dollars(linux + (await rate("#m-macos")) - included), "part of a minute is not billed as a whole one");
  await page.fill("#m-macos", "-5");
  expect((await extra()) === "-" && (await page.locator("#m-macos").getAttribute("aria-invalid")) === "true", "a negative number is not refused");
  await page.fill("#m-macos", "<b>1</b>");
  expect((await extra()) === "-", "text in a number box is not refused");
  await page.fill("#m-macos", "300");
  expect(/macOS/.test(await page.locator("[data-rows]").innerText()), "the table does not list macOS");
  await shot("2-calculator");

  // 3. A guide, then the sample report.
  await page.locator('nav a[href$="/guides/"]').click();
  await page.locator('main a[href$="/guides/bill-too-high/"]').first().click();
  expect(/bill/i.test(await page.locator("h1").innerText()), "the bill guide did not open");
  await page.locator('nav a[href$="/sample/"]').click();
  expect(/sample/i.test(await page.locator("main").innerText()), "the sample does not say it is a sample");

  // 4. The price, and the buy button. Look, do not press.
  await page.locator('nav a[href$="#price"]').click();
  const price = page.locator("#price");
  const buy = price.locator("[data-buy]").first();
  expect(await buy.isVisible(), "the buy button is not visible");
  expect(LIVE_LINK.test(await buy.getAttribute("href")), "the buy button has no live pay link");
  expect(await price.locator('a[href$="/terms/"]').first().isVisible(), "the terms are not linked beside the buy button");
  const shown = await price.locator(".amount").first().innerText();
  await shot("3-price");
  await price.locator('a[href$="/terms/"]').first().click();
  expect((await page.locator("main").innerText()).includes(`list price is ${shown} `), `the terms do not give the price shown, ${shown}`);
  await page.goBack();

  // 5. After paying: the page that starts the email. Read it, do not press it.
  await page.locator('main a[href$="/send/"]').first().click();
  const mail = decodeURIComponent(await page.locator('main a[href*="subject="]').getAttribute("href"));
  expect([".github/workflows", "usage report"].every((x) => mail.includes(x)), "the email does not ask for both files");
  await shot("4-send");
}

module.exports = { base: "/actions-audit-site/", origin: "https://mpacarroll.github.io", configName: "AUDIT_CONFIG", walk };
