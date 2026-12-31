# High availability: an active instance and a standby (O2)

XO keeps everything in its data folder: run journals, workflow state and the hash-chained audit logs. Each of those has one writer
at a time by design. High availability is therefore **one active instance and one or more standbys**. They point at the same data
folder (on shared storage) and the same coordination database. Only the active serves. When it is lost, a standby takes over within
a stated time and continues the work the old active left. ADR 0110 records why it works this way.

## What you need

- **Shared storage for `XO_DATA_DIR`**, mounted on every machine of the group. It must give POSIX file semantics: exclusive create
  (`O_EXCL`), atomic rename, and `fsync` that reaches stable storage. NFS 4.1 and later (Amazon EFS, Google Filestore, Azure Files
  NFS) qualifies. SMB and object-storage mounts (s3fs and the like) do not.
- **A PostgreSQL database for coordination**: `XO_COORDINATION_DATABASE_URL`, or the knowledge database when
  `XO_KNOWLEDGE_STORE=postgres`. XO creates one small table (`xo_coordination_leases`). Expiry runs on the database's clock, so the
  machines' clocks do not decide which instance is active.
- **Clocks kept by NTP on every machine.** Run leases on the shared storage use each machine's clock. Keep skew under a few seconds.
- **A load balancer** that sends traffic only to an instance whose `/readyz` answers 200. The standby answers 503 (check `failover`),
  and its `/health` answers 200.
- **A service manager that restarts XO when it exits** (systemd `Restart=always`, a container `restart: unless-stopped`, Kubernetes).
  An active that can no longer prove it is the active exits with code 75. It is started again and stands by.

## Settings

| Setting                        | Value                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `XO_FAILOVER`                  | `on` on every instance of the group                                                                   |
| `XO_FAILOVER_GROUP`            | the same name on every instance, for example `prod-eu`                                                |
| `XO_FAILOVER_LEASE_SECONDS`    | 5 to 120, default 15: how long the active's lease lasts without a renewal                             |
| `XO_COORDINATION_DATABASE_URL` | a secret (`xo secrets set XO_COORDINATION_DATABASE_URL`); optional with `XO_KNOWLEDGE_STORE=postgres` |
| `XO_INSTANCE_NAME`             | how the instance appears in logs and `GET /instance/availability` (default: the host name)            |

`XO_DATA_DIR` must be set and `XO_SCHEDULER` must stay on. The first active writes the group name into the data folder
(`failover.json`). An instance of another group pointed at the folder by mistake refuses to start.

## What happens

1. **Start.** Each instance listens on its port as a standby and tries to take the group's lease every third of its time. The first
   to take it is the active. It replaces the instance lock in the data folder: holding the lease proves the previous active
   stopped. A backup, restore or erasure in progress is never replaced. The active then starts as a single instance would.
2. **Normal running.** The active renews the lease every third of its time. A standby logs which instance is active and keeps trying.
3. **The active is lost** (crash, machine lost, network cut). Its lease lapses in at most `XO_FAILOVER_LEASE_SECONDS`. A standby
   takes it at its next try, within a third of the lease. It starts, and on its first tick it picks up the runs the old active was
   driving. It releases the old active's run leases at once, so it does not wait the 60 seconds they would take to lapse. A step
   that was in flight is handled as ADR 0097 says: a read runs again; a write whose destination honours its idempotency key is sent
   again with the same key; a call that may have taken effect and cannot be checked goes to a person, with the reason.
4. **The active cannot renew** (its way to the database is cut, or it is paused). Renewals are retried every second. If none has
   succeeded within the lease less a third of it, the instance exits at once (code 75), before the lease lapses. So no standby can
   be active while it may still write.
5. **A clean stop** (SIGTERM). The active stops serving, then gives the lease up, and a standby takes over at its next try.

**Recovery time.** The standby is active within the lease plus a third of it (`takeoverWithinSeconds` in
`GET /instance/availability`; 20 seconds by default), then serves once it has started. **Recovery point:** nothing acknowledged is
lost, since it is on the shared storage.

## Checking it

- `GET /instance/availability` (an instance operator): `mode`, `role`, `group`, `instance`, `since`, `fence` (grows with every
  change of active), `leaseSeconds`, `takeoverWithinSeconds`, `renewedAt`.
- The log line `failover: this instance is now the active one` (with the fence) on the new active, and
  `failover: standing by` (with the active's name) on a standby.
- **A failover drill:** stop the active's machine, or `kill -9` its process. Watch the standby's `/readyz` turn 200 within the
  stated time, and check that a run left mid-way finishes. `apps/api/test/o2-failover.test.ts` does exactly this with two real
  processes and a real PostgreSQL (`XO_TEST_POSTGRES_URL`).

## Not covered

- **Loss of the shared storage or of the coordination database.** The standby needs both. Restore the data folder from the off-site
  backup (docs/operations/SLO.md), and use the database's own replication.
- **Two active instances at once.** They are not possible while the coordination database and the clocks behave. A process paused
  for longer than a third of the lease (a frozen virtual machine) can still write briefly after a standby took over. The run journals
  refuse such writes (fencing tokens); other files do not. Keep the lease well above any pause you expect.
- **A generated run that a client was driving** through the API when the active was lost. The client resumes it once its run lease
  lapses (60 seconds). Constructed workflows are picked up by the new active at once.
- **Serving from both instances.** Only the active serves. Spreading load over several active instances needs the data folder's
  single-writer files to move to a database first.
