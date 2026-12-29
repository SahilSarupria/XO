# Gaps register: handoff (19 December 2026)

This file is for whoever continues the production-readiness gaps register.

- The register is the Sheet "XO master gap register": https://claude.ai/artifact/XUDr3FqGeAUfocDzY9vnj1 (sheet "Register").
- The full progress log is the Project doc `claude/XO_IMPLEMENTATION_PROGRESS.md`.

## Where it stands

Register revision 44, 220 IDs:

- 106 are Closed.
- 64 are "Pushed: needs real-data test". Their code is in this branch; each still needs a run against real data or a real deployment. The Evidence column says what to test.
- 49 are Open.
- G2 is an epic.

The 49 open items:

- **34 code gaps, not started:**
  - C4, C9, C11, C14
  - K2, K5, K11
  - X1, X4, X5, X6, X8, X9, X13, X14, X19, X20, X21, X23
  - G2d, G2g
  - E4, E5, E6, E11
  - O2, O12
  - M6, M8, M9, M10
  - L6, L7, L10
- **15 process items**, which need people or outside parties rather than code: C2, S1, S2, S6, S16, S19, U14, E2, M1 to M5, M13, M14.

RT6 needs one more run. The 10,000-item drain was not run to the end; the 600-item default passes. To run it:

```
cd packages/workflow-runtime && XO_QUEUE_ITEMS=10000 node --import tsx --test test/job-queue.test.ts
```

## Rules

- One engine: Workflow IR on `@xo/workflow-runtime`. Do not add a second execution engine or a parallel registry.
- "The model proposes; XO validates."
- Domain agnostic: no pack words in `packages/*/src` or `apps/api/src`; the `domain-terms` test enforces this.
- No blockchain.
- Do not edit the frozen roadmaps: `P10_ENTERPRISE_TRUST_DECISIONS.md`, the master and runtime roadmap texts, and `docs/ROADMAP.md` (hash-guarded).
- Work one register ID per commit, with the message prefixed by the ID. Run `git pull --rebase` before pushing, and never force-push.

## Build and test

- Setup: `npm ci`, then `npx tsc -b tsconfig.json`. Node 22.
- The API resolves `@xo/*` from dist, so after editing a package run `npx tsc -b packages/<pkg>/tsconfig.json`.
- Package tests: `node --import tsx --test test/*.test.ts`.
- API tests: `cd apps/api && node --import tsx --test test/<name>.test.ts`.
  - TestServer: `.request(method, path, body, headers?)`.
  - Stop it with `.stop()`.
- Studio: `cd apps/studio && npx vitest run && npx tsc --noEmit -p .`.

## Guards that must stay green

- `apps/api/test/openapi-sync.test.ts`: every route needs an entry in `apps/api/src/openapi.ts`.
- `apps/api/test/authorization-audit.test.ts`: a mutating route a viewer may use goes in `OPEN_TO_ANY_MEMBER`.
- `apps/api/test/domain-terms.test.ts`.
- `packages/evaluation/test/limitations-owned.test.ts`: every KNOWN_LIMITATIONS bullet starts `- [ID]`.
- `npm run --silent eval -- --check --baseline evaluation/report.json`.
- After route changes, regenerate the SDKs from `apps/api`: `node --import tsx scripts/generate-sdks.ts`.

## Studio (20 December 2026)

Studio uses 401 of the API's 618 operations. Another 162 are not meant for Studio:

- 86 machine and operator routes
- 53 developer authoring routes
- 23 older routes that newer ones replaced

That leaves 55 operations a person should be able to use, about 20 features, that have no screen yet:

- Sign-in: password sign-in, set and change password, self-serve email sign-up.
- Workflow runs:
  - who approves a workflow's runs, and handing an approval to one person
  - a run's explanation and its step journal
  - overriding an XO's decision on a row, and the XO quality page
- Workflow changes:
  - upgrading a workflow to a new XO version, with the install preview
  - trying a rule on past work before stating it
  - a design's dry run
- Data and privacy: data-subject requests (record, search, export, correct, erase, close).
- Organisation admin:
  - the people directory
  - SCIM tokens
  - support access grants
  - billing details
  - organisation restore
  - sandbox workspaces
- Audit: the auditor bundle, the secret-read log, and audit-bundle verify.
- Usage: monthly model usage.
- Desks: creating a desk (ledger), its intake, and dashboard versions.
- C10: OpenAPI import.
- Approvals: the "my tasks" list, and withdrawing a change request on a standing approval.

Problems seen in the screenshots of every screen (gallery: https://claude.ai/artifact/6j1WBd6FV7vHC1wV1ByJQo):

- Fixed in d21f02d7: "Use this workflow" failed with a raw server error.
- Home's Workflows card says "No workflows yet" while Workflows lists two.
- Home's suggested questions dead-end when no model is set, though the answer is known without one.
- Approvals still says "XO does not email or push these to you yet" (InboxExtras.tsx); notices are emailed since U9.
- The suggested-workflow panel says "Every rule is approved" and "1 of 1 rule still needs approval" together.
- An installed XO's page opens under Sources → Connections, and the sidebar lights Sources, not XOs.
- On Activity, two sidebar items are lit at once. 'activity' and 'run' are in both the Workflows and Audit log entries in WorkspaceView.tsx.
- Builder → Platform is about 35,000 px tall.
- At phone width the Ask bar runs past the right edge and Send is cut off.

## The lasting edge (26 December 2026, branch `feat/lasting-edge`)

Four things that build up for a customer with use, made after an investor asked what stays XO's when models keep improving:

- ADR 0100: judgments people settled decide the same question without a model; learned rules; the workspace's own exam for any model;
  what each workflow does if the provider goes away. Studio: Knowledge, AI models; and the decisions inside a run.
- ADR 0101: another company answers a ledger's lines one by one, by link or from its own XO. Studio: Goals, Both sides.
- ADR 0102: goals XO measures every day until they are reached. Studio: Goals (a ninth item in the sidebar).

The second round, the same day, on what XO learns by acting and waiting:

- ADR 0103: what companies promised to pay, whether they did, and no reminder before the day. Studio: Goals, Promises.
- ADR 0104: two ways of following up compared by chance, with the money the better one brought in. Studio: Goals, Following up.
- ADR 0105: XO asks to send by itself what a person always approves, within what was approved. Studio: the same screen.

The third round, the same day, on proof: the better models write, the less a document proves on its own:

- ADR 0106: a sealed file of what companies owe, for someone with no account here. Studio: Goals, Proofs. Public: `/proofs/<token>`,
  `/proofs/check`.
- ADR 0107: past answers held against what was settled since. Studio: Knowledge, AI models.
- ADR 0108: everything a business settled in one file that still decides without XO. Studio: Settings, Privacy and data.

The fourth round, the same day, on what a business loses without noticing, and on being paid for what can be shown:

- ADR 0109: the rate agreed with each company, held against every line, old ones too. Studio: Goals, Agreed rates.
- ADR 0110: what rests on one person, notes for the next, handovers; a permission ends with whoever gave it. Studio: Knowledge, Handing
  over.
- ADR 0111: a month of results the customer accepts or strikes out, sealed when closed. Studio: Goals, Results. A plan can charge a share
  of them up to a cap (`results` in the plans file); none does, and that is the owner's to decide.

The fifth round, the same day, on work that comes back and on the firms that do it for many businesses:

- ADR 0112: due dates, who keeps each, and what shows it was done. Studio: Goals, Due dates; Home; the daily brief; a goal's number.
- ADR 0113: a firm's method offered to the clients that let it in, and what is late across them. Studio: Goals, Clients (only in a
  workspace that is a firm); Settings, Firms and clients.
- ADR 0114: a rule learned at one client offered to the others without that client's data, tried on each one's own answers first.

The sixth round, the same day, on what is decided outside every system and on whom to trust:

- ADR 0115: rows a rule left for a person, decided with a reason that is there the next time; a better rule where the decisions show one.
  Studio: Approvals, Exceptions; Home; the daily brief.
- ADR 0116: where each company is paid; a changed account waits until somebody confirms it another way, or until the company's own XO says
  so. Studio: Knowledge, Companies; Home; Goals, Both sides ("Where you are paid").
- ADR 0117: one page for each company, made from what the other parts hold.

The seventh round, the same day, on what other companies' assistants need and on what nobody notices:

- ADR 0118: one private address for each company, where a person or their assistant (Model Context Protocol) asks and is answered from the
  records; answers given once for everybody; the rest to a person. Studio: Approvals, Questions; Home. Public: `/ask/<token>`.
- ADR 0119: what we said we would do for another company, and whether we did. Studio: Goals, Promises; Home; the daily brief; handovers.
- ADR 0120: companies whose work usually comes and has stopped, and why. Studio: Knowledge, Companies; Home; the daily brief.

Left to do for the seventh round: set `XO_PUBLIC_API_URL` and try an address from a real Claude account; the pilot's biggest counterpart
as the first to ask; papers that usually arrive and did not, beside lines.

The eighth round, the same day, on the cost of leaving an assistant, for any kind of business:

- ADR 0121: what the team knows, a line at a time, with who said it and when, and how work is done here; read by XO and by every assistant
  the team uses. Studio: Knowledge, Team memory; Home; the daily brief; the take-out file.
- ADR 0122: bringing it from Claude, ChatGPT or any assistant, read in the browser and chosen line by line; what a person keeps asking,
  found without a model, starts a workflow. Studio: Knowledge, Team memory, Bring; Home on the first day.
- ADR 0123: XO in the assistant each person already uses, signed in as themselves, off until switched on; approvals stay in XO. Studio:
  Settings, Your assistant; `/let-in`. Public: `/inside`, `/inside/signin/…`, `/.well-known/oauth-…`.

Left to do for the eighth round: connect one real Claude account and one real ChatGPT account; read one real download of each; on an
instance behind its own proxy, pass `/.well-known/oauth-` on (`apps/studio/deploy/nginx.conf.example`).

The ninth round, the same day, on the last step of moving: letting go.

- ADR 0124: XO's result next to the one people get today, only what differs, a person says who was right, and a person lets XO take over.
  `packages/side-by-side`; Studio: Work, Side by side; Home; the daily brief; an assistant's own `compare_with_xo`.
- ADR 0125: a later download shows only what is new and what is still asked for elsewhere; copies for assistants as skills that XO knows
  again. Studio: Knowledge, Team memory and Bring.
- ADR 0126: lines in doubt are asked about, and assistants are told of the doubt until somebody answers. Studio: Knowledge, Team memory.

Left to do for the ninth round: compare one piece of real work three times with what a real Claude gives; upload one copy to a real Claude and
one to a real ChatGPT.

The tenth round, the same day, on what is still held elsewhere: finished documents, the work itself, and the address people write to.

- ADR 0127: a finished document is kept as the file it is, each figure is traced to where it came from, and a person puts right what is not
  true any more. `packages/made-from`; Studio: Knowledge, Finished documents, and Bring; Home; the daily brief; an assistant's
  `finished_document` and `keep_finished_document`.
- ADR 0128: the work still done elsewhere, what to move next, when a subscription renews and what would be lost. Studio: Workflows, Moving
  over, and Bring; Home; the daily brief.
- ADR 0129: people here write to an address of the business's own and are answered from its records. Studio: Settings, XO by email.
- Requests about a person's data now also reach what the seventh to ninth rounds keep (questions from outside, our own word, gone quiet,
  team memory, side by side), which they did not before.

The eleventh round, the same day, on what a person sees and can do in the chat, and on what is plugged into an assistant.

- ADR 0130: any app that offers a connector address is plugged in by that address; what XO looks up there is a document that stays up to date.
  `packages/look-ups`, `apps/api/src/plugs`; Studio: Sources, Apps, or the address pasted into the chat.
- ADR 0131: a question about the workspace's tables is answered with a picture XO works out itself; a word is asked about once; pictures are
  kept on Home. `packages/pictures`, `apps/api/src/pictures`; an assistant's `our_numbers`; Studio: the chat, Home, Knowledge, Team memory.
- ADR 0132: Home and the chat first, decisions in the chat, everything XO does on one page in drawings.

The twelfth round, the same day, on finding the means to what somebody wants.

- ADR 0133: a request becomes a want with parts to tap; the ways to it are tried on today's rows and shown best first; one tap sets one up as a
  workflow. `packages/ways`, `apps/api/src/ways`; Studio: the chat, a picture's "Do something", the news on Home. An aim can be a number of
  rows. A list brought again under the same name replaces the one before.
- ADR 0134: tell me when, for rows and figures; said once, and said when XO cannot look any more. `apps/api/src/watches`.
- ADR 0135: what XO finished, counted, and the unit a plan may charge by. `apps/api/src/work-done`.
- Put right on the way: a number followed by a word beginning with k or m ("over 80 members") was read as thousands or millions; a connected
  mailbox was not seen as a way to send when a goal's means were looked for.

The thirteenth round, 27 December 2026, on what people still go back to an assistant for: writing.

- ADR 0136: how this business writes, as rules of the team's memory that XO applies and checks; asked about once when the same change is made in
  two drafts. `packages/house-writing`, `apps/api/src/drafts/writing.ts`.
- ADR 0137: a message, a quote, a report, steps or a notice, with every figure from a record and what is missing left as a blank; then sent,
  taken as a Word file, used for everybody like this, or kept right. `packages/drafts`, `apps/api/src/drafts`; Studio: the chat and Home.
- ADR 0138: scheduled tasks of an assistant, read in the browser, shown as what they become here; a page at a set time; Monday to Friday as a
  schedule. `apps/api/src/watches/tasks.ts`; Studio: the screen for bringing things over.
- A page somebody used counts as a finished piece of work (ADR 0135).

The fourteenth round, the same day, on the commonest thing left to an assistant: a file to put right.

- ADR 0139: what is asked of a file becomes steps the program does, each kind of change with a switch and the file drawn from above; a list
  dropped without a word is looked at; what can be two things is asked; a new file is taken, or used here. `packages/list-work`,
  `apps/api/src/list-jobs`; Studio: the chat.
- ADR 0140: the same for the next file of that shape, written as the one before, and only what is new is asked. `apps/api/src/list-jobs/daily.ts`;
  Studio: Home and "What is running?".
- ADR 0141: any of several values of a column, and the oldest or newest few, everywhere conditions are read; days in letters to many people
  the way this business writes them.
- A list somebody took or kept once it was put right counts as a finished piece of work (ADR 0135). A download from an assistant dropped into
  the chat opens the screen for bringing things over.

The fifteenth round, the same day, on work of more than one step.

- ADR 0142: several steps said in one go are read as one job and seen as a line before anything starts; what is missing stands there as an
  outline; what was not understood is said on its step. `packages/whole-job`, `apps/api/src/whole-jobs/look.ts`; Studio: the chat.
- ADR 0143: everybody on the list walks the line; whoever is done is written to no more; a job is finished only when everybody is accounted
  for; it is kept by its name. `apps/api/src/whole-jobs/service.ts`, `daily.ts`; Studio: the chat, Home and "What is running?".
- The letters are workflows of the one engine, so approval, sending limits, the emergency stop and the meter hold for them unchanged.

The sixteenth round, the same day, on papers that are still typed off by hand.

- ADR 0144: papers dropped into the chat become a table, read on this machine, every value with its place on the paper; doubts are settled by
  looking at a cut-out. `packages/papers`, `packages/compiler/src/extraction/page-words.ts`, `apps/api/src/papers`; Studio: the chat.
- ADR 0145: a place is shown once by pointing; the next paper adds its own row. `packages/papers/src/teach.ts`, `apps/api/src/papers/daily.ts`;
  Studio: the chat, Home and "What is running?".
- "How much" is about the column that is called the total where a list has its parts as well. Erasure and correction (S3) now change what
  ADR 0131 to 0144 keep, which they only found before.

The seventeenth round, the same day, on what only other people can give.

- ADR 0146: what a list lacks is asked for from the people on it: said once in the chat, seen as a ring for each of them before anybody is
  asked, letters and reminders through the whole job. `packages/gather`, `apps/api/src/gather`, `apps/api/src/ask/gather.ts`; Studio: the chat.
- ADR 0147: a page for each without an account, held against what makes sense while they are there; answers into the list; one link for
  anybody, with a square to scan, and what they said added up. `apps/api/src/gather/page.ts`, `answer.ts`, `fill.ts`; Studio: the chat, Home and
  "What is running?".
- A list with gaps keeps its headings (`packages/understanding/src/profile.ts`). In a conversation, what is new stays in sight when a card
  further up grows.

The eighteenth round, the same day, on who does what, when, and with whom.

- ADR 0148: rotas, seats, slots, turns, groups and work handed out come from one engine: places, rules, a search, a second program that checks,
  and why something stays empty. `packages/placing`, `apps/api/src/placings`; Studio: the chat, a board with everybody on it.
- ADR 0149: said once; what is missing comes from the lists or is said to be taken for granted; what was used for nothing is said back; a model
  only says it again. `packages/placing/src/read.ts`, `apps/api/src/ask/placing.ts`.
- ADR 0150: what is said later changes as little as can be; everybody is told their own part, and after a change only those it changed for.
  `packages/placing/src/change.ts`, `apps/api/src/placings/letters.ts`, `send.ts`.
- ADR 0151: asked when they can, the same again, fair over plans that were used. `apps/api/src/placings/service.ts`; Studio: Home.
- A small list's names are no longer sent to a model with its headings (`apps/api/src/ways/model.ts`).

The nineteenth round, the same day, on plans that lead to a day.

- ADR 0152: steps with people and days, worked out from the front and from the day backwards; what a slip moves, and each change that still makes
  the day; nothing changes by itself. `packages/roads`, `apps/api/src/roads`; Studio: the chat, a rope from today to the flag.
- ADR 0153: a plan is pasted, dropped or said; what nobody said is asked with one tap each. `packages/roads/src/read.ts`,
  `apps/api/src/ask/roads.ts`. An assistant can hand one over (`apps/api/src/inside/tools.ts`).
- ADR 0154: what is said is done, also several things in one message; everybody says how far they are on a page of their own.
  `packages/roads/src/change.ts`, `apps/api/src/roads/letters.ts`, `page.ts`; Studio: Home and "What is running?".
- ADR 0155: how long steps took here, and the same again. `packages/roads/src/past.ts`.
- The audit log now says in words what was done with lists, papers, whole jobs, askings and plans (`apps/studio/src/domain/auditWords.ts`).

The twentieth round, the same day, on choosing between options.

- ADR 0156: what each option costs for the numbers at hand and which comes first by what counts, both worked out by programs; what would change it;
  people in no order. `packages/choosing/src/{cost,look,duel}.ts`.
- ADR 0157: options from tables, lists, mails, papers and sentences; gaps stay open, and only what could change the answer is asked.
  `packages/choosing/src/{read,facts,align,asks,change}.ts`, `apps/api/src/ask/choices.ts`. Studio: the chat (towers, tiles, one question at a time),
  Home, What is running.
- ADR 0158: decided by a person, kept with the reason, answered months later, looked at again on its day. `apps/api/src/choices`.
- ADR 0159: colleagues say what counts for them on a page of their own. Public: `/weigh/<token>`.
- A table that is pasted into the chat is shown as a table (`apps/studio/src/ui/Typed.tsx`).

The twenty-first round, the day after, on sums with one's own numbers.

- ADR 0160: a sum as named quantities, worked out by a program, turned round, with what moves it most and the curve. `packages/reckoning`.
- ADR 0161: read from a sentence or pasted formulas; what was not used is named; what may have been meant otherwise is asked; its numbers laid out as cards.
  `packages/reckoning/src/{terms,chain,ask,build,packs,doubt,sort,paper,change}.ts`,
  `apps/api/src/ask/sums.ts`. Studio: the chat (slope, bars, tiles), Home, What is running.
- ADR 0162: calculators of the team, figures out of its lists, Excel with formulas, two tools for assistants. `apps/api/src/sums`.
- ADR 0163: a price page for customers. Public: `/price/<token>`.

The twenty-second round, the same day, on what is agreed in meetings.

- ADR 0164: notes however they were written into what was decided, who does what by when and what is open; a second look that asks; no line lost.
  `packages/agreed/src/{read,rows,said,doubt,owner,names,days}.ts`, `apps/api/src/ask/meetings.ts`, `apps/api/src/meetings/model.ts`.
- ADR 0165: the next notes laid against what is open, what is said in between, the agenda, asked in any conversation and by any assistant.
  `packages/agreed/src/{series,change,words}.ts`, `apps/api/src/meetings/service.ts`; tools `what_we_agreed` and `keep_meeting`.
- ADR 0166: everybody's own page and the letters. Public: `/agreed/<token>`. `apps/api/src/meetings/{page,letters,store}.ts`.
- ADR 0167: the table in Forge; a file dropped without a word is read in the conversation. `apps/studio/src/ui/meetings`.
- Five older tests asked for the audit log at an address that does not exist, and so checked nothing; they check it now and all hold.

The twenty-third round, the same day, on how something is done and whether it was.

- ADR 0168: a checklist, instructions or a sentence into steps, each answered with what tells most; when it comes round; ideas to tap; changed by saying so.
  `packages/routines/src/{read,lines,limits,when,asked,change}.ts`, `apps/api/src/ask/routines.ts`, `apps/api/src/routines/model.ts`.
- ADR 0169: the page it is gone through on, one step at a time. Public: `/do/<token>`. `apps/api/src/routines/{page,store,service}.ts`.
- ADR 0170: the days, questions about them, suggestions with a yes, Excel; tools `our_routines` and `keep_routine`. `packages/routines/src/{wall,check,words}.ts`.
- ADR 0171: the wall of days, the reading line, what was raised and answered, rings for each new one. `apps/studio/src/ui/routines`.
- "What was done this month" did not name meetings that were kept (ADR 0164); it does now.

The twenty-fourth round, the same day, on what people keep track of.

- ADR 0172: a tracker from one sentence, a table, a spreadsheet or the page an assistant made; what was not said is said to be a guess.
  `packages/tracks/src/{read,wanted,bring,shape}.ts`, `apps/api/src/tracks/model.ts`, `apps/api/src/ask/tracks.ts`.
- ADR 0173: news is said and finds its line, in any conversation; which one is asked where two fit; a stage's other names are learned.
  `packages/tracks/src/{said,find,line,stage}.ts`, `apps/api/src/tracks/service.ts`.
- ADR 0174: questions, also those that name no list; late and still; the same list for pictures, letters, watches and jobs; tools `our_trackers` and `keep_track`.
  `packages/tracks/src/{asks,stand,words}.ts`, `apps/api/src/tracks/list.ts`.
- ADR 0175: stations with a dot for each line in Forge, and the pages for people outside. Public: `/where/<token>`, to add one and to see where it stands.
  `apps/studio/src/ui/tracks`, `apps/api/src/tracks/{page,file}.ts`.

The twenty-fifth round, the same day, on letters and contracts from others.

- ADR 0176: a paper read into what each side has to do, with its place in it; what nothing was read from is listed. `packages/small-print/src/{read,parties,turn,wanted}.ts`,
  `apps/api/src/small-print/{service,model,text}.ts`.
- ADR 0177: lengths of time as days that say what they were counted from; questions; kept papers on Home; letters back; tools `our_papers` and `keep_paper`.
  `packages/small-print/src/{times,term,stand,seek,asks,words}.ts`, `apps/api/src/ask/small-print.ts`, `apps/api/src/routes/print-routes.ts`.
- ADR 0178: two versions held against each other by a program. `packages/small-print/src/compare.ts`.
- ADR 0179: the line of days, the paper with its places lit, ribbons between two versions. `apps/studio/src/ui/prints`.

The twenty-sixth round, the same day, on what people say in their own words.

- ADR 0180: comments taken apart into things said, sorted into groups that stay, the serious ones first; what was not sorted is shown as such. `packages/voices/src/{read,tone,nouns,bring}.ts`,
  `packages/voices/src/lexicon`, `apps/api/src/voices/{service,model,bring}.ts`.
- ADR 0181: then and now, what was done about it, questions, corrections that hold, letters, a list for the rest of XO; tools `what_people_say` and `keep_words`.
  `packages/voices/src/{stand,book,asks}.ts`, `apps/api/src/ask/voices.ts`, `apps/api/src/routes/voice-routes.ts`, `apps/api/src/voices/list.ts`.
- ADR 0182: everybody as a figure in a crowd, their words one tap away. `apps/studio/src/ui/voices`.

Left to do for the twenty-fourth round: one real list of the pilot for four weeks, with how much of it was said and how much typed in; ten real trackers brought as
they are; a live model on requests in many words; several lines at once; the questions for people outside in one's own words; trackers in the file for leaving.

Left to do for the twenty-fifth round: twenty real letters and contracts of the pilot, each read by XO and by a person, with what was wrong counted; scans among them; a
live model on the sentences XO read nothing from; public holidays; kept papers in the file for leaving; changes with every party to an agreement of three.

Left to do for the twenty-sixth round: five real piles of the pilot (reviews, a staff survey, emails), each sorted by XO and by a person, with what stood wrong counted; a live
model on what was not sorted, measured the same way; the same words read in other languages; reviews fetched from where they are written, once a business has the right to; kept piles in the file for leaving.

Left to do for the twenty-third round: one real list of the pilot for four weeks, with what its people raise and how soon it is answered; ten real checklists read as
they are; a live model naming ideas; done ahead of its day; the page in the language of whoever opens it; lists in the file for leaving.

Left to do for the twenty-second round: the notes of ten real meetings of the pilot, read as they are, and how much of them is done by the next one;
a live model on notes without headings; notes in Hindi; meetings in the file for leaving.

Left to do for the twenty-first round: ten real sums of the pilot as its people say them; one real price page with how many ask and how many become
work; a live model on long stories; prices in steps and minimum prices; the price page in the language of whoever opens it.

Left to do for the twentieth round: three real choices of the pilot, from the quotes to the day they are looked at again; a live model on quotes in long
sentences; prices in steps.

Left to do for the nineteenth round: three real plans of the pilot from the first day to the last, with how often somebody says how far they are;
plans their people have from an assistant today, read as they are; a live model on plans in long sentences; days between two steps; the file for
leaving with plans, papers and rotas in it; the page in the language of whoever opens it.

Left to do for the eighteenth round: ten real plans of the pilot, with what was changed by hand before they were used; a live model on what the
words leave open, first and later; never alone, every other week, a weekend off in turn; the board in Hindi.

Left to do for the seventeenth round: ten real askings of the pilot, with how many answer and how long it takes; a public address and a real
mailbox; a live model on what the words leave open; each new one asked as they come, and again when a paper runs out; the page in the language
of whoever opens it.

Left to do for the sixteenth round: two hundred real papers of the pilot, with what stands on them typed by its people, before anything is
said of real papers; handwriting; Word files and emails as papers; a live model on what the words leave open; the new cards in Hindi.

Left to do for the fifteenth round: thirty jobs the pilot's people do in several steps, in their words; a live model on those the words leave
open; replies from a real mailbox ending a line; the new cards in Hindi.

Left to do for the fourteenth round: thirty files the pilot's people put right last month, with what they asked for in their words; a live
model on the requests the words leave open; the new cards in Hindi.

Left to do for the thirteenth round: thirty things the pilot's people wrote last month, asked for in their words on their lists; a live model's
pages, counted by how many figures were marked; one real download that holds scheduled tasks; the new cards in Hindi.

Left to do for the twelfth round: fifty requests the pilot's people would make, on their real lists; a live model on the ones the words leave
open; one real customer's view of the monthly count before a price is put to it; the new screens in Hindi.

Left to do for the eleventh round: one real app and its sign-in; the pilot's real files with twenty questions its people would ask; a live
model on the questions XO leaves to it; the new screens in Hindi.

Left to do for the tenth round: ten real finished documents, to see how many of their figures can be traced; one real mailbox with an address
for XO; one download that lists newer documents as links.

Left to do for the sixth round: the pilot's real papers, to see how many name an account XO can read; exceptions in installed XOs; the
bank's own look-up of an account holder's name, where a customer's bank offers it.

Left to do for the fifth round: one real firm with three of its clients; a file of due dates to bring in at once; firms and clients on
two instances.

Left to do for the fourth round: the pilot's real rates, one company first; reading rate tables out of an agreement into the list; tiers
and minimums; asking the first customers whether they would take a plan paid from accepted results.

Left to do for the third round: show a proof to one lender and one auditor and change it to what they need; set `XO_PUBLIC_API_URL` on
the instance customers use, or the file cannot name an address to check it at; the proof's pages in Hindi.

Left to do for the second round: a first test on the pilot's ledger (reminders against none, if the customer agrees); fair tests and
earned trust for workflows built from a goal; one live reminder sent under a permission from a real mailbox.

Left to do for the first, in order: run all three on the pilot's real month; let the exam cover an installed XO's own judgments; prepared answers
and connections between two instances; the answering page in Hindi. `goal-kinds/composed` in `evaluation/thresholds.json` has no goals
in its set, so one test in `packages/evaluation` (`harness.test.ts`, "the committed thresholds are valid") fails, as it did before
this branch.
