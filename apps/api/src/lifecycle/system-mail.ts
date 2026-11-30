/**
 * P-2 — the port for mail XO itself sends (sign-up codes, organization invites): never a workflow's email, which goes through a
 * connector and a person's approval. Tests use `FakeMailSink`; a hosted instance plugs in its provider's adapter (wave T). With no
 * adapter, the features that need it say so instead of pretending to send.
 */
export interface SystemMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface SystemMail {
  send(m: SystemMessage): Promise<void>;
}

/** Keeps what would have been sent, for tests. */
export class FakeMailSink implements SystemMail {
  readonly sent: SystemMessage[] = [];
  async send(m: SystemMessage): Promise<void> {
    this.sent.push(m);
  }
  /** The last message to an address. */
  lastTo(to: string): SystemMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to);
  }
}
