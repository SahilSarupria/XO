# Audit integrity

XO keeps two kinds of audit log, and both are tamper-evident.

| Log                       | Where                      | Chain                           | Anchor                                           |
| ------------------------- | -------------------------- | ------------------------------- | ------------------------------------------------ |
| Workspace audit           | `workspaces/<id>/audit`    | hash chain per workspace        | `XO_AUDIT_ANCHOR_DIR`, scope `workspace:<id>`    |
| Platform audit (instance) | `XO_AUDIT_DIR/audit.jsonl` | hash chain over every line (S7) | `XO_AUDIT_ANCHOR_DIR`, scope `platform:instance` |

## How the platform chain works

Every line carries `chain: { prev, hash }`. `hash` is SHA-256 (or HMAC-SHA-256 when `XO_AUDIT_INTEGRITY_KEY` is set) over
`prev`, a newline, and the line's event exactly as written without the `chain` field. The first line links to 64 zeros.

- **A one-byte edit** changes the event bytes, so that line's hash no longer matches: the verifier names the line and seq.
- **A removed, inserted or reordered line** breaks the `prev` link of the line after it.
- **A whole rewrite** (every hash recomputed) is caught two ways: without the integrity key it cannot be recomputed at all,
  and the anchors written outside the data directory after every append no longer match.
- **Retention purges** rewrite the file on purpose. Kept lines keep their links; the `audit.purged` marker links to the last
  kept line and records in `chain.from` where the kept chain resumes, so a purged log still verifies end to end.
- Lines written before S7 have no link. They are read as before and reported as `unchained`; once the chain begins, a line
  without a link is a failure.

The `chain` field is storage only. `GET /audit/events` returns events without it.

## Checking it

`GET /audit/verify` (needs the `audit.read` permission, like reading the log):

```json
{ "ok": true, "records": 1234, "unchained": 0, "head": { "seq": 1234, "hash": "…" }, "anchored": true }
```

On a failure `ok` is `false` and `problem` gives `line`, `seq` and a plain reason (edited; removed, added or moved; anchor does
not match). Treat any failure as a security incident (see `docs/runbooks/incident.md`).

## Operator settings

- `XO_AUDIT_ANCHOR_DIR`: on storage this host cannot rewrite (a separate volume or a write-once bucket mount). Required in
  production.
- `XO_AUDIT_INTEGRITY_KEY`: base64, at least 32 bytes, from the secret manager. Recommended in production. The verifier
  checks every line with the current key, so changing it makes the existing lines fail: export and archive the log
  (with its verification result) before a change, and do not change it otherwise.
