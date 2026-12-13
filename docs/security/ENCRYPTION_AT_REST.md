# Encryption at rest and keys the customer controls (S4)

## What is sealed

With `XO_ENCRYPT_AT_REST=on` (the default in production), every blob XO writes in these areas of a workspace is sealed with
AES-256-GCM before it reaches the disk: `sources` (documents), `uploads`, `compilations`, `state` (conversations, settings, controls),
`executions`, `workflow-executions`, `procedures`, `procedure-executions`, `approvals`, `waivers`, `rulings`. Each blob names the data key
that sealed it, and its own path is bound in as additional data, so a sealed blob that is altered, or moved to another path, does
not open.

Already sealed before S4, by their own keys: connection credentials, token vaults, OAuth state. Not sealed by this layer: the
knowledge database (SQLite or PostgreSQL), run journals of generated and constructed workflows, and audit logs (which hold ids and
counts only). Keep the data directory and the database on an encrypted volume too (the deployment templates do); this layer is what
makes a customer's own key meaningful.

## Keys

| Key                                                         | What it protects                                      | Where it lives                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------- |
| Data key (256-bit, per workspace; several after a rotation) | The workspace's sealed blobs                          | `<data>/<workspace>/keys/data-keys.json`, wrapped, never in the clear |
| Instance key-encryption key                                 | Data keys of organizations without a key of their own | Derived (HKDF) from `XO_CREDENTIALS_KEY`, the governed secret         |
| Organization key (256-bit, supplied by its owner)           | Every data key of the organization's workspaces       | Sealed under the instance key; destroyed on revocation                |

## For an organization's owner

```bash
curl -s -H "$H" $B/organizations/$ORG/encryption                                   # sealed? whose key? each workspace readable?
curl -s -H "$H" -X PUT $B/organizations/$ORG/encryption/key -d '{"key":"<32 random bytes, base64 or hex>"}'
curl -s -H "$H" -X POST $B/organizations/$ORG/encryption/rotate -d '{}'           # new data keys; everything resealed; old keys retired
curl -s -H "$H" -X DELETE $B/organizations/$ORG/encryption/key -d '{"confirmName":"<organization name>"}'
```

- **Install or replace**: every data key is wrapped again under the new key before it is recorded; nothing is re-encrypted.
- **Rotate**: each workspace gets a new data key, every sealed blob is rewritten under it, and the keys nothing uses any more are
  dropped.
- **Revoke**: the organization key is destroyed here. Every workspace of the organization answers `423 XO_ENCRYPTION_KEY_REVOKED`
  until an owner supplies the same key again (its fingerprint must match: a different key changes nothing). Keep the key: without
  it, the data is gone, which is also how an organization can make its data unreadable before deletion completes.
- Every change is in the organization's audit log (`organization.key_installed`, `organization.keys_rotated`,
  `organization.key_revoked`) with key fingerprints and counts only.

## Limits

- The organization key is held by XO (sealed under the instance key) while it is installed; a key held only in the customer's own
  key management service (AWS KMS, Google Cloud KMS, Azure Key Vault) is not wired yet.
- A blob written while sealing was off stays in the clear until it is written again or the data keys are rotated (rotation
  reseals everything).
- Organization export opens sealed blobs (an archive is restored under the receiving instance's keys): treat an export as sensitive.

Evidence: `packages/storage/test/sealed-blob-store.test.ts`, `apps/api/test/encryption-at-rest.test.ts`.
