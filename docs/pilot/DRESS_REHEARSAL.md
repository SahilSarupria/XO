# Dress rehearsal: a made-up broker (Phase 3.3)

`apps/api/test/dress-rehearsal.test.ts` runs the whole pilot path through the product's own API, on a made-up broker
(`apps/api/test/rehearsal/made-up-broker.ts`). Everything in it is invented. Its shape follows Aastha's description.

## The made-up broker

- **Three mailboxes, three kinds of provider:**
  - a free webmail that offers POP3 only;
  - the company's own domain, read over IMAP;
  - a Hotmail-like address, read through Microsoft Graph.
- **Five insurers.** Each emails a payment advice on the 2nd of the month, giving the amount, the date and the UTR, but no
  policies.
- **Every brokerage statement is downloaded by hand** from the insurer's portal into one folder, three or four days later, as an
  `.xlsx`.
- **The broker's policy register**, uploaded.
- **Two payment months:**
  - each insurer leaves one policy unpaid;
  - one insurer pays one policy short.

## What happens

1. The three mailboxes and the folder are connected. Every advice arrives as an `.eml` source.
2. The broker asks for "a brokerage reconciliation workflow". XO offers two candidates: the pack's pattern and a looser-tolerance
   variant. Each is scored in shadow on the first month, as the broker labelled it. The best has 15 correct matches, 0 false and 0
   missed, and is approved and installed.
3. Contacts are added per insurer. The second month arrives, and the extension runs:
   - 21 documents are read, none of them unrouted;
   - 10 payments are matched by their statements' lines, net of TDS;
   - 24 policies are paid less TDS;
   - 5 are overdue, and 1 is part paid;
   - 5 follow-up cases are opened.
4. A chaser goes to one insurer. Its reply ("will be released by …") arrives in the company mailbox, is linked by thread, and the
   case becomes `promised`.
5. **XO suggests, by itself, from the work:**
   - **Fetch each brokerage statement when its payment arrives.** 10 payments could only be matched once a statement fetched by
     hand arrived, on average 3.8 days after the payment was known by email.
   - **Documents fetched by hand on the same days each month.** 10 documents, always between day 5 and day 6.

   The suggestion engine contains no insurance words. The test checks its source.

6. Measures count 10 documents by mail, 10 from the folder and 1 upload, with an automatic share of 1.0. The dashboard shows the
   overdue amount, with the items behind it.

7. With nobody pressing a button, a statement saved later into the folder is synced by the scheduler, and the extension takes it
   in. A second copy of a statement adds evidence, not a payment.

Run it with `XO_REHEARSAL_REPORT=/tmp/report.json` to write the rehearsal's numbers to a file.

## Still not covered

The rehearsal stops short of a real run in four places:

- **No real mail provider.** The servers and Graph are fakes.
- **No model.** Every document reads deterministically.
- **Studio screens are not exercised.**
- **Chasers are recorded as sent rather than sent.** Sending goes through the governed email step.
