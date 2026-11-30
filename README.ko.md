# InvariantLab

운영 실행에서 기기 추론 41.636초, App Check 1.317초를 기록했다. Render의 저장 보고서 전체가 다운로드 원본과 일치했고 Java 재검증은 256개 상태에서 오판 0건이었다. 운영 워크벤치의 **Review a production run**은 토큰 없이 사용할 수 있다. [영어 사용법과 최신 결과](README.md) · [심사 안내](docs/submission/JUDGING.md)

테스트가 성공했어도 판정 조건이 틀리면 결함을 놓칠 수 있다. InvariantLab은 예약 규칙을 사용자가 선택한 독립 정책과 비교한 뒤, 격리된 PostgreSQL에서 동시 요청을 실행해 커밋 행과 응답을 대조한다. 예를 들어 “저장 건수 ≤ 1”만 검사한 후보는 “한 명이 예약에 성공해야 한다”는 정책에서 잘못된 합성 상태 127개를 통과시켰다.

## 로컬 실행

Firebase Hosting과 무료 Render 웹·PostgreSQL 구성, 운영자 접근 방법, 외부 검증 진행 상태는 배포 문서에 있다. [Render 배포](docs/RENDER.md) · [실측 상태](docs/IMPLEMENTATION_STATUS.md)

Windows에서 Docker Desktop의 Linux 엔진, JDK 21, Maven 3.9+, Node 24.18.0과 npm을 사용했다. 저장소 루트에서 PowerShell 창 두 개를 연다.

첫 번째 창에서 프로젝트 전용 PostgreSQL과 Spring API를 시작한다. 스크립트는 PATH 또는 IntelliJ의 Maven을 찾고, 처음 실행할 때 로컬 DB 비밀번호를 Git에서 제외한 `.env`에 생성한다.

```powershell
.\scripts\Start-Backend.ps1
```

두 번째 창에서 영어 UI를 시작한다.

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

Chrome에서 [로컬 워크벤치](http://127.0.0.1:5173)를 연다. 수동 템플릿과 DB 검증은 Firebase 계정 없이 사용할 수 있다. Vite가 API 요청을 로컬 Spring 서비스의 8080번 포트로 전달하며, PostgreSQL은 루프백의 55432번 포트를 사용한다.

| 사용 목적 | 진입점 |
|---|---|
| 정식 제품 | [워크벤치](http://127.0.0.1:5173/)에서 예약 또는 포인트 프로토콜을 선택한다. 보고서는 실제 DB 관측, 승인 정책 및 규칙 출처를 담는다. |
| 실제 사람의 수동·Hybrid 비교 | [참가 페이지](http://127.0.0.1:5173/participant.html)에서 같은 네 문장을 두 방식으로 수행한다. [참가 안내](docs/PARTICIPANT_STUDY.md) |
| 고정 SDK 비교 재현 | [Stage 5 진단 페이지](http://127.0.0.1:5174/intent-study.html)는 기계 측정과 재현을 위한 별도 앱이다. [54회 측정](benchmarks/INTENT_STUDY.md) |
| 배포 빌드 검증 | `npm.cmd --prefix frontend run build` 후 `node scripts/Verify-Hosting.mjs`를 실행한다. 격리된 PostgreSQL과 같은 출처에서 서비스하는 Compose 구성이 있다. [배포 절차](docs/DEPLOYMENT.md) · [외부 Hosting 확인 결과](benchmarks/s12-hosting-20261130.json) |

## Try a verification run

1. Select **Single-slot booking**, **Exactly one commit**, and 20 parallel requests.
2. Click **Use manual template**, then **Validate against reference policy**. Open **Validated DSL** to inspect the rule. To see a counterexample, keep only the `COMMITTED` assertion and change its operator to `LE`. Validate again, then restore the template to proceed.
3. Approve the validated rule and click **Run verification**. Compare the committed and successful user IDs in **Run evidence**. **Export JSON** downloads the observation, approved policy and candidate provenance.
4. Select **Idempotent points debit** and approve the fixed protocol. The report shows the balance immediately after rollback and after 20 retries with the same request key.

## 구조와 증거

| 구성 요소 | 확인할 내용 |
| --- | --- |
| React · TypeScript · Firebase AI Logic | 브라우저에서 요구사항을 입력하거나 수동 템플릿을 선택한다. 민감·미분류 입력에는 기기 전용 정책을 적용한다. 클라우드 경로는 공개 합성 입력에 대해 별도 동의가 필요하다. 요청 모드와 실제 SDK가 보고한 추론 출처를 구분한다. |
| Java DSL · Test Oracle | 서버가 JSON 중복 키, 타입, 필드, 전제조건 및 승인된 요청 수를 검사한다. 정확히 한 건과 최대 한 건의 정책을 구별하고, 제한 상태 탐색에서 예상 판정과 다른 첫 반례를 돌려준다. [문법과 탐색 범위](docs/ENGINE.md) |
| Spring JDBC · Flyway · PostgreSQL 17 | 예약은 조건부 UPDATE와 유일성 제약으로 보호한다. 포인트 차감은 동일 키·동일 금액에 기존 영수증을 반환한다. 실험은 실행 ID별로 분리한 합성 행만 사용한다. [재현 절차 및 실험 기록](docs/POSTGRES.md) |
| 비동기 REST API | 작업 상태와 업무 판정을 분리하고 실행 요청, 승인 정보, 관측값을 PostgreSQL에 저장한다. 제한된 대기열·기한·대기 중 취소를 지원한다. [API 계약](docs/API.md) |

2026-11-30 KST 의도 추출 단계에서 DSL·반례 탐색·PostgreSQL·의도 컴파일러 회귀 72/72가 통과했다. S12 최종 Maven 빌드는 비동기 수명과 배포 경계 검증까지 포함해 **79/79**가 통과했다. 예약 및 포인트 각각 10회 × 20개 작업에서 예약은 매회 커밋 1건·잔여 0, 포인트는 롤백 직후 원장 0건·잔액 1000, 재시도 후 1건·990이었다. Chrome 158에서 예약 두 정책과 포인트 시나리오의 보고서 세 건을 내보냈다. 보고 코드에 식별자 변환 오류를 주입한 읽기 전용 대조군은 두 예약 실행에서 모두 FAIL이었다. [최종 제품 QA](benchmarks/s11-product-qa-20261130.json) · [의도 추출 단계 기준점](benchmarks/intent-regression-20261130.json) · [브라우저 실측 데이터](benchmarks/p0-browser.json)

합성 상태 탐색과 로컬 DB 실험이 검증한 범위는 제공된 두 시나리오다. 고객 수요, 실제 운영 장애 검출률, 다른 도구 대비 우위는 미검증이다. 과거 SQLite 관측과 새로운 PostgreSQL 측정치는 각 실험 기록에서 구별한다. 이후 Firebase Hosting과 Render에 외부 배포를 완료했다. 해커톤 제출은 소유자가 별도로 진행한다. Firebase의 기기·클라우드 실증 결과는 실행 출처별 검증 기록에서 확인할 수 있다. [구현 현황](docs/IMPLEMENTATION_STATUS.md)

Firebase 실측에서 같은 Chrome 프로필의 App Check 토큰 발급과 두 SDK 추론 출처를 확인했다. 고정 텍스트 5건씩에서 기대 판정은 기기 전용 0/5, 클라우드 전용 4/5, 기기 우선 0/5였다. 동일한 합성 요구사항을 텍스트 문서로 보낸 별도 Hybrid 요청은 클라우드로 자동 전환됐고 Java 검증을 통과했다. [실행별 시간과 판정](benchmarks/firebase-inference-20261130.json) · [생성된 규칙과 Java DSL](benchmarks/firebase-hybrid-document-rule-20261130.json)

워크벤치의 **Extract intent**는 자연어에서 예약 도메인, 정책, 요청 수를 제안한다. **Reference policy**에서 사용자가 업무 의도와 수량을 별도로 확인하고 **Compile approved intent**를 누르면 Java가 고정 전제조건과 검증식을 생성한다. 동일한 영어 합성 문장에 대한 새 SDK 실험에서 기존 전체 명세 생성은 4/27, 의도 추출과 Java 컴파일은 19/27이 기대 동작과 일치했다. 기기 출처에서 모호한 문장에 대한 명확화는 0/4였다. 수동 템플릿은 독립 정책과 수량을 제공했을 때 8/8이었고, 사용자 작업 시간은 측정하지 않았다. [실험 설계와 결과](benchmarks/INTENT_STUDY.md) · [실제 응답에서 PostgreSQL까지 재검증](benchmarks/intent-booking-replay-20261130.json)

## Verification commands

From the repository root with Docker running, use `mvn -B -ntp -f backend/pom.xml clean verify` to compile the engine, run JUnit and PostgreSQL Testcontainers tests, and package the backend. On Windows, run `.\scripts\Test-Stage6.ps1` to reproduce the protected cases from the historical Stage 6 harness. With the local UI and API running, use `node frontend/test/browser-smoke.mjs` to repeat the Chrome manual workflow. Install Google Chrome and the frontend dependencies first.

For Firebase diagnostics, enter the registered web configuration and site key in the ignored `experiments/stage05-firebase/.env.local`. Register any localhost App Check debug token privately in the Firebase console and keep App Check enforcement enabled. The workbench reads this file unless `frontend/.env.local` exists. [Configuration template](experiments/stage05-firebase/.env.example) · [Firebase setup and evidence](docs/FIREBASE.md)
