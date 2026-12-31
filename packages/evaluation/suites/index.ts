import type { Suite } from '../src/index.js';
import { documentKindsSuite } from './document-kinds.js';
import { entityResolutionSuite } from './entity-resolution.js';
import { egressBoundarySuite } from './egress-boundary.js';
import { injectionCorpusSuite } from './injection-corpus.js';
import { piiDetectionSuite } from './pii-detection.js';
import { intelligenceOracleSuite } from './intelligence-oracle.js';
import { realDocumentsSuite } from './real-documents.js';
import { tabularReadingSuite } from './tabular-reading.js';
import { v1VerticalSuite } from './v1-vertical.js';
import { reconciliationSuite } from './reconciliation.js';
import { unseenNamesSuite } from './unseen-names.js';
import { organisationReadingSuite } from './organisation-reading.js';
import { goalKindsSuite } from './goal-kinds.js';
import { multilingualReadingSuite } from './multilingual-reading.js';
import { expertInterviewSuite } from './expert-interview.js';
import { modelPortabilitySuite } from './model-portability.js';
import { v2InvoiceReconciliationSuite } from './v2-invoice-reconciliation.js';
import { v3OrderReleaseSuite } from './v3-order-release.js';

/** Every suite of the harness. Adding one: write a Suite, add it here, give its measures proposed thresholds (evaluation/thresholds.json). */
export const SUITES: readonly Suite[] = [
  tabularReadingSuite,
  documentKindsSuite,
  entityResolutionSuite,
  egressBoundarySuite,
  piiDetectionSuite,
  intelligenceOracleSuite,
  injectionCorpusSuite,
  realDocumentsSuite,
  v1VerticalSuite,
  reconciliationSuite,
  unseenNamesSuite,
  organisationReadingSuite,
  goalKindsSuite,
  multilingualReadingSuite,
  expertInterviewSuite,
  modelPortabilitySuite,
  v2InvoiceReconciliationSuite,
  v3OrderReleaseSuite,
];
