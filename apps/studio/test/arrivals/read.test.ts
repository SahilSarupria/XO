import { describe, expect, it } from 'vitest';
import { linesOf, readArrival, readPasted, readsAsPersonal, skillOf } from '../../src/arrivals/read';
import { headOf, repeatsIn, wordsOf, type Asked } from '../../src/arrivals/repeats';
import { claudeChat, fileOf, zip } from './make';

const day = (n: number) => new Date(Date.UTC(2026, 8, 7) + n * 86_400_000).toISOString();

const KINDS: Readonly<Record<string, readonly string[]>> = {
  rota: [
    'Make next week’s rota from these availability forms',
    'Here are the availability forms, make the rota for next week',
    'Can you build the rota from the availability forms? Week 41',
    'Rota for next week please, availability forms attached',
  ],
  review: [
    'Reply to this customer review in our tone',
    'Write a reply to this customer review, our tone please',
    'Another customer review. Reply in our tone',
    'Please reply to the customer review below in our usual tone',
  ],
  minutes: [
    'Turn these meeting notes into minutes with actions',
    'Meeting notes attached, turn them into minutes with actions and owners',
    'Minutes with actions from these meeting notes',
    'Turn the meeting notes into minutes, with actions',
  ],
  stock: [
    'Compare the stock count with the sales report and list what is missing',
    'List what is missing: compare stock count and sales report',
    'Compare this stock count to the sales report, list missing items',
    'Stock count vs sales report again, compare and list missing',
  ],
  newsletter: [
    'Write the monthly newsletter from these updates',
    'Monthly newsletter: write it from the updates below',
    'Write our monthly newsletter from these updates, warm and short',
    'Please write the monthly newsletter from the updates',
  ],
  leads: [
    'Clean this lead list and remove duplicate companies',
    'Remove duplicate companies and clean the lead list',
    'Clean the lead list, remove duplicate companies, fix names',
    'Lead list attached: clean it and remove duplicate companies',
  ],
  onboarding: [
    'Write a welcome email for a new hire starting Monday',
    'Welcome email for our new hire, starts next week',
    'New hire joining: draft the welcome email',
    'Draft welcome email, new hire in the Leeds office',
  ],
  expenses: [
    'Sort these expense receipts by category',
    'Categorise the expense receipts in this folder',
    'Expense receipts attached, sort by category and total them',
    'Sort expense receipts into categories',
  ],
  social: [
    'Three LinkedIn posts about our new bootcamp',
    'Write three LinkedIn posts for the bootcamp',
    'LinkedIn posts for next week, bootcamp again',
    'Draft LinkedIn posts promoting the bootcamp',
  ],
};
const OTHERS =
  'Why is the sky blue|Best way to learn piano as an adult|Write a python script to rename files|Fix this css so the button is centred|Translate this menu to Spanish|What is a good name for a cat|Summarise this article about inflation|Summarise this chapter on photosynthesis|Summarise this podcast transcript|Write an email to my landlord about the heating|Write an email to a supplier about late delivery|Write an email to decline a meeting|Write an email to the school about absence|Draft a job description for a receptionist|Draft a job description for a data analyst|Draft a press release for the opening|Help me prepare for an interview at a bank|Help me prepare a workshop on feedback|Explain this error in my react app|Explain this clause in the lease|Explain the difference between LLC and Ltd|Plan a trip to Lisbon in May|Plan a birthday party for ten people|Plan a workout for beginners|Compare iPhone and Pixel cameras|Compare two health insurance offers|Review my cover letter|Review this pull request|Review my essay on Hamlet|Create a logo idea for a bakery|Create a quiz about planets|Create a budget template|Convert this table to csv|Convert these units to metric|Give me ideas for a team offsite|Give me ideas for dinner with chickpeas|Rewrite this paragraph to be friendlier|Rewrite this bio in third person|Make this email shorter|Make a slide deck on renewable energy|Make a packing list for skiing|What should I ask at a parent teacher evening|How do I reset a router|How do I calculate compound interest'.split(
    '|',
  );

describe('what a download holds (ADR 0122)', () => {
  it('reads a Claude download: memory, projects with their documents and instructions, and what is asked for again and again', async () => {
    const weekly = [0, 7, 14, 21, 28].map((n, i) =>
      claudeChat(day(n), `Please turn this week's bookings (week ${i + 36}) into a short summary for the Leeds team, by class.`, [
        `bookings-${i}.xlsx`,
      ]),
    );
    const a = await readArrival([
      fileOf(
        'data-2026-10-20.zip',
        zip({
          'users.json': JSON.stringify([{ uuid: 'a-1', full_name: 'Noor Achebe', email_address: 'noor@climb.example' }]),
          'manifest.json': JSON.stringify({ files: ['x'] }),
          'conversations.json': JSON.stringify([
            ...weekly,
            claudeChat(day(3), 'What is the capital of Peru?'),
            claudeChat(day(5), 'Explain how tides work'),
          ]),
          'memories.json': JSON.stringify([
            {
              conversations_memory:
                '**Work context**\n\nNoor runs operations for a climbing gym with three sites. She prefers short answers. Class sizes are capped at 12.\n\n**Personal context**\n\nNoor has two children and is training for a marathon.\n',
              project_memories: { 'p-1': '- Refunds within 14 days are always accepted\n- The newsletter goes out on the first Tuesday' },
              account_uuid: 'a-1',
            },
          ]),
          'projects.json': JSON.stringify([
            {
              uuid: 'p-1',
              name: 'Member replies',
              description: '',
              prompt_template: 'Write in the first person plural. Two sentences.',
              docs: [{ filename: 'Refund policy.md', content: '# Refunds\nWithin 14 days, in full.' }],
              creator: {},
            },
          ]),
        }),
      ),
    ]);
    expect(a.origin).toBe('claude');
    expect(a.problems).toEqual([]);
    expect(a.lines.map((l) => [l.text, l.topic, l.personal])).toEqual([
      ['Noor runs operations for a climbing gym with three sites.', 'Work context', false],
      // a line has to make sense on its own: “She” is who the account says it is
      ['Noor prefers short answers.', 'Work context', false],
      ['Class sizes are capped at 12.', 'Work context', false],
      ['Noor has two children and is training for a marathon.', 'Personal context', true],
      ['Refunds within 14 days are always accepted', 'Member replies', false],
      ['The newsletter goes out on the first Tuesday', 'Member replies', false],
    ]);
    expect(a.howTos).toEqual([
      {
        id: 'h0',
        title: 'Member replies',
        when: 'When working on Member replies',
        body: 'Write in the first person plural. Two sentences.',
      },
    ]);
    expect(a.docs.map((d) => [d.name, d.project])).toEqual([['Refund policy.md', 'Member replies']]);
    expect(a.repeats).toHaveLength(1);
    expect(a.repeats[0]).toMatchObject({ times: 5, every: 'week', weekday: 1, file: 'spreadsheet' });
    expect(a.repeats[0]!.text).toMatch(/^Please turn this week's bookings \(week 40\)/);
    expect(a.stays).toEqual({ chats: 7, namedFiles: 5, otherMade: 0, since: '2026-09-07', newest: '2026-10-05T00:00:00.000Z' });
  });

  it('reads a ChatGPT download by its shape, whatever its files are called', async () => {
    const chat = (n: number, text: string) => ({
      title: 't',
      create_time: Date.parse(day(n)) / 1000,
      mapping: {
        root: { id: 'root', message: null, children: ['c'] },
        c: {
          message: {
            author: { role: 'user' },
            create_time: null,
            content: {
              content_type: 'user_editable_context',
              user_profile: 'We are a bakery in Porto.',
              user_instructions: 'Answer in British English.',
            },
          },
        },
        m: {
          message: {
            author: { role: 'user' },
            create_time: Date.parse(day(n)) / 1000,
            content: { content_type: 'text', parts: [text] },
            metadata: {},
          },
        },
        r: {
          message: {
            author: { role: 'assistant' },
            create_time: Date.parse(day(n)) / 1000 + 5,
            content: { content_type: 'text', parts: ['ok'] },
          },
        },
      },
    });
    const a = await readArrival([
      fileOf(
        'conversations-000.json',
        JSON.stringify([chat(0, 'Draft the supplier order for flour and butter'), chat(1, 'Draft the supplier order for flour and sugar')]),
      ),
      fileOf('conversations-001.json', JSON.stringify([chat(9, 'Draft the supplier order for butter and flour please')])),
    ]);
    expect(a.origin).toBe('chatgpt');
    expect(a.lines.map((l) => l.text)).toEqual(['We are a bakery in Porto.']);
    expect(a.howTos).toEqual([
      { id: 'h0', title: 'How to answer', when: 'For any answer written for us', body: 'Answer in British English.' },
    ]);
    expect(a.repeats.map((r) => [r.times, r.every])).toEqual([[3, undefined]]);
  });

  it('reads skills, instructions of a project folder and memory files; what comes with a skill is not a memory', async () => {
    const skill =
      '---\nname: monthly-report\ndescription: >\n  Use when somebody asks for the monthly report,\n  or for figures by site.\n---\n\n# Steps\n1. Read the sheet\n';
    const a = await readArrival([
      fileOf(
        'monthly-report.skill',
        zip({ 'monthly-report/SKILL.md': skill, 'monthly-report/references/notes.md': '- never shown as a memory line' }),
      ),
      fileOf(
        'memory.zip',
        zip({
          'memories/clients.md': '# Clients\n- [2026-03-01] - Birch pays on the 5th\n- ok\n',
          'memories/readme.txt': 'We ship on Mondays.',
        }),
      ),
      fileOf('CLAUDE.md', 'Run the tests before you finish.'),
    ]);
    expect(a.howTos.map((h) => [h.title, h.when])).toEqual([
      ['Monthly report', 'Use when somebody asks for the monthly report, or for figures by site.'],
      ['Working instructions', 'For any work on the project it came from'],
    ]);
    expect(a.howTos[0]!.body).toBe('# Steps\n1. Read the sheet');
    expect(a.lines.map((l) => [l.text, l.topic])).toEqual([
      ['Birch pays on the 5th', 'Clients'],
      ['We ship on Mondays.', undefined],
    ]);
  });

  it('says what it could not read, and does not lose the rest for it', async () => {
    const whole = zip({ 'conversations.json': '[]' });
    const a = await readArrival([
      fileOf('half.zip', whole.subarray(0, whole.length - 30)),
      fileOf('broken.json', '[{"chat_messages": ['),
      fileOf('photo.png', Buffer.from([1, 2, 3])),
      fileOf('strange.json', JSON.stringify([{ hello: 1 }])),
      fileOf('notes.md', '- The gate code changes every month'),
    ]);
    expect(a.lines.map((l) => l.text)).toEqual(['The gate code changes every month']);
    expect(a.problems).toEqual([
      'This is not a whole .zip file. Download it again.',
      '“broken.json” is not whole and could not be read.',
      '“photo.png” is not something XO reads here. Add documents under Sources.',
      'Not read: strange.json.',
    ]);
  });

  it('reads what an assistant wrote when asked for everything it remembers', () => {
    const a = readPasted('```text\n[2026-01-04] - Quotes are valid for 30 days\n1. We never discount in August\n```', 'file');
    expect(a.lines.map((l) => l.text)).toEqual(['Quotes are valid for 30 days', 'We never discount in August']);
  });
});

describe('lines', () => {
  it('a sentence that leans on the one before stays with it; other scripts are read too', () => {
    expect(linesOf('Orders over 50 ship free. This holds for the EU only. Returns take 14 days.').map((l) => l.text)).toEqual([
      'Orders over 50 ship free. This holds for the EU only.',
      'Returns take 14 days.',
    ]);
    expect(linesOf('- हम सोमवार को माल भेजते हैं').map((l) => l.text)).toEqual(['हम सोमवार को माल भेजते हैं']);
  });
  it('what is about the person rather than the work is told apart', () => {
    for (const s of [
      'His wife works in the same building',
      'Takes medication in the morning',
      'Lives in Leeds',
      'Was born in 1990',
      'Votes for the greens',
    ])
      expect(readsAsPersonal(s), s).toBe(true);
    for (const s of [
      'Refunds within 14 days are accepted',
      'The company sells climbing shoes',
      'Reports go to the board on Fridays',
      'Prefers short answers',
    ])
      expect(readsAsPersonal(s), s).toBe(false);
  });
  it('a skill without a header is still one', () => {
    expect(skillOf('Do it like this.', 'house-style')).toEqual({
      title: 'House style',
      when: 'When the work is about house style',
      body: 'Do it like this.',
    });
  });
});

describe('what a person keeps asking', () => {
  it('the part that asks is told from what was pasted after it', () => {
    expect(headOf('Summarise this email for the board:\n\nDear all, the numbers are…')).toBe('Summarise this email for the board:');
    expect([...wordsOf('Compare the March 2026 rota with "North site" in rota_v3.xlsx')].sort()).toEqual(['compar', 'rota']);
  });

  it('finds nine kinds of work, each worded differently every time, among 44 other requests, and nothing else', () => {
    const asked: Asked[] = [];
    Object.values(KINDS).forEach((ways, k) => ways.forEach((text, i) => asked.push({ text, at: day(k + i * 7), files: [] })));
    OTHERS.forEach((text, i) => asked.push({ text, at: day(i * 2), files: [] }));
    const found = repeatsIn(asked);
    const kindOf = (t: string) => Object.entries(KINDS).find(([, ways]) => ways.includes(t))?.[0] ?? t;
    expect(found.map((f) => kindOf(f.text)).sort()).toEqual(Object.keys(KINDS).sort());
    // a wording too far from the rest may be missed; the work is found all the same, and its rhythm is said only where every one was
    expect(found.reduce((n, f) => n + f.times, 0)).toBeGreaterThanOrEqual(35);
    expect(found.filter((f) => f.times === 4).every((f) => f.every === 'week')).toBe(true);
  });

  it('replies inside one chat are not work that comes back; the same work asked on later days of one long chat is', async () => {
    const chatty = claudeChat(
      day(0),
      'Draft a quote for the north wall repair',
      [],
      [
        { at: day(0), text: 'Draft a quote for the north wall repair, shorter' },
        { at: day(0), text: 'Draft a quote for the north wall repair, friendlier' },
      ],
    );
    expect((await readArrival([fileOf('conversations.json', JSON.stringify([chatty]))])).repeats).toEqual([]);
    const long = claudeChat(
      day(0),
      'Check the daily till report against the deposits',
      [],
      [1, 2, 3, 4].map((n) => ({ at: day(n), text: 'Check the daily till report against the deposits' })),
    );
    expect((await readArrival([fileOf('conversations.json', JSON.stringify([long]))])).repeats[0]).toMatchObject({
      times: 5,
      every: 'day',
    });
  });
});
