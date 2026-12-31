/**
 * M6 — the help centre's articles, in plain words for the people who use XO (not developers). Each says what to do, where in
 * Studio to do it, and what XO does and does not do. Words of the screens are the screens' own (Home, Approvals, Workflows,
 * Sources, Knowledge, Activity, Settings), so a reader can find each place from the article.
 *
 * An article is sections of paragraphs, numbered steps and points. Nothing here is a promise the product does not keep: when the
 * product changes, the article changes with it (studio test `help-centre.test.tsx` checks every place an article names exists).
 */

export interface HelpSection {
  readonly heading: string;
  readonly paragraphs?: readonly string[];
  /** Numbered: things to do in order. */
  readonly steps?: readonly string[];
  /** Bulleted. */
  readonly points?: readonly string[];
}

export interface HelpArticle {
  readonly id: string;
  readonly title: string;
  /** One sentence, shown in the list and under the title. */
  readonly summary: string;
  readonly group: 'Start here' | 'How XO works' | 'Your data' | 'Running XO';
  readonly sections: readonly HelpSection[];
  /** Places in Studio the article sends people to (checked against Studio's places). */
  readonly places: readonly string[];
  readonly related: readonly string[];
}

export const HELP_GROUPS = ['Start here', 'How XO works', 'Your data', 'Running XO'] as const;

export const HELP_ARTICLES: readonly HelpArticle[] = [
  {
    id: 'getting-started',
    title: 'Getting started',
    summary: 'From signing in to your first workflow that runs, in about an hour.',
    group: 'Start here',
    places: ['Home', 'Sources', 'Knowledge', 'Workflows', 'Approvals'],
    related: ['how-xo-decides', 'approvals', 'connecting-systems'],
    sections: [
      {
        heading: 'What XO is',
        paragraphs: [
          'XO learns how your business works from your own documents (procedures, rate sheets, registers, letters) and builds workflows that do that work: reading what comes in, deciding what the rules decide, and asking a person wherever the rules do not settle it.',
          'Nothing is sent, paid or changed outside XO until a person has approved it, or has set a standing approval for exactly that kind of action.',
        ],
      },
      {
        heading: 'Your first workflow',
        steps: [
          'Sign in, and create a workspace for your team (one per business or department).',
          'In Sources, add the documents that describe the work: upload them, or connect a folder, a drive or a mailbox so new ones arrive by themselves.',
          'Open Knowledge to see what XO understood: the rules, the steps and the words it found, each with the sentence it came from. Correct anything it got wrong, and approve what is right.',
          'In Workflows, start a new workflow from a goal in your own words (for example, “chase the payments that are overdue”). XO proposes the steps from what it knows.',
          'Preview it. A preview shows exactly what each step would do, with nothing sent.',
          'Start it. Anything that needs a person waits in Approvals.',
        ],
      },
      {
        heading: 'Where things are',
        points: [
          'Home: what needs you now, and the day’s brief.',
          'Approvals: everything waiting for a person, oldest first.',
          'Workflows: your workflows, the Library of XOs (ready-made expertise you can add) and each workflow’s pilot.',
          'Sources: your documents and the connections that bring them in.',
          'Knowledge: what XO knows, and what waits for your review.',
          'Activity: what has run, and the audit log of who did what.',
          'Settings: the workspace, its members, privacy and data, and appearance.',
        ],
      },
      {
        heading: 'Ask XO',
        paragraphs: [
          'The Ask bar answers questions about your own work (“what is waiting for me?”, “why was this held?”) from what XO recorded, and says where each answer comes from. When it does not know, it says so.',
        ],
      },
    ],
  },
  {
    id: 'how-xo-decides',
    title: 'How XO decides',
    summary: 'Rules from your documents decide; a person decides the rest. XO never guesses.',
    group: 'How XO works',
    places: ['Knowledge', 'Approvals', 'Activity'],
    related: ['approvals', 'privacy', 'getting-started'],
    sections: [
      {
        heading: 'Rules decide, the same way every time',
        paragraphs: [
          'When XO reads your documents it turns their rules into decisions it can run: “a renewal is due 30 days before expiry”, “a difference of up to 1 is rounding”. Given the same facts, a decision gives the same answer every time, and it can show which rule gave it.',
          'Each decision has an outcome for a person. When a rule says a person must look (a large amount, an unusual case), or when the facts are not enough to decide, the case goes to Approvals instead of being decided.',
        ],
      },
      {
        heading: 'When a model reads text',
        paragraphs: [
          'Some facts arrive in free text: an email, a scanned letter. XO may ask an AI model to read them, and it then checks the answer. A fact must be quoted from the text it came from; a fact the text does not contain, or two answers that disagree, are not used. The case goes to a person.',
          'A model never makes the decision. It reads facts; the rules decide.',
        ],
      },
      {
        heading: 'When a document changes',
        paragraphs: [
          'When you add a new version of a document, XO reads again only the parts that changed and takes the rest from its earlier reading, so a long document with one corrected page is ready in moments. What it makes is exactly what it would make reading everything again. The XO’s Knowledge tab says how much it read again.',
          'Every analysis comes with a signed record: which document XO read (by its fingerprint), which version of XO read it, and what it found. “Check the signed record” confirms the signature is this server’s and that nothing stored has changed since; anyone can also check the downloaded record with the server’s public key, without XO.',
        ],
      },
      {
        heading: 'What XO will not do',
        points: [
          'Guess between two equally likely answers (for example, which of two invoices a payment is for). It asks.',
          'Send, pay or change anything outside XO without a person’s approval or a standing approval set for exactly that action.',
          'Hide why. Every run in Activity shows each step, the rule or the person behind it, and the documents it read.',
        ],
      },
      {
        heading: 'Stopping everything',
        paragraphs: [
          'A workspace admin can pause the workspace’s workflows at once. Work in progress stays where it is and carries on when the pause is lifted; nothing is lost and nothing is sent while paused.',
        ],
      },
    ],
  },
  {
    id: 'approvals',
    title: 'Approvals: deciding what waits for you',
    summary: 'What lands in Approvals, how to decide it, and how standing approvals save time.',
    group: 'How XO works',
    places: ['Approvals', 'Home'],
    related: ['how-xo-decides', 'roles'],
    sections: [
      {
        heading: 'What waits for you',
        points: [
          'A step a workflow will not take without a person: a letter to send, a payment, a change in another system.',
          'A case the rules did not settle, with what XO found and what it needs to know.',
          'A document XO could not read with confidence.',
        ],
      },
      {
        heading: 'Deciding',
        steps: [
          'Open the item. It shows what XO proposes, the facts it rests on and the documents they came from.',
          'Approve it, change it and approve, or turn it down with a reason.',
          'XO carries on from there, and the decision, with who made it and when, is kept in the audit log.',
        ],
      },
      {
        heading: 'Standing approvals',
        paragraphs: [
          'When the same kind of action keeps coming up, an admin can approve it in advance for one workflow’s action, within limits (how many items a run, how many items and runs in a period). XO then acts within those limits and asks for anything outside them. A standing approval can be ended at any time.',
        ],
      },
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy in plain words',
    summary: 'What XO keeps, who can see it, what a model sees, and how to remove it.',
    group: 'Your data',
    places: ['Settings'],
    related: ['roles', 'how-xo-decides'],
    sections: [
      {
        heading: 'What XO keeps',
        paragraphs: [
          'XO keeps the documents you give it, what it understood from them, your workflows and their runs, and the audit log. They are kept in your workspace and nobody outside its members can see them.',
          'Settings, Privacy and data, How long XO keeps things, says how long runs, previews and conversations are kept. Past that, they are removed.',
        ],
      },
      {
        heading: 'What an AI model sees',
        paragraphs: [
          'Before anything goes to a hosted AI model, XO replaces names, addresses, phone numbers and identifiers with their kind, so the model never sees them. You can add values to protect, and check any text, in Settings, Privacy and data, What XO keeps from AI models.',
          'An admin chooses the model and, in Data residency, the region it must run in. XO refuses a model outside that region.',
        ],
      },
      {
        heading: 'Who can see what',
        paragraphs: [
          'Every member has a role (Admin, Publisher, Reviewer or Viewer), and each role sees and does only what it includes. The audit log records who did what, and it cannot be changed without that showing.',
        ],
      },
      {
        heading: 'Who XO may email',
        paragraphs: [
          'Settings, Privacy and data, Who XO may email, lists the addresses and domains XO may write to. It writes to nobody else.',
        ],
      },
      {
        heading: 'Removing your data',
        points: [
          'A person whose data XO holds can ask to see it, correct it or have it erased. Ask your workspace admin: XO finds what it holds about the person, and exports, corrects or erases it, with a due date for each request.',
          'The workspace’s owner can delete the whole workspace, and receives a signed certificate of what was deleted and when.',
        ],
      },
    ],
  },
  {
    id: 'roles',
    title: 'Members and roles',
    summary: 'Who can do what in a workspace, and how to invite people.',
    group: 'Running XO',
    places: ['Settings'],
    related: ['privacy', 'approvals'],
    sections: [
      {
        heading: 'The four roles',
        points: [
          'Admin: everything, including members, settings, privacy, standing approvals and pausing the workspace.',
          'Publisher: builds and runs workflows, adds documents and XOs, and records results.',
          'Reviewer: reads everything and reviews XOs and the audit log, without changing the work.',
          'Viewer: reads, asks XO and answers a pilot’s survey.',
        ],
      },
      {
        heading: 'Inviting someone',
        steps: [
          'In Settings, open the workspace’s members.',
          'Make an invitation link with the role they need, and send it to them.',
          'They join when they open it and sign in. You can take a link back before it is used.',
        ],
      },
      {
        heading: 'When something is greyed out',
        paragraphs: [
          'A button your role does not include is shown greyed out, with the reason when you point at it. Ask a workspace admin if you need it.',
        ],
      },
    ],
  },
  {
    id: 'connecting-systems',
    title: 'Connecting your systems',
    summary: 'Bring documents in by themselves, and let workflows act in the systems you use.',
    group: 'Running XO',
    places: ['Sources', 'Workflows'],
    related: ['getting-started', 'how-xo-decides'],
    sections: [
      {
        heading: 'Bringing documents in',
        paragraphs: [
          'In Sources, Connections, connect a mailbox, a calendar, a drive or a folder on a computer. New documents arrive by themselves, and XO reads each once. XO only reads them: it never sends, moves or deletes anything where they live.',
          'Google Drive, OneDrive and SharePoint, and Outlook or Microsoft 365 mail tell XO when something new arrives, so it reaches XO moments later rather than at the next sync. Other mailboxes and calendars are checked on the schedule you choose.',
          'From the mail and calendars it holds, XO can propose the work that repeats, who it is done with, deadlines and what the team promised, each with the words it came from. Nothing is acted on until you confirm it.',
        ],
      },
      {
        heading: 'Documents in Hindi and other Indian languages',
        paragraphs: [
          'XO reads documents written in Hindi, in Marathi, and in a mix of Hindi and English, as it reads English ones: labels such as “ग्राहक का नाम” or “Policy संख्या”, amounts in rupees, digits written as १२३, and dates such as “१५ दिसंबर २०२६”. Dates and digits in Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada and Malayalam are read too.',
          'You can also ask in Hinglish or Hindi: “inbox kholo”, “last run dikhao”, “har client ko reminder bhejo”.',
        ],
      },
      {
        heading: 'Systems your workflows use',
        paragraphs: [
          'A workflow that sends, records or looks something up in another system (a spreadsheet, a CRM, an accounting system, a chat app) does it through a connection. Choose the system you use from the list, give its sign-in once, and say which of its actions XO may take. XO checks each action before it is used, and an action that moves money needs its limits first.',
          'After a change, XO reads it back from the system where it can: a record it added, a message it posted in a channel. Something that does not read back as XO sent it goes to a person, and XO does not try it again.',
          'Secrets you give are sealed and never shown again, not even to admins.',
        ],
      },
      {
        heading: 'Filing documents into your drive',
        paragraphs: [
          'A workflow can file the documents it works on into your own Google Drive or OneDrive, for example “file each member’s certificate into the Certificates folder in our Google Drive”. Connect the drive once under Settings, Connected accounts, File documents into a drive.',
          'Nothing goes until a person approves exactly which documents go into which folder. XO makes its own folders in the drive, reads each file back to check its name, size and contents arrived as sent, and never files the same document into the same folder twice. On Google Drive, XO sees only the folders and files it made.',
        ],
      },
      {
        heading: 'Applications that describe themselves',
        paragraphs: [
          'An application your business uses can describe itself to XO: what it keeps, what it can do and what it tells XO. Someone who manages the workspace attaches it under Settings, Your systems, with its address and key. What it can do arrives not checked, and each action is checked before XO uses it.',
          'An application can also say it does something none of XO’s own capabilities describes, such as awarding loyalty points. XO holds that to the same rules as everything else: a person approves it every run, XO does it once per row, checks afterwards that it happened, and never lets it move money. Nothing uses it until a manager has read what it takes, what it gives and how XO checks it, and accepted it. If the application later changes it, it waits for review again.',
          'XO looks for changes in each application every hour, or as often as a manager sets, from every 15 minutes to once a day. Nothing changes until a manager applies what XO found.',
        ],
      },
    ],
  },
  {
    id: 'ready-made-xos',
    title: 'Ready-made XOs, and writing your own',
    summary: 'Add expertise that others have written, write your own without code, and know who has checked it.',
    group: 'How XO works',
    places: ['Workflows'],
    related: ['how-xo-decides'],
    sections: [
      {
        heading: 'What an XO is',
        paragraphs: [
          'An XO (Experience Object) is a package of expertise: the knowledge, rules and checks of a professional desk, tested on cases with known answers. Your workflows can decide with it.',
        ],
      },
      {
        heading: 'Adding one',
        steps: [
          'In Workflows, open the Library.',
          'Under Ready-made XOs, open one to see what it decides, its limits and sources, and what a reviewer checks.',
          'Add it to the workspace. It is installed and its decisions are ready for your workflows.',
        ],
      },
      {
        heading: 'Finding one',
        paragraphs: [
          'Search the Library by what you need done, in your own words: “an expert in acquisitions”. XO looks at what each XO is built from — what it can do, what it covers, the decisions it makes and what it knows — and puts first the ones that match best, that can be trusted most here (signed by their author and a reviewer, tested on your model), and that your model can use most of. Each one says why it was found. Its own description counts for little, so an XO cannot climb by repeating words in it.',
        ],
      },
      {
        heading: 'From other organizations',
        paragraphs: [
          'An organization whose XO server shares a catalogue can give you its address and a token. A workspace admin connects it under Other XO registries in the Library; then you can search it by what you need done, bring an XO in and install it with the XOs it needs, see newer versions of what you installed, and publish your own XOs there with a publish token. XO checks everything it brings in before it is added here.',
          'Owners and admins of an organization on a server that hosts catalogues share theirs under the organization’s XO catalogue: its address, whether anyone or only servers with a token can read it, and the tokens, each shown once and revocable at once.',
        ],
      },
      {
        heading: 'Buying and selling XOs',
        paragraphs: [
          'An XO in another organization’s catalogue may be paid for: per seat (each workspace that uses it takes one) or once for your whole organization. Its price, what its license lets you do (share it on, build on it, train models on what it answers, where it may not be used) and who is paid from each sale are shown before you buy. A workspace admin buys the license; you pay at the catalogue’s payment page, and XO checks the license it is given before bringing the XO in.',
          'To sell, an organization’s owners and admins set each XO’s license under Licenses and royalties: free or paid, the price, the terms, and the share of each sale that goes to each author, reviewer or contributor (the shares add up to 100%). Every sale is recorded in a ledger in which each entry is linked to the one before, so a changed entry shows. It lists what each person has earned, been paid and is still owed. Send them their money by bank transfer, then record the payout with its reference. A license can be revoked, or refunded, which also takes its shares back. On a server taking test payments, orders are paid at once and nothing is charged.',
        ],
      },
      {
        heading: 'Partners who write and resell XOs',
        paragraphs: [
          'A catalogue’s owners can let a consultancy or professional firm write XOs and resell them there. Under Partners they offer the firm an agreement: the share of each sale the catalogue keeps, the name prefix the firm’s XOs use (only the firm publishes under it), and how long it lasts. The firm gets the agreement and a one-time code, and signs it from its own XO server, under Join a catalogue as a partner in the Library. Both servers have then signed the same agreement.',
          'The firm then writes its XOs as anyone does (Written here in the Library), publishes them to the catalogue, and sets their price and who is paid from each sale. It sees its sales and what its people are owed. Each sale pays the catalogue its share first. Ending the agreement stops new sales; licences already bought keep working.',
        ],
      },
      {
        heading: 'Weight adapters for local models',
        paragraphs: [
          'If you have trained a LoRA adapter on a model your own server runs, it can travel with an XO you write: open the XO, choose Local models, and add the file with the name of the model it was trained on (as your Ollama server names it, such as llama3.2:3b). Only safetensors and GGUF files are taken, because they hold numbers and nothing that runs; a file that is not a sound adapter is refused, and you are told why.',
          'When the XO is used with exactly that model on a local Ollama server, XO makes the adapted model there once and asks it; its tests on your model show whether the adapter was applied. With any other model — another local model, or a hosted one — the XO is used without the adapter, and the reason is shown. Adding or removing an adapter changes the XO, so it is signed again before it is published.',
        ],
      },
      {
        heading: 'Trusting the people another organization vouches for',
        paragraphs: [
          'A workspace that uses an XO only when its author and a different reviewer have signed it needs to know whose keys to trust. Instead of registering every person’s key itself, it can rely on a catalogue’s trust list: the people that catalogue’s owners vouch for. Under Settings → Trust and signing, choose a connected catalogue and Rely on its list. XO checks the list’s signature and remembers the keys it was signed with; a later list signed by anyone else, or older than the one it has, is refused.',
          'XO reads each list again on its own, and you can read one again at any time. A list it could not read in time stops counting until it can, so the XOs that rely on it stop deciding rather than trust out-of-date keys. A catalogue’s owners vouch for people under Signers we vouch for, and revoke a key in one of two ways: retired (no longer used: XOs installed before stay trusted) or compromised (someone else may have it: nothing it signed is trusted anywhere, at each workspace’s next read).',
        ],
      },
      {
        heading: 'Mirroring other catalogues',
        paragraphs: [
          'An organization’s catalogue can mirror another: under Mirrors and peers, give the other catalogue’s address (and a read token if it is private), then sync it. XO brings in each XO the other holds and this one does not, checks it as it would one published here, and keeps it exactly as it was, so its signatures are still its publisher’s; each one says where it came from. A version this catalogue already holds with other content is never replaced, and paid XOs are not copied: their licenses are bought from where they were published.',
          'A catalogue can also name the catalogues it federates with, so that other servers find them through it. In the Library, Check it follows the XO protocol runs the protocol’s checks against a connected registry: it describes itself, its index matches what it lists, every package it serves is the one it lists, and a private one refuses anyone without a token.',
        ],
      },
      {
        heading: 'Checking an XO’s score',
        paragraphs: [
          'An XO in another organization’s catalogue may show a score: how often its own test suite was answered right with it and without it, on a model. A score its publisher published is self-reported. Anyone who reads the catalogue can challenge it with cases of their own, each with the answer it should get. One of the catalogue’s verified runners — another organization’s server, never the publisher’s — then re-runs the publisher’s own tasks and your cases on the same model, and signs what it measured.',
          'If the claim does not reproduce, or the XO scores well below it on your cases (by more than the catalogue’s tolerance, 3 points unless its owners set another), the challenge is upheld: the claim is overturned and the re-measured score stands, marked as certified. Otherwise the claim stands, marked as reproduced. Nothing is removed: every score, re-run and outcome stays in the XO’s history, and each challenger’s record is public. A server becomes a verified runner when a catalogue’s owners make it a runner token with its signing key, shown under Re-run other organizations’ scores in the Library.',
        ],
      },
      {
        heading: 'When an XO needs others',
        paragraphs: [
          'Some XOs build on others: a claims desk may need a set of policy rules and a fraud check. When you install one, XO shows which others it brings with it and at which versions, chosen so that they all fit together and nothing already installed stops working. Installing it again later gives exactly the same versions, because XO records them; choose “Use the newest versions instead” to take newer ones on purpose.',
          'XO will not install one that, through the others it needs, needs itself, and it will not uninstall one that another installed XO still needs.',
        ],
      },
      {
        heading: 'Who has checked it',
        paragraphs: [
          'Each ready-made XO says whether a practising professional has signed it off. One marked “Awaiting sign-off” was drafted from public rules and has not been checked yet. A workspace that takes only signed XOs will not add it until it is signed.',
        ],
      },
      {
        heading: 'Writing your own',
        steps: [
          'In the Library, under Written here, choose Write an XO and give it a name, or choose Make your own version on a ready-made one.',
          'Say what it is for and what it does not do, then the knowledge it rests on.',
          'In Decision, list the facts it looks at and build its checks: each asks one question, yes goes one way and no the other, until an outcome. Or let XO interview you in Interview: it asks about cases one at a time, builds the decision from your answers, and checks it on fresh cases you answer without seeing its answer.',
          'Add safety rules: an answer it must never give, or one to warn about.',
          'Add at least three worked examples, each with the outcome you expect. They are its tests, and it cannot be published until each gives its outcome. Save to run them, and try it on rows in Preview.',
          'In Sign and publish, set up signing on your device and sign it as its author. A second person opens it and signs it as its reviewer. Then publish it and install it.',
        ],
        paragraphs: [
          'Your signing key is made by your browser and never leaves it: XO keeps only its public half. Any change after signing needs signing again, because the signature was over what it said before.',
        ],
      },
      {
        heading: 'On each of your models',
        paragraphs: [
          'An XO says what it gives each kind of model: its knowledge, guidance and worked examples. In the Library, open an XO and look under On each of your models to see what your main and fallback models are given, or why it cannot be used with one. XO never asks a model the XO is not made for to answer in its name.',
          'Choose Run its tests on each model to compare them. If their answers are more than 3 points apart, XO says so and lists the tasks they disagree on. Its decisions are made by XO itself and are the same on every model.',
        ],
      },
      {
        heading: 'When a person confirms each answer',
        paragraphs: [
          'Some XOs answer with your workspace’s model, and their author asks that a person confirms each answer. A run of a workflow using one stops at that step: open it, read each drafted answer and what it rests on, change any that is wrong and say why, then choose Confirm these answers. Nothing after the step uses an answer until you do. If you choose Don’t use them, every answer stays blank and says why.',
          'Each row then shows the answer you confirmed, what the model drafted, and who confirmed it.',
        ],
      },
      {
        heading: 'When it gets a decision wrong',
        steps: [
          'Open the run, then What the XOs decided, row by row. On the row it got wrong, choose Correct this decision, pick what it should have been, and say why if you like.',
          'In Settings, under Capabilities and Expertise installed here, open Corrections and its next version on the XO. Where two or more corrections agree, XO proposes the check that would have got them right, in words, and shows its own tests and the corrections before and after.',
          'Choose Open as a draft. The next version is a draft under Written here, with the corrections as examples. It is signed, published and installed like any other, and your workflows move to it only when someone chooses to.',
        ],
      },
    ],
  },
  {
    id: 'measuring',
    title: 'Measuring how XO is doing',
    summary: 'Each workflow’s progress, and a pilot measured against how you worked before.',
    group: 'Running XO',
    places: ['Workflows', 'Activity'],
    related: ['getting-started'],
    sections: [
      {
        heading: 'How it is going',
        paragraphs: [
          'Each workflow’s page shows what it handled, how much by itself, how long things took from arrival, and every success criterion with what it was measured from. A criterion nobody has measured says so; nothing is shown as met that was not measured.',
        ],
      },
      {
        heading: 'A pilot',
        steps: [
          'On the workflow’s Pilot tab, an admin records how the team worked before XO: hours a month-end took, days to close a month, errors caught and made.',
          'During the pilot, the team logs its hours and the day each month closes, and answers a short survey.',
          'The pilot report compares each measure with the baseline and says which way the pilot’s rules point: convert, extend or stop. Record it weekly.',
        ],
      },
      {
        heading: 'A case study and the return',
        steps: [
          'Under the pilot report, open Case study and return. Enter XO’s price a month, and if you like the cost of a mistake and a one-off cost of starting.',
          'XO works out the return from what the pilot measured: the hours the team logged against its baseline, fewer mistakes, the running cost. Anything you entered is shown as assumed; a number the pilot has not measured is listed as missing, never guessed.',
          'To publish it, an admin records the customer’s agreement: to be named, or described in words they chose, who agreed and when. Withdrawing it stops publishing at once.',
          'Download the case study to send it, or download it as data for the public site.',
        ],
      },
    ],
  },
];

export const articleById = (id: string): HelpArticle | undefined => HELP_ARTICLES.find((a) => a.id === id);

/** The articles matching every word of a search, best first (title, then summary, then body). */
export function searchHelp(query: string): readonly HelpArticle[] {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);
  if (words.length === 0) return HELP_ARTICLES;
  const body = (a: HelpArticle) =>
    a.sections
      .flatMap((s) => [s.heading, ...(s.paragraphs ?? []), ...(s.steps ?? []), ...(s.points ?? [])])
      .join(' ')
      .toLowerCase();
  return HELP_ARTICLES.map((a) => {
    const t = a.title.toLowerCase();
    const s = a.summary.toLowerCase();
    const b = body(a);
    if (!words.every((w) => t.includes(w) || s.includes(w) || b.includes(w))) return undefined;
    const score = words.reduce((n, w) => n + (t.includes(w) ? 4 : 0) + (s.includes(w) ? 2 : 0) + (b.includes(w) ? 1 : 0), 0);
    return { a, score };
  })
    .filter((x): x is { a: HelpArticle; score: number } => x !== undefined)
    .sort((x, y) => y.score - x.score)
    .map((x) => x.a);
}
