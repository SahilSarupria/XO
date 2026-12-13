# API rate limits

Every authenticated answer says where its credential stands (D9), with the IETF RateLimit header fields and the common
`X-RateLimit-*` names alongside:

| Header                | Meaning                                    |
| --------------------- | ------------------------------------------ |
| `RateLimit-Limit`     | requests this credential may make a minute |
| `RateLimit-Remaining` | requests left in the current minute        |
| `RateLimit-Reset`     | seconds until the minute renews            |
| `RateLimit-Policy`    | `<limit>;w=60`                             |
| `X-RateLimit-Reset`   | the same moment as a Unix time (seconds)   |

Over the limit, the answer is `429` with `Retry-After` (equal to `RateLimit-Reset`) and the code `XO_CLIENT_RATE_LIMITED`. A client
should wait that long; retrying sooner is refused again.

## Who gets what

- Each API key has its own allowance. A sign-in session is one credential for every tab of that sign-in.
- A key that belongs to an organization gets its plan's `rate.requestsPerMinute` (in the plans file: Free 60, Team 600,
  Business 3,000 in the shipped `apps/api/config/plans.json`). A plan change takes effect within a minute.
- The instance setting `XO_API_CLIENT_RATE_LIMIT_PER_MINUTE` (default 1,200) caps every credential, plan or not.
- Public routes (sign-in, the status page, health) are under the per-address limits instead and carry no RateLimit headers.

Limits are counted per API process. Behind several processes, the effective allowance is the limit times the number of
processes until shared counters land (C7).
