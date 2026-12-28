/** ADR 0153 — whether somebody brings a plan, or asks for one: something that is to be ready by a day, with steps on the way there. */
import { kindIn } from '@xo/placing';
import { DAY, stretchIn } from './days.js';
import { goalOf, nameOf, readRoad, type ReadOptions, type RoadRead } from './read.js';

/** What is called a plan and is no road to a day. */
const NOT_THIS =
  /\b(?:business|meal|menu|diet|seating|table|floor|lesson|payment|pension|pricing|price|insurance|phone|mobile|health|dental|savings|retirement|subscription|membership|care|treatment|training\s+session|workout|site|street|rota|roster|shifts?|staffing|tax|data|rate|cable|billing|service)\s+plans?\b|\b(?:rota|roster|seating|bus|train|class|payment|repayment|shift|staff|tv|price)\s+(?:schedule|timetable)\b|\bplan\s+[ABC]\b|\b(?:upgrade|cancel|change|downgrade)\s+(?:my|our|the)\s+plan\b/i;
/** Something else is wanted of the text that is brought along. */
const OTHER =
  /\b(?:translate|summari[sz]e|proofread|shorten|rewrite|rephrase|reply|answer\s+(?:this|the)|write\s+(?:an?\s+|the\s+)?(?:e-?mail|letter|post|message|reply|article|report|text)|draft\s+(?:an?\s+|the\s+)?(?:e-?mail|letter|post|message|reply)|turn\s+(?:it|this)\s+into\s+(?:a\s+)?(?:letter|e-?mail|poem|post)|spell|grammar|rota|roster|who\s+owes|remind\s+everyone\s+who)\b/i;
const PLAN =
  '(?:(?:project|action|event|launch|work|master|detailed|simple|full|rough|step-by-step|week-by-week|\\d+-(?:week|day|month))\\s+)*(?:plan|time\\s?line|road\\s?map|countdown|critical\\s+path|gantt(?:\\s+chart)?|(?:project\\s+|event\\s+|launch\\s+)schedule|run-?up|milestones?)';
const MAKES =
  "(?:make|create|build|draw\\s+up|write|set\\s+up|prepare|work\\s+out|put\\s+together|give\\s+me|give\\s+us|need|want|(?:would|'d)\\s+like|help\\s+(?:me|us)(?:\\s+with)?|come\\s+up\\s+with|do|draft|start|keep|show\\s+me|lay\\s+out|map\\s+out|get\\s+me)";
const COMING =
  '(?:open(?:s|ing)?|launch(?:es|ing)?|mov(?:e|es|ing)|start(?:s|ing)?|run(?:s|ning)?|hold(?:ing)?|host(?:s|ing)?|go(?:es|ing)?\\s+live|publish(?:es|ing)?|releas(?:e|es|ing)|celebrat(?:e|es|ing)|reopen(?:s|ing)?|relocat(?:e|es|ing)|renovat(?:e|es|ing)|exhibit(?:s|ing)?|get(?:ting)?\\s+married|switch(?:es|ing)?|roll(?:s|ing)?\\s+out|takes?\\s+place|is|are|have|has)';
const WHAT =
  /\bwhat\s+(?:(?:has|have|needs?|is\s+there|is\s+left|do\s+(?:we|i)\s+(?:need|have)|should\s+(?:we|i)|must|all\s+(?:has|needs))\b[^.?!]{0,30}?\b)(?:happen|be\s+done|do|done|get\s+done|be\s+ready|to\s+do)\b|\b(?:plan|work(?:ing)?|count(?:ing)?|schedule)\s+back(?:wards?)?\s+from\b|\bhow\s+do\s+(?:we|i)\s+get\s+(?:there|ready|it\s+(?:done|ready))\b|\bwho\s+does\s+what\s+(?:by\s+when|until)\b|\bby\s+when\b/i;

export interface RoadAsked {
  readonly how: 'brought' | 'said';
  readonly read: RoadRead;
}
/** Boxes to tick. */
const boxes = (lines: readonly string[]): boolean => lines.filter((l) => /^\s*(?:[-*+•]\s+)?(?:\[[ xX]?\]|☐|☑|✅|⬜)/.test(l)).length >= 3;
export function roadIn(text: string, o: ReadOptions): RoadAsked | undefined {
  const t = text.trim();
  if (t.length < 8) return undefined;
  const lines = t.split('\n').filter((l) => l.trim() !== '');
  const head = lines[0]!.slice(0, 200);
  if (lines.length >= 3) {
    if (OTHER.test(head) || OTHER.test(lines.at(-1)!.slice(0, 200))) return undefined;
    const read = readRoad(t, o);
    if (read === undefined || read.steps.length < 2) return undefined;
    const says = read.steps.filter(
      (s) =>
        s.who.length > 0 || s.days !== undefined || s.from !== undefined || s.to !== undefined || s.after.some((l) => l.guess !== true),
    ).length;
    // it calls itself a plan, over everything or in a heading; a column that is called so in a list of customers says nothing
    const heads = lines.filter((l, i) => (i < 2 && !/^\s*[-*•+]\s|[,;\t|].*[,;\t|]/.test(l)) || /^\s*(?:#{1,6}\s|\*\*)/.test(l)).join('\n');
    const about = new RegExp(
      `\\b${PLAN}\\b|\\b(?:phase|weeks?|month|day|step)\\s*(?:\\d|[A-H]\\b)|\\bto-?do\\b|\\bchecklist\\b|\\bmilestones?\\b|\\b(?:weeks?|months?|days?)\\s+(?:before|out|to\\s+go)\\b|\\bworking\\s+back`,
      'i',
    ).test(heads);
    const table =
      /(?:^|[|,;\t])\s*\W*(?:(?:key|main|next)\s+)?(?:tasks?(?:\s+name)?|steps?|activit(?:y|ies)|milestones?|actions?(?:\s+items?)?|deliverables?|to-?dos?|what\s+(?:happens|to\s+do))\W*\s*(?:[|,;\t]|$)/im.test(
        t,
      );
    const day = read.day !== undefined && !read.guessed.includes('day');
    // who does it and how long, or a day still to come, on nearly every line
    const rows = /^[^\n|]*[,;][^\n|]*[,;][^\n|]*$/.test(head) && !/\d\s*(?:days?|weeks?)/i.test(t);
    const rich =
      !rows &&
      (read.steps.filter((s) => s.who.length > 0 && (s.days !== undefined || s.to !== undefined || s.after.some((l) => l.guess !== true)))
        .length >= Math.max(3, read.steps.length * 0.6) ||
        (read.day !== undefined && read.steps.filter((s) => s.days !== undefined).length >= Math.max(3, read.steps.length * 0.6)) ||
        read.steps.filter((s) => (s.to ?? s.from ?? '') >= o.today).length >= Math.max(4, read.steps.length * 0.8));
    const enough =
      says >= Math.max(2, read.steps.length * 0.4)
        ? about || table || day || rich || boxes(lines)
        : (about || day) && read.steps.length >= 3;
    if (!enough || (NOT_THIS.test(head) && !about) || /^(?:from|subject|to)\s*:\s/i.test(head)) return undefined;
    return { how: 'brought', read };
  }
  if (t.length > 900 || NOT_THIS.test(t) || OTHER.test(t)) return undefined;
  const day = goalOf(t, o);
  const asks =
    new RegExp(`\\b${MAKES}\\b[^.?!:]{0,60}\\b${PLAN}\\b(?!\\s+(?:is|was|has|does|for\\s+(?:lunch|dinner|tonight)))`, 'i').test(t) ||
    new RegExp(
      `^\\W*(?:(?:please|can\\s+you|could\\s+you|let's|help\\s+(?:me|us))\\s+)*(?:an?\\s+|the\\s+)?${PLAN}\\s+(?:for|to|of|until)\\b`,
      'i',
    ).test(t) ||
    (day !== undefined &&
      (WHAT.test(t) ||
        new RegExp(`\\b${MAKES}\\b[^.?!:]{0,40}\\b(?:check\\s?list|to-?do\\s+list|calendar)\\b[^.?!]*\\bfor\\b`, 'i').test(t))) ||
    /\b(?:plan|work(?:ing)?|count(?:ing)?)\s+back(?:wards?)?\s+from\b/i.test(t) ||
    (day !== undefined &&
      /^\W*(?:(?:please|can\s+you|could\s+you|let's|help\s+(?:me|us)|we\s+(?:want|need|have)\s+to|i\s+(?:want|need|have)\s+to)\s+)*(?:to\s+)?(?:plan|organi[sz]e|prepare(?:\s+for)?|get\s+(?:us\s+|me\s+)?ready\s+for)\s+(?!my\s+(?:day|week)|(?:the|a)\s+(?:rota|roster|shifts?))/i.test(
        t,
      )) ||
    // "We open on 1 March. First …, then …", "The fair is on 13 June: book the field, …"
    (day !== undefined &&
      new RegExp(`\\b${COMING}\\b`, 'i').test(t) &&
      /:\s+\S+.*,|\bfirst\b.*\bthen\b|\bbefore\s+(?:that|then)\b.*(?:,|\band\b)|\bwe\s+(?:still\s+)?(?:need|have)\s+to\b.*,/i.test(t));
  if (!asks) return undefined;
  // who is where and when is another kind of plan, unless it is one with steps on the way to a day
  if (kindIn(t) !== undefined && !(day !== undefined && /:\s+\S+.*,|\bfirst\b.*\bthen\b/i.test(t))) return undefined;
  const read = readRoad(t, o);
  if (read !== undefined && read.steps.length >= 2) return { how: 'said', read };
  const name = nameOf(t);
  // "write the plan and share it" says of nothing what is planned
  if (
    day === undefined &&
    (name === 'Plan' ||
      /^\W*plan\s+to\b/i.test(t) ||
      !/\bplans?\s+(?:for|to|of)\b|\b(?:an?|another|new)\s+(?:\p{L}+[\s-]+){0,4}(?:plan|time\s?line|road\s?map|countdown|checklist)\b|\btime\s?line\s+for\b|\broad\s?map\s+for\b/iu.test(
        t,
      ))
  )
    return undefined;
  return {
    how: 'said',
    read: {
      name,
      ...(day !== undefined ? { day: day.day, ...(day.before === true ? { before: true as const } : {}) } : {}),
      steps: [],
      guessed: [],
      skipped: [],
      unknown: [],
      unused: [],
    },
  };
}
/** Days that are said to be closed: "we are closed from 8 to 12 February". */
export function closedIn(text: string, today: string): { readonly from: string; readonly to: string } | undefined {
  const m = new RegExp(`\\b(?:closed|shut|off|holidays?|nobody\\s+(?:is\\s+)?(?:here|works?|in)|no\\s+work)\\b(.*${DAY}.*)$`, 'iu').exec(
    text,
  );
  const s = m === null ? undefined : stretchIn(m[1]!, { today });
  return s?.from === undefined ? undefined : { from: s.from, to: s.to ?? s.from };
}
