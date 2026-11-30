// Phase 1.5 (ADR 0072) — measures from a ledger's own records: channels, latency, automatic share, effort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LedgerEvent } from '@xo/ledger';
import { channelOf, measureLedger, type SourceFacts } from '../src/ledgers/measures.js';
import type { SourceRecord } from '../src/sources/source.js';

const rec = (sourceId: string, origin: SourceRecord['origin'], createdAt = '2026-11-02T10:00:00.000Z'): SourceRecord =>
  ({ sourceId, originalFilename: `${sourceId}.pdf`, createdAt, ...(origin !== undefined ? { origin } : {}) }) as SourceRecord;

test('a source’s channel follows an attachment back to its email, and a connection to its kind', () => {
  const mail = rec('s_mail', { kind: 'connection', connectionId: 'c_mail', itemKey: 'mail/INBOX/7-1' });
  const att = rec('s_att', {
    kind: 'email-attachment',
    emailSourceId: 's_mail',
    emailDigestSha256: 'x',
    emailFilename: 'm.eml',
    part: '2',
  });
  const folder = rec('s_dl', { kind: 'connection', connectionId: 'c_pc', itemKey: 'Statements/oct.pdf' });
  const kinds: Record<string, string> = { c_mail: 'mailbox', c_pc: 'agent_folder' };
  const arrived: Record<string, string> = {
    'c_mail|mail/INBOX/7-1': '2026-11-02T09:00:00.000Z',
    'c_pc|Statements/oct.pdf': '2026-11-05T18:00:00.000Z',
  };
  const facts = (r: SourceRecord) =>
    channelOf(
      r,
      (id) => (id === 's_mail' ? mail : undefined),
      (c) => kinds[c],
      (c, k) => arrived[`${c}|${k}`],
    );
  assert.deepEqual([facts(att).channel, facts(att).arrivedAt], ['mailbox', '2026-11-02T09:00:00.000Z']);
  assert.deepEqual([facts(folder).channel, facts(folder).connectionId], ['computer_folder', 'c_pc']);
  assert.equal(facts(rec('s_up', { kind: 'upload' })).channel, 'upload');
});

test('measures: documents by channel, arrival to ledger time, automatic share, effort and arrival dates', () => {
  const ev = (sourceId: string, at: string, n: number): LedgerEvent => ({
    type: 'received.recorded',
    at,
    item: { id: `r${n}`, date: at.slice(0, 10), amount: 10, references: [], evidence: [{ sourceId }] },
  });
  const events: LedgerEvent[] = [
    ev('m1', '2026-11-02T09:10:00.000Z', 1),
    ev('m2', '2026-11-03T09:30:00.000Z', 2),
    ev('f1', '2026-11-06T09:00:00.000Z', 3),
    {
      type: 'match.made',
      at: '2026-11-06T09:00:00.000Z',
      matchId: 'a',
      receivedId: 'r1',
      allocations: [],
      by: { kind: 'rule', rule: 'single_reference' },
      explanation: '',
    },
    {
      type: 'match.made',
      at: '2026-11-06T09:00:00.000Z',
      matchId: 'b',
      receivedId: 'r2',
      allocations: [],
      by: { kind: 'rule', rule: 'line_reference' },
      explanation: '',
    },
    {
      type: 'match.made',
      at: '2026-11-06T09:00:00.000Z',
      matchId: 'c',
      receivedId: 'r3',
      allocations: [],
      by: { kind: 'person', id: 'p' },
      explanation: '',
    },
  ];
  const f = (id: string, channel: SourceFacts['channel'], arrivedAt: string, connectionId?: string): [string, SourceFacts] => [
    id,
    { record: rec(id, undefined), channel, arrivedAt, ...(connectionId !== undefined ? { connectionId } : {}) },
  ];
  const sources = new Map([
    f('m1', 'mailbox', '2026-11-02T09:00:00.000Z', 'c_mail'),
    f('m2', 'mailbox', '2026-11-03T09:00:00.000Z', 'c_mail'),
    f('f1', 'computer_folder', '2026-11-05T18:00:00.000Z', 'c_pc'),
  ]);
  const m = measureLedger(events, [], sources, new Map([['m2', 1]]), '2026-11-01', '2026-11-30');
  assert.deepEqual(m.documents.byChannel, { mailbox: 2, computer_folder: 1 });
  assert.deepEqual(m.arrivalToLedgerMinutes, { median: 30, p95: 900, count: 3 });
  assert.equal(m.matching.automaticShare, 0.667);
  assert.equal(m.modelCalls, 1);
  assert.equal(m.personDecisions, 1);
  assert.deepEqual(
    m.arrivals.map((a) => [a.channel, a.connectionId, a.dates]),
    [
      ['mailbox', 'c_mail', ['2026-11-02', '2026-11-03']],
      ['computer_folder', 'c_pc', ['2026-11-05']],
    ],
  );
  assert.equal(
    measureLedger(events, [], sources, new Map(), '2026-12-01', '2026-12-31').documents.total,
    0,
    'a period counts only its own',
  );
});
