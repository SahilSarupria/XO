/**
 * ADR 0094 — the organisation's own rules over what XO decides and does. A rule outranks every installed XO's: when it holds
 * for a record, XO does not act on that record (and says which rule, and why); when it cannot be checked for a record, XO does
 * not act either. Managers state and retire rules; everyone can read them.
 *
 * V10: a rule either forbids, or asks for a person to check first (the record is named for a person instead of acted on). Rules
 * apply in the order given (1 first; the rest after, by name), and a prohibition is final over any check. Where two rules overlap,
 * the screen says so, and which one decides.
 */
import { useEffect, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { PolicyOverlapView, PolicyView } from '../platform/wire-applications';
import type { OrgThingView } from '../platform/wire-organisation';
import {
  COMPARISONS,
  conditionProblem,
  conditionWords,
  expressionOf,
  factName,
  type Comparison,
  type Condition,
} from '../domain/ruleCondition';
import { ActionMenu, Disclosure, Field, Select, TextField } from './kit';
import { Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { WhatIfReplay } from './WhatIfReplay';

const KINDS: Readonly<Record<string, string>> = {
  data: 'working with lists',
  documents: 'documents',
  communication: 'sending messages',
  finance: 'moving or recording money',
  people: 'people',
  records: 'changing records in other systems',
  decisions: 'decisions and judgments',
  monitoring: 'watching and reporting',
};

const appliesText = (p: PolicyView, titles: ReadonlyMap<string, string>): string =>
  p.applies.kind === 'any'
    ? 'anything XO decides or does'
    : p.applies.kind === 'family'
      ? (KINDS[p.applies.id ?? ''] ?? p.applies.id ?? '')
      : `“${titles.get(p.applies.id ?? '') ?? p.applies.id}”`;

export function OrganisationRules(props: { workspaceId: string; canManage: boolean }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const list = useLoad(() => client.rules(ws), [client, ws]);
  const caps = useLoad(() => client.capabilities(ws), [client, ws]);
  const org = useLoad(() => client.organisation(ws), [client, ws]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const rules = loadedValue(list.state);
  const policies = rules?.policies;
  const overlaps: readonly PolicyOverlapView[] = rules?.overlaps ?? [];
  const things = (loadedValue(caps.state)?.capabilities ?? []).filter((c) => c.family !== 'orchestration');
  const titles = new Map(things.map((c) => [c.id, c.title]));
  const columns = columnsOf(loadedValue(org.state)?.things ?? []);
  const headers = columns.map((c) => c.header);
  return (
    <section className="stack orules" aria-labelledby="rules-h">
      <div>
        <h3 id="rules-h">Your organisation’s rules</h3>
        <p className="muted small">
          A rule says what XO must not do, or must have a person check first, for which records, and why. It comes before anything an
          installed XO decides: a record a rule forbids is left out, and one a rule asks to check is named for a person; either way the rule
          is named. If a rule cannot be checked for a record, XO does not act on it. Rules apply in their order; a rule that forbids always
          wins over one that asks for a check.
        </p>
      </div>
      {policies === undefined ? (
        list.state.phase === 'error' ? (
          <ProblemNotice problem={list.state.problem} onRetry={list.reload} />
        ) : (
          <Skeleton label="Reading your rules" />
        )
      ) : policies.length === 0 ? (
        <p className="muted small">No rule yet.</p>
      ) : (
        <ul className="wxk-rows" aria-label="Rules">
          {policies.map((p) => {
            const words = conditionWords(p.when, headers);
            const meets = overlaps.filter((o) => o.policyIds.includes(p.policyId)).length;
            return (
              <li key={p.policyId} className="wxk-row orules-rule" aria-label={`Rule: ${p.name}`}>
                <div className="orules-text">
                  <strong>
                    {p.order !== undefined ? <span className="muted small">{ordinal(p.order)} · </span> : null}
                    {p.name}
                  </strong>
                  <span>
                    {p.effect === 'review' ? 'A person checks' : 'XO does not do'} {appliesText(p, titles)}
                    {p.effect === 'review' ? ' before XO does it' : ''} when {words ?? <code>{p.when}</code>}, because {p.because}.
                  </span>
                  {meets > 0 ? (
                    <span className="small">
                      Overlaps {meets === 1 ? 'one other rule' : `${meets} other rules`}: see “Where rules overlap” below.
                    </span>
                  ) : null}
                  <span className="muted small">
                    {p.from !== undefined || p.until !== undefined
                      ? `In force${p.from !== undefined ? ` from ${p.from}` : ''}${p.until !== undefined ? ` until ${p.until}` : ''}. `
                      : ''}
                    {p.basis.charAt(0).toUpperCase() + p.basis.slice(1)}.
                  </span>
                </div>
                {props.canManage ? (
                  <ActionMenu
                    label={`More for ${p.name}`}
                    items={[
                      {
                        id: 'retire',
                        label: 'Retire…',
                        tone: 'danger',
                        confirm: {
                          title: `Retire “${p.name}”?`,
                          consequence:
                            'XO stops applying it from now on. What it stopped before stays as it was, and the rule stays in the history.',
                          confirmLabel: 'Retire the rule',
                        },
                        onSelect: () =>
                          void client.retirePolicy(ws, p.policyId).then((r) => (r.ok ? list.reload() : setProblem(r.problem))),
                      },
                    ]}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {overlaps.length > 0 ? (
        <div className="stack" aria-label="Where rules overlap">
          <h4>Where rules overlap</h4>
          <p className="muted small">
            These rules can both hold for one record, on the same days, for the same work. Each line says which rule decides there. If that
            is not what you mean, change a rule’s order, its dates or its condition.
          </p>
          <ul className="small">
            {overlaps.map((o) => (
              <li key={o.policyIds.join(':')}>{o.inWords}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {props.canManage ? (
        policies !== undefined ? (
          <Disclosure summary="Add a rule" defaultOpen={policies.length === 0}>
            <NewRule
              ws={ws}
              things={things.map((c) => ({ id: c.id, title: c.title }))}
              columns={columns}
              onSaved={list.reload}
              onProblem={setProblem}
            />
          </Disclosure>
        ) : null
      ) : (
        <p className="muted small">Someone who manages this workspace sets rules.</p>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <WhatIfReplay workspaceId={ws} />
    </section>
  );
}

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

interface ColumnChoice {
  readonly header: string;
  readonly lists: readonly string[];
  readonly values?: readonly string[];
}
/** Every column of every list the business keeps, once per name a rule reads it by, with the values it takes when known. */
function columnsOf(things: readonly OrgThingView[]): readonly ColumnChoice[] {
  const by = new Map<string, { header: string; lists: string[]; values?: readonly string[] }>();
  for (const t of things)
    for (const c of t.columns) {
      const k = factName(c.header);
      const had = by.get(k);
      if (had === undefined) by.set(k, { header: c.header, lists: [t.name], ...(c.values !== undefined ? { values: c.values } : {}) });
      else had.lists.push(t.name);
    }
  return [...by.values()].sort((a, b) => a.header.localeCompare(b.header));
}

function NewRule(props: {
  ws: string;
  things: readonly { id: string; title: string }[];
  columns: readonly ColumnChoice[];
  onSaved: () => void;
  onProblem: (p: ApiProblem) => void;
}) {
  const { client } = useSession();
  const [name, setName] = useState('');
  const [scope, setScope] = useState('any');
  const [effect, setEffect] = useState<'prohibit' | 'review'>('prohibit');
  const [order, setOrder] = useState('');
  const blank = (): Condition => ({ column: props.columns[0]?.header ?? '', op: '==', value: '' });
  const [conditions, setConditions] = useState<readonly Condition[]>([blank()]);
  const [typed, setTyped] = useState(false);
  const [when, setWhen] = useState('');
  const [because, setBecause] = useState('');
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const applies =
    scope === 'any'
      ? { kind: 'any' }
      : scope.startsWith('kind:')
        ? { kind: 'family', id: scope.slice(5) }
        : { kind: 'capability', id: scope.slice(6) };
  const first = props.columns[0]?.header;
  useEffect(() => {
    if (first !== undefined) setConditions((cs) => cs.map((c) => (c.column === '' ? { ...c, column: first } : c)));
  }, [first]);
  const built = expressionOf(conditions);
  const condition = typed || props.columns.length === 0 ? when.trim() : built;
  const wrong = typed ? undefined : conditions.map(conditionProblem).find((x) => x !== undefined);
  const manyLists = new Set(props.columns.flatMap((c) => c.lists)).size > 1;
  const set = (i: number, c: Partial<Condition>) => setConditions(conditions.map((x, j) => (j === i ? { ...x, ...c } : x)));
  return (
    <form
      className="stack"
      aria-label="Add a rule"
      onSubmit={(e) => {
        e.preventDefault();
        void client
          .statePolicy(props.ws, {
            name: name.trim(),
            ...(effect === 'review' ? { effect } : {}),
            ...(order.trim() !== '' ? { order: Number(order) } : {}),
            applies,
            when: condition,
            because: because.trim(),
            ...(from !== '' ? { from } : {}),
            ...(until !== '' ? { until } : {}),
          })
          .then((r) => {
            if (!r.ok) return props.onProblem(r.problem);
            setName('');
            setWhen('');
            setConditions([blank()]);
            setBecause('');
            setFrom('');
            setUntil('');
            setOrder('');
            setEffect('prohibit');
            props.onSaved();
          });
      }}
    >
      <div className="ys-grid">
        <Field label="Its name">
          <TextField value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoComplete="off" />
        </Field>
        <Field label="What happens">
          <Select
            value={effect}
            onChange={(e) => setEffect(e.target.value === 'review' ? 'review' : 'prohibit')}
            options={[
              { value: 'prohibit', label: 'XO does not do it' },
              { value: 'review', label: 'A person checks it first' },
            ]}
          />
        </Field>
        <Field label={effect === 'review' ? 'A person checks' : 'XO must not do'}>
          <Select
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            options={[
              { value: 'any', label: 'anything' },
              ...Object.entries(KINDS).map(([id, label]) => ({ value: `kind:${id}`, label: `anything about ${label}` })),
              ...props.things.map((t) => ({ value: `thing:${t.id}`, label: t.title })),
            ]}
          />
        </Field>
      </div>
      {typed || props.columns.length === 0 ? (
        <Field
          label="When"
          hint="Name a column with its words joined by underscores, in lower case. Compare with >, <, ==, and join with && or ||."
        >
          <TextField
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            placeholder="claims_last_year > 3"
            maxLength={500}
            spellCheck={false}
            autoComplete="off"
          />
        </Field>
      ) : (
        <fieldset className="orules-when">
          <legend className="k-label">When</legend>
          {conditions.map((c, i) => {
            const col = props.columns.find((x) => x.header === c.column);
            const choose = col?.values !== undefined && (c.op === '==' || c.op === '!=');
            return (
              <div key={i} className="orules-cond" role="group" aria-label={`Condition ${i + 1}`}>
                <span className="orules-join small muted">{i === 0 ? '' : 'and'}</span>
                <span className="k-select">
                  <select
                    className="k-input"
                    aria-label="Column"
                    value={c.column}
                    onChange={(e) => set(i, { column: e.target.value, value: '' })}
                  >
                    {props.columns.map((x) => (
                      <option key={x.header} value={x.header}>
                        {manyLists ? `${x.header} (${x.lists.join(', ')})` : x.header}
                      </option>
                    ))}
                  </select>
                </span>
                <span className="k-select">
                  <select
                    className="k-input"
                    aria-label="Comparison"
                    value={c.op}
                    onChange={(e) => set(i, { op: e.target.value as Comparison })}
                  >
                    {COMPARISONS.map((x) => (
                      <option key={x.op} value={x.op}>
                        {x.words}
                      </option>
                    ))}
                  </select>
                </span>
                {choose ? (
                  <span className="k-select">
                    <select className="k-input" aria-label="Value" value={c.value} onChange={(e) => set(i, { value: e.target.value })}>
                      <option value="">Choose…</option>
                      {col!.values!.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </span>
                ) : (
                  <input
                    className="k-input"
                    aria-label="Value"
                    value={c.value}
                    onChange={(e) => set(i, { value: e.target.value })}
                    autoComplete="off"
                  />
                )}
                {conditions.length > 1 ? (
                  <button
                    type="button"
                    className="orules-remove"
                    aria-label={`Remove condition ${i + 1}`}
                    onClick={() => setConditions(conditions.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
          {wrong !== undefined ? <p className="k-error small">{wrong}</p> : null}
          <div className="row">
            <button type="button" className="k-link small" onClick={() => setConditions([...conditions, blank()])}>
              Add another condition
            </button>
            <button
              type="button"
              className="k-link small"
              onClick={() => {
                setWhen(built);
                setTyped(true);
              }}
            >
              Write the condition yourself
            </button>
          </div>
        </fieldset>
      )}
      <Field label="Because">
        <TextField value={because} onChange={(e) => setBecause(e.target.value)} maxLength={300} required autoComplete="off" />
      </Field>
      <div className="ys-grid">
        <Field label="In force from" optional>
          <TextField type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Until" optional>
          <TextField type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
        <Field label="Order" optional hint="1 is applied first. Rules without an order come after, by name.">
          <TextField
            type="number"
            min={1}
            max={999}
            step={1}
            value={order}
            onChange={(e) => setOrder(e.target.value)}
            inputMode="numeric"
          />
        </Field>
      </div>
      <div className="row">
        <Button
          variant="primary"
          type="submit"
          disabled={
            name.trim() === '' ||
            condition === '' ||
            because.trim() === '' ||
            wrong !== undefined ||
            (order.trim() !== '' && !/^(?:[1-9]\d{0,2})$/.test(order.trim()))
          }
        >
          Add the rule
        </Button>
      </div>
    </form>
  );
}
