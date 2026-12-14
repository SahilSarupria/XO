# XO packages: expertise others can install

An XO package carries decision trees (how a decision is made, branch by branch, each branch naming its rule), safety rules (what
must never be decided, and what to do instead), the knowledge it reads by, and a benchmark suite. Installed in a workspace, its
decisions become steps a workflow can use; every decision it gives is explained row by row (`GET …/runs/{runId}/explain`).

## Writing one

`xo init`, then edit the package's components; `xo build`, `xo pack`, `xo inspect` and `xo verify` check it before anyone sees it.
`packages/package-sdk` is the format (`ManifestBuilder`, `PackageSigner`).

## Signing it

A package is signed over its manifest. Where a workspace requires it (`trust.requireAuthorAndReviewer`), an XO is installed and
used only with its author's `creator` signature and a different person's `reviewer` signature, each by a key the workspace holds
(`/workspaces/{id}/signing-keys`). A signer's first key is in force at once; a further key only after a delay (72 hours by default),
and a revoked key stops what it signed at once. `GET …/library/packages/{packageId}/signing` says whether a package would pass.

## Publishing and installing

`POST /workspaces/{id}/registry/packages` publishes the packed archive into the workspace's registry; `POST …/library/installs`
installs it (a manager). Its decisions are then offered to goals and to applications.

## Upgrading

Installing a new version changes nothing for the workflows that use an earlier one: each keeps the version it was approved with.
Before installing, `POST …/library/installs/preview` lists those workflows, says whether the new version can stand in (the decision
is still there, it asks for nothing the workflow does not give, it still answers every column the workflow uses), and dry-runs up to
100 recent rows on both versions with every decision that changes. A manager then moves each workflow with
`POST …/constructed-workflows/{workflowId}/upgrade`, naming the report they looked at.
