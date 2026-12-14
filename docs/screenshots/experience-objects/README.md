# Studio screenshots — Experience Objects (ADR 0093–0095)

Taken from a real running Studio (`npm run demo`, then `node scripts/demo/screenshots.mjs`) in headless Chrome, 1440×900,
against the seeded demo workspace (retaken after ADR 0095's changes) "Harbour Brokers (demo)": fictional policies, the Insurance Renewal Specialist XO and the
PolicyDesk application. No screen is mocked.

| File                             | Screen                                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| 01-home.png                      | Home                                                                                           |
| 02-home-dashboard.png            | Home, scrolled to the dashboard ("Your workspace")                                             |
| 02b-inbox.png                    | Approvals (Inbox)                                                                              |
| 03-chat.png                      | Chat (a new conversation)                                                                      |
| 04-installed-xos.png             | Settings → What XO can do → Expertise installed here                                           |
| 05-xo-try-decision.png           | An installed XO, with "Try a decision" answered (needs a person: a large premium)              |
| 06-applications.png              | Applications                                                                                   |
| 07-application-detail.png        | One application: what it can do (checked), how its data maps, what its events start            |
| 08-kept-versions.png             | Kept versions of how XO understands the business, with "Take in a kept version"                |
| 09-organisation-rules.png        | Knowledge → Your organisation's rules                                                          |
| 10-design-who-does-each-part.png | A new workflow design, with "Who does each part"                                               |
| 11-run-approval.png              | A run waiting for approval: what will be done, what is for a person, what was left out and why |

## Defects found while taking them

Fixed in the same change (ADR 0095 §WS1):

- **D1** A run of a workflow built from a goal that waited for approval did not appear on Home ("Needs you") or in the Inbox:
  both said nothing was waiting. They now list it (new `GET /workspaces/:ws/constructed-runs/waiting`).
- **D2** The approval of changes in another system read "Approving sends exactly ." with an empty list, and its buttons said
  "send": the rows to change, what was left out and why were not shown. It now lists the changes, the rows, what an XO said needs a
  person, and what was left out with the reason.
- **D3** Once any other workflow existed, workflows built from a goal disappeared from Workflows, and the "set up your first
  workflow" guide showed beside a workflow that existed.
- **D4** "for each eligible policy" was not read as a condition (only "for those who are eligible" was): the design would have
  created a quote for every policy. And approving that design taught XO that "eligible" is the business's word for policies.
- **D5** An installed XO's "needs a person" answer was not visible: such rows were silently not acted on. A decision may now say
  so (`needs_person`), and the approval names them under "For a person".
- **D6** PolicyDesk's quote entity was mapped onto the policy list ("Its quote records are your Policies") because a quote carries
  its policy's number. An entity that names a key now maps only to a list that holds that key.
- **D7** "Find a record in another system.: PolicyDesk" (stray full stop) in "Who does each part".

Recorded, not fixed here:

- **D8** Home's "Workflows" card says "No workflows have run yet" while a workflow built from a goal has run: it counts only
  compiled workflows' runs.
- **D9** A goal-built workflow is named "Work on Policies" whatever the goal says. (Fixed by G3: a design is named after its goal, in its own verb and object.)
- **D10** "Find policies due for renewal" adds a read ("Find a record in another system through PolicyDesk") the goal did not
  need: "find" is matched to the application's find operation. (Fixed by G3: a read in another system is added only when the
  clause names that system or asks for something the workspace's own list does not hold.)
- **D11** The Library card shows the package's id ("renewal_specialist") and its model capability's description rather than the
  package's own description.
- **D12** An organisation rule is shown with its raw condition (`product == 'Landlord'`).
- **D13** On the chat screen the sidebar still highlights "Home".
- **D14** The source list says "policies.csv — Not analysed" although XO reads it as the Policies list (the organisation model
  reads it; the older analysis has not run).
