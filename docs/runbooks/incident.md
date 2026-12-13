# Runbook: incident

**Use when** something went wrong and people may be affected: wrong recipients, wrong attachments, duplicates, a run doing something nobody approved. Start here; it points to the others.

## 1. Contain (minutes)

1. **Stop the harm.** Engage the narrowest stop that is enough ([Emergency stop](emergency-stop.md)). When unsure, stop the connector that sends.
2. **Record the time and who decided.** The stop's `reason` is the first entry of the incident record.

## 2. Preserve evidence (before changing anything else)

For each affected run:

```bash
curl -s -H "$H" $B/workspaces/$WS/generated-workflows/$DEF/runs/$RUN/audit-bundle > bundle-$RUN.json   # audit role
curl -s -H "$H" -X POST $B/workspaces/$WS/audit-bundles/verify --data-binary @bundle-$RUN.json         # ok: true
curl -s -H "$H" $B/workspaces/$WS/generated-workflows/$DEF/runs/$RUN/manifest                          # what it was bound to
curl -s -H "$H" "$B/workspaces/$WS/audit/export" > audit-$WS.json                                        # the workspace audit log
```

The bundle is signed with the instance's approval key and holds each journal with its hash chain; anyone with the public key can check it offline. It contains message contents and recipients: store it as you store the data itself.

## 3. Establish what happened

- **What was approved:** a batch run's manifest names its `batch.approvalId` and `previewId`; `GET …/previews/{previewId}` shows exactly what the reviewer approved, item by item. Before each send XO compared the call to it; a mismatch was refused and audited as `generated-workflow.effect.denied`.
- **What was sent:** the run view's `effects` (one row per external call, in the vocabulary of `docs/EFFECTS.md`); `GET …/runs/{runId}/explain` says why each step did what it did.
- **What is uncertain:** `GET $B/workspaces/$WS/control/inbox` → `attention` lists every call whose outcome is unknown. Settle each with [Unknown side effect](unknown-side-effect.md).
- **Whether the record is faithful:** `GET …/runs/{runId}/replay` rebuilds the run from its journal under the pinned definition and packs; `reproducible: false` says what changed since.

## 4. Correct

- Corrections to recipients or content go through the normal path: a new preview, approved by a reviewer who did not prepare it. Never edit a journal, a manifest or a preview file.
- If an account may be compromised, follow [Credential revocation](credential-revocation.md).

## 5. Resume and close

1. Release the stop ([Emergency stop](emergency-stop.md), step 5).
2. Write the incident note: timeline (stop reason and times from the audit log), affected runs and items, evidence files with their bundle verification results, decisions recorded during reconciliation, the fix.

## Never

- Never re-send to check whether a send happened.
- Never delete audit history or run journals during an incident (retention purges wait until the incident is closed).

## Telling customers (O9)

Post on the status page as soon as customers could notice, and update it at every change of state:

```bash
curl -s -H "$H" -X POST $B/instance/incidents -d '{"title":"Slow document reading","impact":"major","message":"We are looking into it."}'
curl -s -H "$H" -X PATCH $B/instance/incidents/$INC -d '{"status":"identified","message":"A provider is slow; reads are queued, nothing is lost."}'
curl -s -H "$H" -X PATCH $B/instance/incidents/$INC -d '{"status":"resolved","message":"Back to normal at 14:20 IST."}'
```

`GET /status` is public (HTML for a browser, JSON otherwise) and carries no customer data.

## A personal data breach

If personal data may have been exposed, altered or lost:

1. Contain it (emergency stop, credential revocation, revoke the organization's key if its data must be locked: S4).
2. Tell the affected customer's owner at once: they are the data fiduciary. Under the DPDP Rules, 2025 (in force from 13 May 2027)
   the fiduciary informs the Data Protection Board and each affected person without delay, and sends the Board a detailed report
   within 72 hours of becoming aware; under the GDPR, within 72 hours to the authority. Give them what they need for it: what, when,
   whose, how many, what was done (the audit logs, with ids and counts only, are the source).
3. Record the incident, the timeline and every notice sent; keep the evidence (audit bundles) before any retention sweep.
4. Counsel decides what XO itself must notify (S2). See `docs/security/DPDP_GDPR_MAP.md`.

## Letting XO support in (O9)

Support never reaches a customer's data by default: instance operators see ids and counts only. When a customer needs hands-on
help, its owner lets a named support engineer (listed in `XO_SUPPORT_IDENTITIES`) in, for a ticket and a stated time (1 to 72 hours),
read-only by default:

```bash
curl -s -H "$H" -X POST $B/organizations/$ORG/support-access -d '{"supportIdentityId":"xo-support-1","hours":4,"reason":"failing sends","ticket":"sup_…"}'
curl -s -H "$H" -X DELETE $B/organizations/$ORG/support-access/$GRANT      # end it sooner
```

Access ends at the stated time whether or not the scheduler has tidied the records; both events are in the organization's audit log,
and everything the engineer does is in the workspace audit log under their own identity.
