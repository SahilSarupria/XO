## The auditor's bundle (V5)

`GET /workspaces/{id}/audit/auditor-bundle` (audit role) gives the file to hand an auditor: the workspace's audit history with its
hash chain, the rules it runs by (workflows built from goals with who approved them and the digest of what was approved, workflow
definitions, standing approvals), every approval in the history, model use per month (calls, tokens, cost), and what is masked
before any hosted model call (column names and counts, never a value). Each section is digested and the digests are signed with
the instance's Ed25519 approval key. The auditor checks it with no XO software:

```sh
node verify-auditor-bundle.mjs auditor-bundle-ws_….json --key-id <the id your operator gave you>
```

The script (in `scripts/`, Node 18 or later, no network) checks every digest, the signature, that the key id belongs to the key,
and the history's chain; it prints what passed and what failed and exits non-zero if anything failed.
