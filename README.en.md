# InvariantLab

[Google Firebase #BuildHybridAI 2026](https://firebasehybridaihackathon.devpost.com/) · Web/Chrome · Solo submission · November 30, 2026

**[Public demo](https://invariantlab-hybrid-spike.web.app/judge.html)** · [Operator workbench](https://invariantlab-hybrid-spike.web.app/) · [Video (2m 17s)](https://www.youtube.com/watch?v=e_ZS0d_gxn8) · [Devpost](https://devpost.com/software/invariantlab) · [한국어](README.md)

A reservation test can report one success even when it tells the wrong customer they won. InvariantLab checks the proposed **test rule** against a human-approved policy, runs concurrent requests against PostgreSQL, and compares client acknowledgements with committed rows.

## Review the production run

Open the [recorded booking](https://invariantlab-hybrid-spike.web.app/judge.html) in Chrome. No account or operator credential is required. Choose **Guarded run**, then **Seeded reporting fault**. The committed user stays at 1 while the acknowledged user changes from 1 to 0. Both counts stay at one. Only the winner check changes. Download the original JSON and the separate Render verification receipt there. The review reads fixed synthetic evidence and makes no model or database calls. [English judging instructions](docs/submission/JUDGING.md) · [Production export](benchmarks/production-booking-20261130.json) · [Recheck receipt](benchmarks/production-booking-check-20261130.json)

| Production booking, 30 Nov 2026 | Measured result |
|---|---|
| Firebase in Chrome | App Check 1.317 s. Requested `ONLY_ON_DEVICE`, observed `ON_DEVICE`. Initialization 0.005 s, inference **41.636 s**, total AI time 41.641 s. |
| Independent approval | The model extracted `BOOKING / EXACTLY_ONE / 20`. The operator approved the policy and count, reviewed the Java DSL and authorized execution. |
| Java oracle | 256 bounded synthetic states, 0 false accepts, 0 false rejects. Revalidating the exported candidate on Render reproduced this result. |
| PostgreSQL | 20 requests, one committed row, one successful acknowledgement, zero capacity left. The slot and winner matched. Guarded run **PASS**, read-only fault replay **FAIL**. |
| Subsequent retrieval | The authenticated Render report for `23f04c62-1e8f-4fc6-955e-91a511817815` matched the entire exported server report. SDK timings come from Chrome. |

## How the workbench works

1. Enter an English booking requirement or use the manual template. Firebase AI Logic can propose the scenario, policy and request count. The tester can require a winner, allow zero winners, request clarification or reject an unsupported domain.
2. Review the independent policy and count. Java compiles the approved intent into a small DSL. The bounded oracle returns the first contradictory state for a weak rule. Under the exactly-one policy, checking only that at most one row committed produced **127 false accepts**.
3. Authorize the database run. The bounded job queue runs synthetic requests against PostgreSQL and retains a JSON report. The second protocol exercises a fixed virtual-points debit with a shared idempotency key, receipts and rollback checks. [Java compiler](backend/src/main/java/lab/invariant/engine/IntentCompiler.java) · [Fixture SQL](backend/src/main/java/lab/invariant/db/FixtureService.java) · [API](docs/API.md)

The Chrome app calls the Firebase AI Logic SDK at runtime and records the source returned by the SDK. Cloud-capable modes require an exact built-in public synthetic sample and explicit consent. Editing a requirement resets its route to device-only. A failed extraction offers manual review. The hosted operator workflow also requires App Check for Firebase requests and an operator credential for the Render API. [SDK entry point](frontend/src/firebase.ts) · [Route enforcement](frontend/src/rules.ts) · [Recorded device-preferred document fallback to cloud](benchmarks/firebase-hybrid-document-rule-20261130.json)

## Earlier Firebase comparison

The original 54 attempts cover eight distinct synthetic inputs and three requested inference modes. Full specification generation matched the expected disposition 4/27 times. Compact extraction plus Java compilation matched 19/27. The change included the prompt, the output shape and Java support for both booking policies. One runtime error remains in the denominator. The later production booking is a separate case. The participant study has **zero submitted human comparisons**. User time savings, general model accuracy and competitor comparisons remain unmeasured. [Protocol and breakdown](benchmarks/INTENT_STUDY.md) · [All 54 attempts](benchmarks/intent-firebase-study-20261130.json) · [Study procedure](docs/PARTICIPANT_STUDY.md)

## Run the workbench locally

Use JDK 21, Maven 3.9+, Node.js 24 and Docker with a Linux container engine. On Windows, open two PowerShell terminals in the repository root.

```powershell
# Terminal 1. Creates a private local DB password on the first run.
./scripts/Start-Backend.ps1
```

```powershell
# Terminal 2
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

Open the [local workbench](http://127.0.0.1:5173/) and run a manual booking or points fixture. For a booking, read the requirement, choose the reference policy, select **Use manual template → Validate against reference policy**, review it, then approve the database run. The manual workflow needs no Firebase account or production token. To make new AI calls, supply your own registered web configuration and App Check setup. [Local reviewer page](http://127.0.0.1:5173/judge.html) · [Firebase setup](docs/FIREBASE.md) · [Configuration template](experiments/stage05-firebase/.env.example)

```sh
mvn -B -ntp -f backend/pom.xml clean verify
npm --prefix frontend test
npm --prefix frontend run build
node scripts/Verify-Hosting.mjs
npm --prefix frontend run test:judge
```

The last command uses installed Chrome and an ephemeral local preview of the built app. Firebase Hosting serves the public UI. Render runs the protected Spring API and private PostgreSQL. The public demo and the JSON files in this repository preserve the approved run independently of the operational database’s retention period. [Deployment](docs/RENDER.md) · [Implementation record](docs/IMPLEMENTATION_STATUS.md) · [Korean guide](README.ko.md)

## Project scope

The tool runs two built-in scenarios on isolated synthetic data. It does not test arbitrary external APIs or customer databases. I designed the verification workflow, configured Firebase and Render, approved the policies and checked the exported results against the deployed service. I used ChatGPT and Codex for research, implementation, debugging and testing.

## License

The project’s original code is available under Apache License 2.0. Dependencies retain their own licenses. [License](LICENSE)
