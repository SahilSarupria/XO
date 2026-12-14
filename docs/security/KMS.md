# The instance key in a key management service (S11)

Every connection secret XO keeps is sealed under keys derived from one 32-byte instance key: OAuth tokens and mailbox passwords
(per workspace, HKDF), integration keys, inbound webhook and event subscription secrets, delivery destinations, the token vault,
and the key-encryption key of encryption at rest. By default the operator gives that key as `XO_CREDENTIALS_KEY`. With a key
management service it is never given in the clear.

## How it works

- `XO_KMS=vault-transit` with `XO_KMS_URL`, `XO_KMS_TOKEN` and `XO_KMS_KEY` names a HashiCorp Vault Transit key.
- `XO_CREDENTIALS_KEY_WRAPPED` holds the instance key encrypted by that Transit key (`vault:vN:…`).
- At start each API process asks Vault to decrypt it. The key lives in the process's memory only; it is not written to the data
  directory or the environment. Vault's audit device records each decrypt with the token that asked.
- Setting both `XO_CREDENTIALS_KEY` and `XO_KMS` is refused at start; so is a wrapped key Vault will not decrypt. XO never falls back
  to another key.

## Setting it up

1. In Vault: `vault secrets enable transit`, `vault write -f transit/keys/xo-instance`, and a policy that lets XO's token
   `update` `transit/decrypt/xo-instance` (the operator's own token also needs `encrypt` and `rewrap`).
2. In `apps/api`, where `XO_CREDENTIALS_KEY` is set:
   `XO_KMS=vault-transit XO_KMS_URL=… XO_KMS_TOKEN=… XO_KMS_KEY=xo-instance node --import tsx scripts/kms.ts wrap`
   prints `XO_CREDENTIALS_KEY_WRAPPED=…`.
3. On the instance: remove `XO_CREDENTIALS_KEY`, set the `XO_KMS…` variables and `XO_CREDENTIALS_KEY_WRAPPED`, restart.
   `scripts/kms.ts check` prints the key's fingerprint, never the key.

## Rotating without downtime

1. `vault write -f transit/keys/xo-instance/rotate` (Vault keeps the old version for decryption).
2. `scripts/kms.ts rewrap` prints the same instance key under the newest version.
3. Roll the new `XO_CREDENTIALS_KEY_WRAPPED` out, one instance at a time. Old and new ciphertexts unwrap to the same key, so instances
   on either keep working; nothing sealed under the instance key is re-encrypted.
4. When every instance runs on the new ciphertext, raise the key's `min_decryption_version`: the old ciphertext stops opening.

Replacing the instance key itself (not the KMS key) still means reconnecting connections; that is a different operation from this
rotation.

## Every read is logged

Each time XO opens a connection secret to use it (a credential's token or password, an integration's key), it appends a line with
the secret's id, its kind, the time and the purpose to the workspace's secret-read log, before the secret is used. The secret itself
is never in it. `GET /workspaces/{id}/audit/secret-reads?days=7` (audit role) sums the reads per secret and day. A line that cannot
be written does not stop the read; the failure is written to the process's error stream.
