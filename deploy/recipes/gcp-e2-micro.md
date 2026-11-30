# Recipe: Google Cloud free-tier e2-micro

Google's free tier includes one non-preemptible e2-micro VM a month in us-west1 (Oregon), us-central1 (Iowa) or us-east1
(South Carolina), with 30 GB of standard persistent disk and 1 GB of egress from North America. Anything outside those exact
terms is billed. A billing account is required.

1. **Render the bundle:** `xo deploy render --config instance.yaml --target vm --out ./bundle`.
2. **Create the VM:**
   ```sh
   gcloud compute instances create xo \
     --zone=us-central1-a --machine-type=e2-micro \
     --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
     --boot-disk-size=30GB --boot-disk-type=pd-standard \
     --tags=http-server,https-server \
     --metadata-from-file=user-data=bundle/cloud-init.yaml
   gcloud compute firewall-rules create xo-web --allow=tcp:80,tcp:443 --target-tags=http-server,https-server
   ```
3. **Swap** (1 GB RAM is tight for Node and Docker together): add 2 GB as in the Oracle recipe, before the first start if
   you can (a `bootcmd` in the cloud-init file, or by hand and then `sudo systemctl restart xo`).
4. **DNS:** point `domain` at the VM's external IP; reserve it as static (a static IP attached to a running free-tier VM is
   currently free; check).
5. **Secrets and off-site backups:** as in `README.md`.

Mind the 1 GB of free egress: Studio downloads and model calls to hosted providers count. Set `XO_RESIDENCY` and the model
settings knowing that.
