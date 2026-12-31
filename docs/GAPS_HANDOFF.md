# Gaps register: handoff (31 December 2026)

This file is for whoever continues the production-readiness gaps register.

- The register is the Sheet "XO master gap register": https://claude.ai/artifact/XUDr3FqGeAUfocDzY9vnj1 (sheet "Register").
- The full progress log is the Project doc `claude/XO_IMPLEMENTATION_PROGRESS.md`.

## Where it stands

Register revision 78, 220 IDs:

- 109 are Closed.
- 95 are "Pushed: needs real-data test". Their code is in this branch; each still needs a run against real data or a real deployment. The Evidence column says what to test.
- 15 are Open, all process items: they need people or outside parties rather than code. They are C2, S1, S2, S6, S16, S19, U14, E2, M1 to M5, M13 and M14.
- G2 is an epic.

Every code gap in the register is built. The last ones, done on 31 December, were L6, X13, E5, E6, M9, M8 and O2.

What remains:

- **Studio screens for API operations people use** (the list below). Done so far: withdrawing a request for changes on a standing approval (V12), the C10 OpenAPI import screen (Capabilities → Integrations), and who has each waiting approval and when it is due (V9, in Approvals).
- The Studio production audit.

To use high availability (O2), read docs/operations/HIGH_AVAILABILITY.md. The failover tests need PostgreSQL: set `XO_TEST_POSTGRES_URL` (CI sets it).

RT6's 10,000-item drain passed on one host on 31 December: two worker processes, no item done twice, the batch added up once; one worker took 267 s and two took 153 s (speedup 1.75). What is left is a run with the workers on separate machines over shared storage.

## Rules

- One engine: Workflow IR on `@xo/workflow-runtime`. Do not add a second execution engine or a parallel registry.
- "The model proposes; XO validates."
- Domain agnostic: no pack words in `packages/*/src` or `apps/api/src`; the `domain-terms` test enforces this.
- No blockchain.
- Do not edit the frozen roadmaps: `P10_ENTERPRISE_TRUST_DECISIONS.md`, the master and runtime roadmap texts, and `docs/ROADMAP.md` (hash-guarded).
- Work one register ID per commit, with the message prefixed by the ID. Run `git pull --rebase` before pushing, and never force-push.

## Build and test

- Setup: `npm ci`, then `npx tsc -b tsconfig.json`. Node 22.
- The API resolves `@xo/*` from dist, so after editing a package run `npx tsc -b packages/<pkg>/tsconfig.json`.
- Package tests: `node --import tsx --test test/*.test.ts`.
- API tests: `cd apps/api && node --import tsx --test test/<name>.test.ts`.
  - TestServer: `.request(method, path, body, headers?)`.
  - Stop it with `.stop()`.
- Studio: `cd apps/studio && npx vitest run && npx tsc --noEmit -p .`.

## Guards that must stay green

- `apps/api/test/openapi-sync.test.ts`: every route needs an entry in `apps/api/src/openapi.ts`.
- `apps/api/test/authorization-audit.test.ts`: a mutating route a viewer may use goes in `OPEN_TO_ANY_MEMBER`.
- `apps/api/test/domain-terms.test.ts`.
- `packages/evaluation/test/limitations-owned.test.ts`: every KNOWN_LIMITATIONS bullet starts `- [ID]`.
- `npm run --silent eval -- --check --baseline evaluation/report.json`.
- After route changes, regenerate the SDKs from `apps/api`: `node --import tsx scripts/generate-sdks.ts`.

## Studio (20 December 2026)

Studio uses 401 of the API's 618 operations. Another 162 are not meant for Studio:

- 86 machine and operator routes
- 53 developer authoring routes
- 23 older routes that newer ones replaced

That leaves 55 operations a person should be able to use, about 20 features, that have no screen yet:

- Sign-in: password sign-in, set and change password, self-serve email sign-up.
- Workflow runs:
  - who approves a workflow's runs, and handing an approval to one person
  - a run's explanation and its step journal
  - overriding an XO's decision on a row, and the XO quality page
- Workflow changes:
  - upgrading a workflow to a new XO version, with the install preview
  - trying a rule on past work before stating it
  - a design's dry run
- Data and privacy: data-subject requests (record, search, export, correct, erase, close).
- Organisation admin:
  - the people directory
  - SCIM tokens
  - support access grants
  - billing details
  - organisation restore
  - sandbox workspaces
- Audit: the auditor bundle, the secret-read log, and audit-bundle verify.
- Usage: monthly model usage.
- Desks: creating a desk (ledger), its intake, and dashboard versions.
- C10: OpenAPI import. Done (31 December).
- Approvals: the "my tasks" list, and withdrawing a change request on a standing approval. Both are done (V9 and V12, 31 December).

Problems seen in the screenshots of every screen (gallery: https://claude.ai/artifact/6j1WBd6FV7vHC1wV1ByJQo):

- Fixed in d21f02d7: "Use this workflow" failed with a raw server error.
- Home's Workflows card says "No workflows yet" while Workflows lists two.
- Home's suggested questions dead-end when no model is set, though the answer is known without one.
- Approvals still says "XO does not email or push these to you yet" (InboxExtras.tsx); notices are emailed since U9.
- The suggested-workflow panel says "Every rule is approved" and "1 of 1 rule still needs approval" together.
- An installed XO's page opens under Sources → Connections, and the sidebar lights Sources, not XOs.
- On Activity, two sidebar items are lit at once. 'activity' and 'run' are in both the Workflows and Audit log entries in WorkspaceView.tsx.
- Builder → Platform is about 35,000 px tall.
- At phone width the Ask bar runs past the right edge and Send is cut off.
