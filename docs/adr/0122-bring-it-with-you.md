# ADR 0122: Bringing it with you

Date: 2026-12-26. Status: accepted (engineering).

## Context

Claude and ChatGPT let a person download what they hold about them. The download is a file for keeping: Claude's cannot be read into another
Claude account, and nothing says what in it is worth having. In it are lines the assistant remembered, instructions it was given, documents
of projects, and hundreds of chats. The chats hold one more thing nobody lists: the work the person asks for again and again.

## Decisions

1. **The download is read in the person's own browser.** The API has no route that takes it. What is sent is what the person ticked, line by
   line, and nothing is ticked for them.
2. **Chats are never offered for sending.** They are read, in the browser, for what repeats. The page says how many stay where they are.
3. **Told apart by shape, not by file name.** The makers change file names and split large downloads. A file XO cannot read is named, and the
   rest is not lost for it.
4. **What reads as being about the person is set apart**: family, health, money, belief, home. It is a list of words, not a judgment, so
   the person sees every line either way.
5. **What a person keeps asking is found by the words requests share**, rare words counting more, with no model. One request counts for each
   chat and each day in it, so "make it shorter" is not work that comes back. It has to be asked on three days. A rhythm (every Monday,
   every month) is said only where most of the days show it.
6. **Each can become a workflow in the person's own words.** They go on writing it in the designer; the design is approved like any other.
7. **Without a download**, a question is given that any assistant answers with what it remembers, to paste. Some business plans offer no
   download to their members, and this works for those.

The bound for "the same request" was chosen on nine kinds of work, each worded four ways, hidden among published lists of requests people
wrote (the user-oriented and seed tasks of Self-Instruct, 427 in all, and 1,500 drawn from Alpaca). At 0.35 it found all nine and
nothing among the 427. Among the 1,500 it found 17 groups, which are kinds of text chores asked for several times there.

## What it does not do

Fetch the download: only the person can ask for it. Bring files that were uploaded to chats, because the downloads do not hold them. Read
a download in the form for files over four gigabytes. Find a repeated request that never uses the same words.

Evidence: `apps/studio/test/arrivals/read.test.ts`, `apps/studio/test/ui/bring-assistants.test.tsx` (nothing is sent while reading, and no
chat ever is).
