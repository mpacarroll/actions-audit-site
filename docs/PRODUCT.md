# Product: Actions Audit

This file is public, like everything in this repository.

Sources: the home page, `terms/`, `answers/`, `llms.txt` and `config.js`. If this page and the terms disagree, the terms are right.

## Who it is for

A business that pays for GitHub Actions and wants to know why the bill is what it is. The home page names three: a small software business with a surprise bill, a studio that inherited its workflows, and an agency with many client repositories. The terms are for business customers only.

## What it does

One repository. The customer pays once, sends two files by email (the `.github/workflows` folder and GitHub's usage report), and gets a written report within 5 business days:

- each finding, with the workflow it is in
- the exact YAML change that fixes it
- what the period cost, by runner and by workflow
- the fixes, ranked by estimated dollars saved

The price is $590. If the audit finds nothing, a second and deeper review of the same repository, the Deep Dive, is free on request within 30 days of delivery.

The calculator, the guides and the short answers are free and need no sign-up. The site says that on a small bill, doing it yourself is the better deal, and it should keep saying so.

## Who sells it

MC AI Studio LLC. The contact and mailing details are on the terms page. The copy says "we".

## What it never promises or does

- **Savings.** Every figure is an estimate, with the method beside it. No refund depends on results.
- **A tie to GitHub or Microsoft.** It is independent, and the footer says so.
- **Access.** It never asks for a token, a login, a secret or source code beyond the workflow files.
- **Changes.** It reports findings. It does not change code, open pull requests or manage an account.
- **Companies it does not serve** are named in section 7 of the terms.

## Off today

`launchOffer` is `false` and the paid Deep Dive has no live link in `config.js`. Neither may show on a page while that is so.

## Refunds

In full if the customer cancels before delivery, if the report is not delivered within 10 business days of complete files, or if the audit cannot be run with the files they have. Section 3 of the terms is the full wording.

## The page a change is judged by

Can someone with a surprise bill find the likely cause, for free, in a few minutes, and see exactly what the paid report adds, what it costs and what it cannot do?
