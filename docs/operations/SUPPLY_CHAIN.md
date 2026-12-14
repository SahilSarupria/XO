# Release supply chain

Each version tag (`v*`) runs `.github/workflows/image-release.yml`:

1. The production image is built once from `Dockerfile` (dependencies from `package-lock.json`, installed with `npm ci`).
2. It is scanned with Trivy. A critical or high vulnerability that has a fix stops the release. Pull requests and `main` run
   the same scan in CI (`ci.yml`, job `image`).
3. A software bill of materials (SPDX JSON) is made from the image.
4. The image is pushed to `ghcr.io/<owner>/xo-instance:<tag>`, with build provenance.
5. It is signed by digest with Sigstore keyless signing: no long-lived key exists; the signature is bound to this workflow's
   identity in this repository. The bill of materials is attested to the same digest.
6. The workflow verifies its own signature and attestation, then attaches the bill of materials and the image digest to the
   GitHub release.

## Verifying an image before you run it

```sh
IMAGE=ghcr.io/<owner>/xo-instance@sha256:<digest from the release's xo-instance.digest.txt>
cosign verify "$IMAGE" \
  --certificate-identity-regexp '^https://github.com/<owner>/XO/.github/workflows/image-release.yml@' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation "$IMAGE" --type spdxjson \
  --certificate-identity-regexp '^https://github.com/<owner>/XO/.github/workflows/image-release.yml@' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Run the image by digest, never by tag alone. The deployment recipes take a digest (`docs/INSTANCE.md`).

## Pinning

npm dependencies are pinned by the lockfile; the base image and the workflow actions by version, updated weekly by Dependabot
(`.github/dependabot.yml`) through reviewed pull requests. Pinning the base image and the actions by digest is the next step
once a person with registry access records the digests (they could not be looked up from the workspace this was written in).

## Not yet proven

The workflow has not run yet: the first version tag is its first run.
