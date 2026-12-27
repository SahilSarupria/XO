/** ADR 0138: scheduled tasks told apart by shape, wherever a download or a person puts them. */
import { describe, expect, it } from 'vitest';
import { readArrival, readPasted } from '../../src/arrivals/read';
import { makeZip } from '../../src/arrivals/make-zip';
import { tasksIn, tasksInText } from '../../src/arrivals/tasks';

const file = (name: string, text: string) => new File([text], name);
describe('scheduled tasks in a download', () => {
  it('are read from a list, from a list inside something else, and from what a desktop app keeps', async () => {
    expect(tasksIn([{ name: 'A', cron_expression: '0 8 * * 1', prompt: 'Do it' }])).toEqual([
      { name: 'A', prompt: 'Do it', cron: '0 8 * * 1' },
    ]);
    expect(tasksIn({ version: 2, scheduledTasks: [{ id: 'weekly', cronExpression: '0 8 * * 1-5', enabled: true }] })).toEqual([
      { name: 'weekly', prompt: '', cron: '0 8 * * 1-5' },
    ]);
    expect(tasksIn([{ title: 'B', instructions: 'Say it', schedule: { type: 'weekly', day: 1, time: '09:00' } }])).toEqual([
      { name: 'B', prompt: 'Say it', when: 'every monday at 09:00' },
    ]);
    expect(
      tasksIn([
        { name: 'A project', prompt_template: 'x' },
        { uuid: 'u', full_name: 'Ann' },
      ]),
    ).toEqual([]);
    const a = await readArrival([
      file('scheduled-tasks.json', JSON.stringify({ tasks: [{ id: 'weekly', cronExpression: '0 8 * * 1' }] })),
      new File(
        [makeZip([{ path: 'scheduled-tasks/weekly/SKILL.md', text: '---\nname: weekly\n---\n\nSummarise last week.\n' }]) as BlobPart],
        'folder.zip',
      ),
    ]);
    expect(a.problems).toEqual([]);
    expect(a.tasks).toEqual([{ id: 't0', name: 'weekly', prompt: 'Summarise last week.', cron: '0 8 * * 1' }]);
    expect(a.howTos).toEqual([]);
  });
  it('are read from a list somebody pasted, and a memory is no task', () => {
    const t =
      '```\nname | when it runs | instructions\nMonday numbers | every Monday at 8 | Summarise last week | short\nNews | 0 7 * * * | Look for news\n```';
    expect(tasksInText(t)).toEqual([
      { name: 'Monday numbers', prompt: 'Summarise last week | short', when: 'every Monday at 8' },
      { name: 'News', prompt: 'Look for news', cron: '0 7 * * *' },
    ]);
    expect(readPasted(t, 'claude').tasks).toHaveLength(2);
    const m = readPasted('- She closes the shop every Friday at 5.\n- She likes short answers.', 'claude');
    expect(m.tasks).toEqual([]);
    expect(m.lines.length).toBeGreaterThan(0);
  });
});
