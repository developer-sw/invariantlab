# Submission handoff

## Production evidence

The independently approved production run finished at 09:27:29 UTC on 30 November 2026. The recorded worker interval was 1.904136 seconds. That interval excludes App Check, AI inference, human review and queue admission. At 18:35 KST the authenticated Render report matched the export and a fresh Java validation returned the approved DSL. PostgreSQL committed synthetic user 1 on the requested slot; the sole successful acknowledgement named user 1. The negative control substituted 0 in the acknowledgement and failed.

The verification read the observation persisted in PostgreSQL. An operator with an existing internal SQL session can independently check the retained fixture row and slot using the read-only query while that history exists. The public receipt records the authenticated API comparison and Java recheck. No direct external SQL query is claimed. [Read-only query](../../benchmarks/production-booking-rows.sql) · [Export and receipt verification](../../benchmarks/verify-production-booking.mjs)

## Validation on 30 November

| Check | Result |
|---|---|
| Maven clean verify | 86 passed, 0 failures, errors or skips, 21.095 s |
| Historical protected PostgreSQL fixtures | Rollback 1/1 and combined suite 3/3 |
| Frontend and diagnostics | Frontend 21/21, Stage 5 59/59, aggregation and release contract 5/5, production build passed |
| Chrome regression | Workbench, privacy, intent, Render access and eight-task automated participant smoke passed. A new navigation link initially overflowed at 320px; navigation now wraps and the original assertion passes. |
| Credential-free review | Fresh Chrome session, PASS → FAIL → PASS, downloadable report digest matched. Checked at 360, 768 and 1280px. Only static GET requests. |
| Public Hosting | Connected production build, three HTML entry points, 23 files matched the release bytes over external HTTPS. Protected API and App Check configuration retained. |
| Historical evidence | Original 54 scheduled attempts and earlier frozen baseline verified separately. One production case, zero submitted human comparison sessions. |

## English demonstration

The prepared MP4 runs **2:17.02**. It uses 1280×720 H.264 at 25 fps, AAC English narration and burned-in English captions. All 3,425 video frames and the audio stream decoded. Its SHA-256 is `3b8eefe23e86aa5c411f61bdbbd90066acab3208fd1fb323a9a6044d2655eccb`.

The opening shows a real local Chrome workbench and a live Java rejection of a weak candidate. The remaining scenes use the public review and evidence library. They show the previous operator's production inference and PostgreSQL evidence. Filming made no new model call and created no production job. Narration uses an installed English Windows voice. [Caption track](demo.en.srt)

## Final submission

The local delivery package includes the MP4, separate English captions, a captured product image, the actual hosted URLs, the English draft and the testing instructions. Upload the video publicly to YouTube, paste its watch URL and the testing link into Devpost, and review team details and official terms before final submission. The workbench operator credential stays private. [Devpost copy](DEVPOST.md) · [Judging instructions](JUDGING.md) · [Official rules](https://firebasehybridaihackathon.devpost.com/rules)
