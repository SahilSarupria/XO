# Runbook: deletion

**Use when** data must be removed: a person's connection, audit history past its retention, a conversation, or a whole instance. Deletion is permanent; take the evidence you are obliged to keep first.

## Before deleting anything

- Check no incident is open that may need the data ([Incident](incident.md)).
- Export what must be kept: the workspace audit log (`GET …/audit/export`) and the audit bundles of runs you must be able to prove (`GET …/runs/{runId}/audit-bundle`).

## A connection (account access)

`POST $B/workspaces/$WS/credentials/$CRED/revoke` destroys the stored secrets ([Credential revocation](credential-revocation.md)). Remove any binding that names it.

## A conversation

`DELETE $B/workspaces/$WS/intelligence/conversations/$CONVERSATION` (its owner).

## Audit history past retention

Nothing is deleted on its own. With `XO_API_AUDIT_RETENTION_DAYS` set, a principal with the instance `audit.purge` grant can purge a workspace's history older than that:

```bash
curl -s -H "$H" -X POST $B/audit/workspaces/$WS/purge -d '{"dryRun":true}'   # what would go
curl -s -H "$H" -X POST $B/audit/workspaces/$WS/purge -d '{}'
```

The purge leaves an `audit.purged` entry stating exactly what went; surviving entries are never rewritten (`docs/audit-operations.md`).

## A workspace (S9)

```bash
curl -s -H "$H" -X DELETE $B/workspaces/$WS -d '{"confirm":"<the workspace name or id>"}'
```

Its owner, or an owner of its organization, with a recent sign-in. It erases at once: the workspace directory (sources, runs, journals, credentials, its audit log), its knowledge rows in SQLite or PostgreSQL (then compacted: SQLite runs with `secure_delete` and a WAL checkpoint, PostgreSQL is vacuumed), every instance-level reference (invitation pointers, pairing codes, pending consents, schedule slots, "last opened" times) and its record. A residue check then confirms the record, the directory and the rows are gone and that no file in the data directory names it. The answer is a **certificate of deletion** signed with the instance key: ids, counts, every check and its result. Keep it; verify it any time with `POST $B/deletion-certificates/verify`.

## An organization

`POST $B/organizations/$ORG/deletion -d '{"confirmName":"<name>"}'` starts the grace period (`XO_ORG_DELETION_GRACE_DAYS`, default 14) and returns the `certificateId` the purge will use. After the grace period the instance erases every workspace as above, removes the organization's directory (record, audit log, invites, database), and stores the signed certificate (`GET $B/deletion-certificates/$ID`). Operators list every certificate with `GET $B/instance/deletion-certificates`.

What a certificate says is kept on purpose: the instance's own audit log and the certificates (identifiers, counts and times only), and, until the organization itself goes, the organization's audit log.

## A whole instance

```bash
xo instance backup --data /var/lib/xo --out final.tar.gz     # only if you must keep a copy
xo instance delete --data /var/lib/xo --confirm xoi_… --receipt deletion-receipt.json
```

It removes the data directory (workspaces, sources, runs, audit, access keys, sessions, connector tokens, encrypted secrets), the secrets key, the owner access key and the audit anchors; it refuses while the instance runs, checks every path is gone, and writes a receipt.

## Limits

- Removing files does not erase bytes the storage medium may keep, nor copies in backups and snapshots. Where that matters, keep the data on an encrypted volume and destroy the volume or its key too; delete the backups under the same request.
- Run journals and batch previews hold message contents and recipients: they go with the workspace or instance, not separately.
