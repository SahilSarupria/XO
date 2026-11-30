import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createServer } from 'node:http';
import { needMatchingMarkdown, needMatchingPrompt, scoreNeedMatching, type NeedMatchingSet, type NeedModel } from '@xo/pre-execution';
import { clarify, measureCompile, proposeEvidenceVocabulary } from '@xo/compiler';
import {
  AutomationEngine,
  CronTrigger,
  FileDropTrigger,
  FileAnchorSink,
  HashChainLedger,
  ScheduleTrigger,
  TreeSandbox,
  WebhookAnchorSink,
  WebhookDelivery,
  WebhookTrigger,
  deliverOutbox,
  networkNamespaceAvailable,
  readAnchorFile,
  renderMetrics,
  verifyAgainstAnchors,
  type AnchorSink,
  type Trigger,
} from '@xo/automation';
import {
  buildArms,
  buildGoldXo,
  buildReport,
  compileManual,
  compilerGap,
  freightClaimWorkflow,
  generateEvalTasks,
  generateAbstentionTasks,
  seedEvidenceVocabulary,
  anonymizeRecon,
  learnPayerAliases,
  verifyAnonymisation,
  compileReconciliationManual,
  generateReconDataset,
  parseCsv,
  reconcile,
  reconScoreMarkdown,
  RECON_ACTIONS,
  RECON_SYNTH_MATCHER_CONFIG,
  scoreRecon,
  toCsv,
  type ReconAction,
  compilerRobustness,
  ANSWER_KEYS,
  answerKeyModel,
  PAYMENTS_KEY,
  robustnessMarkdown,
  providerClauseModel,
  generateMissingFactTasks,
  generateHardMissingTasks,
  manualMarkdown,
  renderMarkdown,
  renderComparison,
  type EvalReport,
  runEval,
  EvalAbortedError,
  PacedProvider,
  type EvalRecord,
  isTransportError,
  scorePackage,
  SimulatedModel,
  type ArmId,
} from '@xo/ab-eval';
import { createCapabilityLayer, parseTrees, XoExecutor } from '@xo/capability-layer';
import { OUTPUT_CONTRACT } from '@xo/ab-eval';
import type { CommandRegistry } from '../../command-registry.js';
import { resolveOperatorProvider } from './operator-provider.js';

const SUBSYSTEM = 'layer';
const flag = (f: Readonly<Record<string, string | boolean>>, n: string): string | undefined =>
  typeof f[n] === 'string' ? (f[n] as string) : undefined;
process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EPIPE') throw e; // `xo ... | head` closing the pipe is not an error
});
const out = (s: string): void => void process.stdout.write(`${s}\n`);
const fail = (s: string): number => (process.stderr.write(`error: ${s}\n`), 1);

/** Cheapest set that still answers "does XO beat the same model alone / with the whole manual pasted in?" (+ the free router arm). */
const LEAN_ARMS: ArmId[] = ['plain', 'dump', 'xo_tools', 'xo_router'];
const ALL_ARMS: ArmId[] = ['plain', 'prompt', 'dump', 'xo_context', 'xo_tools', 'xo_tools_grounded', 'xo_tools_classified', 'xo_router'];

export function registerCommands(registry: CommandRegistry): void {
  registry.declareSubsystem(SUBSYSTEM, 'detachable intelligence layer: ask, A/B evaluation, compiler gap, unattended desk');

  registry.register({
    name: 'ab-eval',
    subsystem: SUBSYSTEM,
    usage:
      'xo ab-eval [--arms plain,prompt,dump,xo_context,xo_tools,xo_router] [--trials n] [--concurrency n] [--limit n]\n' +
      '           [--seed n] [--style standard|variant] [--task-set main|abstain|missing|hard] [--per-category n] [--preset lean] [--rpm n] [--resume] [--include-compiled] [--price-in <usd/Mtok>] [--price-out <usd/Mtok>] [--out <dir>] [--self-test]\n' +
      '                                         A/B the Halvorsen freight scenario. Model/provider come from the environment:\n' +
      '                                         XO_MODEL, XO_PROVIDER (default anthropic) and the provider API key variable.\n' +
      '                                         --self-test uses simulated models to validate the harness (NOT a measurement).',
    run: async (args) => {
      if (args.positionals.length > 0)
        return fail(`unexpected argument(s): ${args.positionals.join(' ')} — flags need two dashes (e.g. --task-set abstain)`);
      const selfTest = args.flags['self-test'] === true;
      const seedFlag = flag(args.flags, 'seed');
      const styleFlag = flag(args.flags, 'style') ?? 'standard';
      if (styleFlag !== 'standard' && styleFlag !== 'variant') return fail('--style must be "standard" or "variant"');
      if (seedFlag !== undefined && !Number.isInteger(Number(seedFlag))) return fail('--seed must be an integer');
      const taskSet = flag(args.flags, 'task-set') ?? 'main';
      if (taskSet !== 'main' && taskSet !== 'abstain' && taskSet !== 'missing' && taskSet !== 'hard')
        return fail('--task-set must be "main", "abstain", "missing" or "hard"');
      let tasks =
        taskSet === 'hard'
          ? generateHardMissingTasks(
              seedFlag !== undefined ? Number(seedFlag) : undefined,
              styleFlag,
              Number(flag(args.flags, 'per-category') ?? '6'),
            )
          : taskSet === 'missing'
            ? generateMissingFactTasks(
                seedFlag !== undefined ? Number(seedFlag) : undefined,
                styleFlag,
                Number(flag(args.flags, 'per-category') ?? '12'),
              )
            : taskSet === 'abstain'
              ? generateAbstentionTasks(seedFlag !== undefined ? Number(seedFlag) : undefined, styleFlag)
              : generateEvalTasks(seedFlag !== undefined ? Number(seedFlag) : undefined, styleFlag);
      const limit = Number(flag(args.flags, 'limit') ?? '0');
      if (limit > 0) tasks = tasks.filter((_, i) => i % Math.ceil(tasks.length / limit) === 0).slice(0, limit);
      const gold = buildGoldXo();
      const includeCompiled = args.flags['include-compiled'] === true;
      const compiled = includeCompiled ? (await compileManual()).bundle : undefined;
      // domain vocabulary for evidence checking comes from the Business Knowledge Base, never from the runtime or the trees
      const { lexicon } = await seedEvidenceVocabulary();
      let provider, providerId: string, model: string;
      if (selfTest) {
        const sim = new SimulatedModel(tasks);
        provider = sim;
        providerId = sim.id;
        model = 'sim-1';
      } else {
        const op = resolveOperatorProvider();
        if (!op.ok) return fail(op.error);
        ({ provider, providerId, model } = op.value);
      }
      const rpmFlag = flag(args.flags, 'rpm');
      const rpm = rpmFlag !== undefined ? Number(rpmFlag) : providerId === 'gemini' ? 4 : 0; // 4/min fits the strictest free tier (5 RPM); raise with --rpm (e.g. 12 for flash-lite); 0 disables
      if (!Number.isFinite(rpm) || rpm < 0) return fail('--rpm must be a non-negative number');
      if (rpm > 0) provider = new PacedProvider(provider, rpm);
      const goldClassified = buildGoldXo({ classification: true });
      // fully self-serve configuration: ask the model to propose the vocabulary for the compiled tree (validated mechanically; unreviewed)
      let proposedLexicon;
      if (compiled !== undefined && !selfTest) {
        const compiledTrees =
          parseTrees(JSON.parse(new TextDecoder().decode(compiled.components.find((c) => c.kind === 'decision_trees')!.data))) ?? [];
        const proposal = await proposeEvidenceVocabulary(compiledTrees, providerClauseModel(provider, model));
        proposedLexicon = (await seedEvidenceVocabulary(proposal.entries, undefined, 'freight-desk-proposed', 'model')).lexicon;
        const outDirForProposal = flag(args.flags, 'out');
        if (outDirForProposal !== undefined) {
          mkdirSync(outDirForProposal, { recursive: true });
          writeFileSync(join(outDirForProposal, 'proposed-vocabulary.json'), JSON.stringify(proposal, null, 2));
        }
      }
      if (compiled !== undefined && selfTest) proposedLexicon = lexicon; // plumbing only: the simulated model cannot propose vocabulary
      const arms = buildArms({
        provider,
        model,
        gold,
        goldClassified,
        ...(compiled !== undefined ? { compiled } : {}),
        lexicon,
        ...(proposedLexicon !== undefined ? { proposedLexicon } : {}),
      });
      const preset = flag(args.flags, 'preset');
      if (preset !== undefined && preset !== 'lean') return fail('--preset must be "lean"');
      const want = (flag(args.flags, 'arms')?.split(',') ?? [
        ...(preset === 'lean' ? LEAN_ARMS : ALL_ARMS),
        ...(includeCompiled
          ? (['compiled_context', 'compiled_tools_grounded', 'compiled_tools_hinted', 'compiled_tools_proposed'] as ArmId[])
          : []),
      ]) as ArmId[];
      const unknown = want.filter((a) => arms[a] === undefined);
      if (unknown.length > 0) return fail(`unknown arm(s): ${unknown.join(', ')}`);
      const trials = Math.max(1, Number(flag(args.flags, 'trials') ?? '1'));
      const outDirEarly = flag(args.flags, 'out');
      let last = 0;
      const partialPath = outDirEarly !== undefined ? join(resolve(outDirEarly), 'records.partial.jsonl') : undefined;
      let resume: EvalRecord[] = [];
      if (partialPath !== undefined) {
        await mkdir(resolve(outDirEarly as string), { recursive: true });
        if (args.flags['resume'] === true && existsSync(partialPath))
          resume = readFileSync(partialPath, 'utf8')
            .split('\n')
            .filter((l) => l.trim() !== '')
            .map((l) => JSON.parse(l) as EvalRecord);
        else if (existsSync(partialPath)) await writeFile(partialPath, '');
        if (resume.length > 0) process.stderr.write(`  resuming: ${resume.length} saved records will not be re-run\n`);
      }
      let records;
      try {
        records = await runEval({
          arms: want.map((a) => arms[a]),
          tasks,
          trials,
          concurrency: Number(flag(args.flags, 'concurrency') ?? (providerId === 'gemini' ? '2' : '4')),
          resume,
          onProgress: (done, total, rec) => {
            if (partialPath !== undefined && !isTransportError(rec) && !resume.includes(rec))
              appendFileSync(partialPath, `${JSON.stringify({ ...rec, run: { ...rec.run, rawText: rec.run.rawText.slice(0, 2000) } })}\n`);
            if (done === total || done - last >= Math.max(1, Math.floor(total / 20))) {
              last = done;
              process.stderr.write(`\r  ${done}/${total}`);
            }
          },
        });
      } catch (e) {
        process.stderr.write('\n');
        if (e instanceof EvalAbortedError) return fail(`INVALID RUN — no results produced. ${e.message}`);
        throw e;
      }
      process.stderr.write('\n');
      // An arm that produced no answer and made no model call did not run at all (e.g. compiled_context without --include-compiled).
      const deadArms = [...new Set(records.map((r) => r.arm))].filter((a) =>
        records.filter((r) => r.arm === a).every((r) => r.run.error !== undefined && r.run.modelCalls === 0),
      );
      if (deadArms.length > 0)
        return fail(
          `INVALID RUN — arm(s) ${deadArms.join(', ')} produced no result and made no model call: ${records.find((r) => r.arm === deadArms[0])?.run.error ?? 'unknown error'}. ` +
            `(compiled_context needs --include-compiled.)`,
        );
      const failedCalls = records.filter(isTransportError);
      const modelCalls = records.filter((r) => r.run.path === 'model').length;
      if (failedCalls.length > 0 && failedCalls.length / Math.max(1, modelCalls) > 0.02) {
        const outDir0 = flag(args.flags, 'out');
        if (outDir0 !== undefined) {
          await mkdir(resolve(outDir0), { recursive: true });
          await writeFile(join(outDir0, 'records.invalid.jsonl'), records.map((r) => JSON.stringify(r)).join('\n'));
        }
        return fail(
          `INVALID RUN — ${failedCalls.length}/${modelCalls} model calls failed at the transport level (not wrong answers). ` +
            `First error: ${(failedCalls[0]?.run.error ?? '').replace(/\s+/g, ' ').slice(0, 1500)}`,
        );
      }
      const pin = flag(args.flags, 'price-in');
      const pout = flag(args.flags, 'price-out');
      const report = buildReport(
        records,
        {
          model,
          provider: providerId,
          date: new Date().toISOString().slice(0, 10),
          trials,
          selfTest,
          taskSet: `${taskSet} set, seed ${seedFlag ?? 'default'}, ${styleFlag} phrasing`,
        },
        pin !== undefined && pout !== undefined ? { inputPerMTok: Number(pin), outputPerMTok: Number(pout) } : undefined,
      );
      const md = renderMarkdown(report);
      const outDir = flag(args.flags, 'out');
      if (outDir !== undefined) {
        await mkdir(resolve(outDir), { recursive: true });
        await writeFile(join(outDir, 'report.md'), md);
        await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
        await writeFile(
          join(outDir, 'records.jsonl'),
          records.map((r) => JSON.stringify({ ...r, run: { ...r.run, rawText: r.run.rawText.slice(0, 2000) } })).join('\n'),
        );
      }
      out(md);
      return 0;
    },
  });

  registry.register({
    name: 'ab-compare',
    subsystem: SUBSYSTEM,
    usage:
      'xo ab-compare <dirA> <dirB> [...]   Side-by-side of ab-eval output directories (each holds report.json), e.g. the same arms on two models.\n' +
      '                                     Reads measured reports only; label = directory name.',
    run: async (args) => {
      const dirs = args.positionals.slice(0);
      if (dirs.length < 2) return fail('give at least two ab-eval output directories');
      const reports: { label: string; report: EvalReport }[] = [];
      for (const d of dirs) {
        const f = join(resolve(d), 'report.json');
        if (!existsSync(f)) return fail(`no report.json in ${d}`);
        reports.push({ label: d.replace(/\/+$/, '').split('/').pop() ?? d, report: JSON.parse(readFileSync(f, 'utf8')) as EvalReport });
      }
      out(renderComparison(reports));
      return 0;
    },
  });

  registry.register({
    name: 'compiler-gap',
    subsystem: SUBSYSTEM,
    usage:
      'xo compiler-gap [--json] [--seed n] [--style standard|variant]\n' +
      '                                     Compile the Halvorsen manual and score the result against the hand-authored gold XO (no model needed).\n' +
      '                                     --seed picks a fresh task set; --style variant re-words the claims (held-out phrasing).',
    run: async (args) => {
      const seedFlag = flag(args.flags, 'seed');
      const styleFlag = flag(args.flags, 'style') ?? 'standard';
      if (styleFlag !== 'standard' && styleFlag !== 'variant') return fail('--style must be "standard" or "variant"');
      if (seedFlag !== undefined && !Number.isInteger(Number(seedFlag))) return fail('--seed must be an integer');
      const tasks = generateEvalTasks(seedFlag !== undefined ? Number(seedFlag) : undefined, styleFlag);
      const gold = scorePackage(buildGoldXo(), tasks);
      const { bundle } = await compileManual();
      const gap = compilerGap(gold, scorePackage(bundle, tasks));
      if (args.flags['json'] === true) out(JSON.stringify(gap, null, 2));
      else {
        out('Compiler vs gold XO (Halvorsen claims desk)');
        for (const c of gap.checks)
          out(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.name.padEnd(40)} target ${c.target.padEnd(8)} actual ${c.actual}`);
        out(gap.passed ? '\ncompiled XO meets the parity bar' : '\ncompiled XO does NOT yet meet the parity bar');
      }
      return gap.passed ? 0 : 2;
    },
  });

  registry.register({
    name: 'compiler-robustness',
    subsystem: SUBSYSTEM,
    usage:
      'xo compiler-robustness [--mode pattern|model-assisted] [--answer-key] [--confirm-no-rule] [--rpm n] [--json]\n' +
      '                                         Does the compiler still work when the SAME rules are written differently? Compiles the original freight manual and two\n' +
      '                                         rewritten ones, then scores each compiled tree against the unchanged oracle with perfect facts.\n' +
      '                                         pattern (default) needs no model. model-assisted lets the model from the environment propose the clauses the patterns missed;\n' +
      '                                         every proposal is still checked deterministically before it is used.\n' +
      '                                         --answer-key answers from the careful-reader keys instead of a model (offline, G-3); --confirm-no-rule stands for the\n' +
      '                                         review step, where a person confirms each sentence the model said states no rule.',
    run: async (args) => {
      const mode = flag(args.flags, 'mode') ?? 'pattern';
      if (mode !== 'pattern' && mode !== 'model-assisted') return fail('--mode must be "pattern" or "model-assisted"');
      let clauseModel;
      const confirmNoRule = args.flags['confirm-no-rule'] === true;
      if (mode === 'model-assisted' && args.flags['answer-key'] === true)
        clauseModel = answerKeyModel({ ...ANSWER_KEYS['policy-memo'], ...ANSWER_KEYS['playbook'] });
      else if (mode === 'model-assisted') {
        const op = resolveOperatorProvider();
        if (!op.ok) return fail(op.error);
        const rpmFlag = flag(args.flags, 'rpm');
        const rpm = rpmFlag !== undefined ? Number(rpmFlag) : op.value.providerId === 'gemini' ? 4 : 0;
        const provider = rpm > 0 ? new PacedProvider(op.value.provider, rpm) : op.value.provider;
        clauseModel = providerClauseModel(provider, op.value.model);
      }
      const rows = await compilerRobustness({ mode, confirmNoRule, ...(clauseModel !== undefined ? { model: clauseModel } : {}) });
      if (args.flags['json'] === true) out(JSON.stringify(rows, null, 2));
      else out(robustnessMarkdown(rows));
      return rows.every((r) => r.agreement.pass === r.agreement.total) ? 0 : 2;
    },
  });

  registry.register({
    name: 'need-matching',
    subsystem: SUBSYSTEM,
    usage:
      'xo need-matching --set <file> [--mode words|meaning] [--rpm n] [--json]\n' +
      "                                         G-2b: how well needs, in a person's words, are matched to a catalogue. Scores a labelled set (packages/evaluation/sets/\n" +
      '                                         need-matching.json, or a blind set in its schema). words (default) runs the free tiers only; meaning also asks the model\n' +
      '                                         from the environment for what they leave, and shows only the proposals the deterministic checks pass.',
    run: async (args) => {
      const file = flag(args.flags, 'set');
      if (file === undefined) return fail('give --set <file>: a labelled set (xo.need-matching-set.v1)');
      const mode = flag(args.flags, 'mode') ?? 'words';
      if (mode !== 'words' && mode !== 'meaning') return fail('--mode must be "words" or "meaning"');
      let model: NeedModel | undefined;
      if (mode === 'meaning') {
        const op = resolveOperatorProvider();
        if (!op.ok) return fail(op.error);
        const rpmFlag = flag(args.flags, 'rpm');
        const rpm = rpmFlag !== undefined ? Number(rpmFlag) : op.value.providerId === 'gemini' ? 4 : 0;
        const provider = rpm > 0 ? new PacedProvider(op.value.provider, rpm) : op.value.provider;
        model = async (ask) =>
          (
            await provider.complete({
              model: op.value.model,
              messages: [{ role: 'user', content: needMatchingPrompt(ask) }],
              maxOutputTokens: 300,
              temperature: 0,
            })
          ).text;
      }
      const rows = await scoreNeedMatching(JSON.parse(readFileSync(file, 'utf8')) as NeedMatchingSet, model);
      if (args.flags['json'] === true) out(JSON.stringify(rows, null, 2));
      else out(needMatchingMarkdown(rows));
      return 0;
    },
  });

  registry.register({
    name: 'recon-synth',
    subsystem: SUBSYSTEM,
    usage:
      'xo recon-synth --out <dir> [--seed n] [--n 200]\n                                         Write a synthetic reconciliation dataset (ledger.csv, bank.csv, labels.csv) with ground truth, to try the tooling before using real exports.',
    run: async (args) => {
      const out0 = flag(args.flags, 'out');
      if (out0 === undefined) return fail('give --out <dir>');
      const d = generateReconDataset(Number(flag(args.flags, 'seed') ?? '7'), Number(flag(args.flags, 'n') ?? '200'));
      mkdirSync(out0, { recursive: true });
      writeFileSync(join(out0, 'ledger.csv'), toCsv(d.ledger as never, ['id', 'reference', 'payer', 'expectedAmount', 'dueDate']));
      writeFileSync(join(out0, 'bank.csv'), toCsv(d.bank as never, ['id', 'date', 'amount', 'narration']));
      writeFileSync(join(out0, 'labels.csv'), toCsv(d.labels as never, ['creditId', 'ledgerId', 'action']));
      writeFileSync(join(out0, 'matcher-config.json'), JSON.stringify(RECON_SYNTH_MATCHER_CONFIG, null, 2));
      out(`wrote ${d.ledger.length} ledger rows, ${d.bank.length} bank credits and labels to ${out0}`);
      return 0;
    },
  });

  registry.register({
    name: 'recon-eval',
    subsystem: SUBSYSTEM,
    usage:
      'xo recon-eval --data <dir> [--config matcher-config.json] [--json]\n' +
      '                                         Run the deterministic reference engine over ledger.csv + bank.csv and score it against labels.csv (written by a person who\n' +
      '                                         has not seen the engine). The number that matters is false matches: it must be 0. Exit 2 if any.',
    run: async (args) => {
      const dir = flag(args.flags, 'data');
      if (dir === undefined) return fail('give --data <dir> with ledger.csv, bank.csv and labels.csv');
      for (const f of ['ledger.csv', 'bank.csv', 'labels.csv']) if (!existsSync(join(dir, f))) return fail(`missing ${join(dir, f)}`);
      const ledger = parseCsv(readFileSync(join(dir, 'ledger.csv'), 'utf8')).map((r) => ({
        id: r['id']!,
        reference: r['reference']!,
        payer: r['payer']!,
        expectedAmount: Number(r['expectedAmount']),
        dueDate: r['dueDate']!,
      }));
      const bank = parseCsv(readFileSync(join(dir, 'bank.csv'), 'utf8')).map((r) => ({
        id: r['id']!,
        date: r['date']!,
        amount: Number(r['amount']),
        narration: r['narration']!,
      }));
      const labels = parseCsv(readFileSync(join(dir, 'labels.csv'), 'utf8')).map((r) => ({
        creditId: r['creditId']!,
        ledgerId: r['ledgerId'] ?? '',
        action: r['action'] as ReconAction,
      }));
      const cfgPath =
        flag(args.flags, 'config') ?? (existsSync(join(dir, 'matcher-config.json')) ? join(dir, 'matcher-config.json') : undefined);
      const cfg = cfgPath !== undefined ? (JSON.parse(readFileSync(cfgPath, 'utf8')) as object) : {};
      const bad = labels.filter((l) => !RECON_ACTIONS.includes(l.action));
      if (bad.length > 0)
        return fail(
          `labels.csv has unknown action(s): ${[...new Set(bad.map((b) => b.action))].join(', ')} (allowed: ${RECON_ACTIONS.join(', ')})`,
        );
      const score = scoreRecon(reconcile(bank, ledger, cfg), labels);
      if (args.flags['json'] === true) out(JSON.stringify(score, null, 2));
      else out(reconScoreMarkdown(score));
      return score.falseMatches === 0 ? 0 : 2;
    },
  });

  registry.register({
    name: 'recon-anonymize',
    subsystem: SUBSYSTEM,
    usage:
      'xo recon-anonymize --in <dir> --out <dir> --salt <secret> [--aliases aliases.json] [--config matcher-config.json]\n' +
      '                                         Pseudonymise payer names and references (also inside narrations), mask long digit runs and e-mails. Keeps amounts and dates.\n' +
      "                                         It cannot remove a person's name typed into free text: read the output before sending it to any model.",
    run: async (args) => {
      const inDir = flag(args.flags, 'in');
      const outDir = flag(args.flags, 'out');
      const salt = flag(args.flags, 'salt');
      if (inDir === undefined || outDir === undefined || salt === undefined) return fail('give --in <dir> --out <dir> --salt <secret>');
      const ledger = parseCsv(readFileSync(join(inDir, 'ledger.csv'), 'utf8')).map((r) => ({
        id: r['id']!,
        reference: r['reference']!,
        payer: r['payer']!,
        expectedAmount: Number(r['expectedAmount']),
        dueDate: r['dueDate']!,
      }));
      const bank = parseCsv(readFileSync(join(inDir, 'bank.csv'), 'utf8')).map((r) => ({
        id: r['id']!,
        date: r['date']!,
        amount: Number(r['amount']),
        narration: r['narration']!,
      }));
      const labels = existsSync(join(inDir, 'labels.csv'))
        ? parseCsv(readFileSync(join(inDir, 'labels.csv'), 'utf8')).map((r) => ({
            creditId: r['creditId']!,
            ledgerId: r['ledgerId'] ?? '',
            action: r['action'] as ReconAction,
          }))
        : [];
      const aliasesPath = flag(args.flags, 'aliases');
      const aliases = aliasesPath !== undefined ? (JSON.parse(readFileSync(aliasesPath, 'utf8')) as Record<string, string[]>) : undefined;
      const a = anonymizeRecon({ ledger, bank, labels }, { salt, ...(aliases !== undefined ? { payerAliases: aliases } : {}) });
      // anonymisation must not change what the engine decides; if it does, nothing is written
      const cfgPath0 = flag(args.flags, 'config');
      const beforeCfg =
        cfgPath0 !== undefined
          ? (JSON.parse(readFileSync(cfgPath0, 'utf8')) as object)
          : { payerAliases: { ...learnPayerAliases(ledger, bank), ...(aliases ?? {}) } };
      const check = verifyAnonymisation(reconcile(bank, ledger, beforeCfg), reconcile(a.bank, a.ledger, {}));
      if (check.changed > 0)
        return fail(
          `anonymising changed the engine's decision on ${check.changed} credit(s) (e.g. ${check.examples.join(', ')}); nothing written. Pass --aliases with the payers' real abbreviations, or check the narrations.`,
        );
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'ledger.csv'), toCsv(a.ledger as never, ['id', 'reference', 'payer', 'expectedAmount', 'dueDate']));
      writeFileSync(join(outDir, 'bank.csv'), toCsv(a.bank as never, ['id', 'date', 'amount', 'narration']));
      if (labels.length > 0) writeFileSync(join(outDir, 'labels.csv'), toCsv(a.labels as never, ['creditId', 'ledgerId', 'action']));
      out(
        `anonymised ${a.ledger.length} ledger rows and ${a.bank.length} credits to ${outDir}. Keep the real files private; the payer map is not written.`,
      );
      return 0;
    },
  });

  registry.register({
    name: 'recon-compile',
    subsystem: SUBSYSTEM,
    usage:
      'xo recon-compile [--mode pattern|model-assisted] [--answer-key] [--confirm-no-rule] [--rpm n] [--json]\n' +
      '                                         Compile the payments desk manual into decision logic and score it against the desk oracle (perfect facts). A second domain for the compiler.',
    run: async (args) => {
      const mode = flag(args.flags, 'mode') ?? 'pattern';
      if (mode !== 'pattern' && mode !== 'model-assisted') return fail('--mode must be "pattern" or "model-assisted"');
      let clauseModel;
      const confirmNoRule = args.flags['confirm-no-rule'] === true;
      if (mode === 'model-assisted' && args.flags['answer-key'] === true) clauseModel = answerKeyModel(PAYMENTS_KEY);
      else if (mode === 'model-assisted') {
        const op = resolveOperatorProvider();
        if (!op.ok) return fail(op.error);
        const rpmFlag = flag(args.flags, 'rpm');
        const rpm = rpmFlag !== undefined ? Number(rpmFlag) : op.value.providerId === 'gemini' ? 4 : 0;
        clauseModel = providerClauseModel(rpm > 0 ? new PacedProvider(op.value.provider, rpm) : op.value.provider, op.value.model);
      }
      const r = await compileReconciliationManual({ mode, confirmNoRule, ...(clauseModel !== undefined ? { model: clauseModel } : {}) });
      if (args.flags['json'] === true) out(JSON.stringify(r, null, 2));
      else
        out(
          `${r.mode}: understood ${r.recognized}/${r.decisionSentences} rule sentences${r.acceptedFromModel ? ` (${r.acceptedFromModel} proposed by the model, checked)` : ''}, ${r.openForReview} open for review, tree ${r.treeBuilt ? `built (${r.inputs} inputs)` : 'none'}, oracle agreement ${r.agreement.pass}/${r.agreement.total}`,
        );
      return r.agreement.pass === r.agreement.total ? 0 : 2;
    },
  });

  registry.register({
    name: 'compile-review',
    subsystem: SUBSYSTEM,
    usage:
      'xo compile-review <manual.md> [--json]\n' +
      '                                     Compile a manual (no model) and list what the compiler could not work out as plain-English questions, with timing and quality numbers. Exit 2 while blocking questions remain.',
    run: async (args) => {
      const file = args.positionals[0];
      if (file === undefined) return fail('give the path of a manual (.md or .txt)');
      if (!existsSync(file)) return fail(`no such file: ${file}`);
      const text = readFileSync(file, 'utf8');
      const { artifacts, report } = await measureCompile(text, file.replace(/^.*\//, '').replace(/\.[^.]+$/, ''), file);
      const questions = clarify({
        program: artifacts.program,
        recognized: [],
        unrecognized: artifacts.review.unrecognized,
        decisionSentences: artifacts.review.decisionSentences,
      });
      if (args.flags['json'] === true) out(JSON.stringify({ report, questions }, null, 2));
      else {
        const q = report.quality;
        out(
          `Understood ${q.understood} of ${q.decisionSentences} rule sentences (${Math.round(q.understoodRatio * 100)}%) in ${report.compileMs} ms`,
        );
        out(
          `${q.rules} rules, ${q.inputs} inputs, ${q.blockingQuestions} blocking question(s), ${questions.length - q.blockingQuestions} optional`,
        );
        questions.forEach((x, i) =>
          out(
            `\n${i + 1}. [${x.blocking ? 'needs an answer' : 'optional'}] ${x.prompt}${x.suggestion !== undefined ? `\n   suggested: ${x.suggestion}` : ''}`,
          ),
        );
        if (questions.length === 0) out('\nNothing left to ask.');
      }
      return questions.some((x) => x.blocking) ? 2 : 0;
    },
  });

  registry.register({
    name: 'ask',
    subsystem: SUBSYSTEM,
    usage:
      'xo ask --text "<claim text>" [--facts \'<json>\'] [--json]\n                                         Adjudicate one freight claim through the gold XO. Structured --facts are solved locally with no model.',
    run: async (args) => {
      const text = flag(args.flags, 'text') ?? '';
      const factsRaw = flag(args.flags, 'facts');
      if (text === '' && factsRaw === undefined) return fail('give --text and/or --facts');
      let facts: Record<string, unknown> | undefined;
      if (factsRaw !== undefined) {
        try {
          facts = JSON.parse(factsRaw) as Record<string, unknown>;
        } catch {
          return fail('--facts must be a JSON object');
        }
      }
      const bundle = buildGoldXo();
      const layer = createCapabilityLayer(bundle, { host: { family: 'claude', capabilities: ['chat', 'tool_use'] } });
      const op = resolveOperatorProvider();
      const trees = JSON.parse(new TextDecoder().decode(bundle.components.find((c) => c.kind === 'decision_trees')!.data));
      const exec = new XoExecutor(
        layer,
        {
          preamble: OUTPUT_CONTRACT,
          knowledgeK: 9,
          temperature: 0,
          ...(op.ok ? { provider: op.value.provider, model: op.value.model } : {}),
        },
        trees,
      );
      const r = await exec.execute({ text: text || JSON.stringify(facts), ...(facts !== undefined ? { facts } : {}) });
      if (args.flags['json'] === true) out(JSON.stringify(r, null, 2));
      else {
        out(
          `path: ${r.path}   model calls: ${r.modelCalls}   tokens: ${r.usage.inputTokens}+${r.usage.outputTokens}   ${r.latencyMs.toFixed(1)} ms`,
        );
        out(`result: ${JSON.stringify(r.output)}`);
        for (const s of r.ruleTrace) out(`  · ${s}`);
        if (r.overridden) out('  ! safety gate overrode the proposed output');
        if (r.error) out(`note: ${r.error}${op.ok ? '' : ` (${op.error})`}`);
      }
      return r.output === null ? 2 : 0;
    },
  });

  registry.register({
    name: 'desk',
    subsystem: SUBSYSTEM,
    usage:
      'xo desk --state <dir> [--inbox <dir>] [--webhook-port <n>] [--webhook-host <h>] [--every-ms <n>] [--cron "<m h dom mon dow>"]\n' +
      '        [--metrics-port <n>] [--anchor-file <path outside --state>] [--model-fallback] [--duration-sec <n>]\n' +
      '                                         Run the freight claims desk unattended: triggers → sandboxed evaluation → outbox lanes → ledger.\n' +
      '                                         Webhook secret is read from XO_WEBHOOK_SECRET (never a flag). --model-fallback lets free-text\n' +
      '                                         claims use the operator-configured model; without it they go to a human. Requires a network\n' +
      '                                         namespace for the sandbox unless XO_SANDBOX_NETWORK=guard (in-worker guard, NOT isolation) or none.\n' +
      '                                         Optional env: XO_ANCHOR_URL + XO_ANCHOR_SECRET (publish ledger heads), XO_DELIVERY_URL + XO_DELIVERY_SECRET\n' +
      '                                         (deliver needs-human/dead-letter items), XO_WEBHOOK_TLS_KEY/XO_WEBHOOK_TLS_CERT (serve HTTPS) or\n' +
      '                                         XO_WEBHOOK_BEHIND_TLS_PROXY=1 (required to bind a non-loopback --webhook-host over plain HTTP).',
    run: async (args) => {
      const state = flag(args.flags, 'state');
      if (state === undefined) return fail('--state <dir> is required');
      const triggers: Trigger[] = [];
      const inbox = flag(args.flags, 'inbox');
      if (inbox !== undefined) triggers.push(new FileDropTrigger('inbox', { dir: resolve(inbox) }));
      const port = flag(args.flags, 'webhook-port');
      let hook: WebhookTrigger | undefined;
      if (port !== undefined) {
        const secret = process.env['XO_WEBHOOK_SECRET'];
        if (secret === undefined) return fail('set XO_WEBHOOK_SECRET (at least 16 characters) to enable the webhook');
        const keyPath = process.env['XO_WEBHOOK_TLS_KEY'];
        const certPath = process.env['XO_WEBHOOK_TLS_CERT'];
        const host = flag(args.flags, 'webhook-host');
        try {
          hook = new WebhookTrigger('webhook', {
            secret,
            port: Number(port),
            ...(host !== undefined ? { host } : {}),
            ...(keyPath !== undefined && certPath !== undefined
              ? { tls: { keyPem: readFileSync(keyPath, 'utf8'), certPem: readFileSync(certPath, 'utf8') } }
              : {}),
            ...(process.env['XO_WEBHOOK_BEHIND_TLS_PROXY'] === '1' ? { tlsTerminatedUpstream: true } : {}),
          });
        } catch (e) {
          return fail((e as Error).message);
        }
        triggers.push(hook);
      }
      const every = flag(args.flags, 'every-ms');
      if (every !== undefined) triggers.push(new ScheduleTrigger('heartbeat', { everyMs: Number(every) }));
      const cron = flag(args.flags, 'cron');
      if (cron !== undefined) {
        try {
          triggers.push(new CronTrigger('cron', cron));
        } catch (e) {
          return fail((e as Error).message);
        }
      }
      if (triggers.length === 0) return fail('enable at least one of --inbox, --webhook-port, --every-ms, --cron');
      const netEnv = process.env['XO_SANDBOX_NETWORK'];
      if (netEnv !== undefined && !['none', 'guard', 'required'].includes(netEnv))
        return fail('XO_SANDBOX_NETWORK must be required, guard or none');
      const isolation = netEnv === 'none' ? 'none' : 'required';
      if (netEnv === undefined || netEnv === 'required')
        if (!networkNamespaceAvailable())
          return fail(
            'network isolation is required but unavailable on this host; set XO_SANDBOX_NETWORK=none to run with filesystem/process isolation only',
          );
      let provider, model: string | undefined;
      if (args.flags['model-fallback'] === true) {
        const op = resolveOperatorProvider();
        if (!op.ok) return fail(op.error);
        provider = op.value.provider;
        model = op.value.model;
      }
      const { workflow, sandbox } = freightClaimWorkflow({
        bundle: buildGoldXo(),
        triggers,
        networkIsolation: isolation,
        ...(netEnv === 'guard' ? { sandbox: new TreeSandbox({ networkIsolation: 'best_effort' }) } : {}),
        ...(provider !== undefined && model !== undefined ? { provider, model, maxModelCallsPerRun: 500 } : {}),
      });
      // Heartbeat payloads are not claims; the schedule trigger exists to show the pattern (e.g. a nightly sweep) — claims need facts/narrative.
      const st = await sandbox.selfTest();
      if (!st.enforced) return (await sandbox.close(), fail(`sandbox isolation self-test failed: ${st.failures.join('; ')}`));
      const sinks: AnchorSink[] = [];
      const anchorFile = flag(args.flags, 'anchor-file');
      if (anchorFile !== undefined) {
        const rel = relative(resolve(state), resolve(anchorFile));
        if (!rel.startsWith('..') && !isAbsolute(rel)) {
          await sandbox.close();
          return fail('--anchor-file must live OUTSIDE --state, otherwise whoever can rewrite the ledger can rewrite its anchors');
        }
        sinks.push(new FileAnchorSink(resolve(anchorFile)));
      }
      try {
        if (process.env['XO_ANCHOR_URL'] !== undefined)
          sinks.push(new WebhookAnchorSink(process.env['XO_ANCHOR_URL'], process.env['XO_ANCHOR_SECRET'] ?? ''));
      } catch (e) {
        await sandbox.close();
        return fail((e as Error).message);
      }
      const engine = new AutomationEngine({
        dir: resolve(state),
        workflows: [workflow],
        concurrency: 4,
        ...(sinks.length > 0 ? { anchors: { sinks } } : {}),
      });
      try {
        await engine.start();
      } catch (e) {
        await sandbox.close();
        return fail((e as Error).message);
      }
      out(
        `desk running · sandbox network ${sandbox.isolation.mode === 'namespace' ? 'isolated (namespace)' : sandbox.isolation.mode === 'guard' ? 'GUARDED in-process (not isolation)' : 'NOT blocked'} · ledger ${engine.ledgerPath}`,
      );
      let metricsServer: ReturnType<typeof createServer> | undefined;
      const metricsPort = flag(args.flags, 'metrics-port');
      if (metricsPort !== undefined) {
        metricsServer = createServer((req, res) => {
          if (req.method === 'GET' && req.url === '/metrics') {
            res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
            res.end(renderMetrics(engine));
          } else {
            res.writeHead(404).end();
          }
        });
        metricsServer.listen(Number(metricsPort), '127.0.0.1');
        out(`metrics on http://127.0.0.1:${Number(metricsPort)}/metrics (loopback only; front it with your proxy to expose)`);
      }
      let deliveryTimer: NodeJS.Timeout | undefined;
      if (process.env['XO_DELIVERY_URL'] !== undefined) {
        const adapter = new WebhookDelivery(process.env['XO_DELIVERY_URL'], process.env['XO_DELIVERY_SECRET'] ?? '');
        deliveryTimer = setInterval(
          () => void deliverOutbox({ outboxDir: join(resolve(state), 'outbox'), adapters: [adapter] }).catch(() => undefined),
          30_000,
        );
        deliveryTimer.unref();
      }
      if (hook !== undefined) out(`webhook listening on http://127.0.0.1:${hook.address().port}/hook`);
      const stop = async (): Promise<void> => {
        if (deliveryTimer !== undefined) clearInterval(deliveryTimer);
        metricsServer?.close();
        await engine.stop();
        await sandbox.close();
        out(`stopped · ${JSON.stringify(engine.counters)} · ledger head ${engine.ledgerHead.slice(0, 16)}…`);
      };
      const secs = Number(flag(args.flags, 'duration-sec') ?? '0');
      await new Promise<void>((done) => {
        const finish = (): void => void stop().then(done);
        process.once('SIGINT', finish);
        process.once('SIGTERM', finish);
        if (secs > 0) setTimeout(finish, secs * 1000);
      });
      return 0;
    },
  });

  registry.register({
    name: 'ledger-verify',
    subsystem: SUBSYSTEM,
    usage:
      "xo ledger-verify <ledger.jsonl> [--anchors <anchors.jsonl>]   Verify a desk ledger's hash chain (detects edited, removed or reordered entries);\n" +
      '                                         with --anchors also detects truncation and rebuilt history against published heads.',
    run: async (args) => {
      const p = args.positionals[0];
      if (p === undefined) return fail('give the ledger path');
      const anchorsPath = flag(args.flags, 'anchors');
      if (anchorsPath !== undefined) {
        const entries = readFileSync(resolve(p), 'utf8')
          .split('\n')
          .filter((l) => l.trim() !== '')
          .map((l) => JSON.parse(l));
        const c = verifyAgainstAnchors(entries, await readAnchorFile(resolve(anchorsPath)));
        out(c.ok ? `OK · chain intact and consistent with ${c.anchors} anchor(s)` : `FAILED:\n  ${c.problems.join('\n  ')}`);
        return c.ok ? 0 : 3;
      }
      const v = await HashChainLedger.verifyFile(resolve(p));
      out(v.ok ? `OK · ${v.entries} entries, chain intact` : `BROKEN at entry ${v.brokenAt}: ${v.reason}`);
      return v.ok ? 0 : 3;
    },
  });
  void manualMarkdown;
}
