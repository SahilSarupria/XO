import { makePackArtifact, PACK_SCHEMA, type PackArtifact } from '@xo/knowledge-base';

/**
 * G-4 — XO's own knowledge pack for what runs teach (namespace `xo-run`). Only `corrected-field` has a consumer (this module); the
 * other predicates are declared so that run observations stay valid once the pack is installed. Not signed: it is part of XO.
 */
export const XO_RUN_PACK: PackArtifact = makePackArtifact({
  schema: PACK_SCHEMA,
  packId: 'xo.run-learning',
  namespace: 'xo-run',
  version: '1.0.0',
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
      ...['outcome', 'rejected', 'task-not-done', 'escalated', 'excluded', 'matched-loosely'].map((name) => ({ name })),
    ],
  },
});

/** XO's own packs, installable by id (`POST /workspaces/:ws/knowledge/packs { "builtin": "xo.run-learning" }`). */
export const BUILTIN_PACKS: Readonly<Record<string, PackArtifact>> = { [XO_RUN_PACK.manifest.packId]: XO_RUN_PACK };
