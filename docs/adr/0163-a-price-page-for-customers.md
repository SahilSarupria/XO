# ADR 0163: A price page for customers, that shows the price and never how it comes about

Date: 2026-12-29. Status: accepted (engineering).

## Context

Whoever wants a price asks, waits, and asks somebody else meanwhile. A calculator for the website is a project of its own, and one made by an assistant holds the
rates in its code for everybody to read.

## Decisions

1. **The business opens it** (permission to manage) from a kept calculator, chooses which numbers customers set and how far, and sees the page in a phone first.
   A number that is a cost is offered only with a warning.
2. **What stands on it** (`apps/api/src/sums/page.ts`): those numbers, what it comes to, and that this is an estimate the business confirms. Never a rate, a line
   or another number of the sum. It is worked out by the server; a number customers were not given cannot be set from outside.
3. **A sum that says what is left for the business is refused**: customers would see its profit.
4. **To ask for it** takes a name and an email address or phone number. It stands on Home at once; a letter with what they set is written, and a person reads
   and sends it.
5. **The link is the key**: signed, renewed with one tap, closed with one tap. No account, no script, no cookie, nothing loaded from anywhere.
6. **An enquiry is one finished piece of work.** Looking at the page is none.

## What it does not do

No order, no contract, no payment, no price that differs by who looks. The audit log holds that somebody asked, and no name, address or figure.

## Evidence

`apps/api/test/sums.test.ts`; walked in Chrome on a phone from the calculator to the letter. No real customer has used it.
