/**
 * E4 in Studio: a desk's pilot against the team's baseline — recording the baseline, the report's comparison and exit, recording a
 * measure and the report, the survey, and what a role without the permission is told.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PilotPanel } from '../../src/ui/PilotPanel';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function pilotApi() {
  const calls: Call[] = [];
  let baselines: Record<string, unknown>[] = [];
  const entries: Record<string, unknown>[] = [];
  let reports = 0;
  let mine: { score: number; comment?: string } | null = null;
  const view = () => ({
    baseline: baselines.at(-1) ?? null,
    baselines,
    entries,
    reports: Array.from({ length: reports }, () => ({ kind: 'report' })),
    satisfaction: { answers: mine === null ? 0 : 1, mean: mine?.score ?? null, mine },
  });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path: `${path}${url.search}`, body });
    const P = '/workspaces/w1/ledgers/ldg_1/pilot';
    if (path === '/workspaces/w1/extensions')
      return reply(200, {
        extensions: [
          { extensionId: 'e1', name: 'Brokerage', ledgerId: 'ldg_1', approvedAt: '2026-11-01T00:00:00Z' },
          { extensionId: 'e2', name: 'Client premiums', ledgerId: 'ldg_2', approvedAt: '2026-11-01T00:00:00Z' },
        ],
      });
    if (path === P && method === 'GET') return reply(200, view());
    if (path === `${P}/baseline` && method === 'PUT') {
      baselines = [...baselines, { ...body, by: 'me', at: '2026-12-20T10:00:00Z' }];
      return reply(200, view());
    }
    if (path === `${P}/entries` && method === 'POST') {
      entries.push({ ...body, by: 'me', at: '2026-12-20T11:00:00Z' });
      return reply(201, { entry: body, pilot: view() });
    }
    if (path === `${P}/satisfaction` && method === 'POST') {
      mine = { score: Number(body!['score']), ...(typeof body!['comment'] === 'string' ? { comment: body!['comment'] } : {}) };
      return reply(200, view());
    }
    if (path === `${P}/report`) {
      if (method === 'POST') reports++;
      const has = baselines.length > 0;
      return reply(method === 'POST' ? 201 : 200, {
        from: url.searchParams.get('from'),
        to: url.searchParams.get('asOf'),
        baseline: baselines.at(-1) ?? null,
        comparison: [
          {
            measure: 'Hours a month-end takes',
            unit: 'hours a month',
            ...(has ? { baseline: 40, change: -62.5, better: true } : { better: null }),
            measured: 15,
            basis: 'Logged by the team over 1 month.',
          },
          {
            measure: 'Errors made',
            unit: 'a month',
            ...(has ? { baseline: 3, change: -100, better: true } : { better: null }),
            measured: 0,
            basis: '0 follow-ups reported wrong.',
          },
        ],
        criteria: [
          { n: 1, measure: 'Wrong emails sent', target: '0', gate: 'must', value: 0, met: true, basis: '4 chasers sent' },
          {
            n: 3,
            measure: 'Payment document fields read correctly',
            target: 'at least 97%',
            gate: 'must',
            met: null,
            basis: 'Record the evaluation.',
          },
          {
            n: 13,
            measure: 'Team satisfaction',
            target: '4 out of 5',
            gate: 'should',
            value: 4.5,
            met: true,
            basis: 'The mean of 2 answers.',
          },
        ],
        summary: { mustMet: 1, mustFailed: 0, mustNotMeasured: 1, shouldMissed: 0 },
        exit: {
          decision: 'not_decided',
          why: 'Must-pass gate 3 (payment document fields read correctly) is not measured yet.',
          rule: 'This reading of the pilot definition is for the pilot owner to confirm.',
        },
        toRecord: ['the labelled month’s field accuracy'],
      });
    }
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch, calls };
}

const wrap = (fetchImpl: typeof fetch, ui: React.ReactNode) => (
  <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
    {ui}
  </SessionProvider>
);

describe('Pilot (E4)', () => {
  it('records the team’s baseline, then shows the report against it with the exit the rules point to', async () => {
    const api = pilotApi();
    const user = userEvent.setup();
    render(wrap(api.fetch as typeof fetch, <PilotPanel workspaceId="w1" ledgerId="ldg_1" ledgerName="Brokerage" role="admin" />));
    expect(await screen.findByText(/No baseline yet\. Record how the team worked before XO/)).toBeInTheDocument();
    expect(await screen.findByText('No baseline yet: the measures below are not compared with anything.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Record the baseline' }));
    const form = screen.getByRole('form', { name: 'The team’s baseline' });
    const save = within(form).getByRole('button', { name: 'Save the baseline' });
    expect(save).toBeDisabled();
    await user.type(within(form).getByLabelText('Measured from'), '2026-09-01');
    await user.type(within(form).getByLabelText('Measured to'), '2026-10-31');
    await user.type(within(form).getByLabelText(/How it was measured/), 'timesheets for September and October');
    await user.type(within(form).getByLabelText(/Hours a month-end took/), '40');
    await user.type(within(form).getByLabelText(/Days to close a month/), '12');
    await user.type(within(form).getByLabelText(/Errors caught in a month/), '6');
    await user.type(within(form).getByLabelText(/Errors made in a month/), 'three');
    expect(within(form).getByText('A number, 0 or more.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    await user.clear(within(form).getByLabelText(/Errors made in a month/));
    await user.type(within(form).getByLabelText(/Errors made in a month/), '3');
    await user.click(save);
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PUT' && c.path.endsWith('/pilot/baseline'))).toBe(true));
    const put = api.calls.find((c) => c.method === 'PUT')!.body as Record<string, unknown>;
    expect(put).toEqual({
      from: '2026-09-01',
      to: '2026-10-31',
      source: 'timesheets for September and October',
      monthEndHours: 40,
      daysToClose: 12,
      errorsCaught: 6,
      errorsMade: 3,
    });
    expect(await screen.findByText('The baseline is saved.')).toBeInTheDocument();
    expect(await screen.findByText('2026-09-01 to 2026-10-31: timesheets for September and October')).toBeInTheDocument();

    const against = await screen.findByRole('table', { name: /Against the baseline/ });
    await waitFor(() => expect(within(against).getByText('-62.5%')).toBeInTheDocument());
    expect(within(against).getAllByText('Better').length).toBe(2);
    expect(screen.getByText('The pilot’s rules do not decide yet')).toBeInTheDocument();
    expect(screen.getByText(/Must-pass gate 3 .* is not measured yet\./)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Still to record' })).toHaveTextContent('the labelled month’s field accuracy');
    const criteria = screen.getByRole('table', { name: /Success criteria/ });
    expect(within(criteria).getByText('Not measured')).toBeInTheDocument();
  });

  it('names the other desks for days sales outstanding and money held, records a measure and the report, and answers the survey', async () => {
    const api = pilotApi();
    const user = userEvent.setup();
    render(wrap(api.fetch as typeof fetch, <PilotPanel workspaceId="w1" ledgerId="ldg_1" ledgerName="Brokerage" role="admin" />));
    await screen.findByRole('table', { name: /Against the baseline/ });
    const held = screen.getByLabelText(/Money held for others/);
    await waitFor(() => expect(within(held).getByRole('option', { name: 'Client premiums' })).toBeInTheDocument());
    expect(within(held).queryByRole('option', { name: 'Brokerage' })).not.toBeInTheDocument();
    await user.selectOptions(held, 'ldg_2');
    await user.click(screen.getByRole('button', { name: 'Show the report' }));
    await waitFor(() => expect(api.calls.some((c) => c.path.includes('heldLedgerId=ldg_2'))).toBe(true));

    await user.click(screen.getByText('Record a measure only people can give'));
    const rec = screen.getByRole('form', { name: 'Record a pilot measure' });
    await user.type(within(rec).getByLabelText(/Hours/), '15');
    await user.click(within(rec).getByRole('button', { name: 'Record' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST' && c.path.endsWith('/pilot/entries'))).toBe(true));
    expect((api.calls.find((c) => c.path.endsWith('/pilot/entries'))!.body as Record<string, unknown>)['hours']).toBe(15);
    expect(await screen.findByRole('list', { name: 'Recorded for the pilot' })).toHaveTextContent(/15 hours on \d{4}-\d{2}/);

    await user.selectOptions(within(rec).getByLabelText('What to record'), 'core_check');
    await user.type(within(rec).getByLabelText(/Commit/), 'deadbeefcafe');
    await user.click(within(rec).getByRole('button', { name: 'Record' }));
    await waitFor(() => expect(api.calls.filter((c) => c.path.endsWith('/pilot/entries')).length).toBe(2));
    expect(api.calls.filter((c) => c.path.endsWith('/pilot/entries'))[1]!.body).toEqual({
      kind: 'core_check',
      commit: 'deadbeefcafe',
      passed: true,
    });

    await user.click(screen.getByRole('button', { name: 'Record this report' }));
    expect(await screen.findByText(/The report for .* is recorded\./)).toBeInTheDocument();

    await user.click(screen.getByText('How is XO working for you?'));
    const survey = screen.getByRole('form', { name: 'Pilot survey' });
    expect(within(survey).getByRole('button', { name: 'Answer' })).toBeDisabled();
    await user.click(within(survey).getByLabelText('4'));
    await user.type(within(survey).getByLabelText(/Anything to add/), 'month-end is quicker');
    await user.click(within(survey).getByRole('button', { name: 'Answer' }));
    expect(await screen.findByText('Thank you: your answer is saved.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.path.endsWith('/pilot/satisfaction'))!.body).toEqual({ score: 4, comment: 'month-end is quicker' });
    expect(await within(survey).findByText(/1 person has answered; the average is 4/)).toBeInTheDocument();
  });

  it('a viewer sees the report and answers the survey, but is told why it cannot set the baseline or record', async () => {
    const api = pilotApi();
    render(wrap(api.fetch as typeof fetch, <PilotPanel workspaceId="w1" ledgerId="ldg_1" ledgerName="Brokerage" role="viewer" />));
    const set = await screen.findByRole('button', { name: 'Record the baseline' });
    expect(set).toBeDisabled();
    expect(set).toHaveAttribute('title', expect.stringMatching(/does not include setting the pilot’s baseline/));
    const record = await screen.findByRole('button', { name: 'Record this report' });
    expect(record).toBeDisabled();
    expect(record).toHaveAttribute('title', expect.stringMatching(/does not include recording a pilot report/));
    expect(screen.getByRole('button', { name: 'Download the report' })).toBeEnabled();
  });
});
