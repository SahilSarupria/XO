# ADR 0081 — Constructing a ledger of what is owed and what came in, with due dates and chasers

- Status: accepted (owner-delegated, 7 Dec 2026)
- Builds on: ADR 0070 (ledger intake), 0071–0076 (cases, replies, sending chasers), 0079 (understanding to workflow), 0080
  (workflow construction)

## Context

ADR 0080 builds one kind of work from the workspace's own documents: comparing records. It names what it does not build. One such
thing is chasing, because follow-up works on a ledger of expected and received items, which a comparison does not create. Packs can
declare such a ledger (the brokerage pack does), but a business with no pack could not get one. The owner asked for payment ledgers
with chasers to be constructed, not only selected.

Everything a constructed ledger runs already exists and is governed:

- intake rules (ADR 0070);
- matching;
- ageing and cases;
- reply linking;
- chaser drafting;
- sending, which is checked against the ledger just before the send, goes only to the case's contacts under the workspace's
  recipient policy, and happens only when a person sends a draft (ADR 0076).

What was missing was reading, from the data, the rules a pack author writes by hand.

## Decisions

1. **A goal that asks to keep track and follow up builds a ledger.** Its words are owed, outstanding, overdue, unpaid, chase,
   follow up, remind, collect or due. Such a goal gets a ledger design. A goal that asks to compare gets a comparison design. A goal
   that asks for both gets both, the ledger first. Each is offered beside pack designs, never in place of them.
2. **It starts from the comparison's evidence (ADR 0080).**
   - The dataset that holds the other's identifiers lists what is owed.
   - The one that refers to them lists what came in. It must have a date on each row; without one, XO says the rows cannot be
     booked as receipts and builds nothing.
   - The identifier pair, the amount pair (verified or not) and the direction come from the comparison, with the same warnings.
3. **The due date is read from the data, or stated; never assumed.**
   - It is a date column named as one (due, deadline, payable, pay by).
   - Otherwise, it is the later of two dates on every row, with a warning to check it.
   - Otherwise, it is a payment term stated in the goal or in approved knowledge ("due 30 days after …", "within 45 days",
     "net 30"), counted from the date column.
   - With none of these, there is no due date: nothing is ever called overdue, nothing is chased, and the design says so. XO never
     supplies a default term.
4. **Whose each item is.** In order of strength:
   - a column of the owed items whose values the receipts also use;
   - a column whose values a separate table of the same parties lists;
   - a column named as a party.

   With none, every item is booked to one party named after the dataset, and the design warns that nothing can be chased by party.

5. **Who to write to comes only from the documents, and a person sees it.**
   - Addresses come from an address column beside the party: in the owed items, or in a table whose names cover at least half the
     parties.
   - They are listed in the design, party by party, with where they came from, so the person approving sees every recipient.
   - A party with no address is a warning; its overdue items open cases that ask a person to chase.
   - A model never adds an address.
6. **Chasers stay a person's act.**
   - The follow-up policy is the generic one: neutral templates, a chaser as soon as an item is overdue, a re-chase after 7 days,
     escalation after 2 to "the person who approved this workflow".
   - Drafts are made by the existing case flow. Each send is a person's action, checked against the ledger just before it goes
     (ADR 0076).
   - A design with no due date has no follow-up policy at all.
7. **Dates are read the way the data writes them.** The date order (day-first, month-first, ISO) is read from values only one order
   can parse, and set on each built schema. When every value reads both ways, they are read day-first and the design warns.
8. **What the data cannot settle must be acknowledged** (ADR 0080, decision 9). The ledger adds these points:
   - no due date, or a due date taken from the later date;
   - a term counted from the first of several dates;
   - no party column;
   - parties with no address;
   - dates that read either way;
   - no currency symbol found.

   Approval needs `acknowledgeWarnings: true` when there are any.

9. **The result is an ordinary blueprint.**
   - It has two built schemas and routing by layout.
   - Its intake rules are `expected` (reference, amount, party, due date or due-from with days) and `received` (amount, date,
     references, and party when found). A received row's identifier is not required, so money that names no item is still booked,
     as unmatched.
   - It has a follow-up policy when there is a due date.
   - It goes through the same checks, approval, digest pinning and runtime, and is saved as the workspace's pattern on approval.
10. **Generic.** The constructor has no domain words, and the domain-term guard covers it. The end-to-end test is in a domain no pack
    describes: a club's member fees, the money that came in, and a list of members' addresses.

## What it does not do

- **Contacts are read when the design is built.** A later change to the address list does not reach the approved design. A person
  changes the follow-up contacts through the ledger's follow-up endpoint, or builds the design again.
- **Documents of other layouts are questions at run time.** This includes the address list itself, which a person sets aside once
  per document.
- **No receipts with lines.** A receipt that breaks down one payment across several items (an advice with its own table) is not
  constructed; each received row refers to one item, or to several written in one cell.
- **No deductions or rate differences** are inferred. A short payment shows as part paid.
- **Synthetic data only.** Real ledgers are the blind test.
