/**
 * X9 — settling a confirmed judgment acts only on what the person confirmed: its own confirmation (not the run's last approval),
 * over the drafts and changes as they were when the person decided.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApprovalRequest, JournalEntry } from '@xo/workflow-runtime';
import { confirmedStill, shownDigest, useOfConfirm } from '../src/constructed/approval-binding.js';

const request = (approvalId: string, step: string): ApprovalRequest =>
  ({
    approvalId,
    runId: 'run_00000000aaaaaaaa',
    workflow: 'wf',
    version: '1',
    step,
    roles: ['reviewer'],
    summary: 'Confirm these answers?',
    case: {},
    evidence: {},
    trace: [],
    proposedActions: [],
    requestedAt: '2026-12-01T00:00:00.000Z',
  }) as unknown as ApprovalRequest;

const entry = (type: string, data: Record<string, unknown>): JournalEntry => ({ type, data }) as unknown as JournalEntry;

test('the step a confirmation belongs to', () => {
  assert.equal(useOfConfirm('confirm_cover'), 'cover');
  assert.equal(useOfConfirm('approve'), undefined);
});

test('a confirmation settles only while its drafts are what was confirmed', () => {
  const r = request('apr_1', 'confirm_cover');
  const seen = shownDigest(r, 'drafts-as-seen');
  const journal = [
    entry('approval_requested', { request: r }),
    entry('approval_decided', { step: 'confirm_cover', approvalId: 'apr_1', action: 'approve', payload: { subject: seen } }),
    // a later approval of something else is not what settles this judgment
    entry('approval_decided', { step: 'approve', approvalId: 'apr_2', action: 'approve', payload: { subject: 'other' } }),
  ];
  assert.equal(confirmedStill(journal, 'cover', 'drafts-as-seen'), undefined);
  assert.match(confirmedStill(journal, 'cover', 'drafts-changed-after') ?? '', /differ from what was confirmed; nothing was used/);
});

test('drafts that were not confirmed settle as not confirmed, with nothing to check', () => {
  const r = request('apr_1', 'confirm_cover');
  const journal = [
    entry('approval_requested', { request: r }),
    entry('approval_decided', { step: 'confirm_cover', approvalId: 'apr_1', action: 'reject', payload: { subject: 'x' } }),
  ];
  assert.equal(confirmedStill(journal, 'cover', 'anything'), undefined);
  assert.equal(confirmedStill([], 'cover', 'anything'), undefined, 'nothing drafted: the confirmation was skipped');
});

test('a confirmation whose request is missing from the record is refused', () => {
  const journal = [entry('approval_decided', { step: 'confirm_cover', approvalId: 'apr_9', action: 'approve', payload: { subject: 's' } })];
  assert.match(confirmedStill(journal, 'cover', 'd') ?? '', /not in the run’s record/);
});
