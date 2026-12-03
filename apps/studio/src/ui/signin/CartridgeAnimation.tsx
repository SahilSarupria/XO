import type { CSSProperties } from 'react';
import { ArrowDownIcon, CheckIcon, LockIcon } from './icons';

/**
 * The sign-in page's hero: three scenes on an 18 second loop. Knowledge sources become a signed cartridge, the cartridge
 * plugs into an AI model, and the model runs the same fixed steps. Illustrative, never live data; the whole thing is one
 * labelled image for assistive technology. Motion is CSS only and is switched off under `prefers-reduced-motion`
 * (the first scene is then shown still).
 */
interface Scene {
  readonly sources: readonly [string, string, string];
  /** The compact (phone) layout shortens some words so a row of chips fits. */
  readonly compactSources: readonly [string, string, string];
  readonly version: string;
  readonly name: string;
  readonly model: 0 | 1 | 2;
  readonly steps: readonly [string, string, string, string];
  readonly result: string;
  readonly compactResult: string;
}

const SCENES: readonly Scene[] = [
  {
    sources: ['Contracts', 'Past redlines', 'Your rules of thumb'],
    compactSources: ['Contracts', 'Past redlines', 'Your rules'],
    version: 'XO · Version 1.4',
    name: 'Contract Review',
    model: 0,
    steps: ['Read every clause', 'Match it to your playbook', 'Flag risk above your threshold', 'Escalate to a lawyer if unsure'],
    result: 'Result: 3 risks flagged, 1 sent to a lawyer',
    compactResult: 'Result: 3 risks flagged, 1 sent to a lawyer',
  },
  {
    sources: ['Client returns', 'Audit notes', 'Year-end checklists'],
    compactSources: ['Client returns', 'Audit notes', 'Checklists'],
    version: 'XO · Version 2.1',
    name: 'Tax Filing',
    model: 1,
    steps: ['Read the return', 'Check each deduction rule', 'Flag missed savings', 'Escalate to a CPA if unsure'],
    result: 'Result: 2 missed deductions found, 1 sent to a CPA',
    compactResult: 'Result: 2 missed deductions, 1 sent to a CPA',
  },
  {
    sources: ['Pull requests', 'Post-mortems', 'House rules'],
    compactSources: ['Pull requests', 'Post-mortems', 'House rules'],
    version: 'XO · Version 3.2',
    name: 'Code Review',
    model: 2,
    steps: ['Read the diff', 'Apply your team’s rules', 'Flag risky changes', 'Escalate to an owner if unsure'],
    result: 'Result: 2 risky changes flagged, 1 sent to an owner',
    compactResult: 'Result: 2 risky changes, 1 sent to an owner',
  },
];

const MODELS = ['Claude', 'GPT', 'Gemini', 'Llama'] as const;
const SCENE_SECONDS = 6;
const delay = (s: number): CSSProperties => ({ animationDelay: `${s}s` });

export function CartridgeAnimation(props: { readonly compact?: boolean }) {
  const compact = props.compact === true;
  return (
    <div
      className={compact ? 'si-ca si-ca-compact' : 'si-ca'}
      role="img"
      aria-label="Animation: sources of business knowledge become a signed cartridge that plugs into an AI model, which then runs a fixed set of steps"
    >
      <div className="si-ca-stage">
        {SCENES.map((s, i) => (
          <div key={s.name} className={`si-w si-w${i + 1}`} style={delay(i * SCENE_SECONDS)}>
            <div className="si-ca-sources">
              {(compact ? s.compactSources : s.sources).map((t) => (
                <span key={t} className="si-ca-chip">
                  {t}
                </span>
              ))}
            </div>
            <ArrowDownIcon w={compact ? 14 : 16} h={compact ? 18 : 20} />
            <div className="si-c si-ca-cart" style={delay(i * SCENE_SECONDS)}>
              <span className="si-ca-ver">{s.version}</span>
              <span className="si-ca-name">{s.name}</span>
              <span className="si-p si-ca-signed" style={delay(i * SCENE_SECONDS)}>
                ✓ Signed
              </span>
              <span className="si-ca-pins">
                {Array.from({ length: 7 }, (_, k) => (
                  <span key={k} className="si-ca-pin" />
                ))}
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="si-ca-console">
        <div className="si-ca-notch" />
        <div className="si-ca-screen">
          {SCENES.map((s, i) => (
            <div key={s.name} className={`si-w si-w${i + 1} si-ca-run`} style={delay(i * SCENE_SECONDS)}>
              <div className="si-ca-model">
                <span className="si-ca-model-label">Running on</span>
                <span className="si-ca-pills">
                  {MODELS.map((m, k) => (
                    <span key={m} className={k === s.model ? 'si-ca-pill si-ca-pill-on' : 'si-ca-pill'}>
                      {m}
                    </span>
                  ))}
                </span>
              </div>
              <div className="si-ca-steps">
                {s.steps.map((t, k) => {
                  const d = delay(i * SCENE_SECONDS + 1.9 + k * 0.5);
                  return (
                    <div key={t} className="si-s si-ca-step" style={d}>
                      <span className="si-n si-ca-num" style={d}>
                        {k + 1}
                      </span>
                      {t}
                    </div>
                  );
                })}
              </div>
              <div className="si-r si-ca-result" style={delay(i * SCENE_SECONDS)}>
                <CheckIcon size={compact ? 13 : 14} />
                {compact ? s.compactResult : s.result}
              </div>
            </div>
          ))}
        </div>
        <div className="si-ca-foot">
          <LockIcon size={compact ? 13 : 14} />
          {compact ? 'Same steps, same order, every run.' : 'Same steps, same order, on any model, every run.'}
        </div>
      </div>
    </div>
  );
}
