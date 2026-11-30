# Deploy recipes (P-5)

Three ways to run one XO instance on a host that costs nothing or very little. None is chosen; each is a starting point you
check against the provider's current terms on the day you use it (free tiers change, and some reclaim idle machines).

| Recipe                                            | What you get                                                                        | Cost as of November 2026 | Persistent disk                    | Watch out for                                               |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------ | ---------------------------------- | ----------------------------------------------------------- |
| [Oracle Cloud Always Free](oracle-always-free.md) | An Ampere A1 VM (up to 4 OCPU / 24 GB, capacity permitting) or an E2.1.Micro (1 GB) | Free, no end date        | Boot volume, up to 200 GB in total | Signup friction; idle Always Free machines can be reclaimed |
| [Google Cloud e2-micro](gcp-e2-micro.md)          | One e2-micro (2 shared vCPU, 1 GB) in us-west1, us-central1 or us-east1             | Free, no end date        | 30 GB standard disk                | 1 GB RAM is tight: add swap; 1 GB of egress a month         |
| [Any small VPS](any-vps.md)                       | Whatever you rent (2 GB RAM recommended)                                            | Paid                     | The VPS disk                       | —                                                           |

Platforms without a free persistent disk (Fly.io has no free allowance for new accounts; Render's free web services have an
ephemeral filesystem) are left out: XO keeps its state in one data folder and needs a disk that survives a restart.

All three use the same bundle: `xo deploy render --config instance.yaml --target vm` (see `deploy/cloud/README.md`). It
writes a cloud-init file that installs Docker, starts the instance and Caddy for HTTPS, and takes a daily local backup.

## Off-site backups and the drill (every recipe)

A backup on the same machine does not survive losing the machine. Add to `settings:` in `instance.yaml`:

```yaml
settings:
  XO_BACKUP_STORE: s3://your-bucket/xo # any S3-compatible store: AWS S3, Cloudflare R2, Backblaze B2, MinIO
  XO_BACKUP_S3_ENDPOINT: https://<account>.r2.cloudflarestorage.com # omit for AWS
  XO_BACKUP_S3_REGION: auto # AWS: the bucket's region
secrets:
  - name: XO_BACKUP_S3_ACCESS_KEY_ID
  - name: XO_BACKUP_S3_SECRET_ACCESS_KEY
  - name: XO_BACKUP_ENCRYPTION_KEY # openssl rand -base64 32; keep a copy OFF this machine and out of the bucket
  - name: XO_METRICS_TOKEN
```

Several S3-compatible stores have a free allowance (for example Cloudflare R2 and Backblaze B2 offer some storage at no
charge); check the current terms.

Then on the host: `docker compose exec -T xo xo instance offsite push` once by hand, and `xo instance offsite drill` to see the
first drill pass. The instance repeats both on its own (daily backup, weekly drill) and exports their outcome at `/metrics`;
`deploy/monitoring/alerts.yml` alerts on them.

Keep three things somewhere other than the host:

- the secrets key (`/srv/xo/keys`): a backup does not contain it;
- `XO_BACKUP_ENCRYPTION_KEY`;
- the store credentials.

Without them a backup cannot be restored.

## Restoring onto a new host

1. Start a new host from the same recipe.
2. Stop the instance.
3. Copy the secrets key back into `/srv/xo/keys`.
4. Restore the newest backup:

   ```sh
   docker compose run --rm xo xo instance restore --from-store latest --data /data --force
   ```

5. Start the instance again.
