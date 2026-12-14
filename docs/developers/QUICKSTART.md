# Quickstart: a workflow that runs and waits for you

About 30 minutes. You will start XO on your machine, make a sandbox workspace (made-up data, fake mail: nothing leaves it), give it
a list, describe a goal in plain words, approve the workflow XO designs, run it, and approve what it is about to send.

Every step below is exercised by `apps/api/test/cli-workspace.test.ts`, so it keeps working as XO changes.

## 1. Start XO (5 minutes)

You need Node 22.15 or later.

```sh
git clone https://github.com/SahilSarupria/XO && cd XO
npm run setup        # installs, builds the API, and makes a development key in .xo-dev/dev-key.txt
npx tsc -b apps/cli/tsconfig.json   # builds the CLI too
npm run dev          # the API on http://127.0.0.1:4000 and Studio beside it
```

In a second terminal:

```sh
export XO_API_URL=http://127.0.0.1:4000
export XO_API_KEY=$(cat .xo-dev/dev-key.txt)
alias xo="node $(pwd)/apps/cli/bin/xo.js"
```

## 2. A sandbox workspace (2 minutes)

```sh
xo api POST /organizations --body '{"name":"Acme"}'                  # note the orgId
xo api POST /organizations/<orgId>/sandboxes --body '{}'              # note workspace.workspaceId
export XO_WORKSPACE=<workspaceId>
```

A sandbox's mail goes to an outbox you can read (`xo api GET /workspaces/$XO_WORKSPACE/sandbox`), never to anyone.

## 3. Give it a list (2 minutes)

```sh
printf 'Client,Email\nAsha Rao,asha@a.example\nRavi Shah,ravi@a.example\n' > clients.csv
xo ws upload clients.csv
xo ws sources
```

## 4. Describe a goal, and approve the workflow XO designs (5 minutes)

```sh
xo api POST /workspaces/$XO_WORKSPACE/workflow-designs --body '{"goal":"Email every client a reminder"}'
```

The answer holds one or more designs: each with its steps in plain words, what it estimates a run costs and saves, its warnings, and
a `digest`. Approving names the digest of the design you read:

```sh
xo api POST /workspaces/$XO_WORKSPACE/workflow-designs/<designId>/approve \
  --body '{"digest":"<digest>","acknowledgeWarnings":true}'
xo ws workflows
```

## 5. Run it, and approve what it is about to send (5 minutes)

```sh
xo ws run <workflowId>       # the run waits: it shows the approval, its digest and what it covers
xo ws tasks                  # the same approval, in your list
xo ws approve <workflowId> <runId> <approvalId> --digest <digest>
xo api GET /workspaces/$XO_WORKSPACE/sandbox    # the two emails, in the sandbox's outbox
xo ws explain <workflowId> <runId>              # why each row was decided or left out
```

Approving with a digest that is not the one you were shown is refused (HTTP 412): nothing is sent that you did not see.

## 6. The same from code (10 minutes)

```ts
import { XoClient } from '@xo-platform/client'; // sdks/typescript
const xo = new XoClient({ baseUrl: process.env.XO_API_URL!, apiKey: process.env.XO_API_KEY! });
const ws = process.env.XO_WORKSPACE!;
const { run } = await xo.postWorkspacesConstructedWorkflowsRuns<{
  run: { runId: string; waitingFor: { approvalId: string; digest: string }[] };
}>(ws, workflowId, undefined, {});
const a = run.waitingFor[0]!;
await xo.postWorkspacesConstructedWorkflowsRunsApprovals(ws, workflowId, run.runId, a.approvalId, undefined, {
  action: 'approve',
  digest: a.digest,
});
```

`sdks/samples/reminders` is this whole quickstart as one program: `node sdks/samples/reminders/index.mjs`.

## Next

- Watch a run as it happens: `GET …/runs/<runId>/events` (server-sent events).
- Ask the workspace a question: `xo ws ask "Which clients have no email?"` (needs a model: see [RESIDENCY](../RESIDENCY.md)).
- Let your own system ask XO for decisions: [Applications](APPLICATIONS.md).
