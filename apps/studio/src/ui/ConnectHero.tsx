import { useEffect, useState } from 'react';

/**
 * The brand panel beside the sign-in form. Purely decorative (the caller marks it aria-hidden): it cycles through four
 * plain-language examples of what Studio does with a person's expertise. Every example is illustrative, never live data.
 */
interface Scene {
  readonly sources: readonly [string, string, string];
  readonly skill: string;
  readonly name: string;
}

const SCENES: readonly Scene[] = [
  {
    sources: ['Contracts & agreements', 'Past reviews & edits', 'Your rules of thumb'],
    skill: 'Spots risky clauses and suggests fixes',
    name: 'Contract Lawyer · Version 1.4',
  },
  {
    sources: ['Client filings & returns', 'Notes from past audits', 'Your year-end checklists'],
    skill: 'Flags missed deductions before filing',
    name: 'Tax Advisor · Version 2.1',
  },
  {
    sources: ['Scan reports', 'Second-opinion notes', 'Your reading routine'],
    skill: 'Highlights findings worth a second look',
    name: 'Radiology Reader · Version 1.0',
  },
  {
    sources: ['Code reviews', 'Outage post-mortems', 'Your team’s house rules'],
    skill: 'Catches bugs the way your best reviewer does',
    name: 'Code Reviewer · Version 3.2',
  },
];

const HOLD_MS = 3000;
const FADE_MS = 450;

/** XO mark: the X, and the ring that stands for a finished, signed capability. */
export function BrandMark() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
      <rect width="36" height="36" rx="10" fill="var(--si-text)" />
      <path d="M9 11l7 14M16 11L9 25" stroke="var(--si-panel)" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <circle cx="25" cy="18" r="6" stroke="var(--si-accent)" strokeWidth="2.6" fill="none" />
    </svg>
  );
}

export function ConnectHero() {
  const [index, setIndex] = useState(0);
  const [out, setOut] = useState(false);

  useEffect(() => {
    let swap: ReturnType<typeof setTimeout> | undefined;
    const tick = setInterval(() => {
      setOut(true);
      swap = setTimeout(() => {
        setIndex((i) => (i + 1) % SCENES.length);
        setOut(false);
      }, FADE_MS);
    }, HOLD_MS);
    return () => {
      clearInterval(tick);
      if (swap !== undefined) clearTimeout(swap);
    };
  }, []);

  const scene = SCENES[index]!;
  const fade = out ? 'ch-fade ch-out' : 'ch-fade';
  return (
    <div className="connect-hero" aria-hidden="true">
      <div className="ch-top">
        <p className="ch-brand">
          <BrandMark />
          XO Studio
        </p>
        <span className="ch-pill">
          <span className="ch-pill-dot" />
          Registry online · Protocol 1.0
        </span>
      </div>

      <div className="ch-pitch">
        <p className="ch-headline">
          Turn professional judgment into a portable, <span>verifiable</span> capability.
        </p>
        <p className="ch-sub">
          Studio compiles source material into a typed capability graph, packages it as a signed XO, and lets anyone re-measure the results.
        </p>
      </div>

      <div className="ch-stage">
        <div className="ch-cards">
          <div className="ch-card">
            <span className="ch-label">1 · Your expertise</span>
            <div className={`ch-items ${fade}`}>
              {scene.sources.map((s) => (
                <span key={s} className="ch-item">
                  {s}
                </span>
              ))}
            </div>
          </div>
          <div className="ch-card">
            <span className="ch-label">2 · Organized into skills</span>
            <svg viewBox="0 0 200 120" width="100%" height="90" focusable="false">
              <g stroke="var(--si-graph-line)" strokeWidth="1.5">
                <path d="M30 60L80 25M30 60L80 95M80 25L140 45M80 95L140 45M140 45L180 85M80 25L80 95" />
              </g>
              <circle cx="30" cy="60" r="9" fill="var(--si-warm)" />
              <circle cx="80" cy="25" r="7" fill="var(--si-text)" />
              <circle cx="80" cy="95" r="7" fill="var(--si-text)" />
              <circle cx="140" cy="45" r="10" fill="var(--si-accent)" />
              <circle cx="180" cy="85" r="7" fill="var(--si-text)" />
            </svg>
            <span className={`ch-skill ${fade}`}>{scene.skill}</span>
          </div>
          <div className="ch-card ch-card-package">
            <span className="ch-label">3 · Ready to share</span>
            <div className={`ch-package ${fade}`}>
              <span className="ch-package-name">{scene.name}</span>
              <span className="ch-package-note">Sealed so it can’t be altered</span>
            </div>
            <div className="ch-chips">
              <span className="ch-chip ch-chip-accent">Verified author</span>
              <span className="ch-chip ch-chip-warm">Works with major AI tools</span>
            </div>
          </div>
        </div>
        <div className="ch-dots">
          {SCENES.map((s, k) => (
            <span key={s.name} className={k === index ? 'ch-dot ch-dot-on' : 'ch-dot'} />
          ))}
        </div>
      </div>
    </div>
  );
}
