# ADR 0067: a suggested workflow becomes one of your workflows by "Use this workflow"

- Status: accepted (decided by Claude under the owner's delegation, 30 November 2026; the open question on PR #77)
- Date: 2026-11-30

## Context

Studio shows two kinds of workflow on Work:

- **Named workflows** (Workflow entities, S1-5): each has its own page, runs, schedule, approvals and history, and is created
  from a goal.
- **Candidates:** workflows the compiler composed from a document. Each has a side panel with its own Start button.

People therefore had two ways to run the same work, and no way to make a candidate one of their workflows except by typing a
goal that happened to select it. Hiding the candidates would strand documents that have candidates but no named workflow.

## Decision

1. **One idea for people: "your workflows".** A candidate is a suggestion. Its panel's main action is **Use this workflow**.
   It creates a named workflow from exactly that suggestion (`POST …/workflow-entities` with `compilationId`, `workflowId` and
   `name`; the API already accepted these), then opens the new workflow's page. Runs, schedules and approvals live there.
2. **Trying before adopting stays possible.** "Start this workflow once" remains as a second action on the suggestion, with the
   same guards as before. This keeps a one-off run, useful for a first look, without making it the main path.
3. **Order on Work:** "Your workflows" first. Once there is at least one, the candidates sit under "Suggested from your documents".
4. **Viewers cannot adopt** (the button is disabled). The platform's author permission still decides.

## Consequences

- No API change. Studio adds `useSuggestedWorkflow`, the panel action and a heading. Tests:
  `apps/studio/test/ui/use-suggested-workflow.test.tsx`.
- Adopting the same suggestion twice makes two workflows. The button is locked while a request is in flight. Matching an
  existing workflow to its suggestion needs the candidate id in the workflow summary, a later change.
- When every customer has named workflows, the one-off start on suggestions can be removed. That is a follow-up, not this
  decision.
