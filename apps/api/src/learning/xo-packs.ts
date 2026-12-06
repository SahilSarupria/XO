import { makePackArtifact, PACK_SCHEMA, type PackArtifact } from '@xo/knowledge-base';

/**
 * G-4 — XO's own knowledge pack for what runs teach (namespace `xo-run`). `corrected-field` (G-4) and `rewrites-field` (G-7, a
 * reviewed insight) have consumers; the other predicates are declared so that run observations stay valid once the pack is
 * installed. Not signed: it is part of XO.
 */
export const XO_RUN_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.run-learning',
  namespace: 'xo-run',
  version: '1.1.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'corrected-field',
        description: 'what a field of an item should have been, said by a person after a run',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['field', 'value'],
          properties: {
            field: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' },
            value: { type: ['string', 'number', 'boolean'], maxLength: 4000 },
          },
        },
      },
      {
        name: 'rewrites-field',
        description: 'G-7: when a field of an item reads one value, it should read another; generalised from independent corrections',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['field', 'from', 'to'],
          properties: {
            field: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' },
            from: { type: ['string', 'number', 'boolean'], maxLength: 4000 },
            to: { type: ['string', 'number', 'boolean'], maxLength: 4000 },
          },
        },
      },
      ...['outcome', 'rejected', 'task-not-done', 'escalated', 'excluded', 'matched-loosely'].map((name) => ({ name })),
    ],
  },
});

/**
 * G-9 — XO's own pack for entity resolution (namespace `xo-resolution`): a reviewed `same-as` (this subject ref is that candidate
 * ref, for one relationship, in the claim's scope) can then settle later resolutions of the same relationship. Not signed: part of XO.
 */
export const XO_RESOLUTION_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.entity-resolution',
  namespace: 'xo-resolution',
  version: '1.0.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'same-as',
        description: 'the subject item ref and the candidate item ref are one entity, for the relationship in the claim scope',
        schema: { type: 'string', minLength: 1, maxLength: 200 },
      },
    ],
  },
});

/**
 * Brokerage reconciliation vertical, Phase 5 (ADR 0078) — XO's own pack for what a person confirmed about a document layout
 * (namespace `xo-understanding`): `layout` says that documents with this header (a tolerant fingerprint) are of one schema, and
 * which header holds each of its columns and fields. Scoped to the workspace (the organization) and, when known, to the source it
 * came from. Confirming is the review: the change set is proposed and approved by the person who confirmed. Not signed: part of XO.
 */
export const XO_UNDERSTANDING_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.understanding',
  namespace: 'xo-understanding',
  version: '1.0.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'layout',
        description: 'documents with this header layout are of this schema, read with this column and field mapping',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['fingerprint', 'keys', 'schemaId', 'schemaVersion', 'columnMaps'],
          properties: {
            fingerprint: { type: 'string', pattern: '^lay_[0-9a-f]{24}$' },
            keys: { type: 'array', items: { type: 'string', maxLength: 200 } },
            schemaId: { type: 'string', maxLength: 200 },
            schemaVersion: { type: 'number' },
            columnMaps: { type: 'object' },
            fieldLabels: { type: 'object' },
            threshold: { type: 'number' },
          },
        },
      },
    ],
  },
});

/** XO's own packs, installable by id (`POST /workspaces/:ws/knowledge/packs { "builtin": "<packId>" }`). */
export const BUILTIN_PACKS: Readonly<Record<string, PackArtifact>> = {
  [XO_RUN_PACK.manifest.packId]: XO_RUN_PACK,
  [XO_RESOLUTION_PACK.manifest.packId]: XO_RESOLUTION_PACK,
  [XO_UNDERSTANDING_PACK.manifest.packId]: XO_UNDERSTANDING_PACK,
};
