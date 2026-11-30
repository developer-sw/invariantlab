# Local API v1

React calls the loopback Spring service through Vite's same-origin `/api` proxy. Firebase inference runs in the browser. Requirement text, credentials and model diagnostics stay out of these requests. JSON is UTF-8.

The diagnostic on `http://127.0.0.1:5174` or `http://localhost:5174` can post to the exact paths `/api/specs/validate` and `/api/intents/compile`. Spring checks both the browser Origin and HTTP method. The workbench on port 5173 handles DB run submission and retrieval.

- `GET /api/scenarios` returns an array of `{id,label}`. The booking DSL uses scenario `BOOKING`. Synthetic points use a separate fixed protocol.
- `POST /api/specs/validate` accepts `{candidate,policy,approvedRequests}`. Send the original candidate JSON **as a string** so duplicate keys survive transport. Its Stage 5 shape is `{status,parallelRequests,assertions:[{field,op,value}]}` with string assertion values. Policies are `EXACTLY_ONE` and `AT_MOST_ONE`. An independent user selection supplies the policy and count. Bookings support 2–20 requests for local DB execution.
- The v2 candidate can instead contain `alternatives`, two arrays of assertions. Each array is a conjunction. Either branch may satisfy the candidate. Validation accepts 2–100 approved requests, including counts above the local execution limit.
- Validation returns `{status,falseAccept,falseReject,witness,dsl,policyVersion,comparedStates}`. Only `MATCH_IN_BOUNDED_DOMAIN` allows execution. The other outcomes are `REJECTED_ORACLE`, `NEEDS_CLARIFICATION` and `UNSUPPORTED`. Malformed input returns HTTP 400 with `{error}`.
- `POST /api/runs` accepts `{scenario,candidate,policy,approvedRequests,approved}`. Booking revalidates the candidate at submission. For `POINTS`, send only `{scenario:"POINTS",approvedRequests,approved:true}` to approve the fixed synthetic protocol. Respond 202 with `{id,state}`.
- `GET /api/runs/{id}`, `GET /api/runs/{id}/report` and `POST /api/runs/{id}/cancel` return a snapshot with `id,scenario,state,verdict,observation,error`. Active verdicts are null. States are QUEUED, RUNNING, SUCCEEDED, FAILED and CANCELLED. Verdicts include PASS, FAIL, NOT_APPLICABLE and ERROR. The report includes the independent policy, approved count and approved candidate for booking.
- Observations come from private, run-scoped synthetic fixtures. Concurrency and rollback regression checks exercise guarded transactions. Historical and synthetic counterexamples carry their provenance separately.

## Compact intent compilation

`POST /api/intents/compile` receives the original, compact model extraction as a JSON string, an independently chosen reference and approved request count, and a boolean confirmation.

```json
{
  "extraction": "{\"scenario\":\"BOOKING\",\"policy\":\"AT_MOST_ONE\",\"requests\":8}",
  "reference": "AT_MOST_ONE",
  "approvedRequests": 8,
  "approved": true
}
```

The extraction accepts exactly `scenario` (BOOKING, OTHER), `policy` (EXACTLY_ONE, AT_MOST_ONE, UNKNOWN) and `requests` (integer 0–100). The outer reference accepts EXACTLY_ONE, AT_MOST_ONE, NEEDS_CLARIFICATION or UNSUPPORTED. `approvedRequests` is an integer 0–100, where zero records an unknown count. Each JSON layer rejects duplicate and unknown properties, trailing values, missing keys and incorrect types. The extraction string is limited to 4,096 characters and the request body to 16 KiB.

| Condition in precedence order | HTTP 200 status |
| --- | --- |
| Extracted scenario is OTHER | UNSUPPORTED |
| Booking has UNKNOWN policy or fewer than two requests | NEEDS_CLARIFICATION |
| Extracted policy or count differs from the independent reference or approved count | CONFLICT |
| Matching policy and count await confirmation | APPROVAL_REQUIRED |
| Approved policy and count match the extraction, and the generated rule passes oracle validation | MATCH_IN_BOUNDED_DOMAIN |

The response has `status`, `candidate` and `validation`. The first four decisions return null for the last two fields. On a match, Java constructs the complete v1 exact-booking candidate or the two-branch v2 maximum-booking candidate and validates it using the existing engine. The response includes the candidate JSON string and the full validation result. Only the explicit run submission starts a fixture. API envelopes can be exercised with synthetic inputs and no model call.
