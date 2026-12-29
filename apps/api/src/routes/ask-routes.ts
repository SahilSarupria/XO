import { scheduleWords, type Schedule } from '@xo/understanding';
import { asksWhatGoes, asksWhatWasDone, asksWhy, plannedInFull, question, tellIn, toPlan, wantsWork } from '../ask/ways.js';
import { wantByModel } from '../ways/model.js';
import { readAsk } from '@xo/drafts';
import { wantsPage, wantsWords } from '../ask/draft.js';
import { showDraft, writeDraft, type Draft } from '../drafts/service.js';
import { modelFor } from './draft-routes.js';
import { askForWhole } from '../ask/whole.js';
import { askForGather } from '../ask/gather.js';
import { askForPlacing } from '../ask/placing.js';
import { askForRoad, roadFromFile } from '../ask/roads.js';
import { askForChoice, choiceFromFile, choiceFromPapers } from '../ask/choices.js';
import { askForSum, asksForSum, sortForSum } from '../ask/sums.js';
import { askForMeeting, meetingFromFile, meetingNews } from '../ask/meetings.js';
import { askForRoutine, looseRoutine, routineFromFile } from '../ask/routines.js';
import { askForPrint, printFromFiles } from '../ask/small-print.js';
import { askForVoices, voicesFromFiles } from '../ask/voices.js';
import { wantsVoices } from '@xo/voices';
import { askForTrack, askOfTracks, looseTrack, trackFromFile } from '../ask/tracks.js';
import { wantsChoice, wantsCompare } from '@xo/choosing';
import { stepsByModel } from '../list-jobs/model.js';
import { askJob, goOn, makeJob, showJob, type ListJob } from '../list-jobs/service.js';
import { LIST_FILES } from '../list-jobs/lists.js';
import { followTable, tableNamed } from '../papers/follow.js';
import { papersHelper } from '../papers/model.js';
import { asksForTable, showTable, startTable } from '../papers/service.js';
import { isPaper, PAPER_LIMITS, type PaperTable } from '../papers/store.js';
import { seriesOf } from '../finished/service.js';
import { askForWays, showWant, worldOf, type Where as WantWhere } from '../ways/service.js';
import { workDone } from '../work-done/service.js';
import { PassThrough } from 'node:stream';
import { noteStep, withProgress } from '../ask/progress.js';
import { scrubResponseBody } from '../protection/quote-scrub.js';
import { currentNoted, noteModelUse, provenanceOf, withProvenance } from '../ask/provenance.js';
import { installedPackages } from '../capabilities/packages.js';
import { listPolicies } from '../organisation/policies.js';
import type { ConnectService } from '@xo/connect';
import { ConversationLayer, resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { IntelligenceOrchestrator, type KnowledgePort, type Principal, type TurnResult } from '@xo/intelligence';
import { PackageInstaller } from '@xo/package-sdk';
import type { PermissionManager } from '@xo/permissions';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json, StreamBody } from '../http/types.js';
import { errorToResponse } from '../http/error-mapping.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  workspaceCompilationsStore,
  workspacePackagesStore,
  workspaceSourcesStore,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { FsCompilationStore } from '../compilations/fs-compilation-store.js';
import { FsLearningPort } from '../intelligence/learning-store.js';
import { CONVERSATION_ID_PATTERN, FsConversationStore } from '../intelligence/conversation-store.js';
import { workspaceWorkflowEntitiesStore } from '../workflow-entities/entity-store.js';
import { generatedRunPort, type WorkflowRunView } from '../workflow-entities/run-port.js';
import { WORKFLOW_ID, currentVersion, deriveLifecycle, type WorkflowEntity, type WorkflowLifecycle } from '../workflow-entities/entity.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { workspaceCertificatesStore } from './readiness-routes.js';
import { compileSourceById } from './source-compilation-routes.js';
import { defaultKnowledgePort } from './intelligence-routes.js';
import type { RunnerDeps } from './generated-run-routes.js';
import { ASK_PLACES, PLACE_LABEL, type AskAnswer, type AskContext, type AskPlace, type Interpretation } from '../ask/ask-types.js';
import { interpretGoverned, routeByWords } from '../ask/interpret.js';
import { asksForMenu, askForPicture, connectorAddress, lastView, meanAnswer, showAnswer, type PictureAsked } from '../ask/pictures.js';
import { waitingCards, WAITING_SHOWN } from '../ask/waiting.js';
import { nextViews } from '@xo/pictures';
import { viewByModel } from '../pictures/model.js';
import { draw, readView, tablesHere, todayOf } from '../pictures/service.js';
import { briefInputFor, readBriefPreference } from '../notifications/daily-brief-service.js';
import { composeBrief } from '../notifications/daily-brief.js';
import { reachableModels } from '../chat/governed.js';
import { MAX_DOCUMENTS, parseDocumentIds, readDocuments, type ChatDocument } from '../chat/governed-chat.js';
import { groundedTurn } from '../chat/grounded.js';
import { modelProblem } from '../chat/governed.js';
import { getInferenceDenial } from '@xo/ai-core';

/** A conversation turn's result as the Ask box's answer. */
function answerOf(r: TurnResult): AskAnswer {
  return {
    kind: 'answer',
    text: r.text,
    grounded: r.grounded,
    confidence: r.confidence,
    citations: r.citations.map((c) => ({
      index: c.index,
      sourceName: c.sourceName,
      ...(c.sourceType !== undefined ? { sourceType: c.sourceType } : {}),
      excerpt: c.excerpt,
      ...(c.asOf !== undefined ? { asOf: c.asOf } : {}),
    })),
    notices: r.notices.map((n) => n.message),
  };
}

/** A conversation is called what was asked first; a long one is cut between two words. */
const titleFrom = (text: string): string => {
  // of a text that was pasted, its first line, without the marks around it
  const first = text.split('\n').find((l) => /\p{L}/u.test(l)) ?? text;
  const t = (text.length > 200 && first.trim().length >= 4 ? first.replace(/^[\s#>*_~`-]+|[\s*_~`:]+$/g, '') : text)
    .replace(/\s+/g, ' ')
    .trim();
  return t.length <= 60 ? t : `${t.slice(0, 59).replace(/\s+\S*$/, '')}…`;
};

/** A card answer in plain words, kept as the message's text (what a list or an export shows). */
function cardWords(a: Exclude<AskAnswer, { kind: 'answer' }>): string {
  switch (a.kind) {
    case 'cannot':
      return `${a.reason} ${a.whatWouldHelp}`.trim();
    case 'clarify':
      return a.question;
    case 'navigate':
      return `Go to ${a.label}.`;
    case 'compose':
      return `Set up: ${a.goal}`;
    case 'start':
      return a.summary;
    case 'analyse':
      return a.summary;
    case 'show':
      return `${a.picture.title}. ${a.picture.says ?? ''}`.trim();
    case 'mean':
      return a.question;
    case 'waiting':
      return a.items.length === 0 ? 'Nothing needs you right now.' : a.items.map((i) => i.title).join('. ');
    case 'menu':
      return 'What XO can do.';
    case 'plug':
      return `Plug in ${a.host}.`;
    case 'ways':
      return a.list === undefined
        ? 'What is this about?'
        : `${a.list.name}${a.words.where.length > 0 ? ` where ${a.words.where.join(' and ')}` : ''}: ${a.rows?.count ?? 0} rows. ${a.ways[0]?.title ?? ''}`.trim();
    case 'draft':
      return `Written: ${a.title}`;
    case 'job':
      return a.title;
    case 'papers':
      return a.table === undefined
        ? a.name
        : `${a.name}: ${a.table.columns.map((x) => x.title).join(', ')}, from ${a.table.of} ${a.table.of === 1 ? 'paper' : 'papers'}.`.slice(
            0,
            400,
          );
    case 'whole':
      return `${a.name}: ${a.stops.map((s) => s.title).join(', then ')}`.slice(0, 400);
    case 'whole_job':
    case 'gathering':
      return a.name;
    case 'placing':
    case 'road':
    case 'choice':
    case 'sum':
    case 'meeting':
    case 'routine':
    case 'track':
    case 'print':
    case 'voices':
      return `${a.name}${a.said !== undefined && a.said !== '' ? `: ${a.said}` : ''}`.slice(0, 400);
    case 'gather':
      return `${a.plan.name}: ${a.draft === undefined || a.plan.mode === 'open' ? 'a page to answer on' : `${a.draft.count} people to ask`}`.slice(
        0,
        400,
      );
    case 'prints':
      return a.lines.length === 0
        ? 'No letter or contract is kept.'
        : a.lines
            .map((l) => l.name)
            .join(', ')
            .slice(0, 400);
    case 'piles':
      return a.lines
        .map((l) => l.name)
        .join(', ')
        .slice(0, 400);
    case 'going':
      return 'What XO keeps going.';
    case 'did':
      return `XO finished ${a.done.total} pieces of work in ${a.done.month}.`;
  }
}

/** A page is kept in one place, where it changes: the conversation remembers which one. */
const keptCard = (a: AskAnswer): Readonly<Record<string, unknown>> & { kind: string } =>
  a.kind === 'draft'
    ? { kind: a.kind, draftId: a.draftId, title: a.title, ...(a.tell !== undefined ? { tell: a.tell } : {}) }
    : a.kind === 'job'
      ? { kind: a.kind, jobId: a.jobId, title: a.title }
      : a.kind === 'papers'
        ? { kind: a.kind, tableId: a.tableId, name: a.name }
        : a.kind === 'whole_job'
          ? { kind: a.kind, jobId: a.jobId, name: a.name }
          : a.kind === 'gathering'
            ? { kind: a.kind, gatherId: a.gatherId, name: a.name }
            : a.kind === 'placing'
              ? {
                  kind: a.kind,
                  placingId: a.placingId,
                  name: a.name,
                  ...(a.said !== undefined ? { said: a.said } : {}),
                  ...(a.quiet === true ? { quiet: true } : {}),
                  ...(a.place !== undefined ? { place: a.place } : {}),
                  ...(a.who !== undefined ? { who: a.who } : {}),
                  ...(a.open !== undefined ? { open: a.open } : {}),
                }
              : a.kind === 'road'
                ? {
                    kind: a.kind,
                    roadId: a.roadId,
                    name: a.name,
                    ...(a.said !== undefined ? { said: a.said } : {}),
                    ...(a.quiet === true ? { quiet: true } : {}),
                    ...(a.step !== undefined ? { step: a.step } : {}),
                    ...(a.who !== undefined ? { who: a.who } : {}),
                    ...(a.open !== undefined ? { open: a.open } : {}),
                    ...(a.ask !== undefined ? { ask: a.ask } : {}),
                  }
                : a.kind === 'choice'
                  ? {
                      kind: a.kind,
                      choiceId: a.choiceId,
                      name: a.name,
                      ...(a.said !== undefined ? { said: a.said } : {}),
                      ...(a.quiet === true ? { quiet: true } : {}),
                      ...(a.option !== undefined ? { option: a.option } : {}),
                      ...(a.aspect !== undefined ? { aspect: a.aspect } : {}),
                      ...(a.open !== undefined ? { open: a.open } : {}),
                    }
                  : a.kind === 'sum'
                    ? {
                        kind: a.kind,
                        sumId: a.sumId,
                        name: a.name,
                        ...(a.said !== undefined ? { said: a.said } : {}),
                        ...(a.quiet === true ? { quiet: true } : {}),
                        ...(a.tile !== undefined ? { tile: a.tile } : {}),
                        ...(a.open !== undefined ? { open: a.open } : {}),
                      }
                    : a.kind === 'meeting'
                      ? {
                          kind: a.kind,
                          meetingId: a.meetingId,
                          name: a.name,
                          ...(a.said !== undefined ? { said: a.said } : {}),
                          ...(a.quiet === true ? { quiet: true } : {}),
                          ...(a.item !== undefined ? { item: a.item } : {}),
                          ...(a.who !== undefined ? { who: a.who } : {}),
                          ...(a.open !== undefined ? { open: a.open } : {}),
                          ...(a.lit !== undefined ? { lit: a.lit } : {}),
                        }
                      : a.kind === 'voices'
                        ? {
                            kind: a.kind,
                            pileId: a.pileId,
                            name: a.name,
                            ...(a.said !== undefined ? { said: a.said } : {}),
                            ...(a.quiet === true ? { quiet: true } : {}),
                            ...(a.groups !== undefined ? { groups: a.groups } : {}),
                            ...(a.tone !== undefined ? { tone: a.tone } : {}),
                            ...(a.lit !== undefined ? { lit: a.lit } : {}),
                            ...(a.only !== undefined ? { only: a.only } : {}),
                            ...(a.open !== undefined ? { open: a.open } : {}),
                            ...(a.none === true ? { none: true } : {}),
                          }
                        : a.kind === 'print'
                          ? {
                              kind: a.kind,
                              printId: a.printId,
                              name: a.name,
                              ...(a.said !== undefined ? { said: a.said } : {}),
                              ...(a.quiet === true ? { quiet: true } : {}),
                              ...(a.lit !== undefined ? { lit: a.lit } : {}),
                              ...(a.places !== undefined ? { places: a.places } : {}),
                              ...(a.topic !== undefined ? { topic: a.topic } : {}),
                              ...(a.open !== undefined ? { open: a.open } : {}),
                              ...(a.none === true ? { none: true } : {}),
                            }
                          : a.kind === 'track'
                            ? {
                                kind: a.kind,
                                trackId: a.trackId,
                                name: a.name,
                                ...(a.said !== undefined ? { said: a.said } : {}),
                                ...(a.quiet === true ? { quiet: true } : {}),
                                ...(a.line !== undefined ? { line: a.line } : {}),
                                ...(a.open !== undefined ? { open: a.open } : {}),
                                ...(a.lit !== undefined ? { lit: a.lit } : {}),
                                ...(a.only !== undefined ? { only: a.only } : {}),
                              }
                            : a.kind === 'routine'
                              ? {
                                  kind: a.kind,
                                  routineId: a.routineId,
                                  name: a.name,
                                  ...(a.said !== undefined ? { said: a.said } : {}),
                                  ...(a.quiet === true ? { quiet: true } : {}),
                                  ...(a.step !== undefined ? { step: a.step } : {}),
                                  ...(a.run !== undefined ? { run: a.run } : {}),
                                  ...(a.open !== undefined ? { open: a.open } : {}),
                                  ...(a.lit !== undefined ? { lit: a.lit } : {}),
                                }
                              : a.kind === 'gather'
                                ? {
                                    kind: a.kind,
                                    asked: a.asked,
                                    plan: a.plan,
                                    refused: a.refused,
                                    doubts: a.doubts,
                                    ...(a.lists !== undefined ? { lists: a.lists } : {}),
                                  }
                                : (a as Readonly<Record<string, unknown>> & { kind: string });

/** A figure asked of a file is a picture of it; everything else asked of its rows is work on it. */
const FIGURE =
  /^(?:how\s+(?:much|many)|(?:what|which)(?:'s|\s+(?:is|are|was|were|did))?\s+(?:the\s+|our\s+)?(?:total|average|sum|number|count|month|share|trend)|(?:show|give|draw|make)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:\p{L}+\s+)?(?:chart|graph|picture|plot)|chart|plot|graph)\b/iu;
/** A question about what a file is or says, and not about its rows: where there is a model it is answered from the file. */
const ABOUT =
  /^(?:(?:can|could|would) you\s+|please\s+)?(?:what(?:'s|\s+(?:is|are|does|do|can))\s+(?:in\s+)?(?:this|these|that|it|the\s+(?:file|list|sheet|spreadsheet)s?)\b|(?:explain|describe|summari[sz]e|tell\s+me\s+(?:about|what))\b|(?:give|write)\s+(?:me\s+)?(?:an?\s+)?(?:short\s+|brief\s+|quick\s+)?(?:summary|overview)\b|why\b)/iu;
/** The piece of work the last answer was. */
const lastJob = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant')?.card;
  return card?.['kind'] === 'job' && typeof card['jobId'] === 'string' ? card['jobId'] : undefined;
};

/** The plan of who goes where the last answer was. */
const lastPlacing = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant')?.card;
  return card?.['kind'] === 'placing' && typeof card['placingId'] === 'string' ? card['placingId'] : undefined;
};

/** The plan to a day the last answer was. */
const lastRoad = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant')?.card;
  return card?.['kind'] === 'road' && typeof card['roadId'] === 'string' ? card['roadId'] : undefined;
};

/** The choice the last answer was. */
const lastChoice = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant')?.card;
  return card?.['kind'] === 'choice' && typeof card['choiceId'] === 'string' ? card['choiceId'] : undefined;
};

/** The sum the last answer was. */
const lastSum = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant')?.card;
  return card?.['kind'] === 'sum' && typeof card['sumId'] === 'string' ? card['sumId'] : undefined;
};

/** The meeting the last answer was. */
const lastMeeting = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  // what XO could not answer in between does not end it
  const card = [...history].reverse().find((m) => m.role === 'assistant' && m.card?.['kind'] !== 'cannot')?.card;
  return card?.['kind'] === 'meeting' && typeof card['meetingId'] === 'string' ? card['meetingId'] : undefined;
};

/** The routine the last answer was. */
const lastRoutine = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant' && m.card?.['kind'] !== 'cannot')?.card;
  return card?.['kind'] === 'routine' && typeof card['routineId'] === 'string' ? card['routineId'] : undefined;
};
/** The tracker the last answer was, and the line it was about. */
const lastTrack = (
  history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[],
): { readonly trackId: string; readonly line?: string } | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant' && m.card?.['kind'] !== 'cannot')?.card;
  return card?.['kind'] === 'track' && typeof card['trackId'] === 'string'
    ? { trackId: card['trackId'], ...(typeof card['line'] === 'string' ? { line: card['line'] } : {}) }
    : undefined;
};

/** The letter or contract that is spoken of: a letter written to its sender, or a question XO asked back, does not end that. */
const lastPrint = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const aside = new Set<unknown>(['cannot', 'draft', 'mean', 'ways', 'clarify']);
  const card = [...history].reverse().find((m) => m.role === 'assistant' && !aside.has(m.card?.['kind']))?.card;
  return card?.['kind'] === 'print' && typeof card['printId'] === 'string' ? card['printId'] : undefined;
};

/** The pile of words that is spoken of: a letter to one of them does not end that. */
const lastVoices = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const aside = new Set<unknown>(['cannot', 'draft', 'mean', 'ways', 'clarify']);
  const card = [...history].reverse().find((m) => m.role === 'assistant' && !aside.has(m.card?.['kind']))?.card;
  return card?.['kind'] === 'voices' && typeof card['pileId'] === 'string' ? card['pileId'] : undefined;
};

/** The table of papers the last answer was. */
const lastTable = (history: readonly { role: string; card?: Readonly<Record<string, unknown>> }[]): string | undefined => {
  const card = [...history].reverse().find((m) => m.role === 'assistant')?.card;
  return card?.['kind'] === 'papers' && typeof card['tableId'] === 'string' ? card['tableId'] : undefined;
};

function readTimezone(v: unknown): string {
  if (typeof v !== 'string' || v.length > 64) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return v;
  } catch {
    return 'UTC';
  }
}

/** Saves an answer in its conversation; carries the conversation's id, whose own vault holds its placeholders (ADR 0095). */
type Save = ((result: TurnResult, placeholders?: number) => Promise<void>) & { readonly conversationId?: string };

/**
 * S1-3b — `POST /workspaces/{ws}/ask`: the Ask box that works on every screen.
 *
 * One request (free text plus where the person is), exactly one typed answer (`../ask/ask-types.ts`). The model's only part is to
 * CHOOSE what kind of request it is; it never acts. Everything it names (a workflow, a place) is checked against this workspace and
 * this caller, and the answer is built here. The route starts nothing, approves nothing and changes nothing: a prepared start is
 * confirmed in Studio through the existing gated routes, so the readiness certificate, approvals and effect authorisation are
 * exactly what they were.
 *
 * Privacy: the audit entry records the kind of answer and counts, never the text typed or the reply. Model calls pass the same
 * residency and egress guards as every other AI route, and a caller's permissions bound every answer (a reviewer cannot be offered
 * a start they could not make).
 */

export interface AskRouteOptions {
  readonly providerFactory?: ProviderFactory;
  readonly residency?: ResidencyPolicy;
  /** Test seam / alternative deployments: the knowledge answers come from. Default: the same as customer chat. */
  readonly knowledge?: (workspace: WorkspaceRecord) => KnowledgePort;
  /** K12: XO Connect, whose knowledge of connected systems the Ask box answers from too. */
  readonly connect?: Pick<ConnectService, 'searchKnowledge'>;
}

/** What is typed is short; a comparison or a plan that was written elsewhere and is pasted may be long. */
const MAX_TYPED = 2000;
const MAX_TEXT_CHARS = 20_000;
const MAX_RUN_SCAN = 50;
const ID_SHAPE = /^[A-Za-z0-9_.-]{1,120}$/;

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

const bad = (message: string) => new XoError(ErrorCode.INVALID_ARGUMENT, message);

function readContext(raw: unknown): AskContext {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw bad('"context" must be an object with a "place"');
  const c = raw as Record<string, unknown>;
  const unknown = Object.keys(c).filter((k) => !['place', 'workflowId', 'runId', 'documentId'].includes(k));
  if (unknown.length > 0) throw bad(`unknown context field(s): ${unknown.join(', ')}`);
  if (typeof c['place'] !== 'string' || !(ASK_PLACES as readonly string[]).includes(c['place']))
    throw bad(`context.place must be one of: ${ASK_PLACES.join(', ')}`);
  const id = (k: string): string | undefined => {
    const v = c[k];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !ID_SHAPE.test(v)) throw bad(`context.${k} is not a valid id`);
    return v;
  };
  const workflowId = id('workflowId');
  const runId = id('runId');
  const documentId = id('documentId');
  return {
    place: c['place'] as AskPlace,
    ...(workflowId !== undefined ? { workflowId } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(documentId !== undefined ? { documentId } : {}),
  };
}

const cannot = (reason: string, whatWouldHelp: string): AskAnswer => ({ kind: 'cannot', reason, whatWouldHelp });

/** Why a workflow cannot be started yet, in the words a person uses. */
function notReadyWhy(lifecycle: WorkflowLifecycle, certificateOk: boolean): string | undefined {
  switch (lifecycle) {
    case 'archived':
      return 'It is archived, so it cannot start.';
    case 'paused':
      return 'It is paused, so it cannot start. Resume it first.';
    case 'running':
      return 'It already has a run under way.';
    case 'awaiting_approval':
      return 'A run of it is waiting for a person to approve.';
    case 'needs_attention':
      return 'Its last run needs attention before it can start again.';
    case 'draft':
      return 'It has not passed the check before starting yet. Open it and run that check first.';
    default:
      return certificateOk ? undefined : 'Its check before starting is out of date. Open it and run that check again.';
  }
}

export function registerAskRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  audit: AuditService,
  permissionManager: PermissionManager,
  options: AskRouteOptions = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const residency = options.residency ?? resolveResidency(process.env);
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  // One layer for the process, so circuit-breaker and rate-limit state is shared across requests, as it must be.
  // A3: a model on this server answering a grounded question notes itself (a plain request: nothing masked, nothing leaves)
  const model = new ConversationLayer({
    resolveProvider: (id) => {
      const p = providerFor(id);
      if (p === undefined) return p;
      return new Proxy(p, {
        get(target, prop, receiver) {
          const v = Reflect.get(target, prop, receiver) as unknown;
          if (prop !== 'complete' || typeof v !== 'function') return v;
          return async (req: { model: string }) => {
            noteStep('asking', `Asking ${req.model}`);
            const res = await (v as (r: unknown) => Promise<unknown>).call(target, req);
            noteModelUse({ provider: id, model: req.model, reach: 'plain' });
            return res;
          };
        },
      });
    },
  });
  const deps: RunnerDeps = { workspaceStore, dataConfig, permissionManager, env, audit };

  const entitiesOf = (w: WorkspaceRecord) => workspaceWorkflowEntitiesStore(dataConfig.dataRootDir, w.workspaceId);

  async function facts(w: WorkspaceRecord) {
    const [certificates, controls] = await Promise.all([
      workspaceCertificatesStore(w, dataConfig).list(),
      new FsControlsStore(workspaceStateStore(w, dataConfig), w.workspaceId).getControls(),
    ]);
    const latest = new Map<string, string>();
    const issued = new Map<string, string>();
    for (const c of certificates) {
      const id = c.scope.definitionId;
      if (id === undefined) continue;
      if ((issued.get(id) ?? '') < c.issuedAt) {
        issued.set(id, c.issuedAt);
        latest.set(id, c.status);
      }
    }
    return { certificateStatus: latest, workspacePaused: controls.paused };
  }

  // ------------------------------------------------------------------------------------------------------ the five kinds

  async function answerFromKnowledge(
    req: ApiRequest,
    workspace: WorkspaceRecord,
    text: string,
    context: AskContext,
    workflow: WorkflowEntity | undefined,
    usable: readonly { provider: string; model: string }[],
    scope: readonly string[],
    save: Save | undefined,
  ): Promise<AskAnswer> {
    const role = await requirePermission(req, workspace, 'read', dataConfig);
    const principal: Principal = {
      identityId: callerIdentityId(req),
      workspaceId: workspace.workspaceId,
      role,
      ...(req.principal !== undefined ? { authenticated: req.principal } : {}),
    };
    const stateStore = workspaceStateStore(workspace, dataConfig);
    const orchestrator = new IntelligenceOrchestrator({
      model,
      knowledge: options.knowledge?.(workspace) ?? defaultKnowledgePort(workspace, dataConfig, options.connect),
      learning: new FsLearningPort(stateStore),
    });
    // Where the person is shapes the question, so "why did this stop?" on a workflow is about that workflow.
    const framed = workflow !== undefined ? `About the workflow named "${workflow.name}": ${text}` : text;
    const turn = await orchestrator.handle({
      principal,
      message: framed,
      ...(scope.length > 0 ? { scope } : {}),
      modelCandidates: usable.map((c) => ({ providerId: c.provider, model: c.model })),
      traceId: `ask-${context.place}`,
    });
    if (!turn.ok)
      return cannot('XO could not reach its model just now, so it could not answer.', 'Try again in a moment. Nothing was changed.');
    const r = turn.value;
    // A question asked inside a saved conversation is saved in it, so earlier chats, ratings and reopening work as they always did.
    await save?.(r);
    return answerOf(r);
  }

  async function analyse(req: ApiRequest, workspace: WorkspaceRecord, documentId: string): Promise<AskAnswer> {
    if (!(await hasPermission(req, workspace, 'author')))
      return cannot(
        'Reading a new document needs a role that can add sources.',
        'Ask someone who can add sources to read it, or ask for that role.',
      );
    const source = await new FsSourceStore(workspaceSourcesStore(workspace, dataConfig)).get(documentId);
    if (!source.ok) throw source.error;
    const fileName = source.value.originalFilename;
    const record = await compileSourceById(req, workspace, dataConfig, documentId);
    if (record.status !== 'succeeded')
      return {
        kind: 'analyse',
        documentId,
        fileName,
        status: 'failed',
        summary: `XO could not read “${fileName}”. Nothing was added.`,
        found: { documentKinds: [], stepCount: 0 },
        canUseAsSource: false,
      };
    const capabilities = await new FsCompilationStore(workspaceCompilationsStore(workspace, dataConfig)).getCapabilities(
      record.compilationId,
    );
    const stepCount = capabilities.ok ? capabilities.value.length : 0;
    const kinds = (record.sourceReport?.kindProposals ?? []).slice(0, 3).map((k) => ({
      kind: k.kind,
      label: k.label,
      evidence: k.evidence.slice(0, 3).map((e) => ({ matched: e.matched, where: e.where })),
    }));
    const cov = record.sourceReport?.coverage;
    const parts = [`XO read “${fileName}”.`];
    if (kinds[0] !== undefined) parts.push(`It looks like: ${kinds[0].label}. Check that before you rely on it.`);
    parts.push(
      stepCount === 0 ? 'It found no steps to carry out.' : `It found ${stepCount} ${stepCount === 1 ? 'step' : 'steps'} to carry out.`,
    );
    if (cov !== undefined && cov.extractedPages + cov.ocrPages < cov.totalPages)
      parts.push(`${cov.totalPages - cov.extractedPages - cov.ocrPages} of ${cov.totalPages} pages could not be read.`);
    return {
      kind: 'analyse',
      documentId,
      fileName,
      status: 'succeeded',
      compilationId: record.compilationId,
      summary: parts.join(' '),
      found: {
        documentKinds: kinds,
        stepCount,
        ...(cov !== undefined ? { pages: { total: cov.totalPages, read: cov.extractedPages + cov.ocrPages } } : {}),
      },
      canUseAsSource: true,
    };
  }

  async function prepareStart(
    req: ApiRequest,
    workspace: WorkspaceRecord,
    entities: readonly WorkflowEntity[],
    chosen: WorkflowEntity | undefined,
    goal: string,
  ): Promise<AskAnswer> {
    if (!(await hasPermission(req, workspace, 'author')))
      return cannot(
        'Starting work needs a role that can run workflows. Yours can look, not start.',
        'Ask someone who can run workflows to start it, or ask for that role.',
      );
    if (chosen !== undefined) {
      const f = await facts(workspace);
      const runs = await generatedRunPort(deps, workspace).runsOf(chosen);
      const cur = currentVersion(chosen);
      const cert = f.certificateStatus.get(cur.definition.definitionId);
      const certificateOk = cert === 'READY' || cert === 'READY_WITH_CONDITIONS';
      const lifecycle = deriveLifecycle({
        entity: chosen,
        runs,
        workspacePaused: f.workspacePaused,
        ...(cert !== undefined ? { currentCertificateStatus: cert } : {}),
      });
      const why = notReadyWhy(lifecycle, certificateOk);
      return {
        kind: 'start',
        summary:
          why === undefined
            ? `“${chosen.name}” is ready. Open it to see what it will do, then start it.`
            : `“${chosen.name}” cannot start yet.`,
        workflow: { workflowId: chosen.workflowId, name: chosen.name },
        ready: why === undefined,
        ...(why !== undefined ? { why } : {}),
      };
    }
    // No such workflow: it can be created from a goal, but only from sources XO has already read and only if there is no doubt which.
    if (goal.length === 0) return cannot('XO could not tell which workflow you mean.', 'Name the workflow, or open Work and choose one.');
    void entities;
    const compilations = await new FsCompilationStore(workspaceCompilationsStore(workspace, dataConfig)).list();
    const done = compilations.ok ? compilations.value.filter((c) => c.status === 'succeeded') : [];
    if (done.length === 0)
      return cannot('There is no workflow like that yet, and no source has been read.', 'Add a document in Sources first. Then ask again.');
    if (done.length > 1)
      return cannot(
        'There is no workflow like that yet, and more than one source could build it.',
        'Open Work and create it from the source you want.',
      );
    const only = done[0]!;
    return {
      kind: 'start',
      summary: 'There is no workflow like that yet. XO can create one from your source. Creating it does not start anything.',
      ready: false,
      why: 'It has to be created, checked and approved before it can start.',
      proposal: { goal, compilationId: only.compilationId },
    };
  }

  /** "Show the run that failed": the newest matching run across the workspace's workflows, found from the engine's own record. */
  async function findRun(workspace: WorkspaceRecord, entities: readonly WorkflowEntity[], failedOnly: boolean): Promise<AskAnswer> {
    const port = generatedRunPort(deps, workspace);
    const found: { run: WorkflowRunView; workflowId: string }[] = [];
    for (const e of entities.slice(0, MAX_RUN_SCAN)) {
      for (const r of await port.runsOf(e)) {
        if (failedOnly && !(r.state === 'failed' || r.batchOutcome === 'none_completed')) continue;
        found.push({ run: r, workflowId: e.workflowId });
      }
    }
    found.sort((a, b) => (a.run.startedAt < b.run.startedAt ? 1 : a.run.startedAt > b.run.startedAt ? -1 : 0));
    const top = found[0];
    if (top === undefined) return cannot(failedOnly ? 'No run has failed.' : 'There are no runs yet.', 'Open Activity to see every run.');
    return {
      kind: 'navigate',
      place: 'work',
      label: failedOnly ? 'The most recent run that did not complete' : 'The most recent run',
      workflowId: top.workflowId,
      runId: top.run.runId,
    };
  }

  /**
   * "What needs my attention today?": what waits for this person, as cards to decide right there, with what is at risk and what XO did
   * in the last day — the daily brief's reading, answered at once and with no model.
   */
  async function attention(workspace: WorkspaceRecord, identityId: string): Promise<AskAnswer> {
    const now = new Date();
    const pref = await readBriefPreference(workspace, dataConfig, identityId);
    const input = await briefInputFor(
      { dataConfig, env, workspaceStore, ...(audit !== undefined ? { audit } : {}) },
      workspace,
      identityId,
      new Date(now.getTime() - 86_400_000),
      now,
    );
    const b = composeBrief(input, pref.timeZone);
    const items = waitingCards(input);
    return {
      kind: 'waiting',
      items: items.slice(0, WAITING_SHOWN),
      more: Math.max(0, items.length - WAITING_SHOWN),
      atRisk: b.atRisk,
      did: b.xoDid,
    };
  }

  // -------------------------------------------------------------------------------------------------------------- route

  async function ask(req: ApiRequest): Promise<ApiResponse> {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, 'read', dataConfig);
    const parsed = await req.json<Record<string, unknown>>();
    if (!parsed.ok) throw parsed.error;
    const body = parsed.value ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) throw bad('body must be an object');
    const extra = Object.keys(body).filter(
      (k) => !['text', 'context', 'conversationId', 'attach', 'documents', 'view', 'meaning', 'before', 'timezone'].includes(k),
    );
    if (extra.length > 0) throw bad(`unknown field(s): ${extra.join(', ')}`);
    const text = typeof body['text'] === 'string' ? body['text'].trim() : '';
    if (body['text'] !== undefined && typeof body['text'] !== 'string') throw bad('"text" must be a string');
    if (text.length > MAX_TEXT_CHARS) throw bad(`"text" must be at most ${MAX_TEXT_CHARS} characters`);
    const context = readContext(body['context']);
    if (text.length === 0 && context.documentId === undefined && parseDocumentIds(body['documents'], PAPER_LIMITS.drop).length === 0)
      throw bad('"text" is required (or a document to look at)');

    // An optional saved conversation (the caller's own, or a 404) and installed XOs to focus on, checked as chat's turns check them.
    const conversations = new FsConversationStore(workspaceStateStore(workspace, dataConfig), workspace.workspaceId);
    let conversationId: string | undefined;
    let history: readonly { role: string; content: string; card?: Readonly<Record<string, unknown>> }[] = [];
    let firstMessage = false;
    if (body['conversationId'] !== undefined) {
      const id = body['conversationId'];
      if (typeof id !== 'string' || !CONVERSATION_ID_PATTERN.test(id)) throw bad('"conversationId" must be a conversation id (cnv_…)');
      const c = await conversations.get(id);
      if (c === undefined || c.ownerIdentityId !== callerIdentityId(req)) throw new NotFoundError(`conversation "${id}"`);
      conversationId = c.conversationId;
      history = c.messages;
      firstMessage = c.messages.length === 0 && c.title === 'New conversation';
    }
    let scope: string[] = [];
    if (body['attach'] !== undefined) {
      const attach = body['attach'];
      if (!Array.isArray(attach) || attach.length > 5 || !attach.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 200))
        throw bad('"attach" must be an array of at most 5 installed XO names');
      scope = [...new Set(attach as string[])];
      const installed = await new PackageInstaller(workspacePackagesStore(workspace, dataConfig)).listInstalled();
      for (const name of scope)
        if (!installed.some((i) => i.name === name)) throw bad(`"${name}" is not an installed XO in this workspace`);
    }
    // ADR 0087: uploaded documents attached to the question; the question is then answered from them
    // ADR 0144: a pile of papers may be larger than what a question can be answered from
    const documentIds = parseDocumentIds(body['documents'], PAPER_LIMITS.drop);
    // ADR 0139: a list dropped without a word is looked at; what to do with any other file has to be said
    const attached = await Promise.all(
      documentIds.map(async (d) => {
        const r = await new FsSourceStore(workspaceSourcesStore(workspace, dataConfig)).get(d);
        return r.ok ? r.value : undefined;
      }),
    );
    const withList = attached.some((r) => r !== undefined && LIST_FILES.has(r.extension));
    const pile =
      attached.length > 0 && attached.every((r) => r !== undefined && isPaper(r))
        ? attached.flatMap((r) => (r === undefined ? [] : [r]))
        : undefined;
    // ADR 0176, 0178: a letter or a contract somebody sent, or two versions of one: what counts in it, and what was changed
    const printing = {
      timezone: readTimezone(body['timezone']),
      last: lastPrint(history),
      model: () => modelFor({ workspace, dataConfig, env }, providerFor, conversationId),
      onModel: () => {
        readByModel = true;
        noteStep('deciding', 'Reading the small print');
      },
    };
    let readByModel = false;
    // ADR 0180: what people wrote in their own words, in the rows of a list or one below the other
    const voicing = {
      timezone: readTimezone(body['timezone']),
      last: lastVoices(history),
      model: () => modelFor({ workspace, dataConfig, env }, providerFor, conversationId),
      onModel: () => {
        readByModel = true;
        noteStep('deciding', 'Sorting what people said');
      },
    };
    const mayVoice =
      documentIds.length >= 1 &&
      documentIds.length <= 5 &&
      body['view'] === undefined &&
      body['meaning'] === undefined &&
      (await hasPermission(req, workspace, 'author'));
    const heard =
      mayVoice && (withList || wantsVoices(text))
        ? await voicesFromFiles({ workspace, dataConfig, env }, callerIdentityId(req), text, documentIds, voicing)
        : undefined;
    const mayPrint =
      heard === undefined &&
      documentIds.length >= 1 &&
      documentIds.length <= 2 &&
      !withList &&
      body['view'] === undefined &&
      body['meaning'] === undefined &&
      (await hasPermission(req, workspace, 'author'));
    const printed = mayPrint
      ? await printFromFiles({ workspace, dataConfig, env }, callerIdentityId(req), text, documentIds, printing, pile === undefined)
      : undefined;
    // ADR 0157: offers dropped with "which one should we take?" are options, and no table of what stands on them
    const offered =
      heard === undefined &&
      printed === undefined &&
      pile !== undefined &&
      pile.length >= 2 &&
      pile.length <= 12 &&
      body['view'] === undefined &&
      body['meaning'] === undefined &&
      (wantsChoice(text) || wantsCompare(text)) &&
      (await hasPermission(req, workspace, 'author'))
        ? await choiceFromPapers(
            { workspace, dataConfig, env },
            callerIdentityId(req),
            text,
            pile.map((r) => ({ sourceId: r.sourceId, name: r.originalFilename, digest: r.digestSha256 })),
            { timezone: readTimezone(body['timezone']) },
          )
        : undefined;
    const table =
      pile === undefined || heard !== undefined || printed !== undefined || offered !== undefined || body['view'] !== undefined
        ? undefined
        : asksForTable(text, pile.length);
    if (documentIds.length > MAX_DOCUMENTS && table === undefined && offered === undefined)
      throw bad(
        pile !== undefined
          ? `XO reads up to ${MAX_DOCUMENTS} papers to talk about what they say; for a table of what stands on them it takes ${PAPER_LIMITS.drop}`
          : `up to ${MAX_DOCUMENTS} files at a time; PDFs, scans and photos alone may be ${PAPER_LIMITS.drop}`,
      );
    const documents: ChatDocument[] =
      table !== undefined || offered !== undefined
        ? pile!.map((r) => ({
            name: r.originalFilename,
            fields: {},
            ref: { sourceId: r.sourceId, name: r.originalFilename, truncated: false },
          }))
        : await readDocuments(workspace, dataConfig, documentIds);
    // ADR 0164: the notes of a meeting as a file, dropped without a word or with "who does what?"
    // or one's own instructions, to be gone through from now on (ADR 0168)
    const noted =
      heard ??
      printed ??
      (documents.length === 1 &&
      !withList &&
      table === undefined &&
      offered === undefined &&
      body['view'] === undefined &&
      (await hasPermission(req, workspace, 'author'))
        ? await (async () => {
            const at = { timezone: readTimezone(body['timezone']) };
            const [w, who, inside] = [{ workspace, dataConfig, env }, callerIdentityId(req), documents[0]!.fields['text'] ?? ''];
            return (
              // a page an assistant made, whose list is to live on here (ADR 0172)
              (await trackFromFile(w, who, text, documentIds, at)) ??
              (await routineFromFile(w, who, text, inside, at)) ??
              (await meetingFromFile(w, who, text, inside, at)) ??
              (await voicesFromFiles(w, who, text, documentIds, voicing)) ??
              (await printFromFiles(w, who, text, documentIds, printing, false))
            );
          })()
        : undefined);
    // a file that is no notes and came without a word is read for what it is
    const readIt = documentIds.length === 1 && context.documentId === documentIds[0];
    if (documents.length > 0 && text.length === 0 && !withList && table === undefined && noted === undefined && !readIt)
      throw bad('"text" is required with "documents": what should XO do with them?');
    const save =
      conversationId === undefined
        ? undefined
        : Object.assign(
            async (result: TurnResult, placeholders?: number): Promise<void> => {
              const saved = await conversations.append(
                conversationId,
                [
                  { role: 'user', content: text, ...(documents.length > 0 ? { documents: documents.map((d) => d.ref) } : {}) },
                  {
                    role: 'assistant',
                    content: result.text,
                    result,
                    ...(placeholders !== undefined ? { protected: { placeholders } } : {}),
                  },
                ],
                new Date(),
                firstMessage ? titleFrom(text) : undefined,
              );
              if (saved === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this conversation is full; start a new one');
            },
            { conversationId },
          );

    // Ids from the screen are checked here. A document that is not this workspace's is a 404; a workflow that is not
    // (or no longer) is simply not "the one you are looking at".
    if (context.documentId !== undefined) {
      const found = await new FsSourceStore(workspaceSourcesStore(workspace, dataConfig)).get(context.documentId);
      if (!found.ok) throw new NotFoundError(`document "${context.documentId}"`);
    }
    const entities = (await entitiesOf(workspace).list()).filter((e) => !e.archived);
    const here =
      context.workflowId !== undefined && WORKFLOW_ID.test(context.workflowId)
        ? entities.find((e) => e.workflowId === context.workflowId)
        : undefined;

    let answer: AskAnswer;
    let usedModel = readByModel;
    const c = { workspace, dataConfig };
    // ADR 0130: an app's address may hold a key, so what is kept of the message is its host
    const app = documents.length === 0 && text.length <= MAX_TYPED ? connectorAddress(text) : undefined;
    // a long text was pasted: it is read for the plan or the options in it, or goes to the model, and is no short order
    const pasted = text.length > MAX_TYPED;
    const byWords = app !== undefined || pasted ? undefined : routeByWords(text);
    const timezone = readTimezone(body['timezone']);
    const cx = { ...c, env };
    const me = callerIdentityId(req);
    // ADR 0133: only somebody who may set work up is offered the ways to do it
    const mayAct = await hasPermission(req, workspace, 'author');
    const onJob = pasted || (withList && body['view'] === undefined) ? undefined : await followed();
    let papers: PaperTable | undefined;
    if (table !== undefined) {
      noteStep('reading', pile!.length === 1 ? 'Reading the paper' : `Reading ${pile!.length} papers`);
      papers = await startTable(cx, me, { text, asked: table, records: pile!, help: papersHelper(env) });
    } else if (
      !pasted &&
      documents.length === 0 &&
      text !== '' &&
      body['view'] === undefined &&
      onJob === undefined &&
      !(mayAct && lastTable(history) !== undefined && wantsChoice(text))
    ) {
      const last = lastTable(history);
      papers =
        (last === undefined ? undefined : await followTable(cx, me, last, text, { keep: mayAct, help: papersHelper(cx.env) })) ??
        (await tableNamed(cx, me, text));
    }
    const nothingElse =
      onJob === undefined &&
      papers === undefined &&
      app === undefined &&
      documents.length === 0 &&
      scope.length === 0 &&
      context.documentId === undefined &&
      text.length > 0;
    const plainAsk = nothingElse && !pasted;
    const free =
      !pasted &&
      onJob === undefined &&
      papers === undefined &&
      byWords === undefined &&
      app === undefined &&
      documents.length === 0 &&
      scope.length === 0 &&
      context.documentId === undefined &&
      text.length > 0;
    let picture: PictureAsked | undefined;
    // ADR 0152, 0153: steps that lead to a day, brought or asked for, and how far they are
    const roadOptions = {
      timezone,
      model: () => modelFor(cx, providerFor, conversationId),
      onModel: (doing: 'steps' | 'words') => {
        usedModel = true;
        noteStep('deciding', doing === 'steps' ? 'Thinking of the steps' : 'Reading the plan');
      },
    };
    // ADR 0156 to 0158: options to choose between, what is said of them, and why something was chosen. What is said right after a plan is about the plan.
    const mayChoose =
      body['view'] === undefined && body['meaning'] === undefined && mayAct && context.documentId === undefined && onJob === undefined;
    // ADR 0160 to 0162: a sum, said or pasted, a calculator of the team, or what is said of the sum that stands there. What is said right after a plan or a
    // choice is about that.
    const sumOptions = {
      timezone,
      last: lastSum(history),
      model: () => modelFor(cx, providerFor, conversationId),
      onModel: () => {
        usedModel = true;
        noteStep('deciding', 'Writing the sum down');
      },
    };
    // ADR 0164 to 0166: the notes of a meeting, and what is said or asked of them. What is said right after something else is about that; notes are notes anywhere.
    const besideOther = [lastRoad, lastChoice, lastSum, lastPlacing, lastTable, lastVoices].some((f) => f(history) !== undefined);
    const meetingOptions = {
      timezone,
      last: lastMeeting(history),
      beside: besideOther,
      model: () => modelFor(cx, providerFor, conversationId),
      onModel: () => {
        usedModel = true;
        noteStep('deciding', 'Reading the notes');
      },
    };
    // ADR 0168 to 0170: the way something is done, and what is said or asked of it
    const routineOptions = {
      timezone,
      last: lastRoutine(history),
      beside: besideOther || lastMeeting(history) !== undefined,
      model: () => modelFor(cx, providerFor, conversationId),
      onModel: () => {
        usedModel = true;
        noteStep('deciding', 'Thinking of the steps');
      },
    };
    // ADR 0172 to 0174: what is kept track of, and what is said or asked of it. A line is taken in any conversation where the thing itself is named.
    const printOptions = {
      ...printing,
      beside: besideOther || lastMeeting(history) !== undefined || lastRoutine(history) !== undefined || lastTrack(history) !== undefined,
      onModel: () => {
        usedModel = true;
        noteStep('deciding', 'Reading the small print');
      },
    };
    const voicesOptions = {
      ...voicing,
      beside: [lastRoad, lastChoice, lastSum, lastPlacing, lastTable, lastMeeting, lastRoutine, lastTrack, lastPrint].some(
        (f) => f(history) !== undefined,
      ),
      onModel: () => {
        usedModel = true;
        noteStep('deciding', 'Sorting what people said');
      },
    };
    const trackOptions = {
      timezone,
      last: lastTrack(history),
      beside: routineOptions.last !== undefined || routineOptions.beside,
      model: () => modelFor(cx, providerFor, conversationId),
      onModel: () => {
        usedModel = true;
        noteStep('deciding', 'Reading what was said');
      },
    };
    const meeting =
      noted ??
      (offered === undefined && mayChoose && nothingElse
        ? ((await askForVoices(cx, me, text, voicesOptions, 'first')) ??
          (await askForPrint(cx, me, text, printOptions, 'first')) ??
          (await askForTrack(cx, me, text, trackOptions)) ??
          (await askForRoutine(cx, me, text, { ...routineOptions, beside: routineOptions.beside || trackOptions.last !== undefined })) ??
          (await askForMeeting(cx, me, text, {
            ...meetingOptions,
            beside: besideOther || routineOptions.last !== undefined || trackOptions.last !== undefined,
          })) ??
          (await askForVoices(cx, me, text, voicesOptions, 'next')) ??
          (await askForPrint(cx, me, text, printOptions, 'next')) ??
          (await askOfTracks(cx, me, text, trackOptions)))
        : offered === undefined && mayChoose && withList && documentIds.length === 1
          ? await trackFromFile(cx, me, text, documentIds, trackOptions)
          : undefined);
    const sum =
      meeting === undefined &&
      lastMeeting(history) === undefined &&
      offered === undefined &&
      mayChoose &&
      nothingElse &&
      lastRoad(history) === undefined &&
      lastChoice(history) === undefined
        ? await askForSum(cx, me, text, sumOptions)
        : undefined;
    const choice =
      offered ??
      (!mayChoose || meeting !== undefined || sum !== undefined || (lastRoad(history) !== undefined && !wantsChoice(text))
        ? undefined
        : nothingElse
          ? await askForChoice(cx, me, text, {
              timezone,
              last: lastChoice(history),
              table: lastTable(history),
              model: () => modelFor(cx, providerFor, conversationId),
              onModel: (doing) => {
                usedModel = true;
                noteStep('deciding', doing === 'options' ? 'Reading the options' : 'Working out what is asked');
              },
            })
          : withList
            ? await choiceFromFile(cx, me, text, documentIds, { timezone })
            : undefined);
    const road =
      choice !== undefined ||
      meeting !== undefined ||
      sum !== undefined ||
      body['view'] !== undefined ||
      body['meaning'] !== undefined ||
      !mayAct ||
      context.documentId !== undefined ||
      onJob !== undefined
        ? undefined
        : nothingElse
          ? await askForRoad(cx, me, text, { ...roadOptions, last: lastRoad(history) })
          : withList
            ? await roadFromFile(cx, me, text, documentIds, roadOptions)
            : undefined;
    // ADR 0164: "the grinder is ordered", said in another conversation, is news of the meeting that has it
    const news =
      road === undefined &&
      choice === undefined &&
      sum === undefined &&
      meeting === undefined &&
      mayChoose &&
      nothingElse &&
      !besideOther &&
      routineOptions.last === undefined &&
      trackOptions.last === undefined
        ? await meetingNews(cx, me, text, meetingOptions)
        : undefined;
    const met = meeting ?? news;
    // ADR 0148: who goes where and when, and what is said about such a plan, comes before anything it could be taken for
    const placing =
      met === undefined &&
      choice === undefined &&
      sum === undefined &&
      !(asksForSum(text) && /[£$€₹]/.test(text)) &&
      road === undefined &&
      plainAsk &&
      body['view'] === undefined &&
      body['meaning'] === undefined &&
      mayAct
        ? await askForPlacing(cx, me, text, {
            timezone,
            last: lastPlacing(history),
            model: () => modelFor(cx, providerFor, conversationId),
            onModel: () => {
              usedModel = true;
              noteStep('deciding', 'Working out the plan');
            },
          })
        : undefined;
    // ADR 0146: something is wanted from people: who lacks it is asked, on a page of their own
    const gather =
      met === undefined &&
      choice === undefined &&
      sum === undefined &&
      road === undefined &&
      placing === undefined &&
      plainAsk &&
      body['view'] === undefined &&
      body['meaning'] === undefined &&
      mayAct
        ? await askForGather(cx, me, text, { timezone, links: true })
        : undefined;
    // ADR 0142: several steps said in one go are one job, before any one of them is something by itself
    const whole =
      met === undefined &&
      choice === undefined &&
      sum === undefined &&
      road === undefined &&
      placing === undefined &&
      gather === undefined &&
      plainAsk &&
      body['view'] === undefined &&
      body['meaning'] === undefined &&
      mayAct
        ? await askForWhole(cx, me, text, {
            timezone,
            model: () => modelFor(cx, providerFor, conversationId),
            onModel: () => {
              usedModel = true;
              noteStep('deciding', 'Working out the steps');
            },
          })
        : undefined;
    // ADR 0137: something to be written is a page, before it is a figure or work on a list
    const page =
      met === undefined &&
      choice === undefined &&
      sum === undefined &&
      road === undefined &&
      placing === undefined &&
      gather === undefined &&
      whole === undefined &&
      plainAsk &&
      body['view'] === undefined &&
      !asksForMenu(text) &&
      (byWords === undefined || (byWords.kind === 'compose' && !plannedInFull(text)))
        ? wantsPage(text, timezone)
        : undefined;
    let draft: Draft | undefined;
    if (page !== undefined) {
      noteStep('reading', 'Looking for what your records say');
      draft = await writeDraft(cx, me, await toWrite(cx, me, text, conversationId));
    }
    const other =
      met === undefined &&
      choice === undefined &&
      sum === undefined &&
      road === undefined &&
      placing === undefined &&
      gather === undefined &&
      whole === undefined &&
      free &&
      body['view'] === undefined &&
      !asksForMenu(text) &&
      !asksWhatGoes(text) &&
      asksWhatWasDone(text) === undefined;
    const tell = other ? tellIn(text, timezone) : undefined;
    // work to be done, an aim or something to look out for comes before a picture of the same rows
    const wants =
      met === undefined &&
      choice === undefined &&
      sum === undefined &&
      road === undefined &&
      gather === undefined &&
      whole === undefined &&
      plainAsk &&
      body['view'] === undefined &&
      mayAct &&
      (byWords === undefined ? other && wantsWork(text) : byWords.kind === 'compose' && !plannedInFull(text));
    const first = body['before'] ?? lastView(history);
    // "every Monday, a summary of last week": the page as it is today, and one tap keeps it coming
    let again: { readonly ask: string; readonly schedule: Schedule; readonly words: string } | undefined;
    if (tell?.kind === 'regular' && draft === undefined) {
      const ask = readAsk(tell.ask) !== undefined ? tell.ask : `write ${tell.ask}`;
      const r = readAsk(ask);
      if (r !== undefined && r.what !== 'message' && r.what !== 'paper' && r.loose !== true) {
        draft = await writeDraft(cx, me, { asked: ask });
        if (draft !== undefined) again = { ask, schedule: tell.schedule, words: scheduleWords(tell.schedule) };
      }
    }
    if (other && draft === undefined) picture = await askForPicture(c, tell?.ask ?? question(text), first, body['meaning']);
    const told = tell !== undefined && picture?.asked.drawn !== undefined;
    let byPaper: AskAnswer | undefined;
    let ways = wants && !told && draft === undefined ? await askForWays(cx, me, text, { timezone }) : undefined;
    /** "Now take out Leeds", said after a piece of work on a file, is about what it gave. */
    async function followed(): Promise<ListJob | undefined> {
      const id = documents.length === 0 && text !== '' && body['view'] === undefined ? lastJob(history) : undefined;
      return id === undefined ? undefined : goOn(cx, me, id, text);
    }
    let job = onJob;
    let needsTwo = false;
    if (
      withList &&
      met === undefined &&
      road === undefined &&
      choice === undefined &&
      body['view'] === undefined &&
      context.documentId === undefined
    ) {
      noteStep('reading', 'Reading the rows');
      if (text !== '' && FIGURE.test(question(text))) {
        const only = new Set(attached.flatMap((r) => (r === undefined ? [] : [seriesOf(r)])));
        picture = await askForPicture(c, question(text), undefined, body['meaning'], new Date(), only);
      }
      if (picture?.asked.drawn === undefined) {
        const r = await workOnFiles(cx, me, text, documentIds, conversationId);
        [job, needsTwo] = [r.job, r.needs === 'second'];
        if (job?.byModel === true) usedModel = true;
      }
    }
    if (met !== undefined) {
      answer = met;
    } else if (sum !== undefined) {
      answer = sum;
    } else if (choice !== undefined) {
      answer = choice;
    } else if (papers !== undefined) {
      answer = { kind: 'papers', tableId: papers.tableId, name: papers.name, table: await showTable(cx, papers) };
    } else if (road !== undefined) {
      answer = road;
    } else if (placing !== undefined) {
      answer = placing;
    } else if (gather !== undefined) {
      answer = gather;
    } else if (whole !== undefined) {
      answer = whole.answer;
    } else if (job !== undefined) {
      answer = { kind: 'job', jobId: job.jobId, title: job.title, job: await showJob(cx, job) };
    } else if (withList && text === '' && documents.length > 0) {
      answer = cannot('XO found no list in that file.', 'Say what to do with it, or drop a file that has rows and headings.');
    } else if (needsTwo) {
      answer = cannot('That takes two files, and there is one.', 'Drop the other one in with it, and ask again.');
    } else if (body['view'] !== undefined) {
      // a picture that was pointed at: one of the choices, or one on Home
      const tables = await tablesHere(c);
      const r = readView(body['view'], tables);
      const today = todayOf(new Date());
      answer = { kind: 'show', view: r.view, picture: draw(r.view, r.table, today), next: nextViews(r.view, r.table, today) };
    } else if (draft !== undefined) {
      usedModel = draft.byModel === true;
      answer = {
        kind: 'draft',
        draftId: draft.draftId,
        title: draft.title,
        draft: await showDraft(cx, draft, me),
        ...(again !== undefined ? { tell: again } : {}),
      };
    } else if (app !== undefined) {
      answer = { kind: 'plug', host: app.host };
    } else if (free && asksForMenu(text)) {
      answer = { kind: 'menu' };
    } else if (free && asksWhatGoes(text)) {
      answer = { kind: 'going' };
    } else if (free && asksWhatWasDone(text) !== undefined) {
      answer = { kind: 'did', done: await workDone(cx, asksWhatWasDone(text)!) };
    } else if (ways !== undefined) {
      answer = { kind: 'ways', ...ways };
    } else if (picture?.asked.drawn !== undefined) {
      const shown = showAnswer(picture, tell?.ask ?? text, picture.asked.drawn);
      if (tell !== undefined && shown.kind === 'show') {
        const { ask: _ask, ...when } = tell;
        answer = { ...shown, tell: when.kind === 'regular' ? { ...when, words: scheduleWords(when.schedule) } : when };
      } else answer = shown;
    } else if (mayChoose && nothingElse && (byPaper = await askForPrint(cx, me, text, printOptions, 'last')) !== undefined) {
      // ADR 0177: no list knows; a letter or a contract that is kept may say
      answer = byPaper;
    } else if (mayChoose && nothingElse && (byPaper = await askForVoices(cx, me, text, voicesOptions, 'last')) !== undefined) {
      answer = byPaper;
    } else if (
      plainAsk &&
      mayAct &&
      !asksWhy(text) &&
      byWords === undefined &&
      body['view'] === undefined &&
      (ways = await askForWays(cx, me, text, { timezone })) !== undefined
    ) {
      // the rows were asked for in words a picture is not read from
      answer = { kind: 'ways', ...ways };
    } else if (picture?.asked.unsure?.sure === true && !wants) {
      answer = meanAnswer(text, picture.asked.unsure);
    } else if (byWords?.kind === 'navigate') {
      answer = { kind: 'navigate', place: byWords.place, label: PLACE_LABEL[byWords.place] };
    } else if (byWords?.kind === 'run') {
      answer = await findRun(workspace, entities, byWords.failedOnly);
    } else if (byWords?.kind === 'compose') {
      answer = { kind: 'compose', goal: byWords.goal };
    } else if (byWords?.kind === 'attention' && documents.length === 0) {
      answer = await attention(workspace, callerIdentityId(req));
    } else if (text.length === 0 && context.documentId !== undefined) {
      answer = await analyse(req, workspace, context.documentId);
    } else if (documents.length > 0) {
      // a question about the files the person attached is a conversation about them: read and answered, nothing started or run
      usedModel = true;
      noteStep('reading', 'Looking through the workspace’s knowledge');
      answer = await answerGrounded(req, workspace, text, here, scope, history, documents, save);
    } else {
      // Everything else needs the model to choose a kind. No model chosen, or none usable, is said in words, not thrown.
      let reachable: ReturnType<typeof reachableModels> | undefined;
      let unusableWhy = '';
      try {
        const settings = await new FsSettingsStore(workspaceStateStore(workspace, dataConfig), workspace.workspaceId).get();
        reachable = reachableModels(settings, providerFor);
      } catch (e) {
        unusableWhy = e instanceof XoError ? e.message : 'No model is available.';
      }
      // ADR 0168: what comes round and has to be done by somebody, said in a sentence
      const maybe =
        plainAsk && mayChoose && !asksWhy(text)
          ? ((await looseTrack(cx, me, text, trackOptions)) ?? (await looseRoutine(cx, me, text, routineOptions)))
          : undefined;
      const loose =
        maybe === undefined && reachable === undefined && plainAsk && mayAct && !asksWhy(text) && !toPlan(text)
          ? await askForWays(cx, me, text, { timezone, loose: true })
          : undefined;
      // ADR 0161: a sum whose words XO cannot place: its numbers to be put where they belong
      const sorted =
        maybe === undefined && reachable === undefined && plainAsk && mayAct && !asksWhy(text)
          ? await sortForSum(cx, me, text, sumOptions)
          : undefined;
      // a page of a kind XO has no form for: a model writes it, from what the documents say
      if (maybe === undefined && reachable !== undefined && plainAsk && wantsWords(text)) {
        noteStep('deciding', 'Writing it');
        draft = await writeDraft(cx, me, { ...(await toWrite(cx, me, text, conversationId)), loose: true });
      }
      if (maybe !== undefined) {
        answer = maybe;
      } else if (draft !== undefined) {
        usedModel = draft.byModel === true;
        answer = { kind: 'draft', draftId: draft.draftId, title: draft.title, draft: await showDraft(cx, draft, me) };
      } else if (sorted !== undefined) {
        answer = sorted;
      } else if (loose !== undefined && (wants || picture?.asked.unsure === undefined)) {
        // no model to ask: what the words alone give, with what was not understood said on the card
        answer = { kind: 'ways', ...loose };
      } else if (reachable === undefined && plainAsk && mayAct && toPlan(text)) {
        answer = { kind: 'compose', goal: text.slice(0, 500) };
      } else if (reachable === undefined && picture?.asked.unsure !== undefined) {
        answer = meanAnswer(text, picture.asked.unsure);
      } else if (reachable === undefined) {
        answer = cannot(
          'XO needs an AI model to answer that one.',
          `Without one it still draws your numbers, opens places and sets up work. ${/no model is selected/i.test(unusableWhy) || unusableWhy === '' ? 'Choose one in Settings, under Models and runtime.' : unusableWhy.slice(0, 200)}`,
        );
      } else {
        usedModel = true;
        // the knowledge layer (grounded answers with citations) sends plain requests: used where the residency allows them
        const plain = reachable.filter((r) => r.rawAllowed).map((r) => r.choice);
        const picked = await interpretGoverned(
          { workspace, dataConfig, env, providerFor, ...(conversationId !== undefined ? { conversationId } : {}) },
          {
            text,
            context,
            documentAttached: context.documentId !== undefined,
            workflows: entities.map((e) => ({ workflowId: e.workflowId, name: e.name })),
          },
        );
        // a request XO could not interpret is still a question: it is answered from the workspace's knowledge
        noteStep('deciding', 'Working out what is asked');
        if (!picked.ok) {
          noteStep('reading', 'Looking through the workspace’s knowledge');
          answer = await answerGrounded(req, workspace, text, here, scope, history, [], save);
        } else if (picked.value.kind === 'show') {
          noteStep('reading', 'Looking at your rows');
          answer =
            (await shownByModel(workspace, text, picture, conversationId)) ??
            (await answerGrounded(req, workspace, text, here, scope, history, [], save));
        } else if (
          mayAct &&
          (picked.value.kind === 'compose' ||
            picked.value.kind === 'cannot' ||
            (picked.value.kind === 'start' && picked.value.workflowId === '')) &&
          !plannedInFull(text) &&
          (ways = await waysByModel(cx, me, text, timezone, conversationId)) !== undefined
        ) {
          answer = { kind: 'ways', ...ways };
        } else {
          noteStep('reading', 'Looking through the workspace’s knowledge');
          answer = await build(req, workspace, picked.value, text, context, here, entities, plain, scope, save, history);
        }
      }
    }

    // ADR 0095: an answer that is a card is saved in the conversation like a reply (the question, then the card), so reopening or
    // reloading shows it in its place; a conversation whose first question was answered with a card is named after that question
    const said =
      app?.without ??
      (text !== ''
        ? text
        : documents
            .map((d) => d.ref.name)
            .join(', ')
            .slice(0, 300));
    if (conversationId !== undefined && answer.kind !== 'answer' && said !== '') {
      const saved = await conversations.append(
        conversationId,
        [
          {
            role: 'user',
            content: said,
            // of a list the whole of it was read, whoever is named in it
            ...(documents.length > 0
              ? {
                  documents: documents.map((d) =>
                    answer.kind === 'job' ? { sourceId: d.ref.sourceId, name: d.ref.name, truncated: false } : d.ref,
                  ),
                }
              : {}),
          },
          { role: 'assistant', content: cardWords(answer), card: keptCard(answer) },
        ],
        new Date(),
        // papers dropped without a word: the conversation is called what they are
        firstMessage
          ? titleFrom(
              (answer.kind === 'road' ||
                answer.kind === 'choice' ||
                (answer.kind === 'meeting' && answer.name !== 'Meeting') ||
                (answer.kind === 'routine' && answer.name !== 'Checklist') ||
                answer.kind === 'print' ||
                answer.kind === 'voices' ||
                (answer.kind === 'track' && answer.name !== 'List')) &&
                (text === '' || text.length > 120)
                ? answer.name
                : text !== '' || answer.kind !== 'papers'
                  ? said
                  : answer.name !== 'Papers'
                    ? answer.name
                    : `${documents.length} papers`,
            )
          : undefined,
      );
      if (saved === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this conversation is full; start a new one');
    }

    await recordAudit(req, workspace, dataConfig, {
      event: 'ask.answered',
      result: 'succeeded',
      // Kinds, places and counts only: the text typed and the reply are never written to the audit log.
      detail: {
        kind: answer.kind,
        place: context.place,
        modelUsed: usedModel,
        inputChars: text.length,
        ...(answer.kind === 'answer' ? { grounded: answer.grounded, citations: answer.citations.length } : {}),
        ...(answer.kind === 'start' ? { ready: answer.ready } : {}),
      },
    });
    noteStep('checking', 'Checking the answer against its sources');
    // A3: what the answer was made from
    const provenance = provenanceOf(answer as Parameters<typeof provenanceOf>[0], currentNoted(), {
      xos: (await installedPackages({ workspace, dataConfig }).catch(() => [])).map((p) => `${p.name}@${p.version}`),
      organisationRules: (await listPolicies(workspace, dataConfig).catch(() => [])).length,
    });
    return json(200, { answer, provenance });
  }

  /** What a page is written with: the words, a model where one is chosen, and for an agenda what is open. */
  async function toWrite(c: WantWhere, me: string, text: string, conversationId: string | undefined) {
    const model = await modelFor(c, providerFor, conversationId);
    let open: string[] | undefined;
    if (readAsk(text)?.called === 'agenda') {
      const a = await attention(c.workspace, me);
      if (a.kind === 'waiting') open = [...a.atRisk, ...a.items.map((i) => i.title)].slice(0, 8);
    }
    return { asked: text, ...(model !== undefined ? { model } : {}), ...(open !== undefined ? { open } : {}) };
  }

  /**
   * ADR 0139: what is asked of a file, as steps on its rows. The words alone settle most of it; where they leave something out, the model
   * may name steps, each held against the columns; and where nothing is understood, the file is looked at and that is said.
   */
  async function workOnFiles(c: WantWhere, me: string, text: string, ids: readonly string[], conversationId: string | undefined) {
    const r = await askJob(c, me, { text, documents: ids });
    if (r.lists.length === 0 || text === '' || r.needs !== undefined || (r.job !== undefined && r.job.job.unread.length === 0)) return r;
    const m = await modelFor(c, providerFor, conversationId);
    if (m !== undefined && r.job === undefined && ABOUT.test(text)) return r;
    if (m !== undefined) {
      noteStep('deciding', 'Working out the steps');
      const s = await stepsByModel(
        m,
        text,
        r.lists.map((x) => x.list),
      );
      // what the words gave stands where the model understood no more of it
      if (s !== undefined && (r.job === undefined || s.left.length < r.job.job.unread.length || s.left.length === 0))
        return {
          ...r,
          job: await makeJob(c, me, {
            asked: text,
            files: r.lists.map((x) => x.file),
            job: { ...s.job, unread: s.left },
            answers: {},
            off: [],
            byModel: true,
          }),
        };
      return r;
    }
    if (r.job !== undefined) return r;
    return {
      ...r,
      job: await makeJob(c, me, {
        asked: text,
        files: r.lists.map((x) => x.file),
        job: { is: 'look', on: 0, tidy: [{}], steps: [], unread: [text.slice(0, 200)] },
        answers: {},
        off: [],
      }),
    };
  }

  /** ADR 0131: a figure is asked for in words XO does not read by itself; the model says which columns, and XO works it out. */
  async function shownByModel(
    workspace: WorkspaceRecord,
    text: string,
    p: PictureAsked | undefined,
    conversationId: string | undefined,
  ): Promise<AskAnswer | undefined> {
    if (p === undefined || p.tables.length === 0) return undefined;
    const today = new Date(p.today * 86_400_000).toISOString().slice(0, 10);
    const view = await viewByModel(
      { workspace, dataConfig, env, providerFor, ...(conversationId !== undefined ? { conversationId } : {}) },
      text,
      p.tables,
      today,
    );
    if (view === undefined) return p.asked.unsure !== undefined ? meanAnswer(text, p.asked.unsure) : undefined;
    return showAnswer(
      p,
      text,
      {
        view,
        picture: draw(
          view,
          p.tables.find((t) => t.id === view.table)!,
          p.today,
        ),
      },
      true,
    );
  }

  /** ADR 0133: what is wanted, read by the model where the words alone leave something out; every part is held against the list. */
  async function waysByModel(c: WantWhere, me: string, text: string, timezone: string, conversationId: string | undefined) {
    const byWords = await askForWays(c, me, text, { timezone });
    if (byWords !== undefined && byWords.unused.length === 0 && byWords.lost !== true) return byWords;
    noteStep('deciding', 'Looking for the ways to it');
    const ws = await worldOf(c, me);
    const m = await wantByModel(
      { workspace: c.workspace, dataConfig, env, providerFor, ...(conversationId !== undefined ? { conversationId } : {}) },
      text,
      ws,
      timezone,
    );
    if (m === undefined) return byWords;
    const shown = await showWant(c, ws, m.want, me, { asked: text, byModel: true });
    return { ...shown, unused: m.dropped };
  }

  /** The model chose; the server decides. Each branch re-checks what the choice names. */
  async function build(
    req: ApiRequest,
    workspace: WorkspaceRecord,
    choice: Interpretation,
    text: string,
    context: AskContext,
    here: WorkflowEntity | undefined,
    entities: readonly WorkflowEntity[],
    usable: readonly { provider: string; model: string }[],
    scope: readonly string[],
    save: Save | undefined,
    history: readonly { role: string; content: string }[],
  ): Promise<AskAnswer> {
    switch (choice.kind) {
      case 'show':
      case 'answer':
        // with only a typed-only hosted model (masked_hosted), the question is answered through the governed call
        if (usable.length === 0) return answerGrounded(req, workspace, text, here, scope, history, [], save);
        return answerFromKnowledge(req, workspace, text, context, here, usable, scope, save);
      case 'clarify':
        return choice.choices.length >= 2
          ? { kind: 'clarify', question: choice.reason || 'Which do you mean?', choices: choice.choices }
          : cannot('XO is not sure what you mean.', 'Say a little more: which workflow, or what you want done.');
      case 'analyse':
        return context.documentId === undefined
          ? cannot('There is no document to look at.', 'Drop a document into the Ask box, then ask again.')
          : analyse(req, workspace, context.documentId);
      case 'start': {
        const named = entities.find((e) => e.workflowId === choice.workflowId);
        // An id the model named that is not a workflow here is a confusion, not a request to create one.
        if (choice.workflowId.length > 0 && named === undefined)
          return cannot('XO could not find that workflow.', 'Open Work to find it, or name it again.');
        return prepareStart(req, workspace, entities, named ?? (choice.goal.length === 0 ? here : undefined), choice.goal || text);
      }
      case 'compose':
        return { kind: 'compose', goal: (choice.goal || text).slice(0, 500) };
      case 'navigate': {
        const target = entities.find((e) => e.workflowId === choice.workflowId);
        if (target !== undefined) return { kind: 'navigate', place: 'work', label: target.name, workflowId: target.workflowId };
        if ((ASK_PLACES as readonly string[]).includes(choice.place)) {
          const p = choice.place as AskPlace;
          return { kind: 'navigate', place: p, label: PLACE_LABEL[p] };
        }
        return cannot('XO could not tell where you want to go.', `Name a place: ${ASK_PLACES.map((p) => PLACE_LABEL[p]).join(', ')}.`);
      }
      case 'cannot':
        return cannot(
          choice.reason.length > 0 ? choice.reason : 'XO cannot do that from here.',
          'Use the screen for it, or ask someone with the right role.',
        );
    }
  }

  /**
   * ADR 0087 — a question answered through the governed call, as a chat turn: the conversation so far, the names of the workspace's
   * workflows and documents, and any documents attached. Saved in the conversation like any answer; never grounded in citations.
   */
  /**
   * ADR 0087 — a question answered from the workspace's knowledge, with citations, through the governed call: evidence is found
   * here, sent tokenised, and the model's markers are checked against it. Used when the only model is a contracted hosted one,
   * when files are attached, and when the request could not be interpreted.
   */
  async function answerGrounded(
    req: ApiRequest,
    workspace: WorkspaceRecord,
    text: string,
    here: WorkflowEntity | undefined,
    scope: readonly string[],
    history: readonly { role: string; content: string }[],
    documents: readonly ChatDocument[],
    save: Save | undefined,
  ): Promise<AskAnswer> {
    const role = await requirePermission(req, workspace, 'read', dataConfig);
    const principal: Principal = {
      identityId: callerIdentityId(req),
      workspaceId: workspace.workspaceId,
      role,
      ...(req.principal !== undefined ? { authenticated: req.principal } : {}),
    };
    let g: Awaited<ReturnType<typeof groundedTurn>>;
    try {
      g = await groundedTurn(
        { workspace, dataConfig, env, providerFor, ...(save?.conversationId !== undefined ? { conversationId: save.conversationId } : {}) },
        {
          knowledge: options.knowledge?.(workspace) ?? defaultKnowledgePort(workspace, dataConfig, options.connect),
          principal,
          question: here !== undefined ? `About the workflow named "${here.name}": ${text}` : text,
          history,
          scope,
          documents,
        },
      );
    } catch (e) {
      const denial = getInferenceDenial(e);
      if (denial !== undefined && denial.reason.startsWith('leak_guard'))
        return cannot(
          'XO did not send that to the model.',
          `${denial.message}. Leave the protected values out, or choose a model on this server.`,
        );
      return cannot('XO could not get an answer from its model.', `${modelProblem(e)}. Nothing was changed.`);
    }
    await save?.(g.result, g.reply.typed ? g.reply.placeholders : undefined);
    return answerOf(g.result);
  }

  router.post(
    '/workspaces/:workspaceId/ask',
    guarded(async (req) => (await withProvenance(() => ask(req))).result),
  );

  // A1: the same answer as a stream of server-sent events: each step as it happens, then the answer (or the error)
  router.post(
    '/workspaces/:workspaceId/ask/stream',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig);
      const out = new PassThrough();
      const send = (event: string, data: unknown) => {
        if (!out.writableEnded) out.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      send('step', { kind: 'understanding', text: 'Reading the question', at: new Date().toISOString() });
      void withProgress(
        (st) => send('step', st),
        async () => {
          try {
            const r = await withProvenance(() => ask(req));
            const res = r.result;
            // S18: the answer is scrubbed of quoted source sentences as any JSON answer is
            if (res.status === 200) send('answer', scrubResponseBody(res.body));
            else send('error', { status: res.status, body: scrubResponseBody(res.body) });
          } catch (e) {
            const status = e instanceof XoError ? 400 : 500;
            send('error', {
              status,
              error: {
                code: e instanceof XoError ? e.code : 'INTERNAL',
                message: e instanceof XoError ? e.message : 'XO could not answer',
              },
            });
          } finally {
            out.end();
          }
        },
      );
      return {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
        body: new StreamBody(out),
      };
    }),
  );
}
