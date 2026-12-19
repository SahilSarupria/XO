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
 * Understanding workstream, Phase 5 (ADR 0079) — XO's own pack for what a person confirmed about a document layout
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

const WORDS = { type: 'array', items: { type: 'string', minLength: 1, maxLength: 60 } } as const;
const KEYS = { type: 'array', items: { type: 'string', maxLength: 200 } } as const;
const HOW = { type: 'string', enum: ['confirmed', 'learned'] } as const;

/**
 * ADR 0091 — XO's own pack for what an organisation says about itself (namespace `xo-org`): what the rows of a list are and the
 * words its people use for them (`entity-type`, about a layout), what a kind of document is and whose it is (`document-kind`), that
 * two lists are or are not related (`relationship`), and a word the organisation uses (`term`), confirmed by a person or learned
 * from a workflow a person approved. A statement is about structure (a layout, a kind of document), matched again against the
 * current documents every time, so it rests on no one version of a file. Scoped to the workspace. Not signed: part of XO.
 */
export const XO_ORGANISATION_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.organisation',
  namespace: 'xo-org',
  version: '1.0.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'entity-type',
        description: 'the rows of lists laid out like this are these things, called by these words',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['fingerprint', 'keys', 'how'],
          properties: {
            fingerprint: { type: 'string', pattern: '^lay_[0-9a-f]{24}$' },
            keys: KEYS,
            name: { type: 'string', minLength: 1, maxLength: 80 },
            aliases: WORDS,
            how: HOW,
          },
        },
      },
      {
        name: 'document-kind',
        description: 'files filed and named this way are this kind of document, called by these words, and belong to these records',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['documentKindId', 'how'],
          properties: {
            documentKindId: { type: 'string', pattern: '^dk_[0-9a-f]{16}$' },
            name: { type: 'string', minLength: 1, maxLength: 80 },
            aliases: WORDS,
            owner: {
              type: 'object',
              additionalProperties: false,
              required: ['keys', 'columns'],
              properties: { keys: KEYS, columns: { type: 'array', items: { type: 'string', maxLength: 200 } } },
            },
            shared: { type: 'boolean' },
            how: HOW,
          },
        },
      },
      {
        name: 'relationship',
        description: 'a column of one list does, or does not, point at the records of another',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['relationshipId', 'status'],
          properties: {
            relationshipId: { type: 'string', pattern: '^rel_[0-9a-f]{16}$' },
            status: { type: 'string', enum: ['confirmed', 'rejected'] },
          },
        },
      },
      {
        name: 'term',
        description: 'a word the organisation uses for the rows of a list or for a kind of document',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['word', 'how'],
          properties: {
            word: { type: 'string', minLength: 1, maxLength: 60 },
            keys: KEYS,
            documentKindId: { type: 'string', pattern: '^dk_[0-9a-f]{16}$' },
            how: HOW,
          },
        },
      },
    ],
  },
});

/**
 * ADR 0094 — XO's own pack for the rules an organisation sets over what XO decides and does (namespace `xo-policy`). A rule names
 * what it applies to (one capability, a family of them, or anything), the rows it applies to (a closed expression over a row's
 * columns and the answers of its decisions), what it does (`prohibit`), why, and when it is in force. It is approved knowledge
 * stated by a manager, and it outranks every installed XO's own rules: the organisation's authority is the highest XO knows.
 */
export const XO_POLICY_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.policies',
  namespace: 'xo-policy',
  version: '1.0.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'rule',
        description: 'the organisation does not allow this, for these rows, for this reason, while in force',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'effect', 'applies', 'when', 'because'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 80 },
            effect: { type: 'string', enum: ['prohibit'] },
            applies: {
              type: 'object',
              additionalProperties: false,
              required: ['kind'],
              properties: {
                kind: { type: 'string', enum: ['capability', 'family', 'any'] },
                id: { type: 'string', maxLength: 160 },
              },
            },
            when: { type: 'string', minLength: 1, maxLength: 500 },
            because: { type: 'string', minLength: 1, maxLength: 300 },
            from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            until: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          },
        },
      },
    ],
  },
});

/**
 * V10 — the organisation's rules as they are stated now (namespace `xo-rule`): a rule forbids (`prohibit`) or asks for a person
 * to check first (`review`), and may say where it comes in the order rules are applied in (`order`, 1 first). A pack of its own,
 * beside `xo-policy`, so a workspace whose rules were stated before takes it without an upgrade: those rules are read as they
 * are (prohibitions, unordered), and a rule stated again by name replaces its earlier record.
 */
export const XO_RULES_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.rules',
  namespace: 'xo-rule',
  version: '1.0.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'rule',
        description:
          'the organisation does not allow this, or has a person check it first, for these rows, for this reason, while in force',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'effect', 'applies', 'when', 'because'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 80 },
            effect: { type: 'string', enum: ['prohibit', 'review'] },
            order: { type: 'integer', minimum: 1, maximum: 999 },
            applies: {
              type: 'object',
              additionalProperties: false,
              required: ['kind'],
              properties: {
                kind: { type: 'string', enum: ['capability', 'family', 'any'] },
                id: { type: 'string', maxLength: 160 },
              },
            },
            when: { type: 'string', minLength: 1, maxLength: 500 },
            because: { type: 'string', minLength: 1, maxLength: 300 },
            from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            until: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          },
        },
      },
    ],
  },
});

/**
 * K3 — what a person answered to XO's two structural questions about lists (namespace `xo-org-answers`): which column tells one
 * row from another, or that no single column does (`key`, about a layout); and whether two lists hold the same things
 * (`same-things`, about two layouts). Kept in a pack of its own so workspaces with `xo-org` installed take it without an upgrade.
 */
export const XO_ORGANISATION_ANSWERS_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.organisation-answers',
  namespace: 'xo-org-answers',
  version: '1.0.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'key',
        description: 'the rows of lists laid out like this are told apart by this column, or by no single column',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['fingerprint', 'keys', 'column'],
          properties: {
            fingerprint: { type: 'string', pattern: '^lay_[0-9a-f]{24}$' },
            keys: KEYS,
            column: { type: ['string', 'null'], maxLength: 200 },
          },
        },
      },
      {
        name: 'same-things',
        description: 'lists laid out like these two do, or do not, hold the same things',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['keys', 'otherKeys', 'same'],
          properties: { keys: KEYS, otherKeys: KEYS, same: { type: 'boolean' } },
        },
      },
    ],
  },
});

/**
 * K1 — the form a kind of document told by its content is written on (namespace `xo-org-forms`): the words its documents share,
 * recorded beside what a person said about that kind, so the statement still finds the kind when new documents move its signature a
 * little. Kept in a pack of its own so workspaces with `xo-org` installed take it without an upgrade.
 */
export const XO_ORGANISATION_FORMS_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.organisation-forms',
  namespace: 'xo-org-forms',
  version: '1.0.0',
  compatibility: { core: '1' },
  dependencies: [],
  publisher: { id: 'xo', name: 'XO' },
  contributions: {
    entityTypes: [],
    relationshipTypes: [],
    predicates: [
      {
        name: 'form',
        description: 'the kind of document with this id is written on a form with these words',
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['documentKindId', 'content'],
          properties: {
            documentKindId: { type: 'string', pattern: '^dk_[0-9a-f]{16}$' },
            content: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 60 } },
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
  [XO_ORGANISATION_PACK.manifest.packId]: XO_ORGANISATION_PACK,
  [XO_ORGANISATION_ANSWERS_PACK.manifest.packId]: XO_ORGANISATION_ANSWERS_PACK,
  [XO_ORGANISATION_FORMS_PACK.manifest.packId]: XO_ORGANISATION_FORMS_PACK,
  [XO_POLICY_PACK.manifest.packId]: XO_POLICY_PACK,
  [XO_RULES_PACK.manifest.packId]: XO_RULES_PACK,
};
