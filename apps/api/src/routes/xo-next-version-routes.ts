/**
 * X8 — an installed XO's next version, proposed from the corrections people made to its decisions here.
 *
 *   GET  /workspaces/:ws/xo-quality/:name/corrections            the corrections (read), newest last
 *   GET  /workspaces/:ws/xo-quality/:name/next-version?days=30   the proposal for each of its decisions (read)
 *   POST /workspaces/:ws/xo-quality/:name/next-version/draft     the proposal as a draft of the next version (author)
 *
 * A proposal ships nothing. The draft is an X1 draft like any other: its author and a reviewer sign it, it is published, installed,
 * and each workflow moves to it only when someone who manages the workflow says so (X10).
 */
import { join } from 'node:path';
import { parseTrees } from '@xo/capability-layer';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { DraftStore, parseDraftContent } from '../authoring/drafts.js';
import { answersWithOutcome, nextVersionDraft, proposeNextVersion, type NextVersionProposal } from '../authoring/next-version.js';
import { installedContent, installedPackages } from '../capabilities/packages.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { correctionsOf } from '../learning/xo-corrections.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

const bad = (message: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, message);
};
const NAME = /^[a-z][a-z0-9_]{2,63}$/;

export function registerXoNextVersionRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const base = '/workspaces/:workspaceId/xo-quality/:name';

  const daysOf = (req: ApiRequest): number => {
    const v = req.query.get('days');
    const n = v === null ? 30 : Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 365) bad('"days" is a whole number from 1 to 365');
    return n;
  };
  const sinceOf = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

  /** The newest installed version of the XO this workspace decides with, and what it holds. */
  const installed = async (w: WorkspaceRecord, name: string) => {
    if (!NAME.test(name)) bad('an XO’s name');
    const pkg = (await installedPackages({ workspace: w, dataConfig })).find((p) => p.name === name);
    if (pkg === undefined) throw new NotFoundError(`no XO “${name}” is installed here`);
    const content = await installedContent({ workspace: w, dataConfig }, pkg.name, pkg.version);
    if (content === undefined) throw new NotFoundError(`${name} ${pkg.version} can no longer be read here`);
    return content;
  };

  const proposals = async (w: WorkspaceRecord, name: string, days: number) => {
    const content = await installed(w, name);
    const corrections = await correctionsOf(w, dataConfig, name, sinceOf(days));
    const trees = parseTrees(content.trees) ?? [];
    return {
      content,
      corrections,
      proposals: trees.map((t) => proposeNextVersion(content, t.id, corrections)),
    };
  };

  router.get(`${base}/corrections`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see how XOs do' });
    const name = req.params['name'] ?? '';
    if (!NAME.test(name)) bad('an XO’s name');
    const days = daysOf(req);
    const corrections = await correctionsOf(w, dataConfig, name, sinceOf(days));
    return json(200, { name, days, corrections: corrections.slice(-500) });
  });

  router.get(`${base}/next-version`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see how XOs do' });
    const days = daysOf(req);
    const { content, proposals: ps } = await proposals(w, req.params['name'] ?? '', days);
    return json(200, { name: content.name, version: content.version, days, proposals: ps.map(withoutTree) });
  });

  router.post(`${base}/next-version/draft`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'write the next version of an XO' });
    const raw = await req.json<Record<string, unknown>>();
    if (!raw.ok) throw raw.error;
    const b = typeof raw.value === 'object' && raw.value !== null ? raw.value : {};
    const days = b['days'] === undefined ? 30 : Number(b['days']);
    if (!Number.isInteger(days) || days < 1 || days > 365) bad('"days" is a whole number from 1 to 365');
    const { content, corrections, proposals: ps } = await proposals(w, req.params['name'] ?? '', days);
    if (ps.length !== 1)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `${content.name} has ${ps.length} decisions; a draft holds one, so its next version is written from its files`,
      );
    const p = ps[0]!;
    if (p.tree === undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        p.corrections.total === 0
          ? `no one has corrected ${content.name} in the last ${days} days: there is nothing to propose`
          : `the corrections do not yet add up to a change XO can propose (${p.changes.map((c) => c.unresolved).filter(Boolean)[0] ?? 'see the proposal'})`,
      );
    if (!answersWithOutcome(p.tree))
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `${content.name}’s decision answers in fields of its own, not in “outcome”: a draft written in XO Studio answers with an outcome, so its next version is written from its files`,
      );
    const creatorDid = req.identity?.creatorDid ?? `did:xo:${callerIdentityId(req)}`;
    const draftContent = parseDraftContent(nextVersionDraft(content, p, corrections, creatorDid));
    const d = await new DraftStore(join(dataConfig.dataRootDir, w.workspaceId)).create(draftContent, callerIdentityId(req));
    await recordAudit(req, w, dataConfig, {
      event: 'xo_draft.created',
      result: 'succeeded',
      target: { kind: 'xo_draft', id: d.draftId, label: d.identity.name },
      detail: { from: `${content.name}@${content.version}`, nextVersion: p.toVersion, corrections: p.corrections.used },
    });
    return json(201, {
      draftId: d.draftId,
      name: d.identity.name,
      version: d.identity.version,
      revision: d.revision,
      proposal: withoutTree(p),
    });
  });
}

/** The proposal as people read it: the changes in words and the scores; the proposed decision itself is in the draft. */
const withoutTree = ({ tree: _tree, ...rest }: NextVersionProposal) => ({ ...rest, proposes: _tree !== undefined });
