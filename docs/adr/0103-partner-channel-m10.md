# ADR 0103: The partner channel (M10)

Date: 2026-12-31. Status: accepted (engineering). Builds on the authoring studio (X1), the hosted registry (X4) and licences and
royalties (X5).

## Context

M10 asks that consultants and professional firms author XOs and resell them through a catalogue, under a signed agreement. The
done-when: one partner writes and resells an XO under a signed agreement.

## Decisions

1. **The agreement is a document both servers sign.** It is a DSSE envelope (payload type
   `application/vnd.xo.partner-agreement+json`) naming the catalogue, the firm, the terms and what they grant, in words. The
   catalogue's instance signs it when it is offered. The firm's server checks that signature against the keys the catalogue
   publishes, then countersigns the same bytes with its own key. The catalogue checks the countersignature before the agreement
   takes force. Acceptance needs a one-time code the owners hand over, so an agreement id alone opens nothing.
2. **The terms are the ones XO enforces.** These are a commission in basis points, a namespace and a term. The namespace is a name
   prefix ending in `-`, `.` or `_`, and namespaces never overlap. The partner publishes and prices only inside its namespace, and
   nobody else publishes there while the agreement is in force. Anything XO cannot enforce stays out of the agreement.
3. **Commission is a ledger line.** Each sale of a partner's XO credits, in order: the instance's platform fee, the catalogue's
   commission on what is left, then the partner's royalty split on the rest. All are whole minor units in the same hash-chained
   ledger as every sale (X5). An order keeps the commission of the agreement in force when it was made.
4. **A partner token is a publish token tied to the agreement.** It is issued once, on acceptance, and kept sealed in the firm's
   connection. It also opens the partner's own view: its XOs, their sales, and what the recipients in its splits are owed.
5. **Ending stops new business.** Ending revokes the token and stops new sales. Licences sold stay in force, and everything stays on
   the record.

## Consequences

- A firm's whole path runs in Studio: sign, write the XO (X1), publish, price, sell, see its royalties.
- Recorded in KNOWN_LIMITATIONS [M10]: the agreement is not a legal contract, there is one signing server per firm, and there is no
  hand-over of a partner's XOs after an agreement ends.
