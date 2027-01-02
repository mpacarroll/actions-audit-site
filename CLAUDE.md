# actions-audit-site

The public site for Actions Audit, a paid service of MC AI Studio LLC: plain HTML, CSS and JavaScript, with no framework, no packages and no build step here.

**This repository is public, and GitHub Pages serves every committed file from `main`, this one included.** Write nothing here, or in a pull request, that a customer or a stranger should not read.

## Commands

- Check everything: `node .claude/skills/verify/check.js`
- Links and files only, a few seconds: `node .claude/skills/verify/check.js --links`
- Look at it: `node .claude/skills/verify/check.js --serve`, then open `http://127.0.0.1:8123/actions-audit-site/`

## Rules

- **A merge to `main` publishes the site at once.** Open every pull request as a draft. Only the owner approves a merge.
- **Checkout is live and takes real money.** `config.js` holds the checkout setting and the pay links. Do not change any of them, or any price, delivery time or refund wording, without the owner's written yes. Never press a pay link or send the email on the send page while testing.
- `config.js` opens with a comment from before launch. The values below it are what the site does.
- The launch offer and the paid Deep Dive are off in `config.js`. Keep both off until the owner says otherwise. The free Deep Dive after a clean result is part of the terms and stays.
- The same price and promises stand in the pages, the terms, `llms.txt` and the structured data. Change them together.
- Pages come from a generator that is not in this repository. If you edit a page by hand, say so in the pull request, so the source gets the same change and the next export does not undo it.
- Never promise savings. A figure is an estimate and says how it was worked out. Never imply a tie to GitHub.
- No invented customers, quotes, numbers or results. A sample says it is a sample.
- GitHub's prices and limits carry a link to GitHub's page and the date they were read. The calculator's rates are in `calculator/index.html` (`data-mills`, `data-included`); the guides and answers repeat them, so change them together.
- No cookies, analytics, third-party scripts, fonts or images. The calculator keeps its numbers in the browser. If that changes, the privacy page changes first.
- Scripts and styles live in files, never inline, because `_headers` sets a policy that refuses inline code on a host that reads it. GitHub Pages does not read `_headers`.
- Links start with `/actions-audit-site/`. A new page needs a canonical link, a place in `sitemap.xml` and a link from another page, or a `noindex` tag.
- American English, plain words, no em dashes, no exclamation points. Say "we", not a person's name.
- Say READY only with the line the verify skill asks for.

## Where to look

| For | Read |
| --- | --- |
| Testing a change end to end | `.claude/skills/verify/SKILL.md` |
| Who it is for, what it sells, what it never promises | `docs/PRODUCT.md` |
| Type, color, layout, accessibility | `docs/DESIGN.md` |
| Hosting, secrets, customer data, who may publish | `docs/SECURITY.md` |
