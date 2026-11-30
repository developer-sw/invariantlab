# Stage 7 — same-task comparison (offline)

## Reproduce
Requires Java 21 and Node.js 22; no network, databases or dependencies. Run in this directory:

```
javac --release 21 InvariantDslSpike.java Compare.java
java Compare
node manual-check.mjs
```

`InvariantDslSpike.java` and `booking-outcomes.csv` are unchanged copies from stage 6; `core.mjs` is copied from stage 5. `Compare.java` adds a direct Java predicate and compares it with the DSL under the same approved EXACTLY_ONE booking policy. `results.txt` contains the actual console output. The 20 SQLite records have only two distinct outcome vectors. The seven focused synthetic examples consist of one valid, five single-field violations, and an all-zero-booking case. The bounded synthetic space is from the stage 4 engine. Some tuples are not realizable database states. Nonempty proper subsets (30) of the five correct conditions are simulated as defective candidate oracles. This is not mutation testing of the application code, nor a representative sample of AI output. Direct predicates and DSL are compared across the identical state space. Manual template is tested for all 99 supported request counts; all share a single preapproved booking policy and the count does not affect oracle semantics. This does not demonstrate actual request execution for all counts.

## Scope and limitations
No new DB run in stage 7; replay of previous actual SQLite observations only. No JUnit, Postman, Codex or Firebase model execution. Plain Java predicate is a proxy for direct test assertions, not a benchmark of JUnit or any competing tool. No timed human tasks, no user study, no customer demand validation, no proof of privacy or superiority. The reference policy and synthetic cases were designed together. The focused cases detect every tested omission too, so exhaustive state enumeration does not uniquely establish value. Missing checks in candidate oracles are not equivalent to discovered production bugs. The prebuilt manual template is a strong baseline; AI value remains unproven.

## Next decision
Measure end-to-end task time with actual developers using equal setup and the same requirements/fixtures, including a prebuilt manual template and direct code (with/without coding assistant). Record semantic accuracy, clarification, edits, elapsed wall time, and network route. Separately verify Firebase SDK and real PostgreSQL integration, then go/no-go. Do not claim actual competition advantage based on this benchmark.
