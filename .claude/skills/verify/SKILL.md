---
name: verify
description: Test the Actions Audit site end to end before saying a change is ready. Use after any change to a page, script, style, config.js, _headers or sitemap.xml, when reviewing a pull request here, and before writing READY.
---

# Verify Actions Audit

Plain files, no packages to install. It needs Node 18.3 or later. The browser half also needs Playwright with Chromium, which a cloud session already has. Run everything from the top folder of the repository.

## 1. Run the checks

```bash
node .claude/skills/verify/check.js
```

It takes about a minute. A pass ends with `PASS` and exit code 0. Anything else prints one `FAIL` line per problem and exits 1. It checks:

- **Files:** every internal link, file and `#section`; one title, h1 and main per page; canonical links; structured data that parses; `sitemap.xml` against the pages open to search; pages nothing links to; and every pay link against the live one in `config.js`.
- **Browser:** every page and the journey below, at 390 and 1280 pixels wide, light without `_headers` and dark with it. It fails on a script error, sideways scrolling, a request to any other host, hidden test or launch copy showing, or a missing page that does not get `404.html`.

The browser can reach only the local copy, so a run cannot open checkout or send anything.

If Playwright is missing it says so and fails. Run `node .claude/skills/verify/check.js --links` and say that the browser half did not run.

**`_headers`:** the site is on GitHub Pages, which ignores that file, so "off" is what visitors get. "On" keeps the pages working on a host that applies it.

## 2. Look at it

```bash
node .claude/skills/verify/check.js --shots=/tmp/verify-shots
```

Open the `phone-` and `desktop-` pictures of each step and look at them. The script cannot see ugly, cramped or confusing. To click around by hand:

```bash
node .claude/skills/verify/check.js --serve --port=8123 --headers=off
```

Open `http://127.0.0.1:8123/actions-audit-site/`, and stop it with Ctrl+C. The buy button there is the **real** one: never press it.

## 3. The main journey

Someone has a GitHub Actions bill they did not expect.

1. Home: the price, the time and the limits are at the top. The first Tab stop is the skip link.
2. Calculator: clear the example, type minutes for Linux and macOS, and get a monthly figure and a table.
3. Open the guide to a bill that is too high, then the sample report, which says it is a sample.
4. Price: the amount matches the terms, the terms are linked, and the buy button holds the live pay link. **Look, do not press.**
5. Send your files: the email button asks for the workflow folder and the usage report. **Do not press it.**

`journey.js` does all of this. If a change moves a step, change `journey.js` with it. Never loosen a check to get a pass.

## 4. Edge cases

Already in the script: no minutes at all, a typed comma, part of a minute, a negative number, and text in a number box.

Worth trying by hand when you touch that part: each plan in the list, the larger runners, a huge number, going back to the calculator after leaving it, text zoomed to 200%, and JavaScript turned off.

## 5. After a merge, when asked to look at the live site

Only read it. Each address in the sitemap should answer 200, so this prints nothing when all is well:

```bash
curl -s https://mpacarroll.github.io/actions-audit-site/sitemap.xml | grep -oE '<loc>[^<]+' | cut -c6- | while read -r u; do c=$(curl -s -o /dev/null -w '%{http_code}' "$u"); [ "$c" = 200 ] || echo "$c $u"; done
```

Pages can show the old copy for ten minutes, the time its cache allows.

## Known failures

None on `main` on 2027-01-02. If one appears, run the same command on `origin/main` before calling it old.

## What this cannot check

- Payment, the page after it, and whether an email arrives. Never test these on the live site.
- A real phone, Safari, Firefox or a screen reader.
- Whether a fact or an outside link is still right. Open the source and read it.

## The line a READY claim must carry

`Verified with .claude/skills/verify at <sha>: check.js PASS, <n> pages, phone and desktop, screenshots looked at. Not checked: <what>.`
