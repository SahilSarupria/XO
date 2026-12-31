# ADR 0110: High availability as an active instance and standbys (O2)

Date: 2026-12-31. Status: accepted (engineering). Follows ADR 0045 (the runtime envelope: one instance per data folder), ADR 0097
(interrupted runs are picked up) and ADR 0096 decision 8 (high availability blocks public launch).

## Context

O2 asks that two instances fail over with no lost or doubled work, within the stated recovery time. XO's state is files in one data
folder. Run journals are fenced by run leases. Workflow state and the audit logs (hash chains) assume one writer: the audit store
says plainly that its cross-process lock does not hold on NFS. Two instances writing the same folder at once would break those
guarantees on any storage. Moving every file to a database would allow several active instances, but it is a far larger change, and
it would not by itself remove the single-writer assumptions in the chain and the journals.

## Decisions

1. **One active, any number of standbys, one shared data folder.** Only the active opens the data folder and serves. A standby
   listens on its port and answers `/health` with 200, `/readyz` with 503 (check `failover`) and every other path with 503 and a
   Retry-After, so a load balancer sends it nothing. Every single-writer guarantee stays as it is.
2. **The active is decided by a lease in PostgreSQL.** `PostgresLeaseStore` takes, extends or refuses the lease
   `xo-active:<group>` in one statement (`INSERT … ON CONFLICT … DO UPDATE … WHERE holder = us OR expired … RETURNING`). The row
   lock makes the race safe. Expiry runs on `clock_timestamp()`, so machines' clocks do not decide which instance is active, and a
   change of holder increases the fence. The coordination database is `XO_COORDINATION_DATABASE_URL`, or the knowledge database.
3. **Self-fencing.** The active renews every third of the lease. If no renewal has succeeded within the lease less a third, measured
   on its own monotonic clock from the start of the last renewal that succeeded, it exits at once (code 75) and the service manager
   starts it again as a standby. That happens before the database considers the lease lapsed. A lease found in another holder's
   hands also stops it.
4. **Taking over.** The new active replaces the old active's instance lock (`LockOptions.supersede`, only for a lock held for
   `instance`, never for a backup, restore or erasure). It runs its scheduler without a lease of its own, since only one instance
   runs. Its first tick runs immediately. Its run recovery treats every other in-process API owner's run lease as stopped and
   releases it at once (`stoppedOwner`), rather than waiting for it to lapse. Recovery then follows ADR 0097: a keyed write is sent
   again with the same key, and an uncheckable call goes to a person. That is how nothing is lost or doubled.
5. **The stated recovery time.** A standby is active within the lease plus a third of it. That is 20 seconds with the default
   15-second lease, and `GET /instance/availability` reports it as `takeoverWithinSeconds`. Serving begins once the start-up ends.
   The two-process test measured about 5 seconds to active and ready with a 5-second lease.
6. **One group per folder.** The first active writes the group into `failover.json`. An instance of another group is refused, which
   catches a mis-pointed `XO_DATA_DIR`.
7. **Settings are checked together.** `XO_FAILOVER=on` needs `XO_FAILOVER_GROUP`, `XO_DATA_DIR`, a coordination database and the
   scheduler on. Start-up refuses anything less, listing every problem at once.

## Consequences

- An operator can run a standby with nothing more than shared storage (NFS 4.1, EFS, Filestore), PostgreSQL and a load balancer
  health check. docs/operations/HIGH_AVAILABILITY.md is the runbook; SLO.md states the recovery objectives.
- Throughput does not scale with instances: only the active serves. Several active instances need the single-writer files in a
  database first, and that is a later decision.
- A process frozen for longer than a third of the lease can write briefly after a standby took over. Run journals refuse those
  writes (fencing tokens); other files do not. The runbook says to keep the lease well above any expected pause.
- Tests: `apps/api/test/o2-failover.test.ts` covers the lease (hand-over, self-fencing before a standby is active), the PostgreSQL
  store (one statement, ten racers, one winner, database clock), a run killed mid-step and picked up with one effect at the
  destination (two real processes, SIGKILL), and two real API processes (standby 503, kill, take-over within the stated time,
  acknowledged data present, the killed one back as standby, clean hand-over). `packages/instance` tests cover the lock and settings.
- The register row stays "Pushed: needs real-data test" until a drill on real machines with shared storage records its time.
