# ADR 0181: Then and now, asked in any chat, and what was done about it

Date: 2026-12-29. Status: accepted (engineering).

## Context

A list of themes is read once. What a business wants from its comments is to do something and to see whether it helped, and to answer whoever took the trouble. In a
survey of September 2026 for a maker of surveys, 48% of 1,164 adults in Canada had left a company because it ignored what they told it.

## Decisions

1. **The next file goes on with the pile it belongs to** (same headings, or a person says so): new comments are added, the same ones are not counted twice.
2. **Two times are held against each other** (`packages/voices/src/stand.ts`), the last two months with at least five people in each. A difference that chance alone would
   often make (Fisher's exact test, one in ten) is called that, and not better or worse.
3. **"We fixed the wifi on 3 November"** is noted at its group. From then on what was said before that day is held against what came after.
4. **Questions are answered from the counts** (`src/asks.ts`), in any later conversation: how many of how many, who, which group, since when, the harshest one. What nobody speaks
   of is said. With several piles XO asks whose words are meant, unless only one of them knows.
5. **A person puts it right where it stands**: a group renamed, two joined, one comment moved or meant otherwise, a group of one's own. It is kept as words, so it holds for the
   next ones too.
6. **Letters are drafts.** One to whoever wrote something, quoting them; one to all, "you said, we did". A person finishes and sends them.
7. **For the rest of XO a kept pile is a list like any other** (`apps/api/src/voices/list.ts`): a line for each thing said, with what it is about and how it was meant. So pictures
   and watches work on it: "tell me when more than five complain about waiting".
8. **Any assistant asks the same pile** (`what_people_say`) and may hand words over (`keep_words`); keeping them is for a person.
9. **Each month a pile is used is one piece of work done.** Looking and asking cost nothing.

## Evidence

`apps/api/test/voices.test.ts`. Of 72 everyday questions about six piles nobody had tried, 35 were answered right and in full on the first
try, 16 missed some of the people or how they meant it, and 21 were answered with something else or not found. With a kept pile in the workspace, 30 questions for other parts of XO were tried: two were taken away wrongly, and are not any more.
