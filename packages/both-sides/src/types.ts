/**
 * Two companies, one list of lines. One side says what it has on record; the other answers each line. Neither can change what the
 * other said: a request is fixed when it is made, an answer is added to it, and what each side holds is the same record.
 */
export interface AskedLine {
  readonly id: string;
  /** What both sides know the line by: an order number, a booking, a delivery note. */
  readonly reference: string;
  readonly amount?: number;
  /** YYYY-MM-DD. */
  readonly date?: string;
  readonly note?: string;
}

export interface Request {
  readonly schema: 'xo.both-sides.v1';
  readonly requestId: string;
  /** Who asks, as the other side reads it. */
  readonly from: string;
  /** Who is asked, as the asker's records name them. */
  readonly to: string;
  /** What it is about, in a few words. */
  readonly about: string;
  readonly currency: string;
  /** The day the asker's records were read. */
  readonly asOf: string;
  readonly message?: string;
  readonly lines: readonly AskedLine[];
}

export type Says =
  /** Our records say the same. */
  | 'agree'
  /** We have it at another amount. */
  | 'different'
  /** Already paid. */
  | 'paid'
  /** We do not accept it. */
  | 'dispute'
  /** We have no record of it. */
  | 'no_record';
export const SAYS: readonly Says[] = ['agree', 'different', 'paid', 'dispute', 'no_record'];

export interface LineAnswer {
  readonly line: string;
  readonly says: Says;
  /** different: our figure. paid: how much was paid. */
  readonly amount?: number;
  /** paid: when. agree: the day they will pay, when they say one (ADR 0103). */
  readonly date?: string;
  /** paid: the payment's own reference. */
  readonly reference?: string;
  readonly note?: string;
}

export interface Reply {
  readonly at: string;
  /** Who answered, as they gave it. */
  readonly by: { readonly name: string; readonly email?: string; readonly role?: string };
  /** Through the private link, or from their own XO. */
  readonly via: 'link' | 'xo';
  readonly answers: readonly LineAnswer[];
  readonly note?: string;
}
