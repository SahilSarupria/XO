# ADR 0065: operations: off-site backups, the restore drill, metrics and SLOs (P-5)

- Status: accepted
- Date: 2026-11-30

## Decision

1. **Backups leave the machine through a small port.** An `ObjectStore` has four operations: put, get, list and delete. There
   are two adapters:
   - a folder, for a mounted volume, and the fake in tests and CI;
   - any S3-compatible service.

   The S3 adapter signs with Signature Version 4 using only `node:crypto` and `fetch`. It is checked against AWS's published
   examples and against a test server that verifies every request's signature. It uses path-style addressing, so custom
   endpoints (R2, B2, MinIO) work. No SDK is added. Uploads are single-part, up to 5 GiB; multipart comes when a customer needs it.

2. **Encrypted before they leave.** With `XO_BACKUP_ENCRYPTION_KEY` (32 bytes), a backup is sealed with AES-256-GCM in 1 MiB
   chunks. Each chunk has its own nonce and tag. The chunk index and a final-chunk flag are authenticated, so reordering,
   cutting or appending is detected. In production an `s3://` store without a key stops start-up. A plain folder may be
   unencrypted, because it is the operator's own volume.

3. **A backup is complete only with its sidecar.** The sidecar holds the archive checksum and is uploaded last. Listing,
   retention (keep the newest `XO_BACKUP_KEEP`) and the drill only see complete backups.

4. **The drill proves the newest backup restores.** It runs these steps:
   - download the newest backup;
   - decrypt it;
   - compare it with the sidecar checksum;
   - verify it against the manifest;
   - restore it into a scratch folder;
   - open it as the same instance and compare the files;
   - clean up.

   A newest backup over 48 hours old fails the drill. The instance runs it every `XO_RESTORE_DRILL_INTERVAL_HOURS` (weekly).
   CI runs it on every change and weekly, against a folder store, and also checks that a damaged backup fails. The CLI runs it
   by hand: `xo instance offsite drill`. Restoring onto a new host is `xo instance restore --from-store latest`.

5. **Freshness is a metric, not a log line.** Each backup and drill outcome is written to `<data>/_ops/`. The instance exports
   four gauges from it: last success time and last attempt result, for backups and for drills. So a drill run by hand shows at
   the next scrape. Alerts are on age and failure, not on the absence of a log line.

6. **One request id per request.** It goes in the `X-Request-Id` header and the request's log line. A proxy's id is kept when it
   is short and safe; otherwise it is replaced. Logs were already one JSON object a line.

7. **SLOs as written targets with their measuring query** (`docs/operations/SLO.md`):
   - 99.5 % availability, alerted on multi-window burn rates;
   - p95 under 1 s;
   - an off-site backup at most 26 h old;
   - a successful drill at most 8 days old.

   Every alert has a runbook section. A test checks that every series the alert rules name is one the instance exports.

8. **Recipes, not a choice of host.** The recipes cover Oracle Cloud Always Free, Google Cloud's free e2-micro and any VPS, all
   from the existing vm bundle. Platforms without a free persistent disk are named and left out.

## Consequences

`operate.instance` and `operate.deploy` move to "next: T". What is left needs a real account:

- a real bucket;
- a host followed from a recipe;
- the RTO measured.
