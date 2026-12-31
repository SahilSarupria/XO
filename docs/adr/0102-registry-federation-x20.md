# ADR 0102: Mirrors, federation peers and conformance suites (X20)

Date: 2026-12-31. Status: accepted (engineering). Builds on the hosted registry (X4), licences (X5) and verification (X6).

## Context

XO_PROTOCOL §8 makes registries interoperate with no central registry: discovery, pull-based content-addressed mirroring,
federation peers. §9.2 requires every fetch to be verified. §4 requires a conformance suite per role. X20 asks that a second
registry mirror and verify a package from the first, and that a conformance suite pass for each role.

## Decisions

1. **Discovery is one endpoint.** `GET /registry/v1/info` names the protocol (`xo-registry/1`), the spec versions (`1.0`), the
   instance's public catalogues, their federation peers, and where its conformance report is.
2. **Mirroring diffs Merkle roots and nothing else.** Each catalogue serves `…/index`, the roots it holds. A mirror fetches only
   the roots it lacks. It checks each archive as any publish is checked, and the root must be the id the source listed. The
   archive is kept byte for byte, so the original signatures and canonical reference are preserved (§8.3). Where each package
   came from is recorded and shown.
3. **A mirror never overwrites.** A name and version the mirror already holds with other content is refused and reported.
   Content is immutable per version everywhere (X4).
4. **Paid XOs are not mirrored.** Their archives are licence-gated at the source (X5), so a mirror reports them as refused rather
   than redistribute them.
5. **Federation is discovery metadata.** Peers are listed, not followed: XO does not resolve namespaces through peers or copy
   between them.
6. **Conformance suites live in `@xo/conformance`, one per role.** Registry: black-box over HTTP, the same suite another
   implementation's registry is checked with. Distribution client: offline verification, with corrupted, partial, tampered and
   forged archives refused. Loader: verified open, negotiation, safety failing closed. Benchmark Engine: deterministic scoring,
   suite identity by tasks, reports that carry their re-run details and show any change. The instance runs the three local suites
   once per process and publishes them at `/registry/v1/conformance`. `xo conformance` runs them from the command line, and a
   workspace can check any connected registry.

## Consequences

- Another vendor's registry can be checked against the same suite XO passes, and XO's mirror works with any registry that serves
  the index and archives.
- Not built, as recorded in KNOWN_LIMITATIONS [X20]: scheduled syncs, bundle-level royalties, delta, chunked or streaming fetch,
  and Compiler or Runtime attestation suites.
