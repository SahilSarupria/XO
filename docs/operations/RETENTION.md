# Retention procedure (S12)

This is the written retention procedure the processing agreement refers to. The instance enforces it; nothing here depends on a
person remembering to delete.

## What is kept, and for how long

| Data                                                                                                                                                 | Kept for                                                                                         | Who can change it                                                                     | Enforced by                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Finished runs: journals, manifests, batch, retry and cancel records, leases, and their lines in a workflow's shared logs (messages, decisions, runs) | 365 days after the run last changed                                                              | Operator default `XO_RETENTION_RUNS_DAYS`; a workspace, up to `XO_RETENTION_MAX_DAYS` | Daily retention sweep                                |
| Runs not finished (waiting on a person or a provider)                                                                                                | Until they finish, then as above                                                                 | Nobody: a run is never removed mid-way                                                | Sweep keeps them and counts them (`keptUnfinished`)  |
| Batch previews and the approvals made on them                                                                                                        | 30 days                                                                                          | `XO_RETENTION_PREVIEWS_DAYS`; a workspace                                             | Daily retention sweep                                |
| Shadow matching and decision runs                                                                                                                    | 365 days after they were written                                                                 | as runs                                                                               | Daily retention sweep                                |
| Chats and Ask conversations                                                                                                                          | 180 days after last use                                                                          | `XO_RETENTION_CONVERSATIONS_DAYS`; a workspace                                        | Daily retention sweep                                |
| Token vaults (placeholders back to real values)                                                                                                      | 30 days, sooner when the workflow is archived                                                    | `XO_TOKEN_VAULT_RETENTION_DAYS`                                                       | Scheduler (UW-14d)                                   |
| Sources (the customer's documents) and their compilations                                                                                            | Until the customer deletes them, or the workspace                                                | The customer                                                                          | Deletion routes; S9 erasure                          |
| Approved knowledge                                                                                                                                   | Until changed or rolled back, or the workspace is deleted                                        | The customer                                                                          | Change sets; S9 erasure                              |
| Workspace audit logs                                                                                                                                 | The declared audit retention (`XO_API_AUDIT_RETENTION_DAYS`); never removed by the sweep         | Operator                                                                              | Recorded operator purge (`docs/audit-operations.md`) |
| Everything of a workspace or organization                                                                                                            | Until it is deleted; an organization 14 days after its owner asks (`XO_ORG_DELETION_GRACE_DAYS`) | The owner                                                                             | S9 erasure, with a signed certificate                |

No workspace keeps runs, previews or conversations longer than `XO_RETENTION_MAX_DAYS` (default 3650). Invalid values stop the
instance at start-up.

## How a workspace sets its own limits

```bash
curl -s -H "$H" -X PUT $B/workspaces/$WS/settings -d '{"retention":{"runs":90,"conversations":30}}'
curl -s -H "$H" $B/workspaces/$WS/retention        # instance defaults, this workspace's choices, the limits in effect, the last sweep
curl -s -H "$H" -X PUT $B/workspaces/$WS/settings -d '{"retention":{"runs":null}}'   # back to the instance default
```

## The sweep

- The scheduler sweeps each workspace at most once a day. It removes what is past its limit and writes one `retention.swept` entry to
  the workspace audit log with counts by category (never ids of people, never content).
- An admin can see what would go now, and remove it now:

```bash
curl -s -H "$H" -X POST $B/workspaces/$WS/retention/sweep -d '{"dryRun":true}'
curl -s -H "$H" -X POST $B/workspaces/$WS/retention/sweep -d '{}'      # needs a recent sign-in
```

## What removal means

Files are unlinked. Bytes the storage medium keeps, and copies in backups and snapshots, follow the backup retention and the
volume's encryption (S4): keep hosted data on an encrypted volume and expire backups on the same schedule. A request to delete
everything now uses S9 (`docs/runbooks/deletion.md`), not the sweep.

## Evidence

`apps/api/test/retention.test.ts` ages data past each limit and checks that finished runs, previews and conversations go, that
unfinished and recent runs, sources and audit stay, that a run's lines leave the shared logs, and that the sweep is audited.
