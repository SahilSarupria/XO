# ADR 0104: Trust across the ecosystem (L6)

Date: 2026-12-31. Status: accepted (engineering). Builds on author and reviewer signatures (X12), the hosted registry (X4) and
federation (X20). Follows XO_PROTOCOL §7.2–7.5 and SPECIFICATION §8.

## Context

X12 lets a workspace require an author's and a different reviewer's verified signatures, under keys registered in that workspace.
Each workspace had to register every signer's key itself, so trust could not reach across organisations. L6 asks that trust
anchors (organisations that vouch for signers) be shared, and that revoking a key take effect wherever an XO it signed is installed.
The done-when: the L6 test passes.

## Decisions

1. **A catalogue publishes a signed trust list.** An organisation that hosts a catalogue vouches for signers: an identity and an
   Ed25519 public key, each checked by its owners. The list is a DSSE envelope (payload type `application/vnd.xo.trust-list+json`,
   `_type` `https://xo.dev/trust-lists/v1`) signed with the instance's governed key. It names the catalogue, a `sequence` that grows
   with every change, `maxAgeHours` (how long a reader may rely on it, 24 by default, 1 to 720), every vouched key with when it is in
   force and any revocation, and `instanceKeys` (every key the instance has signed with). Anyone with read access reads it at
   `GET /registry/v1/catalogues/:org/trust`.
2. **A rotation waits.** A signer's first key is in force at once. A further key is in force only after the same delay as a
   workspace's own keys (XO_SIGNING_KEY_DELAY_HOURS, 72 by default), so a key added from a taken-over account cannot be used at once.
3. **A workspace pins on first use, then refuses anything else.** Relying on a list (manage, recent sign-in) reads it through a
   connection that has a token, and checks it against the instance keys it names, which are then pinned. Later lists are accepted
   only when one of the pinned keys signed them, they name the same catalogue, and their sequence is not lower than the one held
   (an older list replayed is refused). New instance keys named in a trusted list are pinned too, so the catalogue can rotate its own
   key. A connection a list is read through cannot be removed while the list is relied on.
4. **Fail closed when out of date.** The scheduler reads each list again at half its `maxAgeHours`, and retries a failed read at
   most every 15 minutes. A list not read within `maxAgeHours` contributes no key. XOs that rely only on it stop deciding until it
   is read again. What a read changed, and a read that starts failing, go to the workspace's audit log.
5. **Revocation has two meanings (§7.5).** _Retired_: the key verifies what was installed in that workspace before the revocation,
   and nothing installed after. _Compromised_: it verifies nothing anywhere, so installed XOs it signed stop deciding at the
   workspace's next read. A retired key can later be found compromised; nothing else changes a revocation. A key revoked in a
   workspace's own registry counts as compromised there.
6. **Keys merge; the stricter wins.** A workspace's effective keys are its own plus those of every fresh list it relies on. A key
   revoked anywhere is revoked, compromised if anyone says so, and in force from the latest of its starts. Two lists that name the
   same key for different signers make it trusted for neither.
7. **Trust follows keys, not routes.** A vouched key verifies an XO however its bytes arrived: through that catalogue, a mirror, or
   an upload. Each verified signature reports whose keys verified it (`verifiedUnder`), so a person can see that a reviewer is
   trusted because Acme Standards vouches for them.

## Consequences

- A firm's reviewers are vouched for once, by the catalogue the firm trusts, rather than registered in every workspace.
- A compromised key is contained everywhere within one list interval, with no step needed in any relying workspace.
- Recorded in KNOWN_LIMITATIONS [L6]: pinning is trust on first use; revocation reaches a workspace only at its next read; there is
  no transparency log of trust lists; and a catalogue vouches only for keys, not for what an XO does.
