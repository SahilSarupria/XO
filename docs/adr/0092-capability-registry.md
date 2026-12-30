# ADR 0092 — The capability registry: what a business needs first, then the means, on the one engine

- Status: accepted (owner direction, 12 Dec 2026: "build the external capability registry … connect everything to generalized
  workflow synthesis … through the existing canonical Workflow IR and runtime; do not create a second execution engine")
- Builds on: ADR 0011 and 0082 (one engine), ADR 0014 (one approval primitive), ADR 0015 (effects through adapters), ADR 0048
  (emergency stops), ADR 0090 (goal planning), ADR 0091 (the organisation model)
- Workstream: goal planning. The frozen master and runtime roadmaps are unchanged.

## Context

The goal planner could compose XO's own steps (ADR 0090), and the organisation model says what a business keeps (ADR 0091). Two
gaps remained:

- **Nothing described what a system can do in a form XO could reason over.** "Verify the payment", "update their record in the
  CRM" and "pay the supplier" were matched against a hard-coded list of things XO cannot do (`NOT_POSSIBLE`).
- **A business's own systems could not be used without writing an adapter for each one.**

## Decisions

1. **A capability is a contract** (`@xo/capability-registry`, a new package with no dependencies). The contract names no product
   and no trade, and says:
   - its inputs and outputs, typed by the organisation model's column roles;
   - its preconditions;
   - the abstract permission it needs;
   - its side effect (none, write, irreversible) and whether it can be undone, and by which capability;
   - how a repeat is prevented (`natural`, XO's own `ledger`, or the ledger plus a provider idempotency key);
   - its failure rules: what may be retried, how many attempts, and that an unknown outcome goes to a person;
   - how it is verified: a receipt field, or reading the result back through another capability;
   - what is kept as evidence;
   - for money, the input held to an authority ceiling.

   A validator refuses any contract that breaks these rules:
   - a change that is not approved every run;
   - a change that is not done once per row;
   - a change that has no check afterwards;
   - an irreversible effect that is retried after anything but an outright refusal;
   - money moved by anything but an irreversible capability with a money input.

   The catalogue has 38 capabilities in nine families: data, documents, communication, finance, people, records in other systems,
   decisions, orchestration, monitoring.

2. **Providers implement contracts.** A provider binding says whether this build can do it (`implemented`) or only knows the
   contract (`planned`), what the workspace must have for it to be usable, and how far it has been proved (fake server, sandbox,
   production). The providers are:
   - **XO itself:** lists, filters, file matching, reports, schedules, approvals, escalations; the model's judgments when a model
     is chosen; alerts to the workspace's own people.
   - **Mail:** Gmail and Microsoft 365 for sending and reading mail; SMTP and IMAP.
   - **Destinations:** a webhook, a chat channel.
   - **A declared integration:** implements every external contract (records, finance, document creation and lookup, signatures,
     text messages).
   - **Named vendors,** listed as `planned` with what each would take: Salesforce, HubSpot, Zoho, QuickBooks, Xero, Tally, Stripe,
     Razorpay, DocuSign, Twilio. Any of them with an HTTPS API can be declared as an integration today.

3. **What a workspace may use is a state, never an assumption.** From what the workspace has connected, declared, checked and
   stopped, each capability is:
   - `authorized`: usable now;
   - `unverified`: declared, not yet checked;
   - `available`: this build can do it once something is connected;
   - `unavailable`: nothing here does it, or it is stopped.

   A need that no contract meets is a _proposed_ capability, said in words and never invented as a step. An emergency stop on
   `xo`, on an integration (`int_…`) or on one of its operations (`int_….records_record_create`) makes the capability unavailable
   and holds a run before its first call.

4. **Declared integrations.** A manager, recently signed in, declares another system:
   - its https address and its key, sealed with a key derived from XO_CREDENTIALS_KEY and never shown again;
   - for each operation: the contract it fulfils, the business's own name for it, the method, a path template, the query or body
     fields as templates over the contract's input names, and where each output is in the answer (a JSON pointer).

   Declaring is checked against the contract: a read is a GET, a change is not; every required input is sent; a receipt has a place
   in the answer; a money operation states the most one call and one run may move. Every call goes through the governed REST
   connector:
   - https and public addresses only, pinned at connect;
   - no redirects, and the declared path only;
   - bounded bodies and a timeout;
   - an idempotency key on every change;
   - the key in `Authorization: Bearer` or a header the manager names (the connector gained `secretHeader`).

   An operation is used only after a manager checks it:
   - a read is called once with a sample, and its outputs are shown;
   - a change is never called: the manager confirms the exact request XO would send for a sample, by its digest.

   Replacing an operation clears its check.

5. **The need first, then the means.**
   - **Reading needs.** A goal is read into needs, one per clause, each with:
     - a verb from the catalogue;
     - its object;
     - the system the clause names, with what kind of system those words suggest;
     - the rows it is for: "to those who have paid", "a reminder to the rest", "otherwise".

     "When the form arrives" is when the work starts, not a condition on the rows.

   - **Discovery.** Each need is matched to contracts:
     - by verb, object, the named system, and the business's own operation names;
     - by whether the rows can fill each input, judged by the organisation model's roles (an identifier by an identifier or a
       reference, money by money).

     Candidates are scored on accuracy, reliability (how far the means is proved), risk (none for a read, most for money), cost and
     latency.

   - **Choosing.** Only an authorized candidate with every required input filled is chosen. When the best match cannot run here,
     an authorized alternative of the same kind that the rows can feed is offered, never a riskier one: a text message becomes an
     email when the rows have addresses. When nothing meets a need, it is a gap with what would close it.

6. **Synthesis onto the one engine.** A design gains capability steps, which are pinned with it by digest:
   - **reads** add columns to each row (whether a payment arrived, a record's id elsewhere);
   - **changes** apply only to the rows their condition picks, using a flag a read added. A receipt to those who paid and a
     reminder to the rest are two changes with opposite conditions: per-row branching.

   Needs XO's own steps already meet (an email to every row, a report, a destination, an alert) stay with those steps. Emails to
   only the rows a condition picks replace the plan's email to every row. The lowering to Workflow IR:
   1. `gather`;
   2. each read as an `act` on its integration's connector;
   3. `prepare` (inputs filled per row, preconditions checked, money held to the operation's limits, anything done before or in
      doubt left out);
   4. **one approval** of exactly what every change will do, together with the plan's emails;
   5. each change as its own `act`, independent of the others: on its integration's connector, or on `xo` for mail and
      destinations;
   6. an `escalate` step when any change failed or its outcome is unknown;
   7. a `compensate` step for a change the same integration can undo with a checked operation (the run undoes it when a person
      cancels it);
   8. the operation's run maximum as an IR authority ceiling for money.

   The engine runner hosts each integration as a connector of its own, so the policy grants, the hold on stops and the journal
   apply as they do to every connector. **No second engine.**

7. **Each change once, checked, honest about doubt.** A capability ledger keeps, for each prepared change, its start and its
   outcome:
   - _done_, with the system's identifiers and how it was checked (receipt, read-back, or status only when no read-back operation
     is declared, which is said); (G2g, 30 Dec 2026: a read-back may need the receipt first, and is asked with the identifier the
     change's answer gave when the reader needs one the change did not have: a chat message is found by the id its post got;)
   - _failed with no effect_ (the system refused, or the call was refused before sending);
   - _unknown_ (no readable answer, or a read-back that disagrees).

   What is done, or in doubt, is never prepared again. A row whose condition could not be read (its read failed) is left out and
   said, never guessed either way.

8. **Where people see it.**
   - **API:**
     - `GET /workspaces/:ws/capabilities` (read): every contract, its state and every means;
     - `POST …/capabilities/discover` (read, builds nothing): a goal's needs and the means for each;
     - `…/integrations` and their operations: declare, replace, remove, check (manage role, recent sign-in for declaring and
       checking).

     Changes are audited (`integration.added`, `integration.removed`, `integration.operation_set`, `integration.operation_removed`,
     `integration.operation_verified`) with ids and counts only.

   - **Designs:** each design lists its capability steps, what was chosen and why, the alternatives and the gaps. The old
     "not possible" lines are dropped where a capability now covers them.
   - **Studio:** a new Settings tab, _What XO can do_:
     - what XO can do here, grouped by family and filterable by state;
     - declaring a system, with the key typed once and never shown;
     - declaring an operation;
     - checking it, a change by confirming the exact request shown.

## Not yet

- **Real systems.** No named-vendor adapter is built. Declared integrations are tested against a fake server, not a vendor's
  sandbox. Their requests are JSON over HTTPS with a key in one header: no OAuth per integration, no pagination, no form bodies.
- **Reading needs.** Needs are read deterministically. The model does not yet propose needs or capability steps, so a goal phrased
  far from the catalogue's verbs and objects is read as an unread clause.
- **Conditions.** A condition on rows is a yes/no on a flag a read adds; other conditions stay with the plan's own filters.
- **Compensation** runs only when a person cancels a run, and only for changes whose undo the same integration declared and a
  manager checked. It is tested for its lowering, not end to end.
- **Concurrency.** Independent changes are independent in the graph, and the engine runs them one after another. Concurrency
  exists only across the items of a batch. (G2d, 30 Dec 2026: superseded; independent reads, the branches after them, and each
  change after the approval run at the same time, up to four steps of a run at once; see `docs/KNOWN_LIMITATIONS.md`.)
- **Waiting.** `orchestration.wait.timer` is planned: the engine can wait, but plans cannot say so yet.
- **Batches.** A run reads at most 500 rows through an integration and prepares at most 1,000 changes. (G2f, 14 Dec 2026: superseded; a run works on up to `XO_RUN_MAX_ROWS` rows, default 20,000, in kept batches; see `docs/KNOWN_LIMITATIONS.md`.)
