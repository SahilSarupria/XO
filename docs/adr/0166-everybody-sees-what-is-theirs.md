# ADR 0166: Everybody has a page with what is theirs, and says there how far it is

Date: 2026-12-29. Status: accepted (engineering).

## Context

Whoever took something on often has no account where the notes are. Asking them all is the work of one person, every week.

## Decisions

1. **A page for each person** (`apps/api/src/meetings/page.ts`): what they said they would do, by when, and what was decided. Never what anybody else has to do.
2. **Four answers**: done, needs longer, stuck, not done after all. "Longer" asks until when, "stuck" what is in the way. It shows in the meeting at once, as news.
3. **The link is the key**: signed, of this meeting and this person; it closes with the meeting. No account, no script, no cookie.
4. **Letters are a whole job of the one engine** (ADR 0142): written from the notes, seen first with the page in a phone, and sent after a person's yes. Whoever is on
   no list with an address gets the link by hand.
5. **The log holds that something was agreed, changed or said, and how many**: no name, no word of it. A request of a person for their data covers meetings.

## What it does not do

No reminder by itself, no entry in anybody's calendar, no list of who is late for others to see.

## Evidence

`apps/api/test/meetings.test.ts`: the page shows nothing of anybody else, a changed link opens nothing, nothing goes before a yes, and the log holds no name. The page
was walked in Chrome without scripts.
