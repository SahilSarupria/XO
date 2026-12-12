/**
 * Seeds a demonstration workspace through XO's own HTTP API (the same calls Studio makes): nothing is written behind XO's back.
 *
 *   npx tsx scripts/demo/seed.ts --api http://127.0.0.1:4000 --key xoak_… --desk http://127.0.0.1:4610
 *
 * It creates "Harbour Brokers (demo)", gives it PolicyDesk's policy list, installs the Insurance Renewal Specialist (published to
 * the workspace's registry, then installed, as any package is), attaches PolicyDesk as an application and checks its operations,
 * states one organisation rule, designs and approves the renewal workflow, runs it to its approval, subscribes it to PolicyDesk's
 * policy.updated event, and keeps a version of what the organisation knows. Run it again and it leaves an existing demo alone.
 */
import { renewalSpecialist } from './renewal-specialist.js';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (v === undefined) throw new Error(`--${name} is required`);
  return v;
};
const API = arg('api', 'http://127.0.0.1:4000').replace(/\/+$/, '');
const KEY = arg('key');
const DESK = arg('desk', 'http://127.0.0.1:4610').replace(/\/+$/, '');
const DESK_KEY = process.env.POLICYDESK_KEY ?? 'demo-policydesk-key';
export const DEMO_WORKSPACE = 'Harbour Brokers (demo)';

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, ok = [200, 201]): Promise<T> {
  const raw = body instanceof Buffer;
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${KEY}`,
      ...(body === undefined ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
    },
    ...(body === undefined ? {} : { body: raw ? new Uint8Array(body) : JSON.stringify(body) }),
  });
  const text = await r.text();
  if (!ok.includes(r.status)) throw new Error(`${method} ${path} → ${r.status}: ${text.slice(0, 400)}`);
  return (text === '' ? {} : JSON.parse(text)) as T;
}

const say = (s: string) => console.log(`  • ${s}`);

export async function seed(): Promise<{ workspaceId: string; fresh: boolean; appKey?: string }> {
  const list = await call<{ workspaces?: { workspaceId: string; name?: string }[] }>('GET', '/workspaces');
  const existing = (list.workspaces ?? []).find((w) => w.name === DEMO_WORKSPACE);
  if (existing !== undefined) {
    say(`“${DEMO_WORKSPACE}” already exists (${existing.workspaceId}); left as it is`);
    return { workspaceId: existing.workspaceId, fresh: false };
  }
  const made = await call<{ workspaceId: string }>('POST', '/workspaces', { name: DEMO_WORKSPACE, kind: 'team' });
  const ws = made.workspaceId;
  const base = `/workspaces/${ws}`;
  say(`workspace “${DEMO_WORKSPACE}” (${ws})`);

  // 1. what the business keeps: PolicyDesk's policy list, as a list XO reads
  const csv = await fetch(`${DESK}/api/policies.csv`, { headers: { 'x-policydesk-key': DESK_KEY } });
  if (!csv.ok) throw new Error(`PolicyDesk did not give its policies (${csv.status}); is it running at ${DESK}?`);
  await call('POST', `${base}/sources?filename=policies.csv`, Buffer.from(await csv.text()));
  say('policy list (12 fictional policies)');

  // 2. the Insurance Renewal Specialist: published to the workspace's registry, then installed (the real package path)
  const pkg = await call<{ id: string }>('POST', `${base}/registry/packages`, await renewalSpecialist());
  await call('POST', `${base}/library/installs`, { packageId: pkg.id });
  say('installed the Insurance Renewal Specialist 1.0.0');

  // 3. PolicyDesk, attached as an application; its operations checked by a person (here, the seed, on PolicyDesk's test record)
  const attached = await call<{
    application: { applicationId: string; integrationId: string; operations: { id: string; operationId: string }[] };
    appKey: string;
  }>('POST', `${base}/applications`, { url: `${DESK}/api`, auth: { kind: 'header', header: 'X-PolicyDesk-Key' }, key: DESK_KEY });
  const { application, appKey } = attached;
  const I = `${base}/integrations/${application.integrationId}`;
  const check = async (id: string, sample: Record<string, string>) => {
    const op = application.operations.find((o) => o.id === id)?.operationId;
    if (op === undefined) return;
    const r = await call<{ verified: boolean; digest?: string }>('POST', `${I}/operations/${op}/verify`, { sample });
    if (!r.verified) await call('POST', `${I}/operations/${op}/verify`, { sample, confirm: r.digest });
  };
  // PolicyDesk treats TEST-… references as its test record: answered, never stored
  await check('find_quote', { reference: 'TEST-0000' });
  await check('create_quote', { reference: 'TEST-0001', name: 'Test Holder', email: 'test@example.test' });
  await check('update_policy', { reference: 'TEST-0001', status: 'reviewed' });
  await fetch(`${DESK}/admin/xo`, { method: 'POST', body: JSON.stringify({ url: API, key: appKey }) });
  say('attached PolicyDesk and checked its three operations on its test record');

  // 4. an organisation rule that outranks the XO
  await call('POST', `${base}/organisation/policies`, {
    name: 'Landlord renewals go to a person',
    applies: { kind: 'capability', id: 'records.record.create' },
    when: "product == 'Landlord'",
    because: 'landlord cover is renewed by the commercial team, never automatically',
  });
  say('organisation rule: landlord renewals go to a person');

  // 5. a version of what the organisation knows, kept before any workflow exists
  await call('POST', `${base}/organisation/snapshots`, {});
  say('kept a version of what the organisation knows');

  // 6. the renewal workflow: designed (it uses the XO), approved, subscribed to policy.updated, and run to its approval
  const design = await call<{ designs: { designId: string; digest: string }[] }>('POST', `${base}/workflow-designs`, {
    goal: 'Find policies due for renewal, decide which are eligible, then create a renewal quote in PolicyDesk for each eligible policy',
  });
  const d = design.designs[0]!;
  const wf = (
    await call<{ workflow: { workflowId: string } }>('POST', `${base}/workflow-designs/${d.designId}/approve`, {
      digest: d.digest,
      acknowledgeWarnings: true,
    })
  ).workflow.workflowId;
  await call('PUT', `${base}/applications/${application.applicationId}/subscriptions`, { event: 'policy.updated', workflowId: wf });
  const run = await call<{ run: { state: string; waitingFor: unknown[] } }>('POST', `${base}/constructed-workflows/${wf}/runs`, {});
  say(`renewal workflow approved and run: ${run.run.state}, ${run.run.waitingFor.length} change set waiting for a person`);
  // a second design, left unapproved, so "Who does each part" can be read before anything is approved
  await call('POST', `${base}/workflow-designs`, {
    goal: 'Every Friday, email me the number of policies due for renewal',
  });
  say('designed a weekly renewal-count email (left for a person to approve)');
  return { workspaceId: ws, fresh: true, appKey };
}

if (import.meta.url === `file://${process.argv[1]}`)
  seed().then(
    (r) => console.log(JSON.stringify(r)),
    (e: unknown) => {
      console.error(`seeding failed: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
