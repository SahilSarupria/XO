# ADR 0096 — The production-readiness audit is final: worst-case decisions on every open question, and no blockchain

- Status: accepted (CEO direction, 13 Dec 2026). The CEO asked the developer to settle every open question in the
  production-readiness audit by assuming the worst case, and decided one thing directly: "no blockchain needed for my project, we
  will not implement any blockchain".
- Builds on: the production-readiness audit (Claude doc "XO production readiness audit") and its master gap register (Claude Sheet
  "XO master gap register"), which hold every item, its gate, its acceptance criterion and its evidence.
- What stays unchanged:
  - **The frozen roadmaps:** P0.9A/B/C → P0.9 Beta → P1.0 → P1.1 → P1.2 → Multi-XO Foundation → P1.5 → P1.7 → P2 → P3, and
    runtime R1 to R6. Neither recorded copy is edited.
  - **The single engine:** Workflow IR on `@xo/workflow-runtime`.
  - **The package format.**

## Decisions

1. **Register items R8, R9, R15 and R16 (audit Q1).** Their titles were never recorded, and no source in any branch, tag or
   project document holds them.
   - **Worst case:** they are pilot-blocking needs that a regulated customer will ask for and the register lacks.
   - **Definitions:**

     | Item | Title                                     | Audit item |
     | ---- | ----------------------------------------- | ---------- |
     | R8   | Incident response and breach notification | O9         |
     | R9   | Data-principal requests                   | S3         |
     | R15  | Support and service levels                | M7         |
     | R16  | Encryption at rest and key management     | S4         |

   - **Effect:** all four are pilot-blocking in `evaluation/register.json` (field `definedBy`), and the four audit items are P0.
2. **The master context's roadmap text (Q2).** It is not in the repository or the project.
   - **Working scope:** the recorded milestone order and the audit.
   - **If the text is found:** it is reconciled against the audit within a week.
3. **Runtime roadmap R1 to R3 (Q3).** Assumed not complete. Audit item RT17 proves them with acceptance tests before public launch.
4. **P0.9 Beta (Q4, Q8, Q9, Q10).** The eleven recovered items are the scope.
   - **Partial and unknown items:** they become acceptance criteria:
     - typed inputs and outputs traced to a source span;
     - actionKnowledgeRefs that resolve (X17);
     - execution-class accuracy of at least 95% (X22).
   - **X22:** it now blocks public launch.
5. **`docs/ROADMAP.md` (Q5).**
   - **The change:** commit `2e44d77d` (29 Nov 2026) added a six-line "Historical" banner and changed nothing else. It is accepted.
   - **The guard:** for later workstreams, the file's hash is
     `c2b0f09cb47edac82fb10a052e065c9095b021a3ddc8203b4fc8e63019211a1e`. `P10_ENTERPRISE_TRUST_DECISIONS.md` keeps
     `5e7c7fbbce46adc9691492c9a9e61a8a1e5ec4bf4ed557fa84e772eeabf06a08`.
6. **Target (Q6).** The pilot gate first, then the public launch gate.
7. **Original checklist items of unknown scope (Q7).** Each is out of scope:

   | Item                   | Covered by instead                               |
   | ---------------------- | ------------------------------------------------ |
   | A desktop IDE          | Experts author in Studio (X1)                    |
   | A plugin system        | Applications (`xo.application/1`) and MCP        |
   | A Rust SDK             | TypeScript and Python (D2)                       |
   | LDAP                   | SAML and SCIM (S8)                               |
   | Fleet management       | One instance per customer, operator tooling (O9) |
   | A WebSocket API        | Streaming (A1)                                   |
   | Further specifications | Registry and marketplace APIs come with X4       |

8. **Uptime (Q11).** Public plans are assumed to promise uptime, so high availability (O2) blocks public launch.
9. **Launch breadth (Q12).**
   - **Connectors (C4):** Google Workspace, Microsoft 365, Zoho Books and CRM, Tally, WhatsApp Business and Razorpay.
   - **Starter XOs (X14):** five for insurance brokers: renewals, claims intake, commission reconciliation, KYC document check,
     premium chasing.
10. **Blockchain (CEO).** XO builds no blockchain.
    - **Out of scope:** SPECIFICATION §5 (on-chain commitments and royalties) and XO_PROTOCOL's on-chain options.
    - **What replaces them:** package identity, integrity and trust stay on signatures and Merkle roots (SPECIFICATION §8;
      audit L6, X12). Any royalties (X5) settle in an ordinary ledger.

## Effect on the audit

| Count              | Value                                     |
| ------------------ | ----------------------------------------- |
| Open items         | 215                                       |
| P0, the pilot gate | 28                                        |
| P1                 | 135, of which 85 also block public launch |
| P2                 | 43                                        |
| P3                 | 9                                         |

Closed by decision: X18, M11, M12. The audit is final; from here, items change only by being built, with their evidence
recorded in the register.
