// The quickstart as one program: a sandbox workspace, a list, a goal, the workflow XO designs, a run, and its approval.
// Needs XO_API_URL and XO_API_KEY (see docs/developers/QUICKSTART.md). Nothing leaves the sandbox: its mail goes to an outbox.
const base = `${(process.env.XO_API_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '')}/v1`;
const key = process.env.XO_API_KEY;
if (!key) throw new Error('set XO_API_KEY');

async function call(method, path, body, raw) {
  const res = await fetch(base + path, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      ...(raw ? { 'content-type': 'text/csv' } : body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(raw ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.error?.message ?? ''}`);
  return json;
}

const { orgId } = await call('POST', '/organizations', { name: 'Sample' });
const { workspace } = await call('POST', `/organizations/${orgId}/sandboxes`, {});
const ws = workspace.workspaceId;
await call(
  'POST',
  `/workspaces/${ws}/sources?filename=clients.csv`,
  undefined,
  'Client,Email\nAsha Rao,asha@a.example\nRavi Shah,ravi@a.example\n',
);
const { designs } = await call('POST', `/workspaces/${ws}/workflow-designs`, { goal: 'Email every client a reminder' });
console.log('XO designed:', designs[0].name ?? designs[0].designId);
const { workflow } = await call('POST', `/workspaces/${ws}/workflow-designs/${designs[0].designId}/approve`, {
  digest: designs[0].digest,
  acknowledgeWarnings: true,
});
const { run } = await call('POST', `/workspaces/${ws}/constructed-workflows/${workflow.workflowId}/runs`, {});
const a = run.waitingFor[0];
console.log('Waiting for your approval:', a.summary ?? a.approvalId);
await call('POST', `/workspaces/${ws}/constructed-workflows/${workflow.workflowId}/runs/${run.runId}/approvals/${a.approvalId}`, {
  action: 'approve',
  digest: a.digest,
});
const outbox = await call('GET', `/workspaces/${ws}/sandbox`);
console.log(`Sent ${outbox.total} emails to the sandbox's outbox. Workspace: ${ws}`);
