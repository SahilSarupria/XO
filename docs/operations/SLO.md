# Service levels and how they are measured (P-5)

These are the service levels one hosted XO instance aims for, how each is measured from what the instance exports at
`GET /metrics`, and what to do when an alert fires. The alert rules are `deploy/monitoring/alerts.yml`. A test
(`apps/api/test/operations.test.ts`) checks that every `xo_*` series the rules use is one the instance really exports.

They are targets, not promises to customers: no contract refers to them until wave T measures them on a real host.

## Measuring

Scrape `GET /metrics` with `Authorization: Bearer $XO_METRICS_TOKEN` (unset: the endpoint is off). Job name `xo`, interval
30 s. Requests are counted by route template and status class, never by raw path, identity or workspace.

| Series                                                                                          | What it is                                                            |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `xo_http_requests_total{method,route,status}`                                                   | Requests answered, by route template and status class (`2xx` … `5xx`) |
| `xo_http_request_duration_seconds_bucket{method,route,le}`                                      | Time to answer                                                        |
| `xo_backup_last_success_timestamp_seconds`                                                      | When the last off-site backup succeeded (present once one has)        |
| `xo_backup_last_attempt_ok`                                                                     | 1 if the last off-site backup attempt succeeded, 0 if it failed       |
| `xo_restore_drill_last_success_timestamp_seconds`                                               | When the last restore drill succeeded                                 |
| `xo_restore_drill_last_attempt_ok`                                                              | 1 if the last drill restored the newest backup, 0 if not              |
| `xo_uptime_seconds`, `process_resident_memory_bytes`, `nodejs_heap_used_bytes`, `xo_build_info` | The process                                                           |

Logs are one JSON object a line on standard output (`timestamp`, `level`, `logger`, `message`, fields). Each request is
logged once with `method`, `route` (the template), `status`, `ms` and `requestId`. The same id is returned in the
`X-Request-Id` response header, and an incoming `X-Request-Id` of up to 64 safe characters is kept, so a proxy's id follows the
request. Probes (`/health`, `/readyz`, `/metrics`) are counted, not logged.

## The objectives

### Availability

**99.5 % of API requests over 30 days are answered without a server error** (anything but `5xx`). Probes, Studio's static
files and unmatched paths are left out. The error budget is 0.5 % of requests, about 3.6 hours of total outage a month.

```promql
1 - sum(rate(xo_http_requests_total{status="5xx",route!~"unmatched|studio"}[30d]))
  / sum(rate(xo_http_requests_total{route!~"unmatched|studio"}[30d]))
```

Alerts: `XoErrorBudgetFastBurn` (pages: at this rate the month's budget is gone in about two days) and
`XoErrorBudgetSlowBurn` (a ticket). Both need a long and a short window to agree, so a single burst does not page.

What to do:

- Read the error lines in the log for the failing route.
- Check `/readyz` (the data folder, the audit store, the knowledge store).
- Check the last deploy. Roll back if the errors began with it.

### Latency

**95 % of API answers within 1 second**, measured over 10 minutes. Model calls and document reading run in the background;
they are not in this number. `XoSlowAnswers` opens a ticket after 15 minutes over the line.

```promql
histogram_quantile(0.95, sum by (le) (rate(xo_http_request_duration_seconds_bucket{route!~"unmatched|studio|/health|/readyz|/metrics"}[10m])))
```

### Instance down

`XoInstanceDown` pages when the scrape itself fails for 5 minutes. Check the host, the container (`docker compose ps`,
`docker compose logs xo`) and the disk.

With a standby (`XO_FAILOVER=on`, docs/operations/HIGH_AVAILABILITY.md), a lost active is replaced without anyone acting: scrape the
active and the standby both, and page only when neither answers `/readyz` with 200.

### Backups

**An off-site backup at most 26 hours old, always.** It is measured by `time() - xo_backup_last_success_timestamp_seconds`.

The instance takes a live backup every `XO_BACKUP_INTERVAL_HOURS` (default 24) to `XO_BACKUP_STORE` and keeps the newest
`XO_BACKUP_KEEP` (default 14). An `s3://` store must be encrypted in production (`XO_BACKUP_ENCRYPTION_KEY`).

Alerts: `XoBackupStale` pages; `XoBackupFailing` opens a ticket.

What to do:

- Run `xo instance offsite push` by hand on the host. It prints the store's own error code.
- Check the store's credentials and space.

### Restore drill

**The newest backup is proven to restore at least once a week.** The drill runs every `XO_RESTORE_DRILL_INTERVAL_HOURS`
(default 168; `0` turns it off). Each time it:

- downloads the newest complete backup;
- decrypts it;
- checks it against the checksum recorded at upload;
- verifies every file against the manifest;
- restores it into a scratch folder, opens it as an instance and compares the files with the manifest;
- deletes the scratch folder.

A drill of a backup older than 48 hours fails, because that would prove the wrong thing. CI runs the same drill on every change
against a folder store (`.github/workflows/operations.yml`, job `restore-drill`, also weekly).

Alerts: `XoRestoreDrillFailed` pages; `XoRestoreDrillStale` opens a ticket.

What to do: `xo instance offsite drill` prints the reason, for example:

- a checksum that differs;
- a file that fails verification;
- a key that does not decrypt;
- the backup's age.

A failed drill means the newest backup cannot be trusted. Take a new backup, then run the drill again.

### Resources

`XoMemoryHigh` opens a ticket above 1.5 GB resident for 15 minutes. On a 1 GB free-tier machine, lower the threshold to
about 700 MB and add swap (the recipes say how).

## Recovery objectives

- **RPO** (data you can lose): up to one backup interval, 24 hours by default.
- **RTO** (time to come back): the time to start a new host from a recipe (`deploy/recipes/`) plus
  `xo instance restore --from-store latest`. Wave T measures it on a real host. Until then it is not claimed.
- **With a standby (O2)**, for the loss of the active instance (its process, its machine, or its network): no acknowledged work is
  lost (it is on the shared storage; RPO 0, as durable as that storage), and the standby is the active within the failover lease plus
  a third of it (20 seconds with the default 15-second lease), then serves once it has started. In the failover test (two real
  processes, a real PostgreSQL, a 5-second lease) the standby was active and ready about 5 seconds after the active was killed. Runs
  the old active was driving are picked up at once; a write whose destination honours its idempotency key is sent again with the
  same key, and anything that cannot be checked goes to a person (ADR 0097). Loss of the shared storage or of the coordination
  database is not covered by the standby: that is the restore above, and the database's own replication.
