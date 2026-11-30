/**
 * Phase 2.3 (ADR 0073) — the facts of a ledger's work, as the improvement patterns read them: each document with what it is (the
 * schema it was read with), whom it concerns (the party on its items), how and when it arrived; the exceptions and hand matches with
 * their parties; the follow-up cases; and the mailboxes the workspace already reads. Nothing here knows a customer.
 */
import type { ActivityFacts, DocumentFact } from '@xo/improvements';
import { caseViews, ledgerState, proposeMatches, type ReceivedItem } from '@xo/ledger';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { documentFieldsStore } from '../routes/document-field-routes.js';
import { channelOf } from './measures.js';
import type { FsLedgerStore, LedgerDefinition } from './store.js';

export async function activityFacts(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  store: FsLedgerStore,
  d: LedgerDefinition,
  from: string,
  to: string,
): Promise<ActivityFacts> {
  const events = (await store.events(d.ledgerId)).filter((e) => e.at.slice(0, 10) <= to);
  const listed = await new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig)).list();
  const records = new Map<string, SourceRecord>(listed.ok ? listed.value.map((r) => [r.sourceId, r]) : []);
  const connections = await new FsSourceConnectionStore(ctx.workspace, ctx.dataConfig).list();
  const conn = new Map(connections.map((c) => [c.connectionId, c]));
  const schemas = documentFieldsStore(ctx.workspace, ctx.dataConfig);
  const labels = new Map((await schemas.schemas()).map((s) => [s.id, s.label]));

  // whom each document concerns, from the items it produced
  const partyOf = new Map<string, string>();
  for (const e of events)
    if (e.type === 'expected.recorded' || e.type === 'received.recorded')
      for (const x of e.item.evidence) if (e.item.party !== undefined && !partyOf.has(x.sourceId)) partyOf.set(x.sourceId, e.item.party);

  // every document that fed the ledger: how and when it arrived, and what kind it is
  const evidenceIds = new Set<string>();
  for (const e of events)
    if (e.type === 'expected.recorded' || e.type === 'received.recorded') for (const x of e.item.evidence) evidenceIds.add(x.sourceId);
  const factOf = new Map<string, { channel: DocumentFact['channel']; connectionId?: string; arrivedAt: string; kind?: string }>();
  for (const sourceId of evidenceIds) {
    const r = records.get(sourceId);
    if (r === undefined) continue;
    const f = channelOf(
      r,
      (p) => records.get(p),
      (c) => conn.get(c)?.kind,
      (c, key) => conn.get(c)?.items.find((i) => i.key === key)?.modifiedAt,
    );
    const schemaId = (await schemas.readings(sourceId)).map((x) => x.schemaId).find((s) => d.intake[s] !== undefined);
    const kind = schemaId !== undefined ? (labels.get(schemaId) ?? schemaId).toLowerCase() : undefined;
    factOf.set(sourceId, {
      channel: f.channel,
      ...(f.connectionId !== undefined ? { connectionId: f.connectionId } : {}),
      arrivedAt: f.arrivedAt,
      ...(kind !== undefined ? { kind } : {}),
    });
  }
  const documents: DocumentFact[] = [];
  for (const [sourceId, party] of partyOf) {
    const f = factOf.get(sourceId);
    if (f === undefined || f.arrivedAt.slice(0, 10) < from || f.arrivedAt.slice(0, 10) > to) continue;
    documents.push({ sourceId, party, ...f });
  }

  const received = new Map<string, ReceivedItem>();
  for (const e of events)
    if (e.type === 'received.recorded') {
      const prev = received.get(e.item.id);
      const seen = new Set(prev?.evidence.map((x) => x.sourceId) ?? []);
      received.set(
        e.item.id,
        prev === undefined ? e.item : { ...e.item, evidence: [...prev.evidence, ...e.item.evidence.filter((x) => !seen.has(x.sourceId))] },
      );
    }
  const exceptions = proposeMatches(events, d.policy, to).exceptions.map((x) => ({
    kind: x.kind,
    ...(x.receivedId !== undefined && received.get(x.receivedId)?.party !== undefined ? { party: received.get(x.receivedId)!.party! } : {}),
    ...(x.receivedId !== undefined ? { receivedId: x.receivedId } : {}),
  }));
  const personMatches = events
    .filter((e) => e.type === 'match.made' && e.by.kind === 'person' && e.at.slice(0, 10) >= from)
    .map((e) => {
      const party = received.get((e as { receivedId: string }).receivedId)?.party;
      return { at: e.at, ...(party !== undefined ? { party } : {}) };
    });
  const cases =
    d.followUp === undefined
      ? []
      : caseViews(await store.caseEvents(d.ledgerId), ledgerState(events, d.policy, to), d.followUp, to).map((c) => ({
          party: c.party,
          chasersSent: c.chasersSent,
          replied: c.lastReply !== undefined,
          status: c.status,
        }));
  const mailboxAddresses = connections
    .filter((c) => c.kind === 'mailbox' && c.retiredAt === undefined && c.mailbox !== undefined)
    .map((c) => c.mailbox!.address);
  // each receipt with every document that told XO about it, and when it was first matched
  const firstMatch = new Map<string, string>();
  for (const e of events) if (e.type === 'match.made' && !firstMatch.has(e.receivedId)) firstMatch.set(e.receivedId, e.at);
  const receipts = [...received.values()]
    .map((r) => ({
      id: r.id,
      ...(r.party !== undefined ? { party: r.party } : {}),
      documents: r.evidence
        .map((x) => ({ sourceId: x.sourceId, f: factOf.get(x.sourceId) }))
        .filter((x): x is { sourceId: string; f: NonNullable<typeof x.f> } => x.f !== undefined)
        .map(({ sourceId, f }) => ({
          sourceId,
          channel: f.channel,
          arrivedAt: f.arrivedAt,
          ...(f.kind !== undefined ? { kind: f.kind } : {}),
        })),
      ...(firstMatch.has(r.id) ? { firstMatchedAt: firstMatch.get(r.id)! } : {}),
    }))
    .filter((r) => r.documents.some((x) => x.arrivedAt.slice(0, 10) >= from && x.arrivedAt.slice(0, 10) <= to));
  return { from, to, documents, exceptions, personMatches, cases, mailboxAddresses, receipts };
}
