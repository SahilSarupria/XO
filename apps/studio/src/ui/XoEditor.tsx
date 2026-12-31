/**
 * X1 — writing an XO without code: what it is, the knowledge it rests on, its decision as checks and outcomes, safety rules in
 * plain words, worked examples that are also its tests, a preview on rows, then signing (in this browser, with a key that never
 * leaves it) and publishing. Every edit is local until Save; the server checks the whole draft and says what it still needs.
 */
import { useEffect, useMemo, useState } from 'react';
import { can, whyNot } from '../domain/access';
import {
  OPS_FOR,
  OP_WORDS,
  clausesOf,
  conditionWords,
  exprOf,
  factName,
  freshId,
  valueFor,
  type Clause,
  type Op,
} from '../domain/conditions';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { DraftContent, DraftDetail, DraftFact, DraftStep, DraftTree, PlainValue, PreviewRow } from '../platform/wire-drafts';
import { deviceKey, keyIdFor, makeDeviceKey, signWithDeviceKey } from '../platform/deviceSigning';
import { Banner, Checkbox, Field, Select, Tabs, TextArea, TextField, tabPanelProps } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, formatWhen, useLoad } from './primitives';
import { useSession } from './session';
import { XoAdapters } from './XoAdapters';
import { XoInterview } from './XoInterview';

type TabId = 'about' | 'knowledge' | 'interview' | 'decision' | 'safety' | 'examples' | 'models' | 'preview' | 'publish';
const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'about', label: 'About' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'interview', label: 'Interview' },
  { id: 'decision', label: 'Decision' },
  { id: 'safety', label: 'Safety rules' },
  { id: 'examples', label: 'Examples' },
  { id: 'models', label: 'Local models' },
  { id: 'preview', label: 'Preview' },
  { id: 'publish', label: 'Sign and publish' },
];
const TAB_OF = (where: string): TabId =>
  where.startsWith('tree')
    ? 'decision'
    : where.startsWith('safety')
      ? 'safety'
      : where.startsWith('example')
        ? 'examples'
        : where === 'knowledge'
          ? 'knowledge'
          : where === 'package'
            ? 'publish'
            : 'about';

export const NOT_DECIDED = 'not decided';
const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

/** The outcomes the tree can give, in order. */
const outcomesOf = (t: DraftTree): string[] => [
  ...new Set(
    Object.values(t.nodes)
      .filter((n): n is Extract<DraftStep, { type: 'leaf' }> => n.type === 'leaf')
      .map((n) => String(n.output['outcome'] ?? ''))
      .filter(Boolean),
  ),
];

/** Steps reachable from the start; the rest are dropped after an edit that removes a branch. */
function pruned(t: DraftTree): DraftTree {
  const keep = new Set<string>();
  const walk = (id: string) => {
    if (keep.has(id) || t.nodes[id] === undefined) return;
    keep.add(id);
    const n = t.nodes[id]!;
    if (n.type === 'branch') [n.then, n.else].forEach(walk);
    if (n.type === 'compute') walk(n.next);
  };
  walk(t.start);
  return { ...t, nodes: Object.fromEntries(Object.entries(t.nodes).filter(([id]) => keep.has(id))) };
}

export function XoEditor(props: {
  readonly ws: string;
  readonly role: WorkspaceRole | undefined;
  readonly draftId: string;
  readonly onClose: () => void;
}) {
  const { client } = useSession();
  const load = useLoad(() => client.getXoDraft(props.ws, props.draftId), [props.ws, props.draftId]);
  const [detail, setDetail] = useState<DraftDetail | undefined>(undefined);
  const [content, setContent] = useState<DraftContent | undefined>(undefined);
  const [tab, setTab] = useState<TabId>('about');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  useEffect(() => {
    if (load.state.phase === 'ready') {
      setDetail(load.state.value);
      setContent(stripMeta(load.state.value));
    }
  }, [load.state]);
  if (load.state.phase === 'loading' || (load.state.phase === 'ready' && (detail === undefined || content === undefined)))
    return <Skeleton label="Opening the XO" rows={4} />;
  if (load.state.phase === 'error') return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  const d = detail!;
  const c = content!;
  const editable = can(props.role, 'author');
  const dirty = JSON.stringify(c) !== JSON.stringify(stripMeta(d));
  const set = (next: DraftContent) => setContent(next);

  const save = async () => {
    setSaving(true);
    setProblem(undefined);
    const r = await client.saveXoDraft(props.ws, props.draftId, d.draft.revision, c);
    setSaving(false);
    if (!r.ok) return setProblem(r.problem);
    setDetail(r.value);
    setContent(stripMeta(r.value));
  };
  const check = d.check;

  return (
    <section className="xo-editor" aria-labelledby="xe-h">
      <header className="xo-editor-head">
        <div>
          <Button variant="quiet" onClick={props.onClose}>
            ← Library
          </Button>
          <h2 id="xe-h">{c.identity.title || 'Untitled XO'}</h2>
          <p className="muted small">
            {c.identity.name} · version {c.identity.version}
            {d.draft.published !== undefined ? ` · version ${d.draft.published.version} published ${formatWhen(d.draft.published.at)}` : ''}
          </p>
        </div>
        <div className="xo-editor-actions">
          <span className="small" role="status">
            {dirty ? 'Unsaved changes' : `Saved ${formatWhen(d.draft.updatedAt)}`}
          </span>
          {editable ? (
            <Button variant="primary" pending={saving} disabled={!dirty} onClick={() => save()}>
              Save
            </Button>
          ) : null}
        </div>
      </header>
      {!editable ? <p className="muted small">{whyNot(props.role, 'author', 'changing an XO')}</p> : null}
      {problem !== undefined ? (
        <ProblemNotice problem={problem} {...(problem.status === 412 ? { onRetry: () => load.reload() } : {})} />
      ) : null}
      {dirty ? null : check.ready ? (
        <Banner tone="positive" title="Ready to sign and publish">
          Every example gives its expected outcome and nothing is missing.
        </Banner>
      ) : (
        <Banner tone="info" title={`${check.problems.length === 1 ? 'One thing' : `${check.problems.length} things`} still needed`}>
          <ul className="xe-needs">
            {check.problems.slice(0, 8).map((p, i) => (
              <li key={i}>
                <button type="button" className="link" onClick={() => setTab(TAB_OF(p.where))}>
                  {TABS.find((t) => t.id === TAB_OF(p.where))!.label}
                </button>
                : {p.message}
              </li>
            ))}
          </ul>
        </Banner>
      )}
      <Tabs label="Parts of the XO" idBase="xe" current={tab} onSelect={(id) => setTab(id as TabId)} items={TABS} />
      <div {...tabPanelProps('xe', tab)}>
        <fieldset className="xe-fieldset" disabled={!editable}>
          {tab === 'about' ? <About c={c} set={set} /> : null}
          {tab === 'knowledge' ? <Knowledge c={c} set={set} /> : null}
          {tab === 'decision' ? <Decision c={c} set={set} words={dirty ? {} : check.words.steps} /> : null}
          {tab === 'safety' ? <Safety c={c} set={set} words={dirty ? {} : check.words.safety} /> : null}
          {tab === 'examples' ? <Examples c={c} set={set} results={dirty ? undefined : check.examples} /> : null}
        </fieldset>
        {tab === 'interview' ? (
          dirty ? (
            <Banner tone="info" title="Save first">
              The interview builds the decision into what is saved: save your changes, then interview.
            </Banner>
          ) : (
            <XoInterview
              ws={props.ws}
              draftId={props.draftId}
              detail={d}
              editable={editable}
              onApplied={(next) => {
                setDetail(next);
                setContent(stripMeta(next));
              }}
            />
          )
        ) : null}
        {tab === 'models' ? (
          dirty ? (
            <Banner tone="info" title="Save first">
              An adapter is added to what is saved: save your changes, then add it.
            </Banner>
          ) : (
            <XoAdapters
              ws={props.ws}
              draftId={props.draftId}
              detail={d}
              editable={editable}
              onChanged={(next) => {
                setDetail(next);
                setContent(stripMeta(next));
              }}
            />
          )
        ) : null}
        {tab === 'preview' ? <Preview ws={props.ws} draftId={props.draftId} c={c} /> : null}
        {tab === 'publish' ? (
          <SignAndPublish
            ws={props.ws}
            role={props.role}
            draftId={props.draftId}
            dirty={dirty}
            detail={d}
            onChanged={(next) => {
              setDetail(next);
              setContent(stripMeta(next));
            }}
          />
        ) : null}
      </div>
    </section>
  );
}

const stripMeta = (d: DraftDetail): DraftContent => ({
  identity: d.draft.identity,
  knowledge: d.draft.knowledge,
  tree: d.draft.tree,
  safety: d.draft.safety,
  examples: d.draft.examples,
});

// ------------------------------------------------------------------------------------------------------------ about

function About(props: { c: DraftContent; set: (c: DraftContent) => void }) {
  const id = props.c.identity;
  const put = (k: keyof DraftContent['identity'], v: unknown) => props.set({ ...props.c, identity: { ...id, [k]: v } });
  return (
    <div className="xe-grid">
      <Field label="Title" hint="What people call it.">
        <TextField value={id.title} onChange={(e) => put('title', e.target.value)} maxLength={120} />
      </Field>
      <Field label="Name" hint="Lower case letters, digits and _: how the XO is known when installed.">
        <TextField value={id.name} onChange={(e) => put('name', e.target.value)} maxLength={64} />
      </Field>
      <Field label="Version" hint="Like 1.0.0. Raise it for every change you publish.">
        <TextField value={id.version} onChange={(e) => put('version', e.target.value)} maxLength={20} />
      </Field>
      <Field label="Field of work" hint="For example: customer service, motor insurance renewals.">
        <TextField value={id.domain} onChange={(e) => put('domain', e.target.value)} maxLength={200} />
      </Field>
      <Field label="What it decides" hint="One sentence.">
        <TextArea rows={2} value={id.description} onChange={(e) => put('description', e.target.value)} maxLength={1000} />
      </Field>
      <Field label="What it is for" hint="One per line.">
        <TextArea rows={3} value={id.scope.join('\n')} onChange={(e) => put('scope', lines(e.target.value))} />
      </Field>
      <Field label="What it does not do" hint="One per line. People read this before they install it.">
        <TextArea rows={3} value={id.limitations.join('\n')} onChange={(e) => put('limitations', lines(e.target.value))} />
      </Field>
      <Field label="Where it comes from" optional hint="One per line: a title, then a space and an https address if there is one.">
        <TextArea
          rows={3}
          value={id.sources.map((s) => (s.url !== undefined ? `${s.title} ${s.url}` : s.title)).join('\n')}
          onChange={(e) =>
            put(
              'sources',
              lines(e.target.value).map((l) => {
                const m = /^(.*?)\s+(https:\/\/\S+)$/.exec(l);
                return m !== null ? { title: m[1]!, url: m[2]! } : { title: l };
              }),
            )
          }
        />
      </Field>
      <p className="muted small">Written by {id.creatorDid}. Its author signs it as that identity.</p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------ knowledge

function Knowledge(props: { c: DraftContent; set: (c: DraftContent) => void }) {
  const k = props.c.knowledge;
  const put = (next: DraftContent['knowledge']) => props.set({ ...props.c, knowledge: next });
  return (
    <div className="stack">
      <p className="muted">
        What the decision rests on: each rule, practice or fact, and where it comes from. Each check in the decision can point to one.
      </p>
      <ol className="xe-list">
        {k.map((item, i) => (
          <li key={item.id} className="xe-card" aria-label={`Knowledge ${item.id}`}>
            <div className="xe-grid">
              <Field label={`${item.id}: short name`}>
                <TextField
                  value={item.label}
                  onChange={(e) => put(k.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  maxLength={200}
                />
              </Field>
              <Field label="What it says">
                <TextArea
                  rows={2}
                  value={item.text}
                  onChange={(e) => put(k.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  maxLength={4000}
                />
              </Field>
              <Field label="Where it comes from" hint="A document and its section, a law, or the desk's own practice.">
                <TextField
                  value={item.source}
                  onChange={(e) => put(k.map((x, j) => (j === i ? { ...x, source: e.target.value } : x)))}
                  maxLength={500}
                />
              </Field>
            </div>
            <Button variant="quiet" onClick={() => put(k.filter((_, j) => j !== i))}>
              Remove {item.id}
            </Button>
          </li>
        ))}
      </ol>
      <Button
        onClick={() =>
          put([
            ...k,
            {
              id: freshId(
                'K',
                k.map((x) => x.id),
                '',
              ),
              label: '',
              text: '',
              source: '',
            },
          ])
        }
      >
        Add knowledge
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------ decision

function Decision(props: { c: DraftContent; set: (c: DraftContent) => void; words: Readonly<Record<string, string>> }) {
  const t = props.c.tree;
  const setTree = (tree: DraftTree) => props.set({ ...props.c, tree: pruned(tree) });
  const facts = t.inputs;
  return (
    <div className="stack">
      <Field label="What the decision answers">
        <TextField value={t.description} onChange={(e) => setTree({ ...t, description: e.target.value })} maxLength={1000} />
      </Field>
      <h3>What it looks at</h3>
      <ol className="xe-list" aria-label="Facts the decision looks at">
        {facts.map((f, i) => (
          <li key={i} className="xe-card xe-fact">
            <Field label="Fact" hint={`Known as ${f.name}`}>
              <TextField
                value={f.description}
                onChange={(e) => {
                  const description = e.target.value;
                  // a new fact takes its name from what it is called, until the name is changed by hand
                  const auto = f.name === '' || f.name === factName(f.description) || (f.description === '' && /^fact_\d+$/.test(f.name));
                  const name = auto ? factName(description) || f.name : f.name;
                  setTree({ ...t, inputs: facts.map((x, j) => (j === i ? { ...x, description, name } : x)) });
                }}
                maxLength={500}
              />
            </Field>
            <Field label="Kind">
              <Select
                value={f.type}
                onChange={(e) => {
                  const type = e.target.value as DraftFact['type'];
                  const { enum: _e, ...rest } = f;
                  setTree({ ...t, inputs: facts.map((x, j) => (j === i ? { ...rest, type } : x)) });
                }}
                options={[
                  { value: 'number', label: 'A number' },
                  { value: 'boolean', label: 'Yes or no' },
                  { value: 'string', label: 'Text' },
                ]}
              />
            </Field>
            {f.type === 'string' ? (
              <Field label="Its values" optional hint="Comma separated, when there is a fixed list.">
                <TextField
                  value={(f.enum ?? []).join(', ')}
                  onChange={(e) => {
                    const values = e.target.value
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean);
                    const { enum: _e, ...rest } = f;
                    setTree({ ...t, inputs: facts.map((x, j) => (j === i ? (values.length > 0 ? { ...rest, enum: values } : rest) : x)) });
                  }}
                />
              </Field>
            ) : null}
            <Button variant="quiet" onClick={() => setTree({ ...t, inputs: facts.filter((_, j) => j !== i) })}>
              Remove this fact
            </Button>
          </li>
        ))}
      </ol>
      <Button
        onClick={() =>
          setTree({
            ...t,
            inputs: [
              ...facts,
              {
                name: freshId(
                  'fact',
                  facts.map((f) => f.name),
                ),
                type: 'number',
                description: '',
              },
            ],
          })
        }
      >
        Add a fact
      </Button>
      <h3>How it decides</h3>
      <p className="muted small">Each check asks one question about the facts. Yes goes one way, no the other, until an outcome.</p>
      <div className="xe-tree" role="tree" aria-label="The decision">
        <StepView id={t.start} c={props.c} setTree={setTree} words={props.words} seen={[]} />
      </div>
    </div>
  );
}

function StepView(props: {
  id: string;
  c: DraftContent;
  setTree: (t: DraftTree) => void;
  words: Readonly<Record<string, string>>;
  seen: readonly string[];
}) {
  const t = props.c.tree;
  const n = t.nodes[props.id];
  if (n === undefined) return <p className="k-error">A step “{props.id}” is missing.</p>;
  if (props.seen.includes(props.id)) return <p className="muted small">(goes back to {props.id})</p>;
  const seen = [...props.seen, props.id];
  const replace = (step: DraftStep, extra: Readonly<Record<string, DraftStep>> = {}) =>
    props.setTree({ ...t, nodes: { ...t.nodes, ...extra, [props.id]: step } });
  const rests = (
    <Field label="Rests on" optional>
      <Select
        value={n.rule ?? ''}
        onChange={(e) => {
          const { rule: _r, ...rest } = n;
          replace((e.target.value === '' ? rest : { ...rest, rule: e.target.value }) as DraftStep);
        }}
        options={[
          { value: '', label: '—' },
          ...props.c.knowledge.map((k) => ({ value: k.id, label: `${k.id}: ${k.label || k.text.slice(0, 40)}` })),
        ]}
      />
    </Field>
  );
  if (n.type === 'leaf') {
    const outcome = String(n.output['outcome'] ?? '');
    const setOut = (k: string, v: PlainValue | undefined) => {
      const { [k]: _old, ...rest } = n.output;
      replace({ ...n, output: v === undefined || v === '' ? rest : { ...rest, [k]: v } });
    };
    return (
      <div className="xe-step xe-leaf" role="treeitem" aria-label={`Outcome: ${outcome || 'not named yet'}`}>
        <strong>Outcome</strong>
        <div className="xe-grid">
          <Field label="Answer" hint="What the decision says, for example “pay now” or “needs a person”.">
            <TextField value={outcome} onChange={(e) => setOut('outcome', e.target.value)} maxLength={300} />
          </Field>
          <Checkbox
            label="A person must look at it"
            checked={n.output['needs_person'] === true}
            onChange={(v) => setOut('needs_person', v)}
          />
          <Field label="Why, in words" optional>
            <TextField value={String(n.output['reason'] ?? '')} onChange={(e) => setOut('reason', e.target.value)} maxLength={1000} />
          </Field>
          {rests}
        </div>
        <Button
          variant="quiet"
          onClick={() => {
            const taken = Object.keys(t.nodes);
            const yes = freshId('outcome', taken);
            const no = freshId('outcome', [...taken, yes]);
            const first = t.inputs[0];
            const test =
              first === undefined
                ? 'true'
                : exprOf([
                    {
                      fact: first.name,
                      op: OPS_FOR[first.type][0]!,
                      value: first.type === 'boolean' ? true : first.type === 'number' ? 0 : (first.enum?.[0] ?? ''),
                    },
                  ]);
            replace(
              { type: 'branch', test, then: yes, else: no },
              { [yes]: n, [no]: { type: 'leaf', output: { outcome: 'another outcome' } } },
            );
          }}
        >
          Add a check before this outcome
        </Button>
      </div>
    );
  }
  if (n.type === 'compute')
    return (
      <div className="xe-step" role="treeitem" aria-label="A calculation">
        <strong>Calculate</strong>
        {Object.entries(n.set).map(([k, e]) => (
          <Field key={k} label={`${k.replace(/_/g, ' ')} =`} hint="A calculation over the facts, for example amount * 0.18.">
            <TextField value={e} onChange={(ev) => replace({ ...n, set: { ...n.set, [k]: ev.target.value } })} />
          </Field>
        ))}
        <div className="xe-branch">
          <StepView {...props} id={n.next} seen={seen} />
        </div>
      </div>
    );
  return (
    <div
      className="xe-step xe-check"
      role="treeitem"
      aria-label={`Check: ${props.words[props.id] ?? conditionWords(n.test, t.inputs) ?? n.test}`}
      aria-expanded="true"
    >
      <strong>Check</strong>
      <ConditionEditor expr={n.test} facts={t.inputs} onChange={(test) => replace({ ...n, test })} />
      {props.words[props.id] !== undefined ? <p className="muted small">Reads: {props.words[props.id]}</p> : null}
      {rests}
      <div className="row">
        <Button variant="quiet" onClick={() => props.setTree({ ...t, nodes: { ...t.nodes, [props.id]: t.nodes[n.then]! } })}>
          Remove this check, keep “yes”
        </Button>
        <Button variant="quiet" onClick={() => props.setTree({ ...t, nodes: { ...t.nodes, [props.id]: t.nodes[n.else]! } })}>
          Remove this check, keep “no”
        </Button>
      </div>
      <div className="xe-branches" role="group">
        <div className="xe-branch" aria-label="If yes">
          <span className="xe-branch-label">If yes</span>
          <StepView {...props} id={n.then} seen={seen} />
        </div>
        <div className="xe-branch" aria-label="If no">
          <span className="xe-branch-label">If no</span>
          <StepView {...props} id={n.else} seen={seen} />
        </div>
      </div>
    </div>
  );
}

/** A condition as clauses joined by "and" (fact, comparison, value), or as text when it is more than that. */
function ConditionEditor(props: { expr: string; facts: readonly DraftFact[]; onChange: (expr: string) => void; label?: string }) {
  const parsed = useMemo(() => clausesOf(props.expr), [props.expr]);
  const [asText, setAsText] = useState(parsed === undefined && props.expr.trim() !== '');
  if (asText || props.facts.length === 0)
    return (
      <div className="stack">
        <Field label={props.label ?? 'Condition'} hint="Facts by name, == != < <= > >=, && for and, || for or, 'text' in quotes.">
          <TextField value={props.expr} onChange={(e) => props.onChange(e.target.value)} />
        </Field>
        {clausesOf(props.expr) !== undefined && props.facts.length > 0 ? (
          <Button variant="quiet" onClick={() => setAsText(false)}>
            Edit as choices
          </Button>
        ) : null}
      </div>
    );
  const clauses: readonly Clause[] = parsed ?? [];
  const put = (cs: readonly Clause[]) => props.onChange(exprOf(cs));
  const blank = (): Clause => {
    // the next condition is about a fact the others do not test yet
    const f = props.facts.find((x) => !clauses.some((c) => c.fact === x.name)) ?? props.facts[0]!;
    return { fact: f.name, op: OPS_FOR[f.type][0]!, value: f.type === 'boolean' ? true : f.type === 'number' ? 0 : (f.enum?.[0] ?? '') };
  };
  return (
    <div className="stack xe-condition">
      {clauses.map((cl, i) => {
        const f = props.facts.find((x) => x.name === cl.fact) ?? props.facts[0]!;
        const change = (next: Partial<Clause>) => put(clauses.map((x, j) => (j === i ? { ...x, ...next } : x)));
        return (
          <div key={i} className="xe-clause" role="group" aria-label={`Condition ${i + 1}`}>
            {i > 0 ? <span className="xe-and">and</span> : null}
            <Field label="Fact">
              <Select
                value={cl.fact}
                onChange={(e) => {
                  const nf = props.facts.find((x) => x.name === e.target.value)!;
                  change({
                    fact: nf.name,
                    op: OPS_FOR[nf.type][0]!,
                    value: nf.type === 'boolean' ? true : nf.type === 'number' ? 0 : (nf.enum?.[0] ?? ''),
                  });
                }}
                options={props.facts.map((x) => ({ value: x.name, label: x.description || x.name }))}
              />
            </Field>
            <Field label="Is">
              <Select
                value={cl.op}
                onChange={(e) => change({ op: e.target.value as Op })}
                options={OPS_FOR[f.type].map((o) => ({ value: o, label: OP_WORDS[o] }))}
              />
            </Field>
            <Field label="Value">
              {f.type === 'boolean' ? (
                <Select
                  value={cl.value === true ? 'yes' : 'no'}
                  onChange={(e) => change({ value: e.target.value === 'yes' })}
                  options={[
                    { value: 'yes', label: 'yes' },
                    { value: 'no', label: 'no' },
                  ]}
                />
              ) : f.enum !== undefined ? (
                <Select
                  value={String(cl.value)}
                  onChange={(e) => change({ value: e.target.value })}
                  options={f.enum.map((v) => ({ value: v, label: v }))}
                />
              ) : (
                <TextField
                  inputMode={f.type === 'number' ? 'decimal' : 'text'}
                  value={String(cl.value)}
                  onChange={(e) => change({ value: valueFor(f.type, e.target.value) })}
                />
              )}
            </Field>
            {clauses.length > 1 ? (
              <Button variant="quiet" onClick={() => put(clauses.filter((_, j) => j !== i))}>
                Remove
              </Button>
            ) : null}
          </div>
        );
      })}
      <div className="row">
        <Button variant="quiet" onClick={() => put([...clauses, blank()])}>
          {clauses.length === 0 ? 'Add a condition' : 'And …'}
        </Button>
        <Button variant="quiet" onClick={() => setAsText(true)}>
          Write it as text
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------ safety

function Safety(props: { c: DraftContent; set: (c: DraftContent) => void; words: Readonly<Record<string, string>> }) {
  const rules = props.c.safety;
  const t = props.c.tree;
  const outcomes = outcomesOf(t);
  // a rule may read what the decision answered as well as the facts it was given
  const facts: DraftFact[] = [
    { name: 'outcome', type: 'string', description: 'the outcome', ...(outcomes.length > 0 ? { enum: outcomes } : {}) },
    { name: 'needs_person', type: 'boolean', description: 'a person must look at it' },
    ...t.inputs,
  ];
  const put = (next: DraftContent['safety']) => props.set({ ...props.c, safety: next });
  return (
    <div className="stack">
      <p className="muted">
        A safety rule stops an answer, or warns about it, whatever the decision says: for example “never pay now without a receipt”. It is
        checked after every decision, here and wherever the XO is installed.
      </p>
      <ol className="xe-list">
        {rules.map((r, i) => (
          <li key={r.id} className="xe-card" aria-label={`Safety rule ${r.id}`}>
            <div className="xe-grid">
              <Field label={`${r.id}: what happens`}>
                <Select
                  value={r.action}
                  onChange={(e) => put(rules.map((x, j) => (j === i ? { ...x, action: e.target.value as 'block' | 'warn' } : x)))}
                  options={[
                    { value: 'block', label: 'Stop the answer' },
                    { value: 'warn', label: 'Warn about it' },
                  ]}
                />
              </Field>
              <div>
                <span className="k-label">When</span>
                <ConditionEditor
                  label="When"
                  expr={r.when}
                  facts={facts}
                  onChange={(when) => put(rules.map((x, j) => (j === i ? { ...x, when } : x)))}
                />
                {props.words[r.id] !== undefined ? <p className="muted small">Reads: {props.words[r.id]}</p> : null}
              </div>
              <Field label="What a person is told">
                <TextField
                  value={r.message}
                  onChange={(e) => put(rules.map((x, j) => (j === i ? { ...x, message: e.target.value } : x)))}
                  maxLength={500}
                />
              </Field>
            </div>
            <Button variant="quiet" onClick={() => put(rules.filter((_, j) => j !== i))}>
              Remove {r.id}
            </Button>
          </li>
        ))}
      </ol>
      <Button
        onClick={() =>
          put([
            ...rules,
            {
              id: freshId(
                'S',
                rules.map((x) => x.id),
                '',
              ),
              action: 'block',
              when: outcomes[0] !== undefined ? exprOf([{ fact: 'outcome', op: '==', value: outcomes[0] }]) : 'needs_person == false',
              message: '',
            },
          ])
        }
      >
        Add a safety rule
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------ examples

function Examples(props: { c: DraftContent; set: (c: DraftContent) => void; results: DraftDetail['check']['examples'] | undefined }) {
  const t = props.c.tree;
  const xs = props.c.examples;
  const put = (next: DraftContent['examples']) => props.set({ ...props.c, examples: next });
  const outcomes = [...outcomesOf(t), NOT_DECIDED];
  const result = (id: string) => props.results?.find((r) => r.id === id);
  return (
    <div className="stack">
      <p className="muted">
        Worked examples: the facts of a case and the outcome you expect. They are the XO’s tests: each must give its outcome before it can
        be published. Leave a fact empty, with “{NOT_DECIDED}”, to show the decision asks for it.
      </p>
      {props.results === undefined && xs.length > 0 ? <p className="small">Save to run the examples.</p> : null}
      <div className="table-wrap">
        <table className="xe-examples" aria-label="Examples">
          <thead>
            <tr>
              <th scope="col">Example</th>
              {t.inputs.map((f) => (
                <th key={f.name} scope="col">
                  {f.description || f.name}
                </th>
              ))}
              <th scope="col">Expected outcome</th>
              <th scope="col">Why</th>
              <th scope="col">Result</th>
              <th scope="col">
                <span className="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {xs.map((x, i) => {
              const r = result(x.id);
              const change = (next: Partial<(typeof xs)[number]>) => put(xs.map((y, j) => (j === i ? { ...y, ...next } : y)));
              const fact = (name: string, v: PlainValue | undefined) => {
                const { [name]: _old, ...rest } = x.input;
                change({ input: v === undefined || v === '' ? rest : { ...rest, [name]: v } });
              };
              return (
                <tr key={x.id}>
                  <th scope="row">{x.id}</th>
                  {t.inputs.map((f) => (
                    <td key={f.name}>
                      <label className="visually-hidden" htmlFor={`ex-${x.id}-${f.name}`}>
                        {`${x.id}: ${f.description || f.name}`}
                      </label>
                      {f.type === 'boolean' || f.enum !== undefined ? (
                        <select
                          id={`ex-${x.id}-${f.name}`}
                          className="k-input"
                          value={
                            x.input[f.name] === undefined
                              ? ''
                              : String(x.input[f.name] === true ? 'yes' : x.input[f.name] === false ? 'no' : x.input[f.name])
                          }
                          onChange={(e) =>
                            fact(
                              f.name,
                              e.target.value === '' ? undefined : f.type === 'boolean' ? e.target.value === 'yes' : e.target.value,
                            )
                          }
                        >
                          <option value="">—</option>
                          {(f.type === 'boolean' ? ['yes', 'no'] : f.enum!).map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={`ex-${x.id}-${f.name}`}
                          className="k-input"
                          inputMode={f.type === 'number' ? 'decimal' : 'text'}
                          value={x.input[f.name] === undefined ? '' : String(x.input[f.name])}
                          onChange={(e) => fact(f.name, e.target.value === '' ? undefined : valueFor(f.type, e.target.value))}
                        />
                      )}
                    </td>
                  ))}
                  <td>
                    <label className="visually-hidden" htmlFor={`ex-${x.id}-expected`}>{`${x.id}: expected outcome`}</label>
                    <select
                      id={`ex-${x.id}-expected`}
                      className="k-input"
                      value={x.expected}
                      onChange={(e) => change({ expected: e.target.value })}
                    >
                      {[...new Set([x.expected, ...outcomes])].filter(Boolean).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <label className="visually-hidden" htmlFor={`ex-${x.id}-why`}>{`${x.id}: why`}</label>
                    <input
                      id={`ex-${x.id}-why`}
                      className="k-input"
                      value={x.explanation ?? ''}
                      onChange={(e) => {
                        const { explanation: _e, ...rest } = x;
                        put(xs.map((y, j) => (j === i ? (e.target.value === '' ? rest : { ...rest, explanation: e.target.value }) : y)));
                      }}
                    />
                  </td>
                  <td>
                    {r === undefined ? (
                      <span className="muted small">—</span>
                    ) : r.passed ? (
                      <Badge tone="success">Gives it</Badge>
                    ) : (
                      <Badge tone="danger">{r.why ?? 'Does not give it'}</Badge>
                    )}
                  </td>
                  <td>
                    <Button variant="quiet" aria-label={`Remove ${x.id}`} onClick={() => put(xs.filter((_, j) => j !== i))}>
                      Remove
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Button
        onClick={() =>
          put([
            ...xs,
            {
              id: freshId(
                'E',
                xs.map((x) => x.id),
                '',
              ),
              input: {},
              expected: outcomesOf(t)[0] ?? '',
            },
          ])
        }
      >
        Add an example
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------ preview

const csvCell = (v: PlainValue | undefined) => {
  const s = v === undefined ? '' : v === true ? 'yes' : v === false ? 'no' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function Preview(props: { ws: string; draftId: string; c: DraftContent }) {
  const { client } = useSession();
  const t = props.c.tree;
  const sample = [
    t.inputs.map((f) => f.name).join(','),
    ...props.c.examples.slice(0, 5).map((x) => t.inputs.map((f) => csvCell(x.input[f.name])).join(',')),
  ].join('\n');
  const [csv, setCsv] = useState(sample);
  const [rows, setRows] = useState<readonly PreviewRow[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const run = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.previewXoDraft(props.ws, props.draftId, csv, props.c);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setRows(r.value);
  };
  return (
    <div className="stack">
      <p className="muted">
        Paste rows, a header line naming the facts and one row per case, or copy them from a spreadsheet. Nothing is kept.
      </p>
      <Field label="Rows to try" hint={`The facts: ${t.inputs.map((f) => f.name).join(', ')}. Yes/no and amounts as you write them.`}>
        <TextArea rows={6} value={csv} onChange={(e) => setCsv(e.target.value)} spellCheck={false} />
      </Field>
      <Button variant="primary" pending={busy} onClick={() => run()}>
        Run on these rows
      </Button>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {rows !== undefined ? (
        <div className="table-wrap">
          <table aria-label="What the XO decided">
            <thead>
              <tr>
                <th scope="col">Row</th>
                <th scope="col">Facts</th>
                <th scope="col">Outcome</th>
                <th scope="col">How it decided</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.row}>
                  <th scope="row">{r.row}</th>
                  <td className="small">
                    {Object.entries(r.facts)
                      .map(([k, v]) => `${k}: ${v === true ? 'yes' : v === false ? 'no' : String(v)}`)
                      .join(', ')}
                  </td>
                  <td>
                    {r.ok ? <strong>{r.outcome}</strong> : <span className="k-error">{r.problem}</span>}
                    {r.blocked.map((b) => (
                      <div key={b.rule}>
                        <Badge tone="danger">Stopped by {b.rule}</Badge> <span className="small">{b.message}</span>
                      </div>
                    ))}
                    {r.warned.map((b) => (
                      <div key={b.rule}>
                        <Badge tone="warning">Warning {b.rule}</Badge> <span className="small">{b.message}</span>
                      </div>
                    ))}
                  </td>
                  <td>
                    <ol className="small xe-steps">
                      {r.steps.map((s, i) => (
                        <li key={i}>
                          {s.words}: <strong>{s.held ? 'yes' : 'no'}</strong>
                          {s.rests !== undefined ? <span className="muted"> ({s.rests})</span> : null}
                        </li>
                      ))}
                    </ol>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------ sign and publish

function SignAndPublish(props: {
  ws: string;
  role: WorkspaceRole | undefined;
  draftId: string;
  dirty: boolean;
  detail: DraftDetail;
  onChanged: (d: DraftDetail) => void;
}) {
  const { client } = useSession();
  const signing = useLoad(() => client.xoDraftSigning(props.ws, props.draftId), [props.ws, props.draftId, props.detail.draft.revision]);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [done, setDone] = useState<string | undefined>(undefined);
  const [device, setDevice] = useState<{ has: boolean; lasting: boolean } | undefined>(undefined);
  const s = signing.state.phase === 'ready' ? signing.state.value : undefined;
  const keyId = s === undefined ? undefined : keyIdFor(globalThis.location?.origin ?? 'xo', s.you.signerDid);
  useEffect(() => {
    if (keyId === undefined) return;
    let live = true;
    void deviceKey(keyId).then((k) => live && setDevice({ has: k !== undefined, lasting: k?.lasting ?? true }));
    return () => {
      live = false;
    };
  }, [keyId]);
  if (props.dirty)
    return (
      <Banner tone="info" title="Save first">
        Signatures are over what is saved: save your changes, then sign.
      </Banner>
    );
  if (signing.state.phase === 'loading') return <Skeleton label="Checking who has signed" rows={2} />;
  if (signing.state.phase === 'error') return <ProblemNotice problem={signing.state.problem} onRetry={signing.reload} />;
  if (!s!.ready)
    return (
      <Banner tone="info" title="Not ready to sign yet">
        <ul>
          {s!.problems.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      </Banner>
    );
  const sg = s!;
  const author = sg.signatures.find((x) => x.role === 'creator');
  const reviewer = sg.signatures.find((x) => x.role === 'reviewer');
  const as = sg.you.canSignAs[0];
  const mayAs = as === 'creator' ? can(props.role, 'author') : can(props.role, 'review');
  const signedAlready = (as === 'creator' && author !== undefined) || (as === 'reviewer' && reviewer?.signerDid === sg.you.signerDid);

  const setUp = async () => {
    setBusy('key');
    setProblem(undefined);
    try {
      const k = await makeDeviceKey(keyId!);
      const r = await client.registerSigningKey(props.ws, k.publicKeyPem, 'made in XO Studio on this device');
      if (!r.ok && r.problem.status !== 409) return setProblem(r.problem);
      setDevice({ has: true, lasting: k.lasting });
      signing.reload();
    } catch (e) {
      setProblem({ kind: 'rejected', message: e instanceof Error ? e.message : 'this browser could not make a key' });
    } finally {
      setBusy(undefined);
    }
  };
  const sign = async () => {
    if (as === undefined || sg.signable === undefined || sg.packageId === undefined) return;
    setBusy('sign');
    setProblem(undefined);
    try {
      const signature = await signWithDeviceKey(keyId!, sg.signable);
      const r = await client.signXoDraft(props.ws, props.draftId, { role: as, packageId: sg.packageId, signature });
      if (!r.ok) return setProblem(r.problem);
      props.onChanged(r.value);
      setDone(as === 'creator' ? 'Signed as its author.' : 'Signed as its reviewer.');
    } catch (e) {
      setProblem({ kind: 'rejected', message: e instanceof Error ? e.message : 'this browser could not sign' });
    } finally {
      setBusy(undefined);
    }
  };
  const publish = async () => {
    setBusy('publish');
    setProblem(undefined);
    const r = await client.publishXoDraft(props.ws, props.draftId);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    props.onChanged(r.value);
    setDone(
      r.value.alreadyInRegistry
        ? 'This version is already published.'
        : `Published version ${r.value.draft.identity.version}. Install it from the Library to use its decision in a workflow.`,
    );
  };
  const install = async () => {
    const pkg = props.detail.draft.published?.packageId;
    if (pkg === undefined) return;
    setBusy('install');
    setProblem(undefined);
    const r = await client.installPackage(props.ws, pkg);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setDone('Installed. Its decision is ready to use in a workflow.');
  };

  return (
    <div className="stack">
      <p className="muted">
        Its author signs it, and a second person reviews and signs it. Each signs in their own browser, with a key made there that never
        leaves it; XO keeps only the public half.
      </p>
      <ul className="xe-signers" aria-label="Signatures">
        <li>
          {author !== undefined ? (
            <Badge tone="success">Signed by its author</Badge>
          ) : (
            <Badge tone="neutral">Its author has not signed</Badge>
          )}{' '}
          <span className="small">{author !== undefined ? `${author.signerDid}, ${formatWhen(author.at)}` : sg.author}</span>
        </li>
        <li>
          {reviewer !== undefined ? (
            <Badge tone="success">Signed by a reviewer</Badge>
          ) : (
            <Badge tone="neutral">No reviewer has signed</Badge>
          )}{' '}
          {reviewer !== undefined ? <span className="small">{`${reviewer.signerDid}, ${formatWhen(reviewer.at)}`}</span> : null}
        </li>
      </ul>
      {as !== undefined && mayAs && !signedAlready ? (
        device?.has !== true || sg.you.keys === 0 ? (
          <div className="stack">
            <p className="small">To sign, this browser makes your signing key and registers its public half in this workspace.</p>
            <Button pending={busy === 'key'} onClick={() => setUp()}>
              Set up signing on this device
            </Button>
          </div>
        ) : !sg.you.inForce ? (
          <p className="small">Your new key comes into force after the waiting time for a second key; an admin can see it in Settings.</p>
        ) : (
          <Button variant="primary" pending={busy === 'sign'} onClick={() => sign()}>
            {as === 'creator' ? 'Sign as its author' : 'Sign as its reviewer'}
          </Button>
        )
      ) : as !== undefined && !mayAs ? (
        <p className="muted small">
          {whyNot(props.role, as === 'creator' ? 'author' : 'review', as === 'creator' ? 'signing as its author' : 'signing as a reviewer')}
        </p>
      ) : null}
      {device !== undefined && device.has && !device.lasting ? (
        <p className="small">This browser does not keep keys after you close it: you will set up signing again next time.</p>
      ) : null}
      {can(props.role, 'publish') ? (
        <Button variant={author !== undefined ? 'primary' : 'secondary'} pending={busy === 'publish'} onClick={() => publish()}>
          Publish to the workspace
        </Button>
      ) : (
        <p className="muted small">{whyNot(props.role, 'publish', 'publishing XOs')}</p>
      )}
      {props.detail.draft.published !== undefined && can(props.role, 'author') ? (
        <Button pending={busy === 'install'} onClick={() => install()}>
          Install version {props.detail.draft.published.version}
        </Button>
      ) : null}
      {done !== undefined ? (
        <p role="status" className="small">
          {done}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
