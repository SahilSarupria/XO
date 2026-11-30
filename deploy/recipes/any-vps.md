# Recipe: any small VPS

Any Linux VPS with 2 GB of RAM, 20 GB of disk and a public IPv4 address runs one instance. If the provider accepts cloud-init
user data, paste `bundle/cloud-init.yaml` from `xo deploy render --config instance.yaml --target vm --out ./bundle`. If not,
copy the bundle across and run its steps by hand. The bundle's README lists them: install Docker, create `/srv/xo`, write
`compose.yaml`, the Caddyfile and the systemd units, then `systemctl enable --now xo.service xo-backup.timer`.

Open TCP 80 and 443. Point the DNS name at the address. Set the secrets and the off-site backups as in `README.md`.
