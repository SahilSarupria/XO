import { parseListJob, type ListJobWire } from './wire-lists';
import { parsePaperTable, type PaperTableWire } from './wire-papers';
import {
  parseGatherDraft,
  parseGathering,
  parseGatherPlan,
  type GatherDraftWire,
  type GatherNowWire,
  type GatherPlanWire,
} from './wire-gather';
import { parsePlacing, type PlacingWire } from './wire-placing';
import { parseRoad, showOf, type RoadShowWire, type RoadWire } from './wire-roads';
import { meetingShowOf, parseFound, parseMeeting, type FoundWire, type MeetingShowWire, type MeetingWire } from './wire-meetings';
import { parseRoutine, routineShowOf, type RoutineShowWire, type RoutineWire } from './wire-routines';
import { parsePile, parsePileLines, parseVoicesLook, type PileLineWire, type PileWire, type VoicesLookWire } from './wire-voices';
import { parsePrint, parsePrintLines, parsePrintLook, type PrintLineWire, type PrintLookWire, type PrintWire } from './wire-prints';
import { parseLook, parseTrack, type TrackLookWire, type TrackWire } from './wire-tracks';
import { parseSum, sumOpenOf, type SumOpenWire, type SumWire } from './wire-sums';
import { choiceOpenOf, parseChoice, type ChoiceOpenWire, type ChoiceWire } from './wire-choices';
import { WireParseError, arr, bool, num, obj, optStr, str, strArr } from './wire';
import { parseDraft, type DraftWire } from './wire-pages';
import { parseWhole, parseWholeNow, type WholeNowWire, type WholeWire } from './wire-whole';
import {
  parseDone,
  parseSchedule,
  parseTell,
  parseWays,
  type DoneWire,
  type ScheduleWire,
  type TellWire,
  type WaysWire,
} from './wire-ways';
import { parseDrawn, parseMeans, parseView, type DrawnWire, type MeansWire, type ViewWire } from './wire-pictures';

/**
 * S1-3b — what `POST /workspaces/{ws}/ask` returns: exactly one typed answer. Mirrors apps/api/src/ask/ask-types.ts. A kind this Studio
 * does not know is a malformed answer, never guessed at.
 */

export const ASK_PLACES = ['home', 'inbox', 'work', 'sources', 'knowledge', 'activity', 'settings'] as const;
export type AskPlace = (typeof ASK_PLACES)[number];

/** Where the person is when they ask. */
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
      readonly canUseAsSource: boolean;
    }
  | {
      readonly kind: 'start';
      readonly summary: string;
      readonly workflow?: { readonly workflowId: string; readonly name: string };
      readonly ready: boolean;
      readonly why?: string;
      readonly proposal?: { readonly goal: string; readonly compilationId: string };
    }
  | { readonly kind: 'compose'; readonly goal: string }
  | {
      readonly kind: 'navigate';
      readonly place: AskPlace;
      readonly label: string;
      readonly workflowId?: string;
      readonly runId?: string;
    }
  | { readonly kind: 'cannot'; readonly reason: string; readonly whatWouldHelp: string }
  /** ADR 0087: the request could mean different things; one short question and two to four choices that can be sent as they are. */
  | { readonly kind: 'clarify'; readonly question: string; readonly choices: readonly string[] }
  /** ADR 0131: a picture of the business's own rows; how it is made can be changed, kept and looked behind. */
  | ({
      readonly kind: 'show';
      readonly ours: readonly { readonly word: string; readonly as: string }[];
      readonly byModel: boolean;
      /** ADR 0134: they asked to be told, and when. */
      readonly tell?: TellWire;
    } & DrawnWire)
  /** ADR 0133: what they want, in parts they can change, and the ways to it. */
  | ({ readonly kind: 'ways' } & WaysWire)
  | {
      /** ADR 0137: a page written from the records; one from an earlier conversation is looked up by its id. */
      readonly kind: 'draft';
      readonly draftId: string;
      readonly title: string;
      readonly draft?: DraftWire;
      readonly tell?: { readonly ask: string; readonly schedule: ScheduleWire; readonly words: string };
    }
  /** ADR 0139: work on a file; one from an earlier conversation is looked up by its id. */
  | { readonly kind: 'job'; readonly jobId: string; readonly title: string; readonly job?: ListJobWire }
  /** ADR 0144: papers as a table; one from an earlier conversation is looked up by its id. */
  | { readonly kind: 'papers'; readonly tableId: string; readonly name: string; readonly table?: PaperTableWire }
  /** ADR 0146: something wanted from people, before anybody is asked; from an earlier conversation only the plan is kept. */
  | {
      readonly kind: 'gather';
      readonly asked: string;
      readonly plan: GatherPlanWire;
      readonly refused: readonly string[];
      readonly doubts: readonly string[];
      readonly lists: readonly string[];
      readonly draft?: GatherDraftWire;
    }
  /** ADR 0146: people who were asked, and how far they are; one from an earlier conversation is looked up by its id. */
  | {
      /** ADR 0152: steps that lead to a day, or what these words did to them. */
      readonly kind: 'road';
      readonly roadId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly step?: string;
      readonly who?: string;
      readonly open?: RoadShowWire;
      /** Only these are to be written to. */
      readonly ask?: readonly string[];
      readonly road?: RoadWire;
    }
  | {
      /** ADR 0164: what was agreed in a meeting, or what these words did to it. */
      readonly kind: 'meeting';
      readonly meetingId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly item?: string;
      readonly who?: string;
      readonly open?: MeetingShowWire;
      readonly lit?: readonly string[];
      readonly ask?: readonly string[];
      readonly found?: readonly FoundWire[];
      readonly meeting?: MeetingWire;
    }
  | ({
      /** ADR 0176: a letter or a contract somebody else wrote. */
      readonly kind: 'print';
      readonly printId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly print?: PrintWire;
    } & PrintLookWire)
  | ({
      /** ADR 0180: what people said in their own words. */
      readonly kind: 'voices';
      readonly pileId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly pile?: PileWire;
    } & VoicesLookWire)
  | { readonly kind: 'piles'; readonly lines: readonly PileLineWire[] }
  /** ADR 0177: all of those that are kept, by their days. */
  | { readonly kind: 'prints'; readonly today: string; readonly lines: readonly PrintLineWire[] }
  | ({
      /** ADR 0172: things that are kept track of. */
      readonly kind: 'track';
      readonly trackId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly track?: TrackWire;
    } & TrackLookWire)
  | {
      /** ADR 0168: the way something is done, its days, or what these words did to it. */
      readonly kind: 'routine';
      readonly routineId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly step?: string;
      readonly run?: string;
      readonly open?: RoutineShowWire;
      readonly lit?: readonly string[];
      readonly routine?: RoutineWire;
    }
  | {
      /** ADR 0160: a sum, or what these words did to it. */
      readonly kind: 'sum';
      readonly sumId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly tile?: string;
      readonly open?: SumOpenWire;
      readonly sum?: SumWire;
    }
  | {
      /** ADR 0156: options to choose between, or what these words did to them. */
      readonly kind: 'choice';
      readonly choiceId: string;
      readonly name: string;
      readonly said?: string;
      readonly quiet?: true;
      readonly option?: string;
      readonly aspect?: string;
      readonly open?: ChoiceOpenWire;
      readonly choice?: ChoiceWire;
    }
  | {
      /** ADR 0148: who goes where and when, or what these words changed in it. */
      readonly kind: 'placing';
      readonly placingId: string;
      readonly name: string;
      readonly said?: string;
      /** Nothing was changed by it. */
      readonly quiet?: true;
      readonly place?: string;
      readonly who?: string;
      readonly open?: 'letters' | 'ask';
      readonly placing?: PlacingWire;
    }
  | { readonly kind: 'gathering'; readonly gatherId: string; readonly name: string; readonly gathering?: GatherNowWire }
  /** ADR 0142: several steps said in one go, as a line, before anything starts. */
  | ({ readonly kind: 'whole' } & WholeWire)
  /** ADR 0143: a job that is kept, by its name; one from an earlier conversation is looked up by its id. */
  | { readonly kind: 'whole_job'; readonly jobId: string; readonly name: string; readonly again: boolean; readonly job?: WholeNowWire }
  /** ADR 0135: everything that is kept going; Studio puts it together from what it reads anyway. */
  | { readonly kind: 'going' }
  /** ADR 0135: what XO finished in a month. */
  | { readonly kind: 'did'; readonly done: DoneWire }
  /** ADR 0131: a word XO does not know here, with what it could mean. */
  | {
      readonly kind: 'mean';
      readonly why: string;
      readonly word: string;
      readonly question: string;
      readonly asked: string;
      readonly choices: readonly { readonly label: string; readonly means?: MeansWire; readonly view?: ViewWire }[];
    }
  /** ADR 0132: what waits for this person. */
  | {
      readonly kind: 'waiting';
      readonly items: readonly WaitingWire[];
      readonly more: number;
      readonly atRisk: readonly string[];
      readonly did: readonly string[];
    }
  /** ADR 0132: everything XO does, in pictures. */
  | { readonly kind: 'menu' }
  /** ADR 0130: an app's address was given; only its host is known here. */
  | { readonly kind: 'plug'; readonly host: string };

export interface WaitingWire {
  readonly kind: string;
  readonly title: string;
  readonly line?: string;
  readonly count?: number;
  readonly late: boolean;
  readonly dueAt?: string;
  readonly mine: boolean;
  readonly runId?: string;
  readonly approvalId?: string;
  /** ADR 0134: something they asked to be told. */
  readonly watchId?: string;
  readonly draftId?: string;
  /** ADR 0140: a file done like the last one, with something to ask. */
  readonly jobId?: string;
  /** ADR 0145: papers that came by themselves. */
  readonly tableId?: string;
  readonly gatherId?: string;
}

function place(v: unknown, path: string): AskPlace {
  const s = str(v, path);
  if (!(ASK_PLACES as readonly string[]).includes(s)) throw new WireParseError(path, `one of ${ASK_PLACES.join(', ')}`);
  return s as AskPlace;
}

export function parseAskReply(body: unknown): AskAnswer {
  const a = obj(obj(body, 'response').answer, 'answer');
  const kind = str(a.kind, 'answer.kind');
  switch (kind) {
    case 'answer':
      return {
        kind,
        text: str(a.text, 'answer.text'),
        grounded: bool(a.grounded, 'answer.grounded'),
        confidence: str(a.confidence, 'answer.confidence'),
        citations: arr(a.citations, 'answer.citations').map((c, i) => {
          const o = obj(c, `answer.citations[${i}]`);
          return {
            index: num(o.index, `answer.citations[${i}].index`),
            sourceName: str(o.sourceName, `answer.citations[${i}].sourceName`),
            ...(o.sourceType !== undefined ? { sourceType: str(o.sourceType, `answer.citations[${i}].sourceType`) } : {}),
            excerpt: str(o.excerpt, `answer.citations[${i}].excerpt`),
            ...(o.asOf !== undefined ? { asOf: str(o.asOf, `answer.citations[${i}].asOf`) } : {}),
          };
        }),
        notices: strArr(a.notices, 'answer.notices'),
      };
    case 'analyse': {
      const found = obj(a.found, 'answer.found');
      const status = str(a.status, 'answer.status');
      if (status !== 'succeeded' && status !== 'failed') throw new WireParseError('answer.status', 'succeeded or failed');
      const pages = found.pages === undefined ? undefined : obj(found.pages, 'answer.found.pages');
      return {
        kind,
        documentId: str(a.documentId, 'answer.documentId'),
        fileName: str(a.fileName, 'answer.fileName'),
        status,
        ...(a.compilationId !== undefined ? { compilationId: str(a.compilationId, 'answer.compilationId') } : {}),
        summary: str(a.summary, 'answer.summary'),
        found: {
          documentKinds: arr(found.documentKinds, 'answer.found.documentKinds').map((k, i) => {
            const o = obj(k, `answer.found.documentKinds[${i}]`);
            return {
              kind: str(o.kind, 'kind'),
              label: str(o.label, 'label'),
              evidence: arr(o.evidence, 'evidence').map((e) => {
                const x = obj(e, 'evidence');
                return { matched: str(x.matched, 'matched'), where: str(x.where, 'where') };
              }),
            };
          }),
          stepCount: num(found.stepCount, 'answer.found.stepCount'),
          ...(pages !== undefined ? { pages: { total: num(pages.total, 'total'), read: num(pages.read, 'read') } } : {}),
        },
        canUseAsSource: bool(a.canUseAsSource, 'answer.canUseAsSource'),
      };
    }
    case 'start': {
      const w = a.workflow === undefined ? undefined : obj(a.workflow, 'answer.workflow');
      const p = a.proposal === undefined ? undefined : obj(a.proposal, 'answer.proposal');
      return {
        kind,
        summary: str(a.summary, 'answer.summary'),
        ...(w !== undefined ? { workflow: { workflowId: str(w.workflowId, 'workflowId'), name: str(w.name, 'name') } } : {}),
        ready: bool(a.ready, 'answer.ready'),
        ...(optStr(a.why, 'answer.why') !== undefined ? { why: str(a.why, 'answer.why') } : {}),
        ...(p !== undefined ? { proposal: { goal: str(p.goal, 'goal'), compilationId: str(p.compilationId, 'compilationId') } } : {}),
      };
    }
    case 'navigate':
      return {
        kind,
        place: place(a.place, 'answer.place'),
        label: str(a.label, 'answer.label'),
        ...(optStr(a.workflowId, 'answer.workflowId') !== undefined ? { workflowId: str(a.workflowId, 'answer.workflowId') } : {}),
        ...(optStr(a.runId, 'answer.runId') !== undefined ? { runId: str(a.runId, 'answer.runId') } : {}),
      };
    case 'compose':
      return { kind, goal: str(a.goal, 'answer.goal') };
    case 'cannot':
      return { kind, reason: str(a.reason, 'answer.reason'), whatWouldHelp: str(a.whatWouldHelp, 'answer.whatWouldHelp') };
    case 'clarify':
      return {
        kind,
        question: str(a.question, 'answer.question'),
        choices: arr(a.choices, 'answer.choices')
          .map((c) => str(c, 'answer.choices[]'))
          .slice(0, 4),
      };
    case 'show':
      return {
        kind,
        ...parseDrawn(a, 'answer'),
        ours: arr(a.ours ?? [], 'answer.ours').map((w) => {
          const o = obj(w, 'ours');
          return { word: str(o.word, 'word'), as: str(o.as, 'as') };
        }),
        byModel: a.byModel === true,
        ...(a.tell !== undefined ? { tell: parseTell(a.tell) } : {}),
      };
    case 'ways':
      return { kind, ...parseWays(a, 'answer') };
    case 'draft': {
      const tell = a.tell === undefined ? undefined : obj(a.tell, 'answer.tell');
      return {
        kind,
        draftId: str(a.draftId, 'answer.draftId'),
        title: str(a.title, 'answer.title'),
        ...(a.draft !== undefined ? { draft: parseDraft(a.draft) } : {}),
        ...(tell !== undefined
          ? { tell: { ask: str(tell.ask, 'ask'), schedule: parseSchedule(tell.schedule), words: str(tell.words, 'words') } }
          : {}),
      };
    }
    case 'job':
      return {
        kind,
        jobId: str(a.jobId, 'answer.jobId'),
        title: str(a.title, 'answer.title'),
        ...(a.job !== undefined ? { job: parseListJob(a.job) } : {}),
      };
    case 'papers':
      return {
        kind,
        tableId: str(a.tableId, 'answer.tableId'),
        name: str(a.name, 'answer.name'),
        ...(a.table !== undefined ? { table: parsePaperTable(a.table) } : {}),
      };
    case 'gather':
      return {
        kind,
        asked: str(a.asked, 'answer.asked'),
        plan: parseGatherPlan(a.plan),
        refused: strArr(a.refused, 'answer.refused'),
        doubts: strArr(a.doubts, 'answer.doubts'),
        lists: a.lists === undefined ? [] : strArr(a.lists, 'answer.lists'),
        ...(a.draft !== undefined ? { draft: parseGatherDraft(a.draft) } : {}),
      };
    case 'road': {
      const open = showOf(a.open);
      return {
        kind,
        roadId: str(a.roadId, 'answer.roadId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...(optStr(a.step, 'answer.step') !== undefined ? { step: str(a.step, 'answer.step') } : {}),
        ...(optStr(a.who, 'answer.who') !== undefined ? { who: str(a.who, 'answer.who') } : {}),
        ...(open !== undefined ? { open } : {}),
        ...(a.ask !== undefined ? { ask: strArr(a.ask, 'answer.ask') } : {}),
        ...(a.road !== undefined ? { road: parseRoad(a.road) } : {}),
      };
    }
    case 'meeting': {
      const open = meetingShowOf(a.open);
      return {
        kind,
        meetingId: str(a.meetingId, 'answer.meetingId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...(optStr(a.item, 'answer.item') !== undefined ? { item: str(a.item, 'answer.item') } : {}),
        ...(optStr(a.who, 'answer.who') !== undefined ? { who: str(a.who, 'answer.who') } : {}),
        ...(open !== undefined ? { open } : {}),
        ...(a.lit !== undefined ? { lit: strArr(a.lit, 'answer.lit') } : {}),
        ...(a.ask !== undefined ? { ask: strArr(a.ask, 'answer.ask') } : {}),
        ...(a.found !== undefined ? { found: arr(a.found, 'answer.found').map(parseFound) } : {}),
        ...(a.meeting !== undefined ? { meeting: parseMeeting(a.meeting) } : {}),
      };
    }
    case 'print':
      return {
        kind,
        printId: str(a.printId, 'answer.printId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...parsePrintLook(a as unknown as Record<string, unknown>),
        ...(a.print !== undefined ? { print: parsePrint(a.print) } : {}),
      };
    case 'voices':
      return {
        kind,
        pileId: str(a.pileId, 'answer.pileId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...parseVoicesLook(a as unknown as Record<string, unknown>),
        ...(a.pile !== undefined ? { pile: parsePile(a.pile) } : {}),
      };
    case 'piles':
      return { kind, lines: parsePileLines(a, 'lines') };
    case 'prints':
      return { kind, today: str(a.today, 'answer.today'), lines: parsePrintLines(a, 'lines') };
    case 'track':
      return {
        kind,
        trackId: str(a.trackId, 'answer.trackId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...parseLook(a as unknown as Record<string, unknown>),
        ...(a.track !== undefined ? { track: parseTrack(a.track) } : {}),
      };
    case 'routine': {
      const open = routineShowOf(a.open);
      return {
        kind,
        routineId: str(a.routineId, 'answer.routineId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...(optStr(a.step, 'answer.step') !== undefined ? { step: str(a.step, 'answer.step') } : {}),
        ...(optStr(a.run, 'answer.run') !== undefined ? { run: str(a.run, 'answer.run') } : {}),
        ...(open !== undefined ? { open } : {}),
        ...(a.lit !== undefined ? { lit: strArr(a.lit, 'answer.lit') } : {}),
        ...(a.routine !== undefined ? { routine: parseRoutine(a.routine) } : {}),
      };
    }
    case 'sum': {
      const open = sumOpenOf(a.open);
      return {
        kind,
        sumId: str(a.sumId, 'answer.sumId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...(optStr(a.tile, 'answer.tile') !== undefined ? { tile: str(a.tile, 'answer.tile') } : {}),
        ...(open !== undefined ? { open } : {}),
        ...(a.sum !== undefined ? { sum: parseSum(a.sum) } : {}),
      };
    }
    case 'choice': {
      const open = choiceOpenOf(a.open);
      return {
        kind,
        choiceId: str(a.choiceId, 'answer.choiceId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...(optStr(a.option, 'answer.option') !== undefined ? { option: str(a.option, 'answer.option') } : {}),
        ...(optStr(a.aspect, 'answer.aspect') !== undefined ? { aspect: str(a.aspect, 'answer.aspect') } : {}),
        ...(open !== undefined ? { open } : {}),
        ...(a.choice !== undefined ? { choice: parseChoice(a.choice) } : {}),
      };
    }
    case 'placing':
      return {
        kind,
        placingId: str(a.placingId, 'answer.placingId'),
        name: str(a.name, 'answer.name'),
        ...(optStr(a.said, 'answer.said') !== undefined ? { said: str(a.said, 'answer.said') } : {}),
        ...(a.quiet === true ? { quiet: true as const } : {}),
        ...(optStr(a.place, 'answer.place') !== undefined ? { place: str(a.place, 'answer.place') } : {}),
        ...(optStr(a.who, 'answer.who') !== undefined ? { who: str(a.who, 'answer.who') } : {}),
        ...(a.open === 'letters' || a.open === 'ask' ? { open: a.open } : {}),
        ...(a.placing !== undefined ? { placing: parsePlacing(a.placing) } : {}),
      };
    case 'gathering':
      return {
        kind,
        gatherId: str(a.gatherId, 'answer.gatherId'),
        name: str(a.name, 'answer.name'),
        ...(a.gathering !== undefined ? { gathering: parseGathering(a.gathering) } : {}),
      };
    case 'whole':
      return { kind, ...parseWhole(a, 'answer') };
    case 'whole_job':
      return {
        kind,
        jobId: str(a.jobId, 'answer.jobId'),
        name: str(a.name, 'answer.name'),
        again: a.again === true,
        ...(a.job !== undefined ? { job: parseWholeNow(a.job) } : {}),
      };
    case 'going':
      return { kind };
    case 'did':
      return { kind, done: parseDone(a.done) };
    case 'mean':
      return {
        kind,
        why: str(a.why, 'answer.why'),
        word: str(a.word, 'answer.word'),
        question: str(a.question, 'answer.question'),
        asked: str(a.asked, 'answer.asked'),
        choices: arr(a.choices, 'answer.choices').map((c) => {
          const o = obj(c, 'choice');
          return {
            label: str(o.label, 'label'),
            ...(o.means !== undefined ? { means: parseMeans(o.means) } : {}),
            ...(o.view !== undefined ? { view: parseView(o.view) } : {}),
          };
        }),
      };
    case 'waiting':
      return {
        kind,
        items: arr(a.items, 'answer.items').map((i) => {
          const o = obj(i, 'item');
          return {
            kind: str(o.kind, 'kind'),
            title: str(o.title, 'title'),
            ...(optStr(o.line, 'line') !== undefined ? { line: str(o.line, 'line') } : {}),
            ...(o.count !== undefined ? { count: num(o.count, 'count') } : {}),
            late: o.late === true,
            ...(optStr(o.dueAt, 'dueAt') !== undefined ? { dueAt: str(o.dueAt, 'dueAt') } : {}),
            mine: o.mine === true,
            ...(optStr(o.runId, 'runId') !== undefined ? { runId: str(o.runId, 'runId') } : {}),
            ...(optStr(o.approvalId, 'approvalId') !== undefined ? { approvalId: str(o.approvalId, 'approvalId') } : {}),
            ...(optStr(o.watchId, 'watchId') !== undefined ? { watchId: str(o.watchId, 'watchId') } : {}),
            ...(optStr(o.draftId, 'draftId') !== undefined ? { draftId: str(o.draftId, 'draftId') } : {}),
            ...(optStr(o.jobId, 'jobId') !== undefined ? { jobId: str(o.jobId, 'jobId') } : {}),
            ...(optStr(o.tableId, 'tableId') !== undefined ? { tableId: str(o.tableId, 'tableId') } : {}),
            ...(optStr(o.gatherId, 'gatherId') !== undefined ? { gatherId: str(o.gatherId, 'gatherId') } : {}),
          };
        }),
        more: num(a.more, 'answer.more'),
        atRisk: strArr(a.atRisk, 'answer.atRisk'),
        did: strArr(a.did, 'answer.did'),
      };
    case 'menu':
      return { kind };
    case 'plug':
      return { kind, host: str(a.host, 'answer.host') };
    default:
      throw new WireParseError('answer.kind', 'answer, analyse, start, compose, navigate, clarify or cannot');
  }
}
