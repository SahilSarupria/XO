/**
 * M8 in Studio: the case study and the return, from the pilot's measured numbers. The assumptions sent are only those given; each
 * input shows whether it was measured, came from the baseline or was assumed; what stops publishing is listed; a manager records
 * and withdraws the customer's consent; the case study downloads as Markdown; a viewer is told why they cannot record consent.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PilotPanel } from '../../src/ui/PilotPanel';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; query: URLSearchParams; body?: unknown };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function api() {
  const calls: Call[] = [];
  let consent: Record<string, unknown> | null = null;
  const pilot = () => ({
    baseline: {
      from: '2026-09-01',
      to: '2026-10-31',
      source: 'timesheets',
      monthEndHours: 40,
      daysToClose: 12,
      errorsCaught: 2,
      errorsMade: 3,
      hourlyCost: 500,
      by: 'me',
      at: '2026-11-01T00:00:00Z',
    },
    baselines: [{}],
    entries: [],
    reports: [],
    satisfaction: { answers: 0, mean: null, mine: null },
    consent,
  });
  const comparison = [
    { measure: 'Hours a month-end takes', unit: 'hours a month', baseline: 40, measured: 12, change: -70, better: true, basis: 'Logged.' },
    { measure: 'Errors made', unit: 'a month', baseline: 3, measured: 0, change: -100, better: true, basis: 'None reported.' },
    { measure: 'Days sales outstanding', unit: 'days', better: null, basis: 'Name the ledger.' },
  ];
  const study = (q: URLSearchParams) => {
    const price = q.get('priceMonthly');
    const hourly = Number(q.get('hourlyCost') ?? 500);
    const blockers = consent === null ? ['the customer’s consent to publish is not recorded'] : [];
    const monthly =
      price === null
        ? null
        : {
            hoursSaved: 28,
            timeValue: 28 * hourly,
            errorsAvoided: 3,
            errorValue: null,
            runningCost: 1200,
            price: Number(price),
            net: 28 * hourly - 1200 - Number(price),
          };
    return {
      format: 'xo-case-study/1',
      generatedAt: '2026-12-31T00:00:00Z',
      period: { from: q.get('from'), to: q.get('asOf') },
      currency: 'INR',
      customer: consent === null ? null : { named: true, displayName: consent['displayName'] },
      consent: null,
      baseline: { from: '2026-09-01', to: '2026-10-31', source: 'timesheets' },
      results: comparison.slice(0, 2),
      notMeasured: ['Days sales outstanding'],
      satisfaction: null,
      gates: { mustMet: 1, mustFailed: 0, mustNotMeasured: 0, shouldMissed: 0 },
      exit: { decision: 'convert', why: 'Every gate is met.' },
      return: {
        currency: 'INR',
        inputs: [
          {
            key: 'hoursBefore',
            label: 'Hours a month-end took before XO',
            value: 40,
            unit: 'hours a month',
            source: 'baseline',
            basis: 'timesheets',
          },
          {
            key: 'hoursNow',
            label: 'Hours a month-end takes with XO',
            value: 12,
            unit: 'hours a month',
            source: 'measured',
            basis: 'Logged.',
          },
          {
            key: 'hourlyCost',
            label: 'Cost of an hour of the team’s time',
            value: hourly,
            unit: 'INR',
            source: q.has('hourlyCost') ? 'assumed' : 'baseline',
            basis: '—',
          },
        ],
        missing: price === null ? ['XO’s price a month'] : [],
        monthly,
        paybackMonths: monthly !== null && monthly.net > 0 ? 0 : null,
        annualReturnPercent: monthly === null ? null : 156.7,
      },
      publishable: blockers.length === 0 && monthly !== null,
      blockers,
      reportDigest: `sha256:${'a'.repeat(64)}`,
    };
  };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, query: url.searchParams, body });
    const P = '/workspaces/w1/ledgers/ldg_1/pilot';
    if (path === '/workspaces/w1/extensions') return reply(200, { extensions: [] });
    if (path === P) return reply(200, pilot());
    if (path === `${P}/report`)
      return reply(200, {
        from: url.searchParams.get('from'),
        to: url.searchParams.get('asOf'),
        baseline: pilot().baseline,
        comparison,
        criteria: [],
        summary: { mustMet: 0, mustFailed: 0, mustNotMeasured: 0, shouldMissed: 0 },
        exit: { decision: 'not_decided', why: 'Nothing measured.', rule: 'Rule.' },
        toRecord: [],
      });
    if (path === `${P}/case-study`) {
      if (url.searchParams.get('format') === 'markdown')
        return new Response('# Harbour Finance: a pilot of XO\n', {
          status: 200,
          headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'attachment; filename="case-study-ldg_1.md"' },
        });
      return reply(200, study(url.searchParams));
    }
    if (path === `${P}/case-study/consent` && method === 'PUT') {
      consent = { ...body, by: 'me', at: '2026-12-31T10:00:00Z' };
      return reply(200, pilot());
    }
    if (path === `${P}/case-study/consent` && method === 'DELETE') {
      consent = null;
      return reply(200, pilot());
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

describe('Case study and return (M8)', () => {
  it('works out the return on the assumptions given, shows where each input comes from, and records and withdraws consent', async () => {
    const a = api();
    const user = userEvent.setup();
    const created: string[] = [];
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => {
        created.push('blob');
        return 'blob:x';
      },
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    render(wrap(a.fetch as typeof fetch, <PilotPanel workspaceId="w1" ledgerId="ldg_1" ledgerName="Brokerage" role="admin" />));
    await screen.findByRole('table', { name: /Against the baseline/ });
    await user.click(screen.getByText('Case study and return'));
    const form = screen.getByRole('form', { name: 'Assumptions for the return' });
    const go = within(form).getByRole('button', { name: 'Work out the return' });
    expect(go).toBeDisabled();
    expect(within(form).getByText('Leave empty to use the baseline’s 500.')).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/XO’s price a month/), 'lots');
    expect(within(form).getByText('An amount, 0 or more.')).toBeInTheDocument();
    expect(go).toBeDisabled();
    await user.clear(within(form).getByLabelText(/XO’s price a month/));
    await user.type(within(form).getByLabelText(/XO’s price a month/), '3000');
    await user.click(go);

    const study = await screen.findByRole('region', { name: 'Case study' });
    const sent = a.calls.find((c) => c.path.endsWith('/case-study'))!;
    expect([...sent.query.keys()].sort()).toEqual(['asOf', 'from', 'priceMonthly'], 'only what was given is sent');
    expect(within(study).getByText('Not ready to publish yet')).toBeInTheDocument();
    expect(within(study).getByRole('list', { name: 'What stops publishing' })).toHaveTextContent(
      'the customer’s consent to publish is not recorded',
    );
    const inputs = within(study).getByRole('table', { name: 'What the return is worked out from' });
    expect(within(inputs).getByText('Measured')).toBeInTheDocument();
    expect(within(inputs).getAllByText('Baseline').length).toBe(2);
    expect(within(study).getByText('+9,800 INR')).toBeInTheDocument();
    expect(within(study).getByText('From the first month')).toBeInTheDocument();
    expect(within(study).getByText(/Not measured in this pilot: days sales outstanding\./)).toBeInTheDocument();

    await user.click(within(study).getByRole('button', { name: 'Download the case study' }));
    await waitFor(() => expect(a.calls.some((c) => c.query.get('format') === 'markdown')).toBe(true));
    expect(a.calls.find((c) => c.query.get('format') === 'markdown')!.query.get('priceMonthly')).toBe('3000');
    await waitFor(() => expect(created.length).toBe(1));

    // consent: by name, who agreed and when; the study is worked out again and is ready
    const consent = screen.getByRole('form', { name: 'The customer’s consent' });
    const record = within(consent).getByRole('button', { name: 'Record consent' });
    await user.click(within(consent).getByLabelText('By name'));
    await user.type(within(consent).getByLabelText('Name to use'), 'Harbour Finance');
    await user.type(within(consent).getByLabelText(/Who agreed/), 'A. Rao, finance lead');
    expect(record).toBeDisabled();
    await user.type(within(consent).getByLabelText('Agreed on'), '2026-12-20');
    await user.type(within(consent).getByLabelText(/quoted saying/), 'Month-end is a morning now.');
    await user.click(record);
    await waitFor(() => expect(a.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(a.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      named: true,
      displayName: 'Harbour Finance',
      givenBy: 'A. Rao, finance lead',
      givenOn: '2026-12-20',
      quote: 'Month-end is a morning now.',
    });
    expect(await screen.findByText('The customer’s consent is recorded.')).toBeInTheDocument();
    expect(await screen.findByText('Ready to publish')).toBeInTheDocument();
    expect(screen.getByText(/A\. Rao, finance lead agreed on 2026-12-20 to be named as Harbour Finance\./)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Withdraw consent' }));
    expect(await screen.findByText('The consent is withdrawn: the case study can no longer be published.')).toBeInTheDocument();
    expect(await screen.findByText('Not ready to publish yet')).toBeInTheDocument();
  });

  it('an hourly cost entered is sent and shown as assumed; a viewer is told why they cannot record consent', async () => {
    const a = api();
    const user = userEvent.setup();
    render(wrap(a.fetch as typeof fetch, <PilotPanel workspaceId="w1" ledgerId="ldg_1" ledgerName="Brokerage" role="viewer" />));
    await screen.findByRole('table', { name: /Against the baseline/ });
    await user.click(screen.getByText('Case study and return'));
    const form = screen.getByRole('form', { name: 'Assumptions for the return' });
    await user.type(within(form).getByLabelText(/XO’s price a month/), '0');
    await user.type(within(form).getByLabelText(/Cost of an hour/), '300');
    await user.click(within(form).getByRole('button', { name: 'Work out the return' }));
    const study = await screen.findByRole('region', { name: 'Case study' });
    expect(a.calls.find((c) => c.path.endsWith('/case-study'))!.query.get('hourlyCost')).toBe('300');
    expect(
      within(within(study).getByRole('table', { name: 'What the return is worked out from' })).getByText('Assumed'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'The customer’s consent' })).toBeNull();
    expect(screen.getByText(/recording the customer’s consent to publish/)).toBeInTheDocument();
  });
});
