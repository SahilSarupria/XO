import { describe, expect, it } from 'vitest';
import { marksOfLeft, sortOut } from '../../src/arrivals/again';
import { readArrival } from '../../src/arrivals/read';
import { fileOf } from './make';

const at = (d: number) => `2026-11-0${d}T09:00:00.000000Z`;
const claude = (messages: unknown[]) => [{ uuid: 'c1', name: 'x', chat_messages: messages }];
const tool = (d: number, input: Record<string, unknown>, name = 'artifacts') => ({
  sender: 'assistant',
  text: '',
  created_at: at(d),
  content: [{ type: 'tool_use', name, input }],
});
const read = (...files: [string, unknown][]) => readArrival(files.map(([n, v]) => fileOf(n, JSON.stringify(v))));

describe('ADR 0127: documents an assistant made, in a download', () => {
  it('are put together from the changes in a chat, with the files that came with it', async () => {
    const a = await read([
      'conversations.json',
      claude([
        { sender: 'human', text: 'Write the November report from this', created_at: at(1), attachments: [{ file_name: 'payments.xlsx' }] },
        tool(1, { command: 'create', id: 'r', type: 'text/markdown', title: 'November report', content: '# Report\n\nWe took 45,470.' }),
        tool(2, { command: 'update', id: 'r', old_str: '45,470', new_str: '$45,470' }),
        tool(2, { command: 'create', id: 'app', type: 'application/vnd.ant.react', title: 'Chart', content: 'x' }),
        tool(3, { command: 'rewrite', id: 'app', type: 'application/vnd.ant.react', content: 'y' }),
        tool(3, { path: '/home/claude/price-list.md', file_text: 'Day pass 650' }, 'create_file'),
        tool(4, { path: '/home/claude/price-list.md', old_str: '650', new_str: '700' }, 'str_replace'),
        tool(4, { command: 'update', id: 'r', old_str: 'not there', new_str: 'x' }),
        {
          sender: 'assistant',
          text: 'Here: <antArtifact identifier="l" type="text/html" title="Letter"><p>Dear all</p></antArtifact>',
          created_at: at(5),
        },
      ]),
    ]);
    expect(a.made.map(({ id: _id, ...d }) => d)).toEqual([
      { title: 'Letter', text: '<p>Dear all</p>', extension: '.html', on: '2026-11-05', from: ['payments.xlsx'] },
      {
        title: 'November report',
        text: '# Report\n\nWe took $45,470.',
        extension: '.md',
        on: '2026-11-04',
        from: ['payments.xlsx'],
        unsure: true,
      },
      { title: 'price list', text: 'Day pass 700', extension: '.md', on: '2026-11-04', from: ['payments.xlsx'] },
    ]);
    expect(a.stays.otherMade).toBe(1);
  });

  it('newer ones are only links, which are said to be links; one whose text is there too is one document', async () => {
    const a = await read(
      [
        'conversations.json',
        claude([tool(1, { command: 'create', id: 'r', type: 'text/markdown', title: 'Rota', content: 'Monday: Ila' })]),
      ],
      [
        'whatever.json',
        [
          { title: 'Rota', url: 'https://claude.ai/artifact/abc', type: 'doc', updated_at: '2026-12-01T10:00:00Z' },
          { title: 'Price list', url: 'https://claude.ai/artifact/def', type: 'sheet', created_at: '2026-12-02T10:00:00Z' },
          { title: 'Our site', url: 'https://example.com/x' },
        ],
      ],
    );
    expect(a.origin).toBe('claude');
    expect(a.made.map((d) => [d.title, d.text, d.link])).toEqual([
      ['Price list', '', 'https://claude.ai/artifact/def'],
      ['Rota', 'Monday: Ila', 'https://claude.ai/artifact/abc'],
    ]);
  });

  it('ChatGPT’s are read from what it told its editor to write', async () => {
    const node = (n: number, recipient: string, v: unknown) => ({
      [`n${n}`]: {
        message: {
          author: { role: 'assistant' },
          recipient,
          create_time: 1_793_000_000 + n,
          content: { content_type: 'code', text: JSON.stringify(v) },
        },
      },
    });
    const a = await read([
      'conversations.json',
      [
        {
          id: 'g1',
          create_time: 1_793_000_000,
          mapping: {
            ...node(1, 'canmore.create_textdoc', { name: 'welcome_letter', type: 'document', content: 'Dear guest, breakfast is at 8.' }),
            ...node(2, 'canmore.update_textdoc', { updates: [{ pattern: 'at 8', multiple: false, replacement: 'at 9' }] }),
            ...node(3, 'canmore.create_textdoc', { name: 'script', type: 'code/python', content: 'print(1)' }),
          },
        },
      ],
    ]);
    expect(a.made.map((d) => [d.title, d.text, d.extension])).toEqual([['welcome letter', 'Dear guest, breakfast is at 9.', '.md']]);
    expect(a.stays.otherMade).toBe(1);
  });

  it('what is kept here is not offered again; what was passed over is not either, unless it is only a link', async () => {
    const a = await read(
      [
        'conversations.json',
        claude([
          tool(1, { command: 'create', id: 'r', type: 'text/markdown', title: 'Rota', content: 'Monday' }),
          tool(1, { command: 'create', id: 's', type: 'text/markdown', title: 'Menu', content: 'Soup' }),
        ]),
      ],
      ['list.json', [{ title: 'Price list', url: 'https://claude.ai/artifact/def' }]],
    );
    const known = { salt: 'abc', left: [] as string[], lines: [], howTos: [], flows: [], finished: [{ title: 'ROTA', link: null }] };
    const s = sortOut(a, known);
    expect([s.of.made.map((d) => d.title).sort(), s.here]).toEqual([['Menu', 'Price list'], 1]);
    const again = sortOut(a, { ...known, left: marksOfLeft(s, new Set(), 'abc') });
    expect([again.of.made.map((d) => d.title), again.left]).toEqual([['Price list'], 1]);
  });
});
