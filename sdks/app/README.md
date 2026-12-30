# XO application SDKs (C9)

For an application that plugs into XO (ADR 0093, 0094): describe it in an `xo.application/1` manifest at
`<your API address>/.well-known/xo-application.json`, check the manifest before XO does, and use XO's app-facing API (`/apps/v1`)
with the key XO gave the application when a manager attached it.

| Language   | Where                                                              | Needs                                 |
| ---------- | ------------------------------------------------------------------ | ------------------------------------- |
| TypeScript | `packages/app-sdk` (`@xo/app-sdk`)                                 | Node 20, XO's capability registry     |
| Python     | `python/` (`xo-app`, module `xo_app`)                              | Python 3.9, the standard library only |
| Java       | `java/` (`dev.xo:xo-app`, package `dev.xo.app`)                    | Java 17, no dependencies              |
| Go         | `go/` (`github.com/SahilSarupria/XO/sdks/app/go`, package `xoapp`) | Go 1.21, the standard library only    |

Each has the same two parts:

- **A manifest check** (`checkManifest`, `check_manifest`, `Manifests.check`, `CheckManifest`): what XO would refuse, each in
  words. Every operation names one of XO's capability contracts, or one the manifest defines itself (`"capability": "own:<name>"`);
  a read is a GET and a change is not; every required input is sent; money has its limits. An application's **own contracts**
  (`contracts` in the manifest, for what none of XO's contracts says) keep XO's rules: a change says how XO checks it happened (a
  receipt, or reading it back with a read), never moves money (payments map onto XO's payment contracts, which have limits), and
  names only contracts that exist for its read-back and its undo. XO gives each an id carrying the application's name
  (`records.loyalty_hub_points.award`) and a manager reviews each before anything uses it. XO checks everything again when the
  application is attached: an SDK's check is an early answer, never trusted.
- **A client** for `/apps/v1`: `me` (what XO knows of the application, with each own contract's review), `decide`, `decideAll`,
  `outcomes`, `event` and `changed` (tell XO the manifest changed; XO otherwise checks it every hour, or as often as a manager
  set, from 15 minutes to a day).

The Python, Java and Go SDKs carry XO's contracts as `catalogue.json`, generated from XO's capability registry by
`packages/app-sdk/scripts/generate-catalogue.ts`; a test fails when a copy differs. All four SDKs run the same cases
(`conformance/cases.json`): the TypeScript SDK runs XO's own code, so the cases are XO's answers, and a test also checks that XO's
server accepts and refuses the same manifests.

Tests: `npm test -w @xo/app-sdk`; `cd python && python3 -m unittest discover -s tests`; `cd java && ./build.sh`;
`cd go && go test ./...`.

```python
from xo_app import XoAppClient, check_manifest
problems = check_manifest(manifest)        # [] when XO would accept it
xo = XoAppClient("https://xo.example.com", app_key)
print(xo.me()["application"]["contracts"])  # each own contract and its review
```

```java
List<String> problems = Manifests.checkJson(manifestJson);
XoAppClient xo = new XoAppClient("https://xo.example.com", appKey);
Map<String, Object> decided = xo.decide("decisions.renewal_desk__renewal_eligibility.decide", Map.of("days_to_renewal", 10));
```

```go
problems, _ := xoapp.CheckManifestJSON(raw)
xo, _ := xoapp.NewClient("https://xo.example.com", appKey)
me, _ := xo.Me(ctx)
```
