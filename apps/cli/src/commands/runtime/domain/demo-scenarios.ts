/** `xo demo` scenarios: the example documents shipped with XO and their labels (domain content, not engine code). */
export const DEMO_SCENARIOS = {
  aastha: {
    fixture: '../../../../../examples/vertical-test/Aastha.pdf',
    label: 'Aastha — Insurance Operations & Procedures',
    /** No default trigger payload: the real the pilot workflow is HITL end
     * to end (see the milestone brief) — inventing input values for it
     * would misrepresent a document that has no deterministic rules to
     * feed. `--input` still works if the caller wants to try one. */
    defaultInput: undefined as Readonly<Record<string, unknown>> | undefined,
  },
  'commercial-property': {
    fixture: '../../../../../examples/vertical-test/XO_Commercial_Property_Test_Policy_Compatible.pdf',
    label: 'Commercial Property — Test Policy (deterministic demonstration)',
    /** A synthetic demo trigger payload — NOT extracted from the source
     * document, and always labeled as such in the output (see
     * `renderSourceSection`'s "demo trigger payload" line below). This
     * is the same mechanism `--input` always was (a real, user-suppliable
     * business-event payload merged unmodified into structured input,
     * per `workflow-pipeline.ts`'s doc comment); a demo command supplying
     * a default one is not fabricating document facts, it is choosing a
     * plausible caller-supplied event so the deterministic rules in this
     * fixture have something to evaluate against in an unattended demo.
     */
    defaultInput: {
      claim_amount: 15000,
      all_required_documents: 'present',
      loss_type: 'flood',
      flood_endorsement: 'none',
      policy: 'active',
      loss: 'fire',
      required_documents: 'present',
      manager_approval: 'granted',
      lossadjuster_assessment: 'complete',
      any_information_provided_in_claim: 'consistent',
      becoming_aware_loss: '2026-01-01',
      claim: 'claim_123',
    } as Readonly<Record<string, unknown>>,
  },
} as const;
