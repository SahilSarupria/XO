/**
 * ADR 0127 — documents an assistant made, found in a download. In chats their text is there, a change at a time, and is put together again
 * here. Newer ones a download only links to: it holds their names, and the documents have to be saved one by one while the account is open.
 * Read in the browser, by shape; what is not a document (code, pictures, small programs) is counted and left.
 */
type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRec) : []);

export interface MadeDoc {
  readonly id: string;
  readonly title: string;
  /** Empty where the download only links to it. */
  readonly text: string;
  readonly extension: '.md' | '.html' | '.txt' | '.csv';
  /** The day it was last changed there, where it is known. */
  readonly on?: string;
  readonly link?: string;
  /** Files that came with the chat it was made in: what it was probably made from. */
  readonly from: readonly string[];
  /** A later change to it could not be put in. */
  readonly unsure?: true;
}
interface Building {
  title: string;
  text: string;
  extension: MadeDoc['extension'];
  at: string;
  from: string[];
  unsure: boolean;
}
const LIMIT = 2_000_000;
const KIND: Readonly<Record<string, MadeDoc['extension']>> = {
  'text/markdown': '.md',
  'text/html': '.html',
  'text/plain': '.txt',
  'text/csv': '.csv',
};
const EXT = /\.(md|markdown|html?|txt|csv)$/i;
const extOf = (path: string): MadeDoc['extension'] | undefined => {
  const e = EXT.exec(path)?.[1]?.toLowerCase();
  return e === undefined ? undefined : e.startsWith('htm') ? '.html' : e === 'txt' ? '.txt' : e === 'csv' ? '.csv' : '.md';
};
const nameOf = (path: string) => (path.split('/').at(-1) ?? path).replace(EXT, '').replace(/[-_]+/g, ' ').trim();
const TAG = /<antArtifact\b([^>]*)>([\s\S]*?)<\/antArtifact>/g;
const attr = (s: string, n: string) => new RegExp(`\\b${n}="([^"]*)"`).exec(s)?.[1] ?? '';

export class MadeThings {
  private readonly docs = new Map<string, Building>();
  private readonly links = new Map<string, { title: string; link: string; on: string }>();
  /** Code, pictures and small programs. */
  other = 0;
  private readonly others = new Set<string>();
  private left(key: string): void {
    if (!this.others.has(key)) this.other++;
    this.others.add(key);
  }
  private whole(key: string, title: string, extension: MadeDoc['extension'], text: string, at: string, from: readonly string[]): void {
    if (text.trim() === '' || text.length > LIMIT) return;
    const have = this.docs.get(key);
    this.docs.set(key, {
      title: title || have?.title || 'Untitled',
      text,
      extension,
      at: at || (have?.at ?? ''),
      from: [...new Set([...(have?.from ?? []), ...from])],
      unsure: false,
    });
  }
  private part(key: string, was: string, now: string, at: string): void {
    const d = this.docs.get(key);
    if (d === undefined) return;
    if (was === '' || !d.text.includes(was)) d.unsure = true;
    else d.text = d.text.replace(was, () => now);
    if (at > d.at) d.at = at;
  }

  /** `chat`: a key of the chat. `messages`: in the order they were written. */
  claude(
    chat: string,
    messages: readonly { readonly content: unknown; readonly text: string; readonly at: string; readonly files: readonly string[] }[],
  ): void {
    const from: string[] = [];
    for (const m of messages) {
      for (const f of m.files) if (!from.includes(f)) from.push(f);
      for (const b of recs(m.content)) {
        const i = isRec(b['input']) ? b['input'] : {};
        const tool = str(b['name']);
        if (b['type'] !== 'tool_use') continue;
        if (tool === 'artifacts') {
          const key = `${chat}/${str(i['id'])}`;
          if (str(i['command']) === 'update') this.part(key, str(i['old_str']), str(i['new_str']), m.at);
          else {
            const type = str(i['type']);
            const ext = KIND[type] ?? this.docs.get(key)?.extension;
            if (ext === undefined || (type !== '' && KIND[type] === undefined)) this.left(key);
            else this.whole(key, str(i['title']), ext, str(i['content']), m.at, from);
          }
        } else if (tool === 'create_file') {
          const ext = extOf(str(i['path']));
          if (ext !== undefined) this.whole(`${chat}/${str(i['path'])}`, nameOf(str(i['path'])), ext, str(i['file_text']), m.at, from);
        } else if (tool === 'str_replace') this.part(`${chat}/${str(i['path'])}`, str(i['old_str']), str(i['new_str']), m.at);
      }
      const said = [m.text, ...recs(m.content).map((b) => str(b['text']))].join('\n');
      if (said.includes('<antArtifact'))
        for (const t of said.matchAll(TAG)) {
          const key = `${chat}/${attr(t[1]!, 'identifier')}`;
          const ext = KIND[attr(t[1]!, 'type')];
          if (ext === undefined) this.left(key);
          else this.whole(key, attr(t[1]!, 'title'), ext, t[2]!.trim(), m.at, from);
        }
    }
  }
  /** ChatGPT writes its documents by telling a tool what to put in them. */
  chatgpt(
    chat: string,
    messages: readonly { readonly to: string; readonly text: string; readonly at: string; readonly files: readonly string[] }[],
  ): void {
    const from: string[] = [];
    let last: string | undefined;
    for (const [n, m] of messages.entries()) {
      for (const f of m.files) if (!from.includes(f)) from.push(f);
      if (!/^canmore\.(?:create|update)_textdoc$/.test(m.to)) continue;
      let v: unknown;
      try {
        v = JSON.parse(m.text);
      } catch {
        continue;
      }
      if (!isRec(v)) continue;
      if (m.to.endsWith('create_textdoc')) {
        const key = `${chat}/${str(v['name']) || n}`;
        if (str(v['type']) !== 'document') {
          this.left(key);
          last = undefined;
          continue;
        }
        this.whole(key, str(v['name']).replace(/[_-]+/g, ' ').trim(), '.md', str(v['content']), m.at, from);
        last = key;
        continue;
      }
      const d = last !== undefined ? this.docs.get(last) : undefined;
      if (d === undefined) continue;
      for (const u of recs(v['updates'])) {
        const pattern = str(u['pattern']);
        try {
          // ".*" is its way of writing the whole document anew
          const re = new RegExp(pattern, u['multiple'] === true ? 'gs' : 's');
          if (/^\(?\.\*\)?$/.test(pattern)) d.text = str(u['replacement']);
          else if (re.test(d.text))
            d.text = d.text.replace(new RegExp(pattern, u['multiple'] === true ? 'gs' : 's'), () => str(u['replacement']));
          else d.unsure = true;
        } catch {
          d.unsure = true;
        }
      }
      if (m.at > d.at) d.at = m.at;
    }
  }
  /** One entry of a list of documents that are only linked to. */
  linked(x: Rec): boolean {
    const link = Object.values(x).find(
      (v): v is string => typeof v === 'string' && /^https:\/\/(?:www\.)?claude\.ai\/(?:public\/)?(?:artifacts?|design|docs?)\//.test(v),
    );
    const title = (str(x['title']) || str(x['name'])).trim();
    if (link === undefined || title === '') return false;
    const on = [x['updated_at'], x['modified_at'], x['created_at']].map((v) => str(v)).find((v) => /^\d{4}-\d\d-\d\d/.test(v)) ?? '';
    this.links.set(link, { title, link, on: on.slice(0, 10) });
    return true;
  }

  all(): MadeDoc[] {
    const out: Omit<MadeDoc, 'id'>[] = [...this.docs.values()].map((d) => {
      const same = [...this.links.values()].find((l) => l.title.toLowerCase() === d.title.toLowerCase());
      if (same !== undefined) this.links.delete(same.link);
      return {
        title: d.title.slice(0, 200),
        text: d.text,
        extension: d.extension,
        ...(d.at !== '' ? { on: d.at.slice(0, 10) } : {}),
        ...(same !== undefined ? { link: same.link } : {}),
        from: d.from.slice(0, 50),
        ...(d.unsure ? { unsure: true as const } : {}),
      };
    });
    for (const l of this.links.values())
      out.push({ title: l.title.slice(0, 200), text: '', extension: '.md', ...(l.on !== '' ? { on: l.on } : {}), link: l.link, from: [] });
    return out.sort((a, b) => (b.on ?? '').localeCompare(a.on ?? '')).map((d, i) => ({ id: `m${i}`, ...d }));
  }
}
