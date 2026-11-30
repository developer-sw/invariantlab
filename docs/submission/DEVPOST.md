# Devpost draft

**Project name** · InvariantLab

**Tagline** · Check whether a concurrency test would catch a wrong winner before trusting a passing database run.

**Platform** · Web / Chrome

**Built with** · Firebase AI Logic, Firebase App Check with reCAPTCHA Enterprise, Firebase Hosting, React, TypeScript, Spring Boot, Java 21, PostgreSQL and Render.

## Inspiration

Imagine that twenty valid customers compete for one empty slot. Counting one booking and one successful response sounds sufficient. If the response names a different customer, both counts still look perfect. We wanted testers to see which database states their proposed checks would mistakenly accept.

## What it does

InvariantLab turns a booking requirement into a policy the tester can inspect. Does exactly one request have to win, or may every request be rejected? The tester chooses the reference policy and request count independently. Java compares the proposed assertions with that policy over a bounded domain and shows a counterexample when they disagree. The tester then authorizes concurrent requests, checks committed rows against client responses and exports the result. A second fixture measures idempotent points debits, receipt consistency and rollback.

## How we built it

The Chrome workbench calls Firebase AI Logic for a compact scenario, policy and request-count proposal. A device-only route keeps arbitrary input local. Device-preferred or cloud-only inference is available for exact, approved public samples with separate consent. The UI records the source returned by the SDK. App Check protects the Firebase path. Spring compiles the approved interpretation, runs a bounded oracle and dispatches the PostgreSQL fixture. Firebase Hosting serves the UI and public review; the private database and protected Spring API run on Render.

## What we measured

In an operator-approved production run, App Check took 1.317 seconds. Firebase reported on-device inference with 0.005 seconds of initialization and **41.636 seconds of inference**, for 41.641 seconds total. The model extracted a booking, exactly one winner, and twenty requests. One row committed and one client succeeded, both for synthetic user 1. The slot ended with zero remaining capacity. The guarded run passed. Replaying a reporting fault changed the acknowledged winner and failed the rule. Fetching the retained Render report reproduced the downloaded server record; Java revalidation found zero false accepts and zero false rejects in 256 bounded states.

In a separate 54-attempt study on eight synthetic inputs, full generation matched 4/27 expected decisions and compact extraction with Java compilation matched 19/27. We kept the failed attempt in the denominator. An earlier device-preferred document run returned a cloud result. The improvements reflect changes to the prompt, output format and compiler coverage. A manual template supplied with the independent policy and count matched all eight tasks. No human comparison sessions have been submitted, so developer time savings, usability and competitive advantage remain unmeasured.

## What changed during development

The project carries forward earlier synthetic DSL, oracle and transaction experiments. The service work connected those experiments to a Chrome workbench, actual Firebase SDK routes, an independent approval step, an asynchronous Java/PostgreSQL runner, hosted deployment and an exported production report. A separate credential-free review can replay the wrong-winner observation. Next we want to run the counterbalanced human study and investigate the local model's ambiguity handling and variable latency.

## Submission fields for the owner

- **Code repository** · [GitHub](https://github.com/developer-sw/invariantlab)
- **Try it out** · Use the deployed Firebase Hosting judge URL from the local submission-links file.
- **Testing instructions** · [English walkthrough](JUDGING.md)
- **Demo video** · Upload the prepared English MP4 to YouTube with **Public** visibility and insert the resulting watch URL. English captions are available in [SRT format](demo.en.srt).
- **Before submitting** · Confirm team membership, ownership and the history of any earlier work. Review the rules in your own Devpost account and use the final submission control there. Submit by **2026-12-01 07:00 KST**. Keep the public review accessible through the end of judging, **2026-12-17 07:00 KST**. [Official requirements](https://firebasehybridaihackathon.devpost.com/rules)
