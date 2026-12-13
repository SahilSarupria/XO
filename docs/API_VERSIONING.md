# API versions and deprecation

Every route of the XO API is served at its versioned address, `/v1/…`, and (as the same route) without the prefix. Integrations
should call `/v1/…`; Studio and older clients use the unversioned paths. Every answer carries `x-xo-api-version: 1`.

The published document is `GET /openapi.json` (also `/v1/openapi.json`). It covers every served route; a test fails the build when
a route is served but not documented (`apps/api/test/openapi-sync.test.ts`).

Two older surfaces keep their own version in the path and are unchanged: `/apps/v1/…` (what an application calls with its own key)
and `/agent/v1/…` (the local agent).

## What may change within version 1

- New routes, new optional request fields, new fields in an answer, new values in an open list (an event type, a reason code).
- Clearer error messages. The `code` of an error does not change.
- Limits an operator sets (rate limits, sizes) within what the route documents.

Clients must ignore fields they do not know.

## What needs a new version

- Removing or renaming a route, a field or an error code; making an optional field required; changing a field's type or meaning;
  changing a success status code.

## How a route is retired

1. The route is marked `deprecated: true` in the document, with its replacement, and answers carry `Deprecation: true` and
   `Sunset: <date>` headers, and `Link: <replacement>; rel="successor-version"`.
2. It keeps working for at least 12 months after it was marked, and at least 6 months after its replacement was released.
3. Release notes name every deprecated route at each release until it is removed.

Routes kept only to say where they moved (the old `/registry`, `/packages` and `/runtime` paths) answer 400 with their replacement;
they are listed as deprecated in the document.
