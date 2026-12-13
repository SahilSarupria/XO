# India's DPDP Act and the GDPR, mapped to XO (S3)

This maps what the law asks of an organization that uses XO to what XO provides. It is an engineering map, not legal advice: counsel
reviews it with the processing agreement (register S2, M1, M5).

## Roles

- **The customer is the data fiduciary** (GDPR: controller): it decides why and how its clients' and staff's data is processed.
- **XO is a data processor** acting on the customer's instructions under a contract (DPDP Act s.8(2); GDPR Art. 28). Model providers
  XO calls are sub-processors, listed in the subprocessor list (M1), and reach data only as residency allows (`docs/RESIDENCY.md`).

## Status of the Indian rules

The DPDP Rules, 2025 were notified on 13–14 November 2025. The operative rules (notice, consent, security safeguards, breach
notification, rights) take effect 18 months later, from 13 May 2027. Under them a fiduciary informs the Data Protection Board and each
affected person of a breach without delay and sends the Board a detailed report within 72 hours of becoming aware of it, and answers
a data principal's request within at most 90 days. Re-check against the gazette text before relying on any date here.

## Duties and features

| Duty                               | DPDP Act / Rules | GDPR                 | What XO provides                                                                                                                     | Evidence                                                               |
| ---------------------------------- | ---------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Notice and purpose                 | s.5, Rule 3      | Art. 13–14           | The customer's notice; XO records each source's origin and what it is used for (provenance on every decision)                        | `docs/STATUS.md`                                                       |
| Consent and its withdrawal         | s.6              | Art. 6–7             | Not decided by XO: the customer's lawful basis. Withdrawal is handled as an erasure request plus the do-not-contact list             | S3 below                                                               |
| Accuracy                           | s.8(3)           | Art. 5(1)(d)         | Correction requests; knowledge changes only through reviewed change sets                                                             | `apps/api/test/data-principal-requests.test.ts`                        |
| Security safeguards                | s.8(5), Rule 6   | Art. 32              | Encryption at rest (S4), masking before hosted models (A2), per-workspace isolation, hash-chained audit, access control with step-up | `docs/security/ENCRYPTION_AT_REST.md`, `docs/security/THREAT_MODEL.md` |
| Breach notification                | s.8(6), Rule 7   | Art. 33–34           | Incident runbook and the support policy (O9, M7); audit trails to scope a breach                                                     | `docs/runbooks/incident.md`                                            |
| Erasure when the purpose is served | s.8(7), Rule 8   | Art. 5(1)(e), 17     | Enforced retention (S12), erasure requests (S3), workspace and organization deletion with a certificate (S9)                         | `docs/operations/RETENTION.md`, `docs/runbooks/deletion.md`            |
| Right to information (access)      | s.11             | Art. 15, 20          | Data request `access`: search everything held, export a copy for the person                                                          | S3 below                                                               |
| Correction and erasure             | s.12             | Art. 16–17           | Data requests `correction` and `erasure`                                                                                             | S3 below                                                               |
| Grievance redressal                | s.13, Rule 14    | Art. 77 (complaints) | Every request has a due date (30 days by default, `XO_DATA_REQUEST_DUE_DAYS`, at most 90), an overdue flag and an audit trail        | S3 below                                                               |
| Nomination                         | s.14             | —                    | The customer records a nominee as the requester; XO checks nothing about it beyond the stated verification                           | —                                                                      |
| Children's data                    | s.9              | Art. 8               | Not a purpose XO supports; customers must not use XO for it without verifiable parental consent                                      | M1 (acceptable use)                                                    |
| Transfer outside India             | s.16             | Ch. V                | Residency modes; data stays on the customer's instance; hosted models only as contracted and masked                                  | `docs/RESIDENCY.md`                                                    |
| Processor contract                 | s.8(2)           | Art. 28              | Processing agreement (S2, M1)                                                                                                        | owner and counsel                                                      |

## Data-principal requests in XO (S3)

```bash
curl -s -H "$H" -X POST $B/workspaces/$WS/data-requests -d '{
  "kind": "access",                       # access | correction | erasure
  "subject": { "names": ["…"], "emails": ["…"], "phones": ["…"], "identifiers": ["…"] },
  "verification": "how the person was identified, and by whom",
  "reference": "your ticket number"
}'
curl -s -H "$H" -X POST $B/workspaces/$WS/data-requests/$ID/search -d '{}'      # where they are: documents, knowledge, chats, runs, ledgers
curl -s -H "$H" -X POST $B/workspaces/$WS/data-requests/$ID/export -d '{}'      # access: the person's copy
curl -s -H "$H" -X POST $B/workspaces/$WS/data-requests/$ID/correct -d '{"corrections":[{"from":"old","to":"new"}]}'
curl -s -H "$H" -X POST $B/workspaces/$WS/data-requests/$ID/erase -d '{"deleteSources":["src_…"]}'
curl -s -H "$H" -X POST $B/workspaces/$WS/data-requests/$ID/close -d '{"outcome":"completed","note":"…"}'
```

What each does, and what it does not:

- **Search** uses the same matcher that keeps protected values from hosted models: misspellings, initials, reordering and any
  separators in numbers. The request stores where the person was found and how often, never the content.
- **Access** builds the copy at the moment it is asked for (the matching lines and records), and does not keep it.
- **Correction** replaces the old value in chats and Ask conversations, proposes superseding knowledge for a reviewer, and lists
  documents to be corrected in the system they came from (XO does not edit a customer's spreadsheet).
- **Erasure** removes the person from chats and conversations, deletes the documents the operator chooses among those that name
  them, proposes retiring every knowledge record that names them, and adds their email addresses to the workspace's do-not-contact
  list (every send to them is refused, before anything else is checked). It lists what is kept on purpose and why: registers of
  many people (to be cleaned in the system they came from), knowledge history (retired, never used again; physically removed only
  with the workspace), and records of what XO did (runs, previews, ledgers), kept as evidence.
- Every step is audited with ids and counts only (`data-request.*`).

## Not done here

- A self-service page for data principals: the customer receives requests through its own channels and records them in XO.
- Physical removal of one person's rows from the append-only knowledge history (only a whole workspace is removed physically).
- Legal review of this map (S2, M5).
