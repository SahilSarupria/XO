# ADR 0100: Licences, royalties and payouts for hosted catalogues (X5)

Date: 2026-12-31. Status: accepted (engineering). Builds on ADR 0096 §10 (no blockchain; royalties settle in an ordinary ledger)
and on the hosted registry (X4).

## Context

SPECIFICATION §4 gives every XO a licence: its type (free, per seat, for an organisation), its terms (redistribution, derivative
works, training on outputs, jurisdictions it may not be used in) and a royalty split in basis points that sums to 10,000. §5 puts
commitments and royalties on a chain; ADR 0096 removed that. X5 asks that a purchase records a licence and that its royalties
settle to the contributors by their split.

## Decisions

1. **The catalogue's owners set the licence, per XO name.** It applies to every version. Each change is a new revision, guarded by
   `expectedRevision`. An order keeps the terms and split of the revision it was bought under, so changing a price never changes a
   licence already sold.
2. **The price is the catalogue's.** A buyer names the XO, the seats (per seat) and who the licence is for. The amount is worked out
   by the catalogue and checked against what the provider reports. A payment for another amount does not pay the order.
3. **Payment goes through a provider, chosen by the operator** (`XO_REGISTRY_PAYMENTS`). `razorpay` reuses the instance's Razorpay
   account (the one plans use, O5) through payment links whose notes name the order. The order is settled by Razorpay's signed
   webhook (`/registry/v1/payments/webhook`), or, when that was missed, by asking Razorpay's API when the buyer checks the order.
   `test` settles at once into a separate test ledger and is refused in production. `none` sells nothing.
4. **The licence is a signed document, not a chain entry.** It is a DSSE envelope (payload type `application/vnd.xo.license+json`)
   signed with the instance's governed Ed25519 key (`XO_APPROVAL_SIGNING_KEY`), whose public keys the catalogue publishes. The buyer
   checks it before keeping it.
5. **Settlement is double-entry and hash-chained.** Each sale credits the platform's fee (`XO_REGISTRY_PLATFORM_BPS`) first, then
   each recipient's share in whole minor units by largest remainder, so the lines always sum to what was paid. A refund reverses the
   sale line by line, so a contributor already paid owes it back. A payout is recorded against what is owed and is never more.
   Balances are always worked out from the entries. The chain is checked on every read.
6. **Payouts are recorded, not sent.** XO does not move money to contributors. An owner sends it (a bank transfer) and records it
   with its reference. Sending it through a provider's payout API is a later step. It needs the contributors' bank details, which
   XO does not hold.
7. **A licence gates fetching.** A commercial XO's archive is served with the licence key of a paid order. A per-seat licence is
   used from at most its number of seats. A seat is an opaque hash of the buyer's workspace. Revoking or refunding stops fetches
   and updates; it does not reach into the buyer's instance.

## Consequences

- No smart contract, token or wallet is involved anywhere. Trust in the ledger is trust in the instance's operator. The chain
  shows an edit, but an operator could still rewrite the whole ledger. Recorded in KNOWN_LIMITATIONS [X5].
- X20 (mirroring between registries) and M10 (a partner channel) build on these licences and this ledger. They do not replace them.
