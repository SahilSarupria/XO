import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import type { FakeLibraryItem } from '../fakeStudio';
import { openScreen, workspaceReady, openCreated } from './nav';

async function open(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Ops');
  await openScreen(user, 'Library');
  return user;
}
const item = (over: Partial<FakeLibraryItem> & { id: string; name: string }): FakeLibraryItem => ({
  version: '1.0.0',
  creatorDid: 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK',
  publishedAt: '2026-10-01T00:00:00.000Z',
  summary: null,
  capabilities: [{ id: 'c1', name: 'Check' }],
  madeByMe: false,
  signed: false,
  overallScore: null,
  byCategory: {},
  installable: true,
  ...over,
});
const card = (name: string): HTMLElement =>
  within(screen.getByRole('list', { name: 'XOs' }))
    .getByText(name)
    .closest('li') as HTMLElement;
beforeEach(() => window.localStorage.clear());

describe('Library', () => {
  it('shows recorded facts only: signature entries are "not checked", scores are the publisher’s, nothing is called verified', async () => {
    const api = new FakeXo();
    api.studio.library.push(
      item({ id: 'a', name: 'signed-xo', signed: true, overallScore: 94.2, byCategory: { knowledge: 94 } }),
      item({ id: 'b', name: 'plain-xo' }),
    );
    await open(api);
    const signed = card('signed-xo');
    expect(within(signed).getByText(/Signature entries present \(1\) — not checked/)).toBeInTheDocument();
    expect(within(signed).getByText(/Benchmark score 94.2 — recorded by the publisher, not independently verified/)).toBeInTheDocument();
    const plain = card('plain-xo');
    expect(within(plain).getByText('No signature entries')).toBeInTheDocument();
    expect(within(plain).getByText('No benchmark runs recorded')).toBeInTheDocument();
    for (const t of document.body.textContent!.split(/(?<=[.!?])\s+/).filter((x) => /verified|authentic|trusted/i.test(x))) {
      expect(t, `"${t}" must be a negation`).toMatch(/\b(not|no|never|cannot|nor)\b/i);
    }
    expect(within(screen.getByRole('list', { name: 'XOs' })).queryByText(/★|rating|₹|price/i)).not.toBeInTheDocument();
  });

  it('installs and uninstalls through the platform, and the card follows', async () => {
    const api = new FakeXo();
    api.studio.library.push(item({ id: 'a', name: 'burglary-policy' }));
    const user = await open(api);
    await user.click(await screen.findByRole('button', { name: 'Install burglary-policy' }));
    expect(await screen.findByRole('button', { name: 'Uninstall burglary-policy' })).toBeInTheDocument();
    expect(within(card('burglary-policy')).getByText('Installed')).toBeInTheDocument();
    expect(api.studio.installs).toEqual([{ name: 'burglary-policy', version: '1.0.0' }]);
    await user.click(screen.getByRole('button', { name: /^Installed/ }));
    expect(within(screen.getByRole('list', { name: 'XOs' })).getByText('burglary-policy')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Uninstall burglary-policy' }));
    await waitFor(() => expect(api.studio.installs).toEqual([]));
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(await screen.findByRole('button', { name: 'Install burglary-policy' })).toBeInTheDocument();
    expect(api.studio.installs).toEqual([]);
  });

  it('a refused install shows the platform’s reason on that card: unsigned under a signature requirement; archive not kept', async () => {
    const api = new FakeXo();
    api.studio.settings.trust.requireSignedPackages = true;
    api.studio.library.push(item({ id: 'a', name: 'unsigned-xo' }), item({ id: 'b', name: 'old-xo', signed: true, installable: false }));
    const user = await open(api);
    await user.click(await screen.findByRole('button', { name: 'Install unsigned-xo' }));
    expect(await within(card('unsigned-xo')).findByRole('alert')).toHaveTextContent(/requires signed packages/);
    await user.click(screen.getByRole('button', { name: 'Install old-xo' }));
    expect(await within(card('old-xo')).findByRole('alert')).toHaveTextContent(/original package archive was not retained/);
    expect(api.studio.installs).toEqual([]);
  });

  it('filters and counts: Installed and Made by me; search goes to the platform', async () => {
    const api = new FakeXo();
    api.studio.library.push(item({ id: 'a', name: 'alpha', madeByMe: true }), item({ id: 'b', name: 'beta' }));
    api.studio.installs.push({ name: 'beta', version: '1.0.0' });
    const user = await open(api);
    await screen.findByText('alpha');
    await user.click(screen.getByRole('button', { name: /^Installed/ }));
    expect(within(screen.getByRole('list', { name: 'XOs' })).queryByText('alpha')).not.toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'XOs' })).getByText('beta')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Made by me/ }));
    expect(within(screen.getByRole('list', { name: 'XOs' })).getByText('alpha')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.type(screen.getByLabelText('Search the library'), 'bet');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'XOs' })).queryByText('alpha')).not.toBeInTheDocument());
  });

  it('Details show the latest score per category and say what is not known', async () => {
    const api = new FakeXo();
    api.studio.library.push(
      item({ id: 'a', name: 'scored', signed: true, overallScore: 90, byCategory: { knowledge: 94, safety_checks: 86 } }),
    );
    const user = await open(api);
    await user.click(await screen.findByRole('button', { name: 'Details for scored' }));
    const list = await screen.findByRole('list', { name: 'Latest score per category' });
    expect(within(list).getByText('safety checks')).toBeInTheDocument();
    expect(within(list).getByText('94')).toBeInTheDocument();
    expect(screen.getByText(/present but not checked/)).toBeInTheDocument();
  });

  it('a Viewer can browse but Install is disabled with the reason; a stale hint is corrected by the platform’s refusal', async () => {
    const viewer = new FakeXo();
    viewer.studio.role = 'viewer';
    viewer.studio.library.push(item({ id: 'a', name: 'alpha' }));
    await open(viewer);
    const install = await screen.findByRole('button', { name: 'Install alpha' });
    expect(install).toBeDisabled();
    expect(install).toHaveAttribute('title', expect.stringMatching(/Viewer access does not include installing or removing XOs/));
  });
  it('if the hint is stale and the platform refuses, the card says the role is the reason', async () => {
    const api = new FakeXo();
    api.studio.role = 'viewer';
    api.studio.reportedRole = 'admin';
    api.studio.library.push(item({ id: 'a', name: 'alpha' }));
    const user = await open(api);
    await user.click(await screen.findByRole('button', { name: 'Install alpha' }));
    expect(await within(card('alpha')).findByRole('alert')).toHaveTextContent(/Your role does not allow this/);
    expect(api.studio.installs).toEqual([]);
  });

  it('X3: runs the XO’s own tests on your model before install and shows its score next to the model’s alone; a rerun says it reproduced them', async () => {
    const api = new FakeXo();
    api.studio.library.push(
      item({
        id: 'a',
        name: 'returns-desk',
        suite: [
          { id: 'T1', category: 'window', alone: true, withXo: true },
          { id: 'T2', category: 'late', alone: false, withXo: true },
          { id: 'T3', category: 'damage', alone: false, withXo: true },
        ],
      }),
    );
    const user = await open(api);
    expect(within(card('returns-desk')).queryByText(/On your model:/)).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Details for returns-desk' }));
    const panel = await screen.findByRole('region', { name: 'returns-desk on your model' });
    expect(within(panel).getByText(/Not tested on your model yet/)).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Run its tests on your model' }));
    expect(await within(panel).findByRole('progressbar', { name: 'Asking your model' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Running…' })).toBeDisabled();

    const scores = await within(panel).findByRole('group', { name: 'Scores on its own tests' }, { timeout: 4000 });
    expect(within(scores).getByText('With this XO').parentElement).toHaveTextContent('100%');
    expect(within(scores).getByText('Your model alone').parentElement).toHaveTextContent('33.3%');
    expect(within(panel).getByText(/3 tasks scored on ollama\/m/)).toBeInTheDocument();
    expect(await within(card('returns-desk')).findByText(/On your model: 100% with it, 33.3% alone \(3 tasks\)/)).toBeInTheDocument();

    await user.click(within(panel).getByText('Every task'));
    const table = await within(panel).findByRole('table', { name: 'Every task, with this XO and without it' });
    const t2 = within(table).getByRole('rowheader', { name: 'T2' }).closest('tr')!;
    expect(
      within(t2)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['late', 'Wrong', 'Right']);

    await user.click(within(panel).getByRole('button', { name: 'Run the tests again' }));
    expect(
      await within(panel).findByText(/A rerun gave the same 6 answers as the run before it/, undefined, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(api.studio.suiteRuns).toHaveLength(2);
  });

  it('X3: an XO whose suite has nothing to run says why', async () => {
    const api = new FakeXo();
    api.studio.library.push(item({ id: 'a', name: 'no-tests' }));
    const user = await open(api);
    await user.click(await screen.findByRole('button', { name: 'Details for no-tests' }));
    const panel = await screen.findByRole('region', { name: 'no-tests on your model' });
    await user.click(within(panel).getByRole('button', { name: 'Run its tests on your model' }));
    expect(await within(panel).findByText(/test suite has no task with an expected answer/)).toBeInTheDocument();
  });

  it('X3: a Viewer sees the scores but cannot start a run', async () => {
    const viewer = new FakeXo();
    viewer.studio.role = 'viewer';
    viewer.studio.library.push(item({ id: 'b', name: 'viewer-xo', suite: [{ id: 'T1', category: 'x', alone: true, withXo: true }] }));
    const u2 = await open(viewer);
    await u2.click(await screen.findByRole('button', { name: 'Details for viewer-xo' }));
    const run = within(await screen.findByRole('region', { name: 'viewer-xo on your model' })).getByRole('button', {
      name: 'Run its tests on your model',
    });
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute('title', expect.stringMatching(/running an XO’s tests on your model/));
  });

  it('empty library, and a failure with retry instead of an empty list', async () => {
    const api = new FakeXo();
    api.failing.add('/library');
    const user = await open(api);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    api.failing.clear();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('No XOs here yet')).toBeInTheDocument();
    expect(screen.getByText(/published to this workspace/)).toBeInTheDocument();
  });

  it('X23: an XO that needs others says what it brings with it, installs them all, and follows the recorded versions next time', async () => {
    const api = new FakeXo();
    api.studio.library.push(
      item({
        id: 'desk',
        name: 'claims-desk',
        needs: [
          { name: 'core-vocabulary', version: '1.4.0' },
          { name: 'policy-rules', version: '1.0.0' },
        ],
      }),
      item({ id: 'loop', name: 'loop-root', dependencyProblem: 'Dependency cycle detected: loop-a -> loop-b -> loop-a' }),
    );
    const user = await open(api);
    await user.click(within(card('claims-desk')).getByRole('button', { name: 'Install claims-desk' }));
    const confirm = await screen.findByRole('region', { name: 'Installing claims-desk' });
    expect(within(confirm).getByText('Installing claims-desk also installs the 2 XOs it needs:')).toBeInTheDocument();
    expect(
      within(within(confirm).getByRole('list', { name: 'XOs claims-desk needs' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['core-vocabulary 1.4.0', 'policy-rules 1.0.0']);
    expect(within(confirm).getByText(/XO records these versions, so installing it again later gives exactly the same/)).toBeInTheDocument();
    expect(api.studio.installs).toEqual([]);
    await user.click(within(confirm).getByRole('button', { name: 'Install all' }));
    await waitFor(() => expect(api.studio.installs.map((i) => i.name)).toEqual(['core-vocabulary', 'policy-rules', 'claims-desk']));
    expect(screen.queryByRole('region', { name: 'Installing claims-desk' })).not.toBeInTheDocument();

    // installed again after its dependencies were removed: the recorded versions, with a way to choose afresh
    api.studio.installs = [];
    await user.type(screen.getByLabelText('Search the library'), 'claims');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await within(card('claims-desk')).findByRole('button', { name: 'Install claims-desk' }));
    const again = await screen.findByRole('region', { name: 'Installing claims-desk' });
    expect(within(again).getByText(/These are the versions recorded when claims-desk was first installed here/)).toBeInTheDocument();
    await user.click(within(again).getByRole('button', { name: 'Use the newest versions instead' }));
    expect(
      await within(screen.getByRole('region', { name: 'Installing claims-desk' })).findByText(
        /Chosen afresh: the newest versions that fit/,
      ),
    ).toBeInTheDocument();
    await user.click(within(screen.getByRole('region', { name: 'Installing claims-desk' })).getByRole('button', { name: 'Cancel' }));

    // one that cannot be installed says why, and installs nothing
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await user.click(await within(card('loop-root')).findByRole('button', { name: 'Install loop-root' }));
    const refused = await screen.findByRole('region', { name: 'Installing loop-root' });
    expect(within(refused).getByRole('alert')).toHaveTextContent(
      'loop-root can’t be installed as things are: Dependency cycle detected: loop-a -> loop-b -> loop-a',
    );
    expect(within(refused).queryByRole('button', { name: /Install/ })).not.toBeInTheDocument();
  });

  it('X19: a search by what is needed ranks XOs and says, for each, which words it matched, its trust here and its fit', async () => {
    const api = new FakeXo();
    const hit = (score: number, trust: string, field: string, phrase: string) => ({
      score,
      relevance: 0.7,
      trust: { score: 1, because: [trust] },
      fit: { score: 1, because: ['no model is selected for this workspace, so fit is not measured'] },
      matched: [{ term: 'acquisition', field, in: phrase }],
      byName: false,
    });
    api.studio.library.push(
      item({
        id: 'u',
        name: 'deal-desk-copy',
        searchHit: { terms: ['acquisition'], hit: hit(0.3, 'not signed', 'domain', 'mergers and acquisitions') },
      }),
      item({
        id: 's',
        name: 'deal-desk',
        searchHit: {
          terms: ['acquisition'],
          hit: hit(
            0.7,
            'signed by its author and a different reviewer, with keys this workspace holds',
            'domain',
            'mergers and acquisitions',
          ),
        },
      }),
      item({ id: 'r', name: 'motor-renewals' }),
    );
    const user = await open(api);
    await user.type(screen.getByLabelText('Search the library'), 'an expert in acquisitions');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText(/Ranked for “acquisition”: by how well each matches what it is built from/);
    const names = within(screen.getByRole('list', { name: 'XOs' }))
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(names).toEqual(['deal-desk', 'deal-desk-copy']);
    const why = within(card('deal-desk')).getByRole('list', { name: 'Why deal-desk was found' });
    expect(within(why).getByText('“acquisition” in what it covers: mergers and acquisitions')).toBeInTheDocument();
    expect(
      within(why).getByText(/Trust here: signed by its author and a different reviewer, with keys this workspace holds\./),
    ).toBeInTheDocument();
    expect(within(why).getByText(/Fit: no model is selected for this workspace, so fit is not measured\./)).toBeInTheDocument();
  });
});
