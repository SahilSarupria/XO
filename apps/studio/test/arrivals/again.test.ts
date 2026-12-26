/** ADR 0125: marks made in the browser, copies known again, and work still asked for elsewhere. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeZip } from '../../src/arrivals/make-zip';
import { markOfHowTo, markOfLine, newSalt, sha256 } from '../../src/arrivals/marks';
import { readArrival, skillOf } from '../../src/arrivals/read';
import { bytesIn, readZip } from '../../src/arrivals/zip';
import { sameWork } from '../../src/arrivals/repeats';
import { claudeChat, fileOf } from './make';

describe('marks', () => {
  it('is the hash everybody else makes, for any length and any alphabet', () => {
    for (const s of ['', 'abc', 'शिकायत का जवाब', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'long '.repeat(5000)])
      expect(sha256(s)).toBe(createHash('sha256').update(s).digest('hex'));
  });
  it('marks the same line the same, however it is punctuated, and differently for somebody else', () => {
    const [a, b] = [newSalt(), newSalt()];
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(markOfLine(a, 'Quotes are valid for 30 days.')).toBe(markOfLine(a, 'quotes are valid for 30 days'));
    expect(markOfLine(a, 'Quotes are valid for 30 days.')).not.toBe(markOfLine(a, 'Quotes are valid for 60 days.'));
    expect(markOfLine(a, 'Quotes are valid for 30 days.')).not.toBe(markOfLine(b, 'Quotes are valid for 30 days.'));
  });
});
const skill = (body: string, mark: string) =>
  `---\nname: reply-to-a-complaint\ndescription: "Someone writes that something went wrong"\nmetadata:\n  xo: "ht_0123456789abcdef0123"\n  xo-copy: "${mark}"\n---\n\n${body}\n`;
describe('a copy XO gave', () => {
  const body = 'Say sorry once.\n\nName the next step.';
  const mark = markOfHowTo('Someone writes that something went wrong', body);
  it('is known again in a zip, changed or not', async () => {
    const z = makeZip([{ path: 'reply-to-a-complaint/SKILL.md', text: skill(body, mark) }]);
    const [e] = await readZip(bytesIn(z));
    expect(e!.name).toBe('reply-to-a-complaint/SKILL.md');
    const back = skillOf(new TextDecoder().decode(await e!.read()), 'reply-to-a-complaint')!;
    expect(back.copyOf).toEqual({ id: 'ht_0123456789abcdef0123', mark });
    expect(markOfHowTo(back.when, back.body)).toBe(mark);
    const changed = skillOf(skill(`${body}\n\nOffer a voucher.`, mark), 'x')!;
    expect(markOfHowTo(changed.when, changed.body)).not.toBe(changed.copyOf!.mark);
  });
  it('is known where its description holds quotes and brackets', () => {
    const when = 'Someone says it was "not as agreed" or <late>';
    const inFile = when.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
    const t = `---\nname: x\ndescription: ${JSON.stringify(inFile)}\nmetadata:\n  xo: "ht_0123456789abcdef0123"\n  xo-copy: "${markOfHowTo(when, body)}"\n---\n\n${body}\n`;
    const back = skillOf(t, 'x')!;
    expect(markOfHowTo(back.when, back.body)).toBe(back.copyOf!.mark);
  });
  it('gives its lines back as lines, under their topics', async () => {
    const text = `---\nname: what-our-team-knows\ndescription: "What our company has written down"\nmetadata:\n  xo: "team-memory"\n  xo-copy: "abcdefabcdef"\n---\n\nThese lines were true when this copy was taken. Where the person says otherwise, the person is right.\n\n## Quotes\n- Quotes are valid for 60 days\n`;
    const a = await readArrival([fileOf('what-our-team-knows.zip', makeZip([{ path: 'what-our-team-knows/SKILL.md', text }]) as never)]);
    expect(a.howTos).toEqual([]);
    expect(a.lines.map((l) => [l.topic, l.text])).toEqual([['Quotes', 'Quotes are valid for 60 days']]);
  });
});
describe('work still asked for elsewhere', () => {
  const flows = [
    { name: 'Weekly supplier list', goal: 'Every Monday list the suppliers we have to pay this week from the open bills' },
    { name: 'Birthday notes', goal: 'Email every member on their birthday' },
  ];
  it('finds the work a request is about, and none where it is about something else', () => {
    expect(sameWork('Here are the open bills, list the suppliers we need to pay this week please', flows)?.name).toBe(
      'Weekly supplier list',
    );
    expect(sameWork('Draft a birthday email to our members', flows)?.name).toBe('Birthday notes');
    expect(sameWork('Translate this contract into Hindi', flows)).toBeUndefined();
    expect(sameWork('Thanks', flows)).toBeUndefined();
  });
  it('says on which days it was asked, and how new the newest chat is', async () => {
    const chats = ['2026-11-02', '2026-11-09', '2026-11-16'].map((d) =>
      claudeChat(`${d}T09:00:00Z`, 'List the suppliers we have to pay this week'),
    );
    const a = await readArrival([new File([JSON.stringify(chats)], 'conversations.json')]);
    expect(a.repeats[0]!.days).toEqual(['2026-11-02', '2026-11-09', '2026-11-16']);
    expect(a.stays.newest?.slice(0, 10)).toBe('2026-11-16');
  });
});
