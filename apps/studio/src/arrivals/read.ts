/**
 * ADR 0122 — what a person's download from another assistant holds that is worth bringing: lines it remembered, instructions it was
 * given, documents of its projects, and work it was asked for again and again. Read in the browser and told apart by shape, not by file
 * name, because the makers change those.
 *
 * Chats stay where they are: they are read for what repeats, and never offered for sending.
 */
import { MadeThings, type MadeDoc } from './made';
import { repeatsIn, type Asked, type Repeat } from './repeats';
import { tasksIn, tasksInText, type TaskFound } from './tasks';
import { bytesIn, bytesOf, looksLikeZip, readZip, ZipProblem, type Bytes, type Entry } from './zip';

export type Origin = 'claude' | 'chatgpt' | 'file';
export interface Line {
  readonly id: string;
  readonly text: string;
  readonly topic?: string;
  /** It reads as being about the person, not the work: left out unless they choose it. */
  readonly personal: boolean;
}
export interface HowTo {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly body: string;
  /** ADR 0125: XO gave this copy itself: of what, and the mark it had then. */
  readonly copyOf?: { readonly id: string; readonly mark: string };
}
export interface Doc {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly project?: string;
}
export interface Arrival {
  readonly origin: Origin;
  readonly lines: readonly Line[];
  readonly howTos: readonly HowTo[];
  readonly docs: readonly Doc[];
  /** ADR 0127: documents it made, with their text or only a link to them. */
  readonly made: readonly MadeDoc[];
  readonly repeats: readonly Repeat[];
  /** ADR 0138: work it does at a set time. */
  readonly tasks: readonly TaskFound[];
  /** What was in it and stays on the person's computer. */
  readonly stays: {
    readonly chats: number;
    readonly since?: string;
    readonly newest?: string;
    readonly namedFiles: number;
    readonly otherMade: number;
  };
  readonly problems: readonly string[];
}
export const READ = { lines: 3000, line: 1000, body: 60_000, doc: 2_000_000 } as const;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRec) : []);
const iso = (v: unknown): string => {
  const t = typeof v === 'number' ? v * 1000 : Date.parse(str(v));
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : '';
};

// ---- lines --------------------------------------------------------------------------------------------------------------------------

/** Words about a person's own life rather than their work. A miss is seen by the person, who chooses line by line either way. */
const PERSONAL =
  /\b(?:wife|husband|spouse|girlfriend|boyfriend|fianc[eé]e?|married|divorc\w+|daughters?|sons?|kids?|child(?:ren)?|toddler|baby|pregnan\w+|mother|father|mom|mum|dad|parents?|brother|sister|family|diagnos\w+|medicat\w+|medicine|therap\w+|doctor|illness|disease|surgery|allerg\w+|anxiety|depress\w+|adhd|autis\w+|diabet\w+|weight loss|diet|salary|mortgage|debts?|savings|loan|religio\w+|church|mosque|temple|prays?|votes? for|gay|lesbian|bisexual|trans(?:gender)?|birthday|born (?:in|on)|years old|home address|lives (?:in|at|with)|hobb(?:y|ies)|passport|visa status)\b/i;
export const readsAsPersonal = (text: string, topic?: string): boolean =>
  PERSONAL.test(text) || (topic !== undefined && /\b(?:personal|private|family|health|hobbies|interests)\b/i.test(topic));

const tidy = (s: string) =>
  s
    .replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
/** Sentences, one that only makes sense after another kept with it. */
function sentences(p: string): string[] {
  const out: string[] = [];
  for (const s of p.split(/(?<=[.!?।])\s+(?=[\p{Lu}\p{Lo}“"])/u)) {
    const t = s.trim();
    if (t === '') continue;
    if (out.length > 0 && /^(?:It|This|That|These|Those|His|Her|Their|Its|Also|However|But|And|So|Then|There)\b/.test(t))
      out[out.length - 1] += ` ${t}`;
    else out.push(t);
  }
  return out;
}
/** The lines of a memory, from Markdown or plain text: a bullet is one, a paragraph as many as it has sentences, a heading their topic. */
export function linesOf(text: string, about?: string): { text: string; topic?: string }[] {
  const out: { text: string; topic?: string }[] = [];
  let topic = about;
  let para: string[] = [];
  const add = (t: string) => {
    // an assistant's own dating of a line ("[2026-03-01] - …") is not part of what it says
    const line = tidy(t.replace(/^\[?\d{4}-\d{2}-\d{2}\]?\s*[-–:]?\s*/, '')).slice(0, READ.line);
    if (line.length >= 8 && /\p{L}/u.test(line))
      out.push({ text: line, ...(topic !== undefined && topic !== '' ? { topic: topic.slice(0, 80) } : {}) });
  };
  const flush = () => {
    if (para.length > 0) for (const s of sentences(para.join(' '))) add(s);
    para = [];
  };
  for (const raw of text.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n')) {
    const l = raw.trim();
    const heading = /^#{1,6}\s+(.+)$/.exec(l) ?? /^\*\*([^*]{2,60})\*\*:?$/.exec(l);
    if (heading !== null) {
      flush();
      topic = tidy(heading[1]!).replace(/:$/, '');
      continue;
    }
    const bullet = /^(?:[-*•]|\d{1,3}[.)])\s+(.+)$/.exec(l);
    if (bullet !== null) {
      flush();
      add(bullet[1]!);
      continue;
    }
    if (l === '' || /^[-=_*]{3,}$/.test(l)) flush();
    else para.push(l);
  }
  flush();
  return out;
}

// ---- instructions -------------------------------------------------------------------------------------------------------------------

/** A skill's file: its name, when to use it, and the instructions. */
export function skillOf(text: string, folder: string): Omit<HowTo, 'id'> | undefined {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const body = (m?.[2] ?? text).trim();
  if (body === '') return undefined;
  const head = m?.[1] ?? '';
  const field = (n: string) => {
    const one = new RegExp(`^${n}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(head)?.[1] ?? '';
    const plain = one
      .replace(/^[>|][+-]?\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    // in double quotes a quote inside is written \"
    if (/^".*"$/.test(plain))
      try {
        return String(JSON.parse(plain));
      } catch {
        return plain.slice(1, -1);
      }
    return plain.replace(/^'(.*)'$/, '$1').replace(/''/g, "'");
  };
  const name = (field('name') || folder || 'Instructions').replace(/[-_]+/g, ' ');
  const label = (n: string) => new RegExp(`^[ \\t]+${n}:[ \\t]*["']?([\\w-]+)["']?[ \\t]*$`, 'm').exec(head)?.[1];
  const [id, mark] = [label('xo'), label('xo-copy')];
  const copy = id !== undefined && mark !== undefined ? { id, mark } : undefined;
  return {
    title: (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 200),
    when: (field('description') || `When the work is about ${name.toLowerCase()}`).slice(0, 1000),
    body: body.slice(0, READ.body),
    ...(copy !== undefined ? { copyOf: copy } : {}),
  };
}
const folderOf = (path: string) => path.split('/').at(-2) ?? '';
const fileOf = (path: string) => path.split('/').at(-1) ?? path;

// ---- what is inside ----------------------------------------------------------------------------------------------------------------

class Reading {
  lines: { text: string; topic?: string }[] = [];
  howTos: Omit<HowTo, 'id'>[] = [];
  docs: Omit<Doc, 'id'>[] = [];
  asked: Asked[] = [];
  readonly made = new MadeThings();
  problems: string[] = [];
  origins = new Set<Origin>();
  chats = 0;
  namedFiles = 0;
  since = '';
  newest = '';
  private readonly projects = new Map<string, string>();
  private readonly projectNotes: { project: string; text: string }[] = [];

  /** One chat: how each day's work in it was opened. */
  chat(messages: readonly { mine: boolean; text: string; at: string; files: readonly string[] }[]): void {
    this.chats++;
    const seen = new Set<string>();
    for (const m of messages) {
      this.namedFiles += m.files.length;
      if (m.at !== '' && (this.since === '' || m.at < this.since)) this.since = m.at;
      if (m.at > this.newest) this.newest = m.at;
      if (!m.mine || m.at === '' || seen.has(m.at.slice(0, 10)) || m.text.trim() === '') continue;
      seen.add(m.at.slice(0, 10));
      this.asked.push({ text: m.text, at: m.at, files: m.files });
    }
  }
  private claudeChat(c: Rec): void {
    const filesOf = (m: Rec) =>
      [...recs(m['attachments']), ...recs(m['files'])].map((f) => str(f['file_name']) || str(f['name'])).filter((n) => n !== '');
    this.made.claude(
      str(c['uuid']) || `chat ${this.chats}`,
      recs(c['chat_messages']).map((m) => ({ content: m['content'], text: str(m['text']), at: iso(m['created_at']), files: filesOf(m) })),
    );
    this.chat(
      recs(c['chat_messages']).map((m) => ({
        mine: m['sender'] === 'human',
        text:
          str(m['text']) ||
          recs(m['content'])
            .filter((b) => b['type'] === 'text')
            .map((b) => str(b['text']))
            .join('\n'),
        at: iso(m['created_at']),
        files: filesOf(m),
      })),
    );
  }
  private chatgptChat(c: Rec): void {
    const nodes = Object.values(isRec(c['mapping']) ? c['mapping'] : {}).flatMap((n) =>
      isRec(n) && isRec(n['message']) ? [n['message']] : [],
    );
    for (const m of nodes) {
      const x = isRec(m['content']) ? m['content'] : {};
      // what the person told it to know and how to answer, written into each chat: the latest is the one in use
      if (x['content_type'] === 'user_editable_context') this.told = { profile: str(x['user_profile']), how: str(x['user_instructions']) };
    }
    const textOf = (x: Rec) =>
      str(x['text']) || (Array.isArray(x['parts']) ? x['parts'] : []).filter((p): p is string => typeof p === 'string').join('\n');
    const filesOf = (m: Rec) =>
      recs((isRec(m['metadata']) ? m['metadata'] : {})['attachments'])
        .map((f) => str(f['name']))
        .filter((n) => n !== '');
    this.made.chatgpt(
      str(c['id']) || str(c['conversation_id']) || `chat ${this.chats}`,
      nodes
        .map((m) => ({
          to: str(m['recipient']),
          text: textOf(isRec(m['content']) ? m['content'] : {}),
          at: iso(m['create_time']) || iso(c['create_time']),
          files: filesOf(m),
        }))
        .sort((a, b) => a.at.localeCompare(b.at)),
    );
    this.chat(
      nodes
        .map((m) => {
          const x = isRec(m['content']) ? m['content'] : {};
          return {
            mine: isRec(m['author']) && m['author']['role'] === 'user' && x['content_type'] !== 'user_editable_context',
            text: (Array.isArray(x['parts']) ? x['parts'] : []).filter((p): p is string => typeof p === 'string').join('\n'),
            at: iso(m['create_time']) || iso(c['create_time']),
            files: filesOf(m),
          };
        })
        .sort((a, b) => a.at.localeCompare(b.at)),
    );
  }
  told: { profile: string; how: string } | undefined;
  /** The person's first name, as their account says it: a memory about them says “she” and “he”. */
  private name = '';

  readonly tasks: Omit<TaskFound, 'id'>[] = [];
  /** The words of a task that a desktop app keeps in a folder of its own, by the folder's name. */
  readonly taskWords = new Map<string, string>();

  json(v: unknown, name: string): void {
    const tasks = /schedul|routine|tasks?\b/i.test(name) ? tasksIn(v) : [];
    if (tasks.length > 0) {
      this.origins.add('claude');
      this.tasks.push(...tasks);
      return;
    }
    const list = Array.isArray(v) ? recs(v) : isRec(v) ? [v] : [];
    let known = list.length === 0;
    for (const x of list) {
      if (Array.isArray(x['chat_messages'])) {
        this.origins.add('claude');
        this.claudeChat(x);
      } else if (isRec(x['mapping'])) {
        this.origins.add('chatgpt');
        this.chatgptChat(x);
      } else if (typeof x['conversations_memory'] === 'string' || isRec(x['project_memories'])) {
        this.origins.add('claude');
        this.lines.push(...linesOf(str(x['conversations_memory'])));
        for (const [id, t] of Object.entries(isRec(x['project_memories']) ? x['project_memories'] : {}))
          this.projectNotes.push({ project: id, text: str(t) });
      } else if (typeof x['name'] === 'string' && (typeof x['prompt_template'] === 'string' || Array.isArray(x['docs']))) {
        this.origins.add('claude');
        const project = str(x['name']).trim();
        this.projects.set(str(x['uuid']), project);
        const how = str(x['prompt_template']).trim();
        if (how !== '')
          this.howTos.push({
            title: project.slice(0, 200) || 'Project instructions',
            when: (str(x['description']).trim() || `When working on ${project}`).slice(0, 1000),
            body: how.slice(0, READ.body),
          });
        for (const d of recs(x['docs'])) {
          const text = str(d['content']);
          if (text.trim() !== '' && text.length <= READ.doc) this.docs.push({ name: str(d['filename']) || 'Untitled', text, project });
          else if (text.length > READ.doc)
            this.problems.push(`“${str(d['filename'])}” is too large to bring this way: add it under Sources.`);
        }
      } else if (typeof x['full_name'] === 'string' && typeof x['uuid'] === 'string') {
        this.name = x['full_name'].trim().split(/\s+/)[0] ?? '';
      } else if (this.made.linked(x)) this.origins.add('claude');
      else if (recs(x['artifacts']).filter((y) => this.made.linked(y)).length > 0) this.origins.add('claude');
      else continue;
      known = true;
    }
    // users, settings, usage and the like: said once, by name, if nothing in a file is read
    if (
      !known &&
      !/^(?:users?|user_settings|account|manifest|message_feedback|shared_conversations|model_comparisons|export_manifest)\b/i.test(
        fileOf(name),
      )
    )
      this.unread.add(fileOf(name));
  }
  readonly unread = new Set<string>();

  text(name: string, t: string): void {
    const file = fileOf(name);
    if (/^SKILL\.md$/i.test(file) && /(?:^|\/)scheduled-tasks\//i.test(name)) {
      this.taskWords.set(folderOf(name).toLowerCase(), t.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim());
      return;
    }
    if (/^SKILL\.md$/i.test(file)) {
      const s = skillOf(t, folderOf(name));
      // the lines XO gave out come back as lines, so that one changed there is seen beside the one here
      if (s?.copyOf?.id === 'team-memory') this.lines.push(...linesOf(s.body.replace(/^These lines were true when.*$/m, '')));
      else if (s !== undefined) this.howTos.push(s);
      return;
    }
    // the instructions a coding assistant or a project folder works by
    if (/^(?:CLAUDE|AGENTS|GEMINI)(?:\.local)?\.md$|^\.(?:cursorrules|windsurfrules)$|^copilot-instructions\.md$/i.test(file)) {
      const place = folderOf(name).replace(/^\./, '');
      if (t.trim() !== '')
        this.howTos.push({
          title: place !== '' ? `Working in ${place}` : 'Working instructions',
          when: place !== '' ? `When working on ${place}` : 'For any work on the project it came from',
          body: t.trim().slice(0, READ.body),
        });
      return;
    }
    if (/\.skill$|\.ya?ml$/i.test(file)) return;
    const about = file.replace(/\.(?:md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ');
    this.lines.push(
      ...linesOf(
        t,
        /^(?:memory|memories|export|notes?|readme|user|general|pasted)$/i.test(about)
          ? undefined
          : about.charAt(0).toUpperCase() + about.slice(1),
      ),
    );
  }

  finish(asked: Origin): Arrival {
    for (const n of this.projectNotes) this.lines.push(...linesOf(n.text, this.projects.get(n.project)));
    if (this.told !== undefined) {
      this.lines.push(...linesOf(this.told.profile));
      if (this.told.how.trim() !== '')
        this.howTos.push({ title: 'How to answer', when: 'For any answer written for us', body: this.told.how.trim().slice(0, READ.body) });
    }
    const [origin = asked] = [...this.origins].filter((o) => o !== 'file');
    const once = <T>(xs: readonly T[], key: (x: T) => string): T[] => [...new Map(xs.map((x) => [key(x).toLowerCase(), x])).values()];
    const named = (t: string) => (this.name === '' ? t : t.replace(/^(?:He|She) /, `${this.name} `));
    const lines = once(
      this.lines.map((l) => ({ ...l, text: named(l.text) })),
      (l) => l.text,
    );
    if (lines.length > READ.lines) this.problems.push(`Only the first ${READ.lines} lines are shown.`);
    if (this.unread.size > 0) this.problems.push(`Not read: ${[...this.unread].slice(0, 5).join(', ')}.`);
    return {
      origin,
      lines: lines.slice(0, READ.lines).map((l, i) => ({ id: `l${i}`, ...l, personal: readsAsPersonal(l.text, l.topic) })),
      howTos: once(this.howTos, (h) => h.title).map((h, i) => ({ id: `h${i}`, ...h })),
      docs: once(this.docs, (d) => `${d.project ?? ''}/${d.name}/${d.text.length}`).map((d, i) => ({ id: `d${i}`, ...d })),
      made: this.made.all(),
      repeats: repeatsIn(this.asked),
      tasks: once(
        this.tasks.map((x) => ({ ...x, prompt: x.prompt || this.taskWords.get(x.name.toLowerCase()) || x.name })),
        (x) => `${x.name}/${x.prompt}`,
      ).map((x, i) => ({ id: `t${i}`, ...x })),
      stays: {
        chats: this.chats,
        namedFiles: this.namedFiles,
        otherMade: this.made.other,
        ...(this.since !== '' ? { since: this.since.slice(0, 10) } : {}),
        ...(this.newest !== '' ? { newest: this.newest } : {}),
      },
      problems: this.problems,
    };
  }
}

const TEXT = /(?:\.(?:md|markdown|txt)|\/?\.(?:cursorrules|windsurfrules))$/i;
async function readOne(r: Reading, name: string, b: Bytes, depth: number): Promise<void> {
  if (await looksLikeZip(b)) {
    if (depth > 2) return;
    const entries: Entry[] = await readZip(b);
    for (const e of entries) {
      if (!/\.(?:json|zip|skill)$/i.test(e.name) && !TEXT.test(e.name)) continue;
      // what comes with a skill (its references and scripts) is not a memory
      if (
        TEXT.test(e.name) &&
        !/SKILL\.md$/i.test(e.name) &&
        entries.some((s) => /(?:^|\/)SKILL\.md$/i.test(s.name) && e.name.startsWith(s.name.slice(0, -8)))
      )
        continue;
      try {
        await readOne(r, e.name, bytesIn(await e.read()), depth + 1);
      } catch (x) {
        r.problems.push(x instanceof ZipProblem ? x.message : `“${fileOf(e.name)}” could not be read.`);
      }
    }
    return;
  }
  const text = new TextDecoder().decode(await b.read(0, b.size));
  if (/\.json$/i.test(name) || /^\s*[[{]/.test(text.slice(0, 200))) {
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      r.problems.push(`“${fileOf(name)}” is not whole and could not be read.`);
      return;
    }
    return r.json(v, name);
  }
  if (TEXT.test(name)) return r.text(name, text);
  r.problems.push(`“${fileOf(name)}” is not something XO reads here. Add documents under Sources.`);
}
/** Everything the person chose, read together: a large download comes as several files that belong to each other. */
export async function readArrival(files: readonly File[]): Promise<Arrival> {
  const r = new Reading();
  for (const f of files) {
    try {
      await readOne(r, f.name, bytesOf(f), 0);
    } catch (e) {
      r.problems.push(e instanceof ZipProblem ? e.message : `“${f.name}” could not be read.`);
    }
  }
  return r.finish('file');
}
/** What an assistant wrote when it was asked for everything it remembers, pasted in. */
export function readPasted(text: string, origin: Origin): Arrival {
  const r = new Reading();
  // a list of what runs when is not a memory
  const tasks = tasksInText(text);
  if (tasks.length > 0 && /\|/.test(text)) {
    r.tasks.push(...tasks);
    return r.finish(origin);
  }
  r.text('pasted.txt', text.replace(/^```\w*\n([\s\S]*?)\n```\s*$/m, '$1'));
  return r.finish(origin);
}
