# ADR 0116: Where a company is paid

Date: 2026-12-26. Status: accepted (engineering).

## Context

A common way to steal from a business is one changed line on a paper that looks right: the account to pay. The advice everywhere is the
same: confirm a change by a way that did not come with the paper. In practice nobody notices the change. XO reads every paper, keeps a
goal running for months, and can hold a connection to the other company (ADR 0101), so it can notice, wait, and ask the right side.

## Decisions

1. **Papers are read for the account they name**, oldest first. In a list, row by row. In running text, only when the paper names one
   company XO knows. A doubt puts the account down to nobody, and the page says how many papers that was.
2. **The number is not kept.** What is kept is the last four characters and a fingerprint with its own random salt. The paper itself stays
   where it was.
3. **The first account is taken as it is; a different one is new** until a person confirms it. The person says how they know: they rang a
   number the business already had, asked in person, or it was paid before. An answer to the message that brought the paper is not one of
   the ways.
4. **XO's own work waits.** A run that would act on a row naming an account that is new, refused or no longer used leaves the row, and
   says why. A changed account comes first on Home, in the daily brief and on the company's page.
5. **A company's own word stands above a paper.** A business says once, in its own XO, where it is paid. A company that both sides keep a
   connection with sees it in its XO. A paper is held against that word by the whole number, never by its last characters, because a
   thief can open an account that ends the same. What agrees needs nobody to confirm it. When the company takes its word back, what only
   that word had confirmed is no longer used; when either side ends the connection, nothing more is said.
6. **A refused account that is named again is said again.**

## What it does not do

Pay anybody, or stop a payment made outside XO. Ask anybody for bank details by a link: that is what the thief does too. Check with a bank
whose account it is. Vouch for the first account it ever saw. Know that an IBAN and a
plain number can be the same account: they are held as two. The fingerprint keeps the number out of sight, not out of reach of somebody
who holds the disk and has time; the papers on the same disk hold the number itself.

Evidence: `packages/paid-at/test`, `apps/api/test/exceptions-accounts-companies.test.ts`,
`apps/studio/test/ui/exceptions-companies.test.tsx`.
