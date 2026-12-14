# XO API clients (D2)

Generated from the API's OpenAPI document by `apps/api/scripts/generate-sdks.ts`; never edited by hand. A test fails when the
committed clients differ from what the document generates, so a route added to the API reaches both clients in the same change.

- `typescript/`: `@xo-platform/client`, Node 20 or later (uses the built-in `fetch`), no dependencies.
- `python/`: `xo-client`, Python 3.9 or later, the standard library only.

Each operation is one method, named from its method and path (`POST /workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs`
is `postWorkspacesConstructedWorkflowsRuns(workspaceId, workflowId, query?, body?)` in TypeScript and
`post_workspaces_constructed_workflows_runs(workspace_id, workflow_id, query=None, body=None)` in Python). Requests go to `/v1` with the
API key as a bearer token. A non-2xx answer raises `XoApiError` with XO's error code, message and HTTP status. `request()` reaches any
operation by method and path.

```ts
import { XoClient } from '@xo-platform/client';
const xo = new XoClient({ baseUrl: 'https://xo.example.com', apiKey: process.env.XO_API_KEY! });
const { workflows } = await xo.listWorkspacesConstructedWorkflows<{ workflows: unknown[] }>(workspaceId);
```

```python
from xo_client import XoClient
xo = XoClient("https://xo.example.com", api_key)
workflows = xo.list_workspaces_constructed_workflows(workspace_id)["workflows"]
```

Regenerate after changing the API: `cd apps/api && node --import tsx scripts/generate-sdks.ts`. Publishing to npm and PyPI is done
from the release workflow with the organisation's registry accounts.
