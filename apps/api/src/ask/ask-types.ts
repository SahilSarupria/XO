/**
 * S1-3b — the Ask box's wire types. One request, one typed answer (never a mixture):
 *
 *   answer    a reply grounded in the workspace, with citations; `grounded: false` says so plainly
 *   analyse   what XO found in one uploaded document, and an offer to use it as a source
 *   start     a PREPARED start for a person to confirm (or a proposed workflow to create); nothing has started
 *   navigate  somewhere in Studio
 *   show      a picture of the business's own rows, worked out by XO (ADR 0131)
 *   mean      a word XO does not know here, with what it could mean, to choose from once
 *   waiting   what waits for this person, as cards to decide right there (ADR 0132)
 *   menu      everything XO does, in pictures (ADR 0132)
 *   plug      an app's address was given: it can be plugged in (ADR 0130)
 *   draft     a page written from the records, to touch, change and send (ADR 0137)
 *   job       work on a file: each change as a switch, what is asked, and the result (ADR 0139)
 *   papers    papers read into a table, each value with its place on the paper (ADR 0144)
 *   gather    people are to be asked for something: who lacks what, their page and the letter (ADR 0146)
 *   gathering people who were asked, and how far each of them is (ADR 0146)
 *   road      steps that lead to a day: brought from anywhere or asked for, and what was said about them (ADR 0152)
 *   choice    options to choose between: what each comes to by what counts, and what was said about them (ADR 0156)
 *   meeting   what was agreed in a meeting, from its notes, and what was said about it later (ADR 0164)
 *   routine   the way something is done here, its days, and what was said about it (ADR 0168)
 *   print     a letter or a contract somebody else wrote: what counts in it, its days, what changed (ADR 0176)
 *   prints    all of those that are kept, by their days (ADR 0177)
 *   voices    what people said in their own words: groups with how many said it, and the words behind what was asked (ADR 0180)
 *   piles     all of those that are kept (ADR 0181)
 *   track     things that are kept track of, where each stands, and what was said about it (ADR 0172)
 *   sum       numbers and what comes of them: worked out by a program, moved, turned round or kept as a calculator (ADR 0160)
 *   placing   who goes where and when: a plan worked out from a list and the rules said, or changed by what was said (ADR 0148)
 *   ways      what the person wants, in parts they can change, and the ways to get there (ADR 0133)
 *   going     everything that is kept going, as pictures (ADR 0135)
 *   did       what XO finished in a month, counted (ADR 0135)
 *   cannot    why not, and what would make it possible
 *
 * The route never starts a run, approves or changes anything on its own. A prepared start is confirmed through the existing,
 * gated routes (readiness certificate, approvals, effect authorisation), so those rules are unchanged.
 */

import type { WholeNow, WholeShown } from '../whole-jobs/look.js';
import type { Schedule } from '@xo/understanding';
import type { Means, NextView, Picture, View } from '@xo/pictures';
import type { JobShown } from '../list-jobs/service.js';
import type { DraftShown } from '../drafts/service.js';
import type { TableShown } from '../papers/service.js';
import type { GatherDraft, GatherNow, GatherPlan } from '../gather/service.js';
import type { PlacingNow } from '../placings/view.js';
import type { RoadShown } from '../roads/view.js';
import type { ChoiceShown } from '../choices/view.js';
import type { SumShown } from '../sums/view.js';
import type { Found } from '../meetings/service.js';
import type { MeetingShown } from '../meetings/view.js';
import type { RoutineShown } from '../routines/view.js';
import type { Turn } from '@xo/tracks';
import type { MarkShown, TrackShown } from '../tracks/view.js';
import type { Place, Topic } from '@xo/small-print';
import type { PrintLine, PrintShown } from '../small-print/view.js';
import type { PileLine, PileShown, SaidShown } from '../voices/view.js';
import type { Tone } from '@xo/voices';
import type { WaysShown } from '../ways/service.js';
import type { WorkDone } from '../work-done/service.js';
import type { TellAsked } from './ways.js';
import type { WaitingCard } from './waiting.js';

export const ASK_PLACES = ['home', 'inbox', 'work', 'sources', 'knowledge', 'activity', 'settings'] as const;
export type AskPlace = (typeof ASK_PLACES)[number];

export const PLACE_LABEL: Readonly<Record<AskPlace, string>> = {
  home: 'Home',
  inbox: 'Inbox',
  work: 'Work',
  sources: 'Sources',
  knowledge: 'Knowledge',
  activity: 'Activity',
  settings: 'Settings',
};

/** Where the person is when they ask. Ids are checked against the workspace; a stranger's id is the same as no id. */
export interface AskContext {
  readonly place: AskPlace;
  readonly workflowId?: string;
  readonly runId?: string;
  readonly documentId?: string;
}

export interface AskCitation {
  readonly index: number;
  readonly sourceName: string;
  readonly sourceType?: string;
  readonly excerpt: string;
  readonly asOf?: string;
}

export interface AskFinding {
  readonly kind: string;
  readonly label: string;
  /** The document's own words that led XO to propose this kind. */
  readonly evidence: readonly { readonly matched: string; readonly where: string }[];
}

export type AskAnswer =
  | {
      readonly kind: 'answer';
      readonly text: string;
      readonly grounded: boolean;
      readonly confidence: string;
      readonly citations: readonly AskCitation[];
      readonly notices: readonly string[];
    }
  | {
      readonly kind: 'analyse';
      readonly documentId: string;
      readonly fileName: string;
      readonly status: 'succeeded' | 'failed';
      readonly compilationId?: string;
      readonly summary: string;
      readonly found: {
        readonly documentKinds: readonly AskFinding[];
        readonly stepCount: number;
        readonly pages?: { readonly total: number; readonly read: number };
      };
      /** True when the analysis worked: Studio then offers "Use it as a source". */
      readonly canUseAsSource: boolean;
    }
  | {
      readonly kind: 'start';
      readonly summary: string;
      /** An existing workflow to start. */
      readonly workflow?: { readonly workflowId: string; readonly name: string };
      /** True only when the check before starting has passed and nothing is running or stopped. Studio opens the normal start. */
      readonly ready: boolean;
      /** Plain words: why it cannot start yet, and what to do. Absent when ready. */
      readonly why?: string;
      /** No such workflow yet: a workflow XO can create from this goal and these sources. Creating is not starting. */
      readonly proposal?: { readonly goal: string; readonly compilationId: string };
    }
  | {
      readonly kind: 'navigate';
      readonly place: AskPlace;
      readonly label: string;
      readonly workflowId?: string;
      readonly runId?: string;
    }
  | {
      /** New ongoing work to set up from a goal ("create a commission reconciliation workflow"): Studio composes it right there,
       * shows the designs XO found with how each scored, and installs the one a manager approves as an extension. */
      readonly kind: 'compose';
      readonly goal: string;
    }
  | {
      /** ADR 0087: the request could mean more than one thing; XO asks, with choices the person can send as they are. */
      readonly kind: 'clarify';
      readonly question: string;
      readonly choices: readonly string[];
    }
  | { readonly kind: 'cannot'; readonly reason: string; readonly whatWouldHelp: string }
  | {
      readonly kind: 'show';
      /** How it is made: sent back to change it, to see the rows behind it or to keep it. */
      readonly view: View;
      readonly picture: Picture;
      /** Other looks at the same rows, one tap away. */
      readonly next?: readonly NextView[];
      /** The words of this business that were in it. */
      readonly ours?: readonly { readonly word: string; readonly as: string }[];
      /** Which columns it is about was worked out by the model; the numbers never are. */
      readonly byModel?: true;
      /** ADR 0134: when the person wants to be told, as they said it: one tap keeps it. */
      readonly tell?:
        | Omit<Extract<TellAsked, { kind: 'figure' }>, 'ask'>
        | (Omit<Extract<TellAsked, { kind: 'regular' }>, 'ask'> & { readonly words: string });
    }
  | {
      readonly kind: 'mean';
      readonly why: 'word' | 'which' | 'nothing_called';
      readonly word: string;
      readonly question: string;
      /** The whole question, to be asked again once the word is known. */
      readonly asked: string;
      readonly choices: readonly { readonly label: string; readonly means?: Means; readonly view?: View }[];
    }
  | {
      readonly kind: 'draft';
      readonly draftId: string;
      readonly title: string;
      /** As it is now; a conversation keeps only which one it was. */
      readonly draft?: DraftShown;
      /** ADR 0138: when it is to be written again, as the person said it: one tap keeps it. */
      readonly tell?: { readonly ask: string; readonly schedule: Schedule; readonly words: string };
    }
  | {
      /** ADR 0139: work on a file: what was done to it, change by change; a conversation keeps only which one it was. */
      readonly kind: 'job';
      readonly jobId: string;
      readonly title: string;
      readonly job?: JobShown;
    }
  | {
      /** ADR 0146: people are to be asked for something: who lacks what, and their page, before anybody is asked. */
      readonly kind: 'gather';
      readonly asked: string;
      readonly plan: GatherPlan;
      readonly refused: readonly string[];
      readonly doubts: readonly string[];
      /** Lists it could be about. */
      readonly lists?: readonly string[];
      /** Worked out for the first look; a conversation keeps only the plan. */
      readonly draft?: GatherDraft;
    }
  | {
      /** ADR 0146: how far the people who were asked are; a conversation keeps only which one it was. */
      readonly kind: 'gathering';
      readonly gatherId: string;
      readonly name: string;
      readonly gathering?: GatherNow;
    }
  | {
      /** ADR 0148: a plan of who goes where; a conversation keeps only which one it was, and what was done to it. */
      readonly kind: 'placing';
      readonly placingId: string;
      readonly name: string;
      /** What was changed by these words. */
      readonly said?: string;
      /** Nothing was changed: it was only asked, or could not be done. */
      readonly quiet?: true;
      /** The place it is about: opened, with who could take it. */
      readonly place?: string;
      /** Whom it is about: all their places are lit. */
      readonly who?: string;
      /** Its letters, or asking people when they can, was what was wanted. */
      readonly open?: 'letters' | 'ask';
      readonly placing?: PlacingNow;
    }
  | {
      /** ADR 0152: a plan that leads to a day; a conversation keeps only which one it was, and what was done to it. */
      readonly kind: 'road';
      readonly roadId: string;
      readonly name: string;
      readonly said?: string;
      /** Nothing was changed: it was only asked, or could not be done. */
      readonly quiet?: true;
      /** The step it is about: opened. */
      readonly step?: string;
      /** Whose steps are lit. */
      readonly who?: string;
      /** What was wanted of it: writing to its people, the ways to make the day, what comes next. */
      readonly open?: 'letters' | 'ways' | 'next' | 'tight' | 'people';
      /** Only these are to be written to. */
      readonly ask?: readonly string[];
      readonly road?: RoadShown;
    }
  | {
      /** ADR 0156: options to choose between; a conversation keeps only which choice it was, and what was done to it. */
      readonly kind: 'choice';
      readonly choiceId: string;
      readonly name: string;
      readonly said?: string;
      /** Nothing was changed: it was only asked, or could not be done. */
      readonly quiet?: true;
      /** The option, or what counts, that it is about: lit. */
      readonly option?: string;
      readonly aspect?: string;
      /** What was wanted of it: what would change the answer, what is not said, the prices, the next question, colleagues, the reasons. */
      readonly open?: string;
      readonly choice?: ChoiceShown;
    }
  | {
      /** ADR 0160: a sum; a conversation keeps only which one it was, and what was done to it. */
      readonly kind: 'sum';
      readonly sumId: string;
      readonly name: string;
      readonly said?: string;
      /** Nothing was changed: it was only asked, or could not be done. */
      readonly quiet?: true;
      /** The number it is about: lit. */
      readonly tile?: string;
      /** What was wanted of it: what moves it most, how it was worked out, its numbers to lay out, to keep it, its page. */
      readonly open?: string;
      readonly sum?: SumShown;
    }
  | {
      /** ADR 0164: what was agreed in a meeting; a conversation keeps only which one it was, and what was done or asked. */
      readonly kind: 'meeting';
      readonly meetingId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      /** What it is about: opened. */
      readonly item?: string;
      readonly who?: string;
      /** What was wanted of it: the letters, the agenda, what is open or late, what was decided. */
      readonly open?: string;
      /** The lines that answer: lit. */
      readonly lit?: readonly string[];
      /** Only these are to be written to. */
      readonly ask?: readonly string[];
      /** The same asked of the other meetings here. */
      readonly found?: readonly Found[];
      readonly meeting?: MeetingShown;
    }
  | {
      /** ADR 0168: the way something is done, and its days; a conversation keeps only which one it was, and what was done or asked. */
      readonly kind: 'routine';
      readonly routineId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      /** The step it is about, and the time it was gone through: opened. */
      readonly step?: string;
      readonly run?: string;
      /** What was wanted of it: the steps, the days, the link, what was raised, how a reading went, what could be better. */
      readonly open?: string;
      /** The steps that answer: lit. */
      readonly lit?: readonly string[];
      readonly routine?: RoutineShown;
    }
  | {
      /** ADR 0172 to 0174: things that are kept track of; a conversation keeps only which list it was, and what was done or asked. */
      readonly kind: 'track';
      readonly trackId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      /** The line it is about: opened, with everything that was said of it. */
      readonly line?: string;
      readonly opened?: { readonly id: string; readonly marks: readonly MarkShown[]; readonly url?: string };
      readonly open?: string;
      readonly lit?: readonly string[];
      /** Only these were asked for. */
      readonly only?: readonly string[];
      /** Several fit: a tap on one does to it what was said. */
      readonly which?: { readonly lines: readonly string[]; readonly turn: Turn };
      /** It got somewhere no stage is called by: a person says which it is. */
      readonly where?: { readonly line: string; readonly said: string };
      readonly track?: TrackShown;
    }
  | {
      /** ADR 0176 to 0178: a paper somebody else wrote; a conversation keeps only which one it was, and what was asked of it. */
      readonly kind: 'print';
      readonly printId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      /** The points and the places that answer: lit. */
      readonly lit?: readonly string[];
      readonly places?: readonly Place[];
      readonly topic?: Topic;
      /** What was wanted of it: the changes, the questions to ask, the days, the paper. */
      readonly open?: string;
      /** It says nothing on what was asked. */
      readonly none?: true;
      readonly print?: PrintShown;
    }
  | {
      /** ADR 0177: every paper that is kept, with its days: "which contracts renew this year?". */
      readonly kind: 'prints';
      readonly today: string;
      readonly lines: readonly PrintLine[];
    }
  | {
      /** ADR 0180, 0181: a pile of what people said; a conversation keeps only which one it was, and what was asked of it. */
      readonly kind: 'voices';
      readonly pileId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      /** What the answer is about: groups, a way of meaning it, the things said behind it. */
      readonly groups?: readonly string[];
      readonly tone?: Tone;
      readonly lit?: readonly string[];
      readonly only?: string;
      /** What was wanted of it: what must not be overlooked, then and now. */
      readonly open?: string;
      readonly none?: true;
      readonly pile?: PileShown;
      readonly words?: readonly SaidShown[];
    }
  | {
      /** ADR 0181: every pile that is kept. */
      readonly kind: 'piles';
      readonly lines: readonly PileLine[];
    }
  | {
      /** ADR 0144: papers as a table; a conversation keeps only which one it was. */
      readonly kind: 'papers';
      readonly tableId: string;
      readonly name: string;
      readonly table?: TableShown;
    }
  | ({ /** ADR 0142: several steps said in one go, as a line, before anything starts. */ readonly kind: 'whole' } & WholeShown)
  | {
      /** ADR 0143: a job that is kept, by its name; a conversation keeps only which one it was. */
      readonly kind: 'whole_job';
      readonly jobId: string;
      readonly name: string;
      /** It was asked to be done again. */
      readonly again?: true;
      readonly job?: WholeNow;
    }
  | {
      readonly kind: 'waiting';
      readonly items: readonly WaitingCard[];
      readonly more: number;
      readonly atRisk: readonly string[];
      readonly did: readonly string[];
    }
  | { readonly kind: 'menu' }
  | ({ readonly kind: 'ways' } & WaysShown)
  | { readonly kind: 'going' }
  | { readonly kind: 'did'; readonly done: WorkDone }
  | { readonly kind: 'plug'; readonly host: string };

export type InterpretedKind = 'show' | 'answer' | 'analyse' | 'start' | 'compose' | 'navigate' | 'clarify' | 'cannot';

/** What the model chose. Every id in it is checked by the server before it is used. */
export interface Interpretation {
  readonly kind: InterpretedKind;
  readonly workflowId: string;
  readonly place: string;
  readonly goal: string;
  readonly reason: string;
  /** For clarify: two to four complete requests the person could send. */
  readonly choices: readonly string[];
}
