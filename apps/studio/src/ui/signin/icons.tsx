/** The sign-in page's icons, drawn exactly as the approved design draws them. All decorative: the button text carries the meaning. */

export function ForgeLogo(props: { readonly size: number }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 56 56" role="img" aria-label="XO Forge logo">
      <circle
        cx="28"
        cy="28"
        r="21"
        fill="none"
        stroke="var(--si-accent)"
        strokeWidth="4.4"
        strokeLinecap="round"
        strokeDasharray="118 14"
        transform="rotate(-26 28 28)"
      />
      <circle className="si-sp" cx="42.9" cy="13.1" r="2.6" fill="var(--si-spark)" />
      <g transform="translate(28 28) rotate(45)">
        <path className="si-sp" d="M0 -17Q3.2 -3.2 17 0Q3.2 3.2 0 17Q-3.2 3.2 -17 0Q-3.2 -3.2 0 -17Z" fill="var(--si-ember)" />
        <path d="M0 -17Q3.2 -3.2 17 0Q3.2 3.2 0 17Q-3.2 3.2 -17 0Q-3.2 -3.2 0 -17Z" fill="var(--si-ember-light)" transform="scale(.38)" />
      </g>
    </svg>
  );
}

export function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        fill="var(--si-text)"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  );
}

/** Google's four-colour mark is a third party's brand: its colours are the brand's, not Studio's palette. */
export function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path
        fill="var(--si-brand-google-blue)"
        d="M17.64 9.2045c0-.6381-.0573-1.2518-.1636-1.8409H9v3.4814h4.8436c-.2086 1.125-.8427 2.0782-1.7959 2.7164v2.2581h2.9087c1.7018-1.5668 2.6836-3.874 2.6836-6.615z"
      />
      <path
        fill="var(--si-brand-google-green)"
        d="M9 18c2.43 0 4.4673-.806 5.9564-2.1805l-2.9087-2.2581c-.8059.54-1.8368.859-3.0477.859-2.3441 0-4.3282-1.5831-5.0359-3.7104H.9574v2.3318C2.4382 15.9832 5.4818 18 9 18z"
      />
      <path
        fill="var(--si-brand-google-yellow)"
        d="M3.9641 10.71c-.18-.54-.2823-1.1168-.2823-1.71s.1023-1.17.2823-1.71V4.9582H.9574C.3477 6.1732 0 7.5477 0 9s.3477 2.8268.9574 4.0418L3.9641 10.71z"
      />
      <path
        fill="var(--si-brand-google-red)"
        d="M9 3.5795c1.3214 0 2.5077.4541 3.4405 1.346l2.5813-2.5814C13.4632.8918 11.426 0 9 0 5.4818 0 2.4382 2.0168.9574 4.9582L3.9641 7.29C4.6718 5.1627 6.6559 3.5795 9 3.5795z"
      />
    </svg>
  );
}

const stroke = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function BuildingIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      stroke="var(--si-pill-text)"
      strokeWidth="1.8"
      aria-hidden="true"
      focusable="false"
      {...stroke}
    >
      <path d="M4 21V5a1 1 0 011-1h8a1 1 0 011 1v16M14 10h5a1 1 0 011 1v10M2 21h20M8 8h2M8 12h2M8 16h2" />
    </svg>
  );
}

export function KeyIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      stroke="var(--si-accent)"
      strokeWidth="1.8"
      aria-hidden="true"
      focusable="false"
      {...stroke}
    >
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M16 7l3 3M14 9l2 2" />
    </svg>
  );
}

export function MailIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      stroke="var(--si-accent)"
      strokeWidth="1.8"
      aria-hidden="true"
      focusable="false"
      {...stroke}
    >
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M4 7l8 6 8-6" />
    </svg>
  );
}

export function AlertIcon() {
  return (
    <svg
      className="si-err-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      stroke="var(--si-error-text)"
      strokeWidth="2"
      aria-hidden="true"
      focusable="false"
      {...stroke}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 16.5v.5" />
    </svg>
  );
}

export function SpinnerIcon() {
  return (
    <svg
      className="si-spin"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--si-accent-ink)"
      strokeWidth="3"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" opacity=".25" />
      <path d="M21 12a9 9 0 00-9-9" />
    </svg>
  );
}

export function CheckIcon(props: { readonly size: number }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <path
        d="M2 6.5l2.5 2.5L10 3.5"
        stroke="var(--si-chip-accent-text)"
        strokeWidth="1.8"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function LockIcon(props: { readonly size: number }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--si-accent)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </svg>
  );
}

export function ArrowDownIcon(props: { readonly w: number; readonly h: number }) {
  return (
    <svg width={props.w} height={props.h} viewBox="0 0 16 22" aria-hidden="true" focusable="false">
      <path d="M8 1v18M3 14l5 5 5-5" stroke="var(--si-arrow)" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
