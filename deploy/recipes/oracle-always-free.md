# Recipe: Oracle Cloud Always Free

Oracle's Always Free tier includes two E2.1.Micro VMs (AMD, 1 GB) and, when capacity allows, Ampere A1 (Arm) capacity of up to
4 OCPU and 24 GB in total. Use an A1 shape if you can get one; the XO image is multi-architecture only if you build it so
(`docker buildx build --platform linux/amd64,linux/arm64`), so check the image you pin.

1. **Create the account** and pick a home region close to your users (Always Free resources live only in the home region).
2. **Network:** a VCN with a public subnet. Add ingress rules for TCP 80 and 443 (Caddy needs 80 for the certificate
   challenge). Leave 22 open only to your address.
3. **Render the bundle** on your machine:
   ```sh
   xo deploy check  --config instance.yaml
   xo deploy render --config instance.yaml --target vm --out ./bundle
   ```
4. **Create the instance:**
   - Image: Ubuntu 22.04 or 24.04.
   - Shape: `VM.Standard.A1.Flex` (for example 2 OCPU / 12 GB) or `VM.Standard.E2.1.Micro`.
   - Under _Advanced options → Management_, paste `bundle/cloud-init.yaml` as the cloud-init script.
   - Boot volume: 50 GB or more. The Always Free total is 200 GB.
5. **DNS:** point `domain` from `instance.yaml` at the instance's public IP. Caddy obtains the certificate on first request.
6. **Ubuntu's own firewall:** Oracle's Ubuntu images ship iptables rules that drop new inbound traffic. Open 80 and 443 there
   too:
   ```sh
   sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
7. **Secrets:** set each name listed under `secrets:` as the bundle's README says, then restart.
8. **Off-site backups:** follow "Off-site backups and the drill" in `README.md`.

On an E2.1.Micro (1 GB), add 2 GB of swap before starting:

```sh
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Then lower `XoMemoryHigh` in `deploy/monitoring/alerts.yml`.

Oracle may reclaim Always Free machines that stay idle over a seven-day window. A running XO instance with its scheduler is
usually not idle, but keep the off-site backups on regardless.
