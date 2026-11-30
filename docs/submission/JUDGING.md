# Testing InvariantLab

## Start in the hosted review

Open the **Try it out** link in the submission. It leads directly to `/judge.html` on Firebase Hosting. From the home page, select **Review a production run**. No account, model download, operator credential or billing setup is required.

1. Select **Guarded run**. The database row belongs to synthetic user 1, the successful acknowledgement names user 1, and the five approved predicates pass.
2. Select **Seeded reporting fault**. The same committed row remains. The acknowledgement names user 0 and **Correct winners** fails. The replay was recorded as a read-only control on the original execution.
3. Open **Inspect the Java DSL and oracle recheck**. Read the five assertions and see the bounded comparison result. Open **Production export** and **Render recheck** to compare the run ID and check the SHA-256 digest of the unmodified export.
4. Open **54-attempt study** or **Recorded cloud fallback** for the earlier experiments. The production run used `ONLY_ON_DEVICE`. The separate public document example requested `PREFER_ON_DEVICE` and the Firebase SDK returned `IN_CLOUD`.

The judge page evaluates the five equality predicates in the browser over two saved observations. It only retrieves public static files. Each reviewer can repeat the comparison without consuming model or database quota. Fresh runs of the complete Java and PostgreSQL pipeline are available in a local workbench. [Setup and booking walkthrough](../../README.md#run-the-workbench-locally)

## Reproduce the Java or database behavior

Start the local app with the README instructions. For the points fixture, select **Idempotent points debit**, choose a request count, review and approve the fixed protocol, and run it. Inspect the one stored debit, the returned receipts, the final balance and the interrupted transaction check. For AI runs on your own system, configure your Firebase project and App Check. The hosted operator credential is reserved for authorized operators.

Run `node benchmarks/verify-production-booking.mjs` to verify the preserved bytes offline. At the time of capture, the authenticated Render GET returned the whole stored server report and a second call to its Java validation route reproduced the DSL. PostgreSQL observations include the initially empty slot, final rows, IDs, final capacity and success acknowledgements. The GET reads the saved observation from `test_run`. The external comparison did not open a direct SQL session to reread the fixture tables. The browser's SDK source, App Check and timings are client observations; the operator independently confirmed the approval. [Complete export](../../benchmarks/production-booking-20261130.json) · [Verification receipt](../../benchmarks/production-booking-check-20261130.json) · [Database reads and transactions](../../backend/src/main/java/lab/invariant/db/FixtureService.java)
