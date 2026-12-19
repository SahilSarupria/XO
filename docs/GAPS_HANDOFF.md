# Gaps register: handoff (19 December 2026)

This file is for whoever continues the production-readiness gaps register.

- The register is the Sheet "XO master gap register": https://claude.ai/artifact/XUDr3FqGeAUfocDzY9vnj1 (sheet "Register").
- The full progress log is the Project doc `claude/XO_IMPLEMENTATION_PROGRESS.md`.

## Where it stands

Register revision 44, 220 IDs:

- 106 are Closed.
- 64 are "Pushed: needs real-data test". Their code is in this branch; each still needs a run against real data or a real deployment. The Evidence column says what to test.
- 49 are Open.
- G2 is an epic.

The 49 open items:

- **34 code gaps, not started:**
  - C4, C9, C11, C14
  - K2, K5, K11
  - X1, X4, X5, X6, X8, X9, X13, X14, X19, X20, X21, X23
  - G2d, G2g
  - E4, E5, E6, E11
  - O2, O12
  - M6, M8, M9, M10
  - L6, L7, L10
- **15 process items**, which need people or outside parties rather than code: C2, S1, S2, S6, S16, S19, U14, E2, M1 to M5, M13, M14.

RT6 needs one more run. The 10,000-item drain was not run to the end; the 600-item default passes. To run it:

```
cd packages/workflow-runtime && XO_QUEUE_ITEMS=10000 node --import tsx --test test/job-queue.test.ts
```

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
