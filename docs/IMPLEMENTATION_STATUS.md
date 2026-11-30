# 구현 및 검증 기록

## 2026-11-30 KST · S0

프로젝트 작업 폴더에서 `git status`의 첫 결과는 Git 저장소가 아니라는 오류였다. `git ls-remote --symref`는 성공했으며 ref는 0개였다. `gh repo view developer-sw/invariantlab --json nameWithOwner,visibility,isEmpty,defaultBranchRef`로 공개 빈 저장소를 확인한 후 `git init -b main` 및 `git remote add origin https://github.com/developer-sw/invariantlab.git`을 수행했다. 공개 push 및 서비스 배포는 별도 단계다.

환경은 Windows, Git 2.55.0, Temurin JDK 21.0.11, Maven 3.9.16, Node 24.18.0, npm 11.16.0, Docker Desktop 엔진 29.9.3, Chrome 158.0.8127.37이다. Maven은 PATH에 없어서 IntelliJ IDEA 번들 실행 파일을 사용했다. 프로젝트 로컬 Maven 캐시는 `.local/m2`이다. 역사 실험은 Spring Boot 3.5.8을 유지하고 제품은 Java 21과 호환되는 같은 계열의 3.5.16을 고정했다. [Spring Boot 시스템 요구사항](https://docs.spring.io/spring-boot/3.5/system-requirements.html)

인수인계 문서 3개 및 3~7차 코드와 로그를 검토했다. 1~2차 독립 원본, 8차 별도 실행 프로그램, 3차 전용 README는 제공되지 않았다. 3·4·7차를 재실행해 3차 복합 규칙 10/10 검출과 정상 0/2 오탐, 4차 제한 상태 256개와 잘못된 명세 15/15 거부, 7차 직접 판정과 DSL 283/283 일치, 수동 템플릿 99/99를 확인했다. 7차에서 재사용한 SQLite 관측 20행의 서로 다른 상태는 2개다. [엔진 실험 기록](ENGINE.md)

## P0 · 실제 연결

| 경로 | 수행한 검증 및 근거 |
|---|---|
| Stage 5 | Firebase 13.0.0과 Vite로 빌드했다. 디버그 토큰 등록 후 같은 Chrome 프로필에서 App Check 발급 성공, 기기와 클라우드의 실제 SDK 출처 및 문서 입력 Hybrid 전환을 확인했다. [App Check 기록](../benchmarks/firebase-runtime-20261130.json) |
| Stage 6 | 원본의 롤백·재시도 테스트를 Testcontainers PostgreSQL 17에서 실행해 1/1 통과. 기존 하니스의 보호된 분기만 별도 복사본에서 실행해 3/3 통과. 결함 트랜잭션 분기를 포함한 원본 전체 실행 결과는 없다. [명령 및 측정값](POSTGRES.md) |
| 제품 규칙 | Java가 독립 승인 정책과 후보를 비교한다. v1 예약 DSL, v2 두 갈래 조건, 원문 JSON 중복 키 차단, 전제조건 및 관측값 재판정을 구현. [문법과 테스트](ENGINE.md) |
| 제품 DB | PostgreSQL 17.12, Flyway, Spring JDBC. 예약과 가상 포인트 각각 10회 × 20개 작업. 예약 매회 성공 1·저장 1·잔여 0. 포인트는 롤백 후 0건·1,000점, 재시도 후 1건·990점·영수증 1개였다. 같은 키의 금액 변경도 거부했다. [측정 조건](POSTGRES.md) |
| 로컬 API | `POST /api/specs/validate`와 `POST /api/runs`가 원문 요구사항 없이 동작한다. 두 워커, 대기열 8, DB에 저장되는 실행 상태, 60초 만료, 대기 중 취소, JSON 보고서를 구현했다. 서버가 실행 직전에 명세와 승인을 다시 확인한다. [API 계약](API.md) |

예약 보고서는 실제 커밋 행과 응답 사용자 목록을 기록한다. 같은 실행의 성공 사용자 ID를 0부터 세도록 바꾼 읽기 전용 대조군도 별도로 평가한다. 대조군은 보고 코드의 오류를 주입한 실험이다. 과거 SQLite의 동시성 결함 재현 결과는 원래의 로그에 보존했다.

### 백엔드 빌드와 Chrome 재검증

16:07 KST의 첫 `mvn verify`에서 49개 중 1개가 실패했다. 정확히 한 건 조건에 `COMMITTED EQ 99` 분기를 추가한 새 회귀 테스트에서 이전 클래스가 256개 상태만 비교했다. 당시 소스와 이전 클래스의 파일 시각이 모두 초 단위로 16:00:31이었고, Maven Compiler Plugin 3.14.1은 해당 소스를 재컴파일하지 않았다. 수정 작업과 최초 컴파일이 일어난 정확한 밀리초 순서는 기록에 없다.

프로젝트 POM을 사용하는 격리된 단일 클래스에서 이를 재현했다. 출력 문자열을 바꾸고 소스와 클래스의 수정 시각을 같게 두자 기본 컴파일러 설정은 이전 문자열을 반환했다. `backend/pom.xml`의 `lastModGranularityMs`를 `-1000`으로 설정해 근접한 시각에 기록된 소스를 다시 검사했다. 클래스보다 500ms 이른 수정 시각의 소스에서 바뀐 문자열이 나왔고, 이어서 변경 없이 실행한 빌드는 컴파일을 생략했다. [Maven Compiler Plugin 3.14.1 설정](https://maven.apache.org/plugins-archives/maven-compiler-plugin-3.14.1/compile-mojo.html#staleMillis)

| 실제 실행 명령 | 결과 |
|---|---|
| `mvn -B -ntp -f backend/pom.xml clean verify` | 16:15:01 KST 종료. 실행 49, 실패·오류·스킵 0, 18.137초 |
| `mvn -B -ntp -f backend/pom.xml verify` | 16:15:41 KST 종료. 실행 49, 실패·오류·스킵 0, 15.203초 |
| `node frontend/test/browser-smoke.mjs` | Chrome 158에서 두 예약 정책과 포인트 보고서 3건을 내려받고 PASS와 실제 관측값을 확인. 약한 규칙의 잘못된 허용 127건, 390px 뷰포트의 가로 넘침 없음 |

백엔드 49개는 API 5개, DB 21개, 규칙 엔진 23개다. 두 Maven 명령은 Windows 환경에 설치된 IntelliJ Maven으로 실행하고 `-Dmaven.repo.local`에 프로젝트의 `.local/m2`를 지정했다. PostgreSQL 테스트 컨테이너 생명주기는 Spring 테스트 컨텍스트가 관리한다.

기존 DB를 유지하고 로컬 8080번 포트의 InvariantLab JVM을 재기동했다. 재기동 후 같은 후보에 대한 실제 API 응답은 `REJECTED_ORACLE`, 비교 상태 448개, 잘못된 허용 64개였다. Chrome 스크립트는 수동 템플릿을 사용했고 세 실행 모두 실제 DB 보고서를 받았다. 페이지가 관측한 요청에서 합성 원문 표식과 외부 출처 전송은 0건이었다. 이 관측 범위는 해당 수동 경로 1회다. [Chrome에서 내보낸 관측값](../benchmarks/p0-browser.json)

### Stage 5 브라우저에서 Java 검증

진단 페이지의 두 출처 `http://127.0.0.1:5174`, `http://localhost:5174`를 각각 HTTP Origin으로 보내면 Spring 필터가 명세 검증을 403으로 거부하는 문제를 재현했다. `LocalRequestFilter`에 두 출처의 정확한 `POST /api/specs/validate`만 허용했다. `LocalApiTest`에서 다른 경로, 끝에 슬래시가 붙은 경로, GET, 등록되지 않은 포트는 403인지 검사한다.

16:18 KST에 `mvn -B -ntp -f backend/pom.xml clean verify`에서 API 6·DB 21·규칙 23, 총 **50/50**이 통과했다. 실패·오류·스킵은 0건이고 Maven 경과 시간은 18.463초였다. 기존 PostgreSQL을 유지하며 API를 재기동한 뒤 `node frontend/test/stage05-browser-smoke.mjs`로 두 루프백 출처를 재검증했다. Chrome 158이 직접 보낸 Origin을 확인하고 Stage 5의 실제 `validateWithJava` 함수로 고정 후보 네 종류를 제출했다. 각 출처에서 정확한 규칙·약한 규칙·모호성·미지원이 각각 예상 판정을 받았다. 이 8건은 Java 연결 대조군이며 AI 모델 추론 횟수에 포함하지 않는다. 이후 5173 워크벤치의 수동 3건도 재실행해 통과를 확인했다. [진단 브라우저 관측값](../benchmarks/p0-stage05-java-browser.json)

### SDK 추론과 Java DSL 재현

2026-11-30 16:26~16:42 KST, 기존 Windows Chrome 프로필에서 Firebase JS SDK 13.0.0으로 16회 실행했다. SDK 응답의 `inferenceSource`를 모든 호출에서 관찰했다. 일반 텍스트는 각 모드에서 명확한 예약 3회, 모호한 예약 1회, 미지원 도메인 1회로 구성했다. 생성 시간은 `generateContent()`를 기다린 시간이고 전체 시간에는 초기화와 로컬 Java 검증 왕복이 포함된다. 정확도는 고정 기준의 기대 판정을 얻은 횟수 / 전체 시도 수다. 모델에 전달한 세 텍스트와 지시문은 같은 내용으로 유지했다. [16건 실측 로그](../benchmarks/firebase-inference-20261130.json) · [측정 방법](../benchmarks/MEASUREMENT.md)

| 요청 모드와 입력 | SDK 출처 | 기대 판정 일치 | 생성 p50 / p95 | 전체 p50 / p95 |
|---|---|---:|---:|---:|
| ONLY_ON_DEVICE · 텍스트 | ON_DEVICE 5건 | 0/5 | 24.373초 / 45.703초 | 24.395초 / 45.727초 |
| ONLY_IN_CLOUD · 텍스트 | IN_CLOUD 5건 | 4/5 | 2.008초 / 3.126초 | 2.015초 / 3.140초 |
| PREFER_ON_DEVICE · 텍스트 | ON_DEVICE 5건 | 0/5 | 19.296초 / 25.255초 | 19.305초 / 25.265초 |
| PREFER_ON_DEVICE · text/plain 문서 | IN_CLOUD 1건 | 1/1 | 단일 관측 2.171초 | 단일 관측 2.178초 |

일반 텍스트 15건 전체에서 4건이 기대 판정과 일치했다. Java가 후보 입력을 거부한 9건도 오답에 포함했다. 나머지 6건은 Java가 구조를 받아들였으며, 그중 모호한 예약 사례 2건에서 잘못 허용하는 상태 47개(기기 전용)와 15개(클라우드 전용)를 찾았다. 모호한 사례의 기대 응답은 추가 확인 요청이었고 세 모드 모두 이를 충족하지 못했다. 기기 전용 및 일반 텍스트 Hybrid의 결과에는 수치 리터럴 오류나 승인된 요청 수와의 불일치가 있었다. 초기 2건의 입력 거부는 세부 사유 계측을 추가하기 전에 발생했다.

문서 전환 실험에서는 동일한 명확 예약 문장을 UTF-8 `text/plain` 첨부로 보내 기기 모델의 파일 형식 제한을 사용했다. 요청 모드를 `PREFER_ON_DEVICE`로 유지했고 SDK가 실제 `IN_CLOUD`를 반환했다. 이는 입력 형식에 따른 자동 전환의 실측이다. 모델 다운로드 지연이나 기기 장애에 따른 전환은 이번 실험의 측정 대상에 포함하지 않았다. 일반 텍스트 정확도와 백분위수는 문서 1건을 제외한다. 백분위수는 nearest-rank 방식이며 모드별 표본 5개에서 p95는 최댓값이다. [Firebase의 Hybrid 지원 범위](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started)

일반 텍스트의 `ONLY_IN_CLOUD`와 텍스트 문서의 `PREFER_ON_DEVICE` 실행에서 각각 SDK 출처 `IN_CLOUD`를 확인했다. 두 생성 후보는 허용된 필드·연산자·값만 담은 JSON으로 내보냈다. 각 후보를 실제 HTTP API로 다시 보내 독립 정책 `EXACTLY_ONE/v1`과 요청 수 20에 대해 검사했다. 양쪽 모두 256개 상태에서 잘못된 허용·거부가 0개였다. 재생성한 Java DSL은 각 내보내기의 DSL과 일치했다. [클라우드 텍스트 규칙](../benchmarks/firebase-cloud-text-rule-20261130.json) · [Hybrid 문서 규칙](../benchmarks/firebase-hybrid-document-rule-20261130.json)

## 재현 및 수동 설정

`git check-ignore -v -- .env experiments/stage05-firebase/.env.local`은 두 경로에 각각 일치하는 제외 규칙을 반환했고 `git ls-files`의 해당 경로 결과는 0개였다. 같은 시점에 Git에 추가 가능한 파일 95개에서 로컬 DB 비밀번호와 Firebase 웹 API 키·앱 ID·사이트 키의 실제 문자열이 포함된 파일은 0개였다. 비교 시 값은 출력하지 않았다.

기존 Firebase Console과 같은 Chrome 프로필의 Stage 5 탭에서 `getToken(appCheck, true)`를 실행했다. 1차는 556ms 후 SDK의 `appCheck/fetch-status-error`, 숫자 상태 표시를 추가한 2차는 585ms 후 HTTP 403이었다. 사용자가 디버그 토큰을 등록한 뒤 같은 탭을 새로고침한 3차에서 435ms 후 `verified: true`를 확인하고 모델 측정을 시작했다. 설정값·토큰·오류 본문은 기록에서 제외했다. [Chrome 실측 기록](../benchmarks/firebase-runtime-20261130.json) · [디버그 제공자 등록 절차](https://firebase.google.com/docs/app-check/web/debug-provider)

로컬 DB 자격 증명, Firebase 웹 설정 및 빌드 캐시는 Git에서 제외한다. `scripts/Start-Backend.ps1`이 해당 프로젝트의 Compose DB와 API를 시작한다. DB 포트는 127.0.0.1:55432, API는 127.0.0.1:8080이다. 실제 기기 추론에는 사용자가 제공하는 Firebase 웹 설정과 Chrome의 App Check 디버그 토큰 등록이 필요하다. 토큰 등록과 콘솔 설정은 로컬에서 수행한다.

대회 공식 마감은 2026-12-01 07:00 KST이고 내부 목표는 06:00이다. G1은 SDK의 실제 추론 출처로 판단한다. G2의 AI 유용성, G4의 개발자 작업시간 비교와 공개 배포·영상·제출은 후속 검증 대상이다. [공식 일정](https://firebasehybridaihackathon.devpost.com/details/dates)

## 자연어 의도 추출과 Java 컴파일 · 2026-11-30 KST

**독립 승인 절차를 갖춘 사용자 비교 실험으로 진행할 수 있다.** 같은 입력과 모드에서 기존 전체 명세 생성은 4/27, 시나리오·정책·요청 수 추출과 Java 컴파일은 19/27이 기대 동작과 일치했다. 명확화가 필요한 입력에서는 특히 기기 모델이 성공 의무를 추측했다. 사용자가 승인한 정책을 모델로 대체할 근거는 얻지 못했다. [실험 프로토콜과 세부 집계](../benchmarks/INTENT_STUDY.md)

### 실패 원인과 설계 변경

초기 기기 전용 0/5 중 4건은 Java 입력 거부였다. 수치 리터럴 2건, 요청 수 불일치 1건, 세부 사유 기록 전 거부 1건이다. 남은 1건은 명확화를 요청해야 할 입력에서 규칙을 제안해 독립 기준이 거부하는 상태 47개를 허용했다. 기존 SDK 스키마의 assertion 값은 임의의 문자열을 허용하지만 Java는 필드별 숫자·불리언을 구분한다. 모델이 상태·수량·절·리터럴 전체를 일관되게 생성해야 했고, 기존 v1의 단일 AND는 최대 한 건의 두 유효 결과를 표현할 수 없었다. 이 표현상의 차이는 코드에서 확인했다. 미보존된 거부 응답의 정확한 오탈자나 모델 내부 원인은 특정할 수 없다. 기존 원본 4개와 모든 시도의 집계를 해시로 재확인했다. [이전 16행 실패 분류와 원본 해시](../benchmarks/intent-baseline-audit.md)

React에서 **Extract intent**를 선택하면 모델은 도메인, 예약 정책, 요청 수 세 필드를 제안한다. UI는 검토자의 정책 선택과 모델의 제안을 분리한다. Java는 엄격한 입력 검사 후 정책과 수량이 일치하고 승인된 경우에만 DSL을 만든다. 정확히 한 건은 1건 커밋·성공 응답 1건·잔량 0을 요구한다. 최대 한 건에는 0건 커밋·성공 응답 0건·잔량 1도 허용되며, 각 분기는 슬롯과 성공 사용자까지 검사한다. 기존 Java 오라클의 제한 상태 검증과 DB 실행 전 별도 승인을 유지했다. 미지원·명확화·충돌에서는 컴파일된 후보가 없다. [컴파일 API 계약](API.md)

### 실제 SDK 비교

같은 Chrome 프로필에서 App Check 강제 갱신을 530ms에 확인했다. 16:55:10~17:02:07에 고정된 공개 합성 영어 문장 8개로 SDK 추론을 54회 시도했다. 각 방식·모드에서 8문장에 답하고 명확한 예약 대조군을 한 번 반복했다. 아래 시간은 SDK 생성 중앙값이며 분모는 모든 시도다. [원본 내보내기](../benchmarks/intent-firebase-study-20261130.json) · [최댓값·전체 검증 시간·출처별 집계](../benchmarks/intent-firebase-summary-20261130.json)

| 요청 모드 | 전체 생성 정답 | 의도 추출 정답 | 생성 중앙값, 전체 → 추출 | 실제 SDK 출처, 전체 / 추출 |
|---|---:|---:|---:|---|
| ONLY_ON_DEVICE | 0/9 | 6/9 | 13.088초 → 5.040초 | 기기 9 / 기기 9 |
| ONLY_IN_CLOUD | 4/9 | 9/9 | 1.517초 → 1.347초 | 클라우드 9 / 클라우드 9 |
| PREFER_ON_DEVICE | 0/9 | 4/9 | 13.117초 → 4.896초 | 기기 9 / 기기 8, 미확인 1 |

새 문장 네 개에서 전체 생성은 1/12, 의도 추출은 9/12였다. 전체 생성의 27개 응답은 모두 JSON이었지만 Java가 16개를 입력 단계에서, 6개를 반례로 거부했다. 추출은 26개 응답이 모두 스키마를 통과했다. 세 필드가 모두 맞은 것은 17개였다. 도메인 밖으로 올바르게 보류한 응답 두 개에도 불필요한 정책이나 잘못된 수량이 있었다. Hybrid 추출 한 건은 3.342초 후 출처·HTTP 상태 없는 진단 오류로 끝났다. 해당 시도를 정확도 분모와 시간 집계에 남겼다. 이번 텍스트 비교에서 클라우드로 전환된 Hybrid 응답은 관측되지 않았다. 문서 입력의 자동 전환 증거는 앞선 실험에 보존했다.

명확화가 필요한 여섯 번의 추출에서 클라우드는 2/2, 실제 기기 출처는 0/4가 올바르게 명확화를 제안했다. Java는 기기가 고른 네 구체적 정책과 미지원 재고 작업을 예약으로 분류한 한 제안의 실행 후보 생성을 차단했다. 클라우드 추론은 고정된 공개 합성 문장에만 사용했고 실행 중 할당량·속도 제한 신호는 없었다. 민감 원문을 클라우드로 재시도하는 경로는 두지 않았다. 한 Chrome 프로필, 고정 문장 8개, 두 방법의 다른 출력 문법이라는 조건이 정확도와 시간의 적용 범위다.

### 실제 DB, 회귀 및 경쟁력

처음 제시한 문장 중 두 건의 실제 SDK 응답을 Java에서 재컴파일해 보존된 후보 객체와 DSL을 대조했다. 클라우드의 정확히 한 건(요청 6개)과 기기 우선의 최대 한 건(요청 12개)은 각각 256개 상태에서 오판 0건이었다. 실제 PostgreSQL 작업은 두 건 모두 커밋·성공 응답 각 1건, 잔량 0, 커밋·응답 사용자 일치로 PASS였다. 최대 한 건의 0건 분기는 두 분기 DSL과 오라클에서 확인했다. 이 DB 실행의 관측값은 1건 분기였다. 같은 모호한 문장에 기기가 제시한 상반된 두 정책도 재검사했고 양쪽 모두 후보 없이 중단됐다. [실측 JSON과 실제 DSL·DB 보고서](../benchmarks/intent-booking-replay-20261130.json)

17:06:16 KST에 Maven `clean verify`가 19.175초에 통과했다. API 7개, PostgreSQL 21개, 의도 컴파일러 21개, 기존 오라클 23개로 **72/72**, 실패·오류·스킵 0개였다. 직전 50개에 컴파일러 테스트 21개와 실제 HTTP 경로 테스트 1개를 더했다. [Maven과 Surefire 집계](../benchmarks/intent-regression-20261130.json)

Stage 5 단위 테스트 59/59, 집계기 테스트 3/3, React 단위 테스트 9/9와 두 Vite 빌드가 통과했다. Chrome에서는 모의 모델과 실제 Spring·PostgreSQL 조합으로 명확화·충돌·재승인과 승인 후 DB 실행을 확인했다. 기기 API가 없거나 사용 불가능한 상태에서 두 생성 경로 모두 민감·미분류 원문의 추론 요청이 0건이었다. 수동 예약 두 정책과 포인트 시나리오도 다시 통과했다. 워크벤치는 내장 공개 샘플의 전체 문자열 일치와 명시적 동의를 SDK 호출 전에 확인한다. 사용자가 문장을 수정하고 공개로 다시 분류해도 임의 원문의 클라우드 처리는 차단된다. 이전 기기 오류에 대한 자동 클라우드 재요청도 없다. 실험 후 로컬 Java 연결이 끊기거나 응답을 읽지 못하면 다음 모델 호출 전에 일괄 실행을 중단하도록 보강했다. 이 보강은 보존된 54행의 채점에 영향을 주지 않는다.

독립 정책과 요청 수가 이미 주어진 수동 템플릿은 같은 여덟 과제에서 **8/8**이었다. 네 규칙은 Java 오라클과 일치했고 나머지 네 과제는 실행을 보류했다. AI가 수행한 추가 작업은 자유로운 영어 표현에서 검토할 정책과 수량을 제안하는 일이었다. 예를 들어 새 표현으로 전원 거절을 허용한 문장에서 세 모드 모두 최대 한 건과 요청 수 12를 추출했다. 두 방식의 최종 규칙 품질은 같은 Java 기준으로 검사한다. **G1**의 실제 Hybrid 경로와 **G3**의 Spring·PostgreSQL 연결은 실증했다. **G2**는 자연어 해석의 제한된 증거를 확보했고, 수동 대비 효용과 **G4**의 실제 개발자 시간·오류 비교는 열려 있다. 다음 단계에서는 새 문장으로 사람의 해석·수정·승인까지 포함한 과제를 비교할 수 있다. 자동 승인, 일반 도메인 성능, 시간 단축 또는 대회 수상 경쟁력을 입증하지 않았다. [수동 템플릿 실측](../benchmarks/manual-intent-template-20261130.json)

## S10–S12 · 제품, 참가자 실험과 배포 준비

### S10 · 실제 참가용 비교 실험

기존 54회 측정 페이지와 기록을 보존하고, 정식 프런트엔드에 별도 참가자용 페이지를 구현했다. 여덟 과제는 같은 공개 합성 문장 네 개를 수동과 Hybrid로 한 번씩 해석하는 구성이다. 반드시 한 건, 0건도 허용, 모호, 미지원 유형을 포함한다. 두 조건에 같은 안내와 빈 선택지를 제공한다. A/B 배정에 따라 각 문장을 먼저 처리하는 방식을 바꾼다. 정답은 제출 후 평가에 사용한다. 같은 문장을 두 차례 보므로 학습·기억 효과가 남는다. 기존 결과를 읽어 문장에 익숙한 참가자 역시 처음 접한 참가자와 구별해야 한다. [참가 절차와 측정 정의](PARTICIPANT_STUDY.md)

수동 조건은 실제 제품 템플릿을 생성해 Java에 검증을 요청한다. Hybrid 조건은 고정 문장 전송에 동의한 뒤 Firebase SDK로 세 필드를 추출한다. 모델 제안과 사람의 최종 답을 따로 기록한다. 잘못된 정책·수량은 실행을 보류하며, 유효한 명세도 DB 실행에 별도 승인이 필요하다. 익명 JSON에는 최초 노출·제출·최종 승인·완료 시간, 정책·수량, 수정 횟수, 명확화 질문, DB 결과, 미완료 사유가 담긴다. AI 실패 후 수동 전환과 자동 브라우저 검사는 각각 식별한다. 이번 단계에서 제공받은 실제 사람의 실험 결과는 **0건**이다. 작업 시간 단축과 편의성 비교는 실제 참여 이후 평가할 수 있다.

### S11 · 정식 워크벤치와 회귀 검증

영어 워크벤치에서 사용법, 예약·포인트 실행 절차, 실행 위치와 시간, 의도·정책 검토, DSL 및 반례, DB 실행과 보고서 다운로드, 근거 자료로 이동할 수 있다. 예약과 포인트는 실제 Spring·PostgreSQL의 결과를 표시한다. 화면은 과거 SQLite 결함/정상 실행과 이번 DB 관측, 보고 코드 오류를 주입한 읽기 전용 대조군의 출처를 표시한다. 기기 모델 실패 후 수동 검토로 전환할 수 있다. 320·390·768·1280px에서 가로 넘침이 없었고 화면에 연결한 정적 근거 7개의 응답 바이트를 원본과 대조했다. 54회 전체 기록, 집계 및 실제 AI 응답의 DB 재생도 내려받을 수 있다. [제품 실행 방법](../README.md)

제품에서는 내장 샘플 2개와 기존 실험에서 승인한 참가용 고정 문장 4개에 대해서만 공개 분류 및 동의 후 클라우드를 사용할 수 있다. 참가 페이지는 네 고정 문장만 제시한다. 임의 입력을 편집하면 기본 경로는 기기 전용이다. SDK 추론 출처와 경과 시간, 사용자가 실행한 App Check의 성공 여부·경과 시간을 제품 보고서에 담는다. Firebase 토큰을 보고서로 내보내지 않는다.

Chrome 자동 회귀에서 실제 Spring·PostgreSQL로 수동 예약 두 정책과 포인트의 보고서를 받았고, 약한 정책의 반례와 AI 제안 충돌 차단을 확인했다. 참가 UI의 자동 스모크에서는 모의 모델로 8개 과제, 실제 예약 PASS 3건, 명확화·도메인 보류 및 반례 거부, 수동 전환과 중도 철회를 검사했다. 이 실행의 사람 표본 수와 실제 Firebase 추론 수는 모두 0이다. 최종 Maven `clean verify`는 18.701초에 **79/79**가 통과했다. 기존 72개에 사설·HTTPS 배포 Origin 테스트 4개와 비동기 수명·보존 테스트 3개를 추가했다. 프런트엔드 18/18, Stage 5 59/59, 집계기 3/3도 통과했다. 실패·오류·스킵은 0개였다. 작업자 2개와 대기열 8개, 기한·취소 처리 및 실제 DB 정합성을 유지했다. 5173이 사용하는 Spring을 최종 JAR로 정상 교체했고, 교체 전후 기존 DB 보고서 50건의 전체 내용 해시가 일치했다. 교체 후 Chrome 회귀 4종을 모두 재실행해 통과했다. [제품 QA 기록](../benchmarks/s11-product-qa-20261130.json) · [배포 구성과 실측](DEPLOYMENT.md)

### S12 · 배포 검증 및 남은 조건

| 확인한 대상 | 실제 결과 |
|---|---|
| Firebase Hosting 공식 에뮬레이터 | CLI 15.37.0에서 배포 빌드 14개 파일(제품·참가 HTML 2개와 해시 자산 12개)이 서비스 응답과 바이트 단위로 일치했다. 보안·캐시 헤더도 검사했다. 진단 앱, 환경 파일, 연결되지 않은 API 경로의 응답은 404였다. 프로덕션 JS에서 App Check 디버그 전역값을 설정하는 코드가 없음을 정적 검사했다. |
| Spring + PostgreSQL 사설 배포 | 격리된 Compose에서 Spring이 배포용 프런트엔드와 API를 같은 루프백 출처로 제공했다. PostgreSQL의 외부 공개 포트는 0개였다. 과거 실제 클라우드 응답 하나를 최종 Java에 재생해 같은 DSL과 256개 상태 일치를 확인했다. 이 예약, 두 분기 정책 예약, 포인트 차감을 실행한 뒤 Spring을 다시 시작해 세 보고서가 전부 일치함을 확인했다. |
| 운영 도메인 설정 | 로그인된 Google Cloud의 reCAPTCHA 웹 키 카드에서 앱에 설정된 키와 기본 Hosting 호스트가 모두 일치함을 읽기 전용으로 확인했다. 키값, 프로젝트 식별자와 디버그 토큰은 증거 파일에서 제외했다. |
| 운영자 인증 HTTPS 게이트웨이 | 로컬 테스트 CA와 DNS 이름을 검증한 TLS 연결에서 루트·참가 페이지·JS·시나리오 API는 무인증 401, 올바른 운영자 인증으로 200이었다. 다른 Origin의 쓰기는 403, 승인된 같은 Origin의 쓰기는 202였다. 실제 포인트 요청 4개는 차감 1건·잔액 990·동일 영수증으로 PASS였다. Spring과 DB의 호스트 공개 포트는 0개였다. |
| 실제 외부 HTTPS | 기본 Hosting 주소에서 `/`, `/participant.html`, `/api/scenarios`가 모두 HTTP 404였다. Cloud Run 연동은 결제 계정 및 Blaze 전환이 필요한 경로다. 현재 Spark 설정을 유지했다. |
| 정식 앱의 새 실제 모델 실행 | 기존 Chrome 프로필에서 5173 제품 화면 및 Spring 연결을 관찰했다. Windows 제어 도구가 현재 브라우저 URL을 확인하지 못해 입력 제어가 중단됐다. 이 실행에서 새 App Check 발급부터 실제 Firebase 추론·사람 승인·DB 보고서까지 이어진 기록은 아직 확보하지 못했다. 기존 54회 및 후속 DB 재생과 이번 브라우저 회귀 기록은 각각 별도의 증거다. |

[Hosting 실측 JSON](../benchmarks/s12-hosting-20261130.json) · [배포 및 재현 절차](DEPLOYMENT.md) · [기존 SDK 출처·실패·시간](../benchmarks/INTENT_STUDY.md) · [Cloud Run 결제 조건](https://firebase.google.com/docs/hosting/cloud-run)

사용자는 Spark를 유지하고 로컬 통합과 배포 준비까지 진행하는 방식을 선택했다. 결제 계정 연결, 유료 서비스 가입, 외부 게시 및 Devpost 제출은 수행하지 않았다. 준비된 패키지로 로컬 참가자 파일럿을 시작할 수 있다.

같은 Chrome 프로필에서 [로컬 정식 제품](http://127.0.0.1:5173/)을 열어 **Firebase App Check → Verify App Check**를 누른다. 성공하면 고정 **Explicit booking rule**에 **Prefer on-device**와 공개 합성 입력 동의를 선택해 **Extract intent**를 실행한다. 원문을 읽고 독립 정책과 요청 수를 선택한 뒤 **Compile approved intent**에서 DSL·오라클을 확인한다. 별도 실행 승인 후 **Run verification → Export JSON**을 누르면 다운로드한 파일 하나를 `node scripts/Verify-WorkbenchReport.mjs "<보고서 경로>"`로 로컬 DB와 대조할 수 있다. 이 기술 확인에는 참가자 실험 시간을 합산하지 않는다. [참가 페이지](http://127.0.0.1:5173/participant.html)

## S13–S14 · 무료 외부 배포와 최종 검증

소유자가 Spark Hosting과 Render Free 웹·DB의 외부 배포 및 공개 GitHub 반영을 승인했다. 최초 공개 커밋은 `0abac0c`며 배포 소스와 Blueprint를 담은 `26e0d8e`를 원격 main에 반영했다. 당시 Git 인덱스에 포함된 172개 파일을 검사했고 동결된 benchmark JSON 14개의 원본 바이트가 일치했다. [배포 소스 커밋](https://github.com/developer-sw/invariantlab/commit/26e0d8e) · [배포 검증 수치](../benchmarks/s13-release-20261130.json)

| 범위 | 11월 30일에 확인한 결과 |
|---|---|
| Java 및 PostgreSQL | Maven clean verify 86/86, 실패·오류·스킵 0. 기존 79개에 Render 인증·CORS 및 DB 연결 검증 7개를 추가했다. 로컬에서 512MiB·0.1 CPU로 Render 프로필을 기동했다. 실제 DB에서 예약 요청 6개의 성공 응답과 커밋 사용자가 일치했고, 포인트 요청 8개 후 잔액은 990이었다. 활성 DB 연결 4개는 모두 TLS 1.3이었다. |
| 제품·참가 화면 | 프런트엔드 21/21, 프로덕션 빌드 성공. 실제 Chrome의 격리 프로필로 화면·의도 검토·개인정보 처리·참가 흐름 회귀 및 모의 Render API에 대한 CORS 동작을 확인했다. 최종 정적 빌드 15개 파일과 응답 헤더를 Firebase Hosting 에뮬레이터에서 대조했다. |
| 배포 접근 제어 | Hosting의 정적 소개·근거는 공개한다. Render를 설정한 두 화면은 운영자 토큰으로 시나리오 목록 인증에 성공해야 모델 및 Java 작업이 열린다. 토큰은 탭 메모리에만 둔다. API는 등록한 단일 Hosting Origin과 운영자 토큰을 검사한다. Render가 설정되지 않은 기본 Hosting 도메인에서는 소개·근거만 열린다. App Check는 Firebase 요청을 보호하며 Spring API 인증은 별도로 적용된다. |
| 과거 증거 | 원본 54회와 실패를 포함한 집계, DSL, 오라클, DB 기록 보존을 위한 기존 해시 검사가 통과했다. 50건의 DB 내용 일치는 S11 JAR 교체 때 측정했다. 이번 로컬 Render 프로필 검증에는 보존된 h02 추출을 사용했다. |
| 실제 외부 서비스 | 처음에는 CLI 계정이 없고 Hosting 루트·참가 경로가 404였다. 로그인 후 Spark에 정식 프런트엔드를 게시했다. 같은 소스 커밋에서 Render 웹 서비스 배포 8161491565와 PostgreSQL 배포 8161460362가 각각 공급자 상태 `success`를 기록했다. 이후 공급자가 발급한 HTTPS 주소로 다시 빌드해 Hosting을 갱신했다. 18:15 KST에 공용 제품·참가 화면 200, 파일 15개의 바이트 및 보안·캐시 헤더를 확인했다. 실제 Render 준비 상태 200, 등록 출처 사전 요청 204, 해당 출처에서 토큰 없는 조회 401, 누락·다른 출처의 조회 403이었다. 운영 App Check·추론·사람 승인과 외부 DB 보고서의 대조는 별도 실험으로 남아 있다. |
| 독립 승인 및 참가 기록 | 기존 프로필에서 Windows 제어 도구가 현재 URL을 판별하지 못해 이번 시도에서도 브라우저 입력 전에 중단됐다. 로컬 제품·참가 화면 HTTP 200과 실제 API 시나리오 두 개를 다시 확인했다. 현재 접수한 새 제품 보고서와 실제 사람의 비교 실험은 각각 0건이다. 편의성·작업시간 단축은 미검증이다. |

### 계정 설정 재현 및 사용자 승인

1. 프로젝트 루트의 PowerShell에서 `& .\.local\hosting-tools\node_modules\.bin\firebase.cmd login`으로 Spark 프로젝트 계정에 로그인한다. Render에서 **New → Blueprint**를 열고 GitHub의 이 저장소와 `main`을 선택한다. **Free** 웹 서비스와 **Free** PostgreSQL 각 하나를 확인한다. `INVARIANTLAB_HOSTING_ORIGIN`에는 Firebase 콘솔의 기본 `.web.app` HTTPS 출처만 입력하고 배포한다. 비용이나 결제수단 등록이 요구되면 진행을 멈춘다. [Render 구성과 한도](RENDER.md)
2. Render에서 웹 서비스가 **Live**가 되면 공개 `.onrender.com` 주소를 확인한다. `./scripts/Publish-Hosting.ps1 -RenderOrigin <Render의-HTTPS-출처>`는 실제 서비스의 준비 상태·운영자 인증 요구·Hosting Origin 허용을 확인한 후, 해당 출처로 새 빌드를 생성하여 정적 Hosting만 배포한다. 이어서 공용 HTTPS의 응답 바이트와 헤더를 확인한다. [배포 스크립트](../scripts/Publish-Hosting.ps1)
3. 운영 Hosting 주소에서 Render 운영자 토큰을 **Operator credential**에 직접 입력한다. **Verify App Check → Extract intent** 실행 후 사람 본인이 독립 정책·요청 수를 선택하고 의도를 승인한다. **Compile approved intent**로 DSL·오라클 결과를 읽고 실행 승인 후 **Run verification → Export JSON**을 완료한다. 토큰 값은 로컬 보고서에도 들어가지 않는다. 같은 조건으로 로컬 기기 검증도 가능하다.
4. 로컬 보고서는 `node scripts/Verify-WorkbenchReport.mjs "<파일>"`로 확인한다. 이 프로젝트에서 배포한 Render 보고서는 `./scripts/Verify-HostedReport.ps1 -ReportPath "<파일>"`로 대조한다. 배포 때 로컬에 저장한 확인된 출처를 사용하고, 운영자 자격증명은 숨김 입력으로 받는다. 검증기는 저장된 DB 보고서 전체와 다운로드한 내용을 대조한다. SDK 출처·App Check 시간은 브라우저 관측값이다. [운영 보고서 확인](../scripts/Verify-HostedReport.ps1) · [보고서 검증기](../scripts/Verify-WorkbenchReport.mjs)

## S15 · 실제 운영 전체 경로 완료

2026-11-30 18:27 KST, 사용자가 운영 Chrome에서 Firebase App Check, 기기 추론, 독립 정책·요청 수 승인, DSL 확인 및 PostgreSQL 실행을 거쳐 보고서를 내려받았다. 실행 ID는 `23f04c62-1e8f-4fc6-955e-91a511817815`다. App Check **1,317ms**, 모드 **ONLY_ON_DEVICE**, 실제 출처 **ON_DEVICE**, 초기화 **5ms**, 추론 **41,636ms**, 전체 AI 처리 **41,641ms**였다. 자연어에서 BOOKING / EXACTLY_ONE / 20을 추출했다. 이 1회는 이전 Firebase 54회의 분모·중앙값에 합산하지 않았다.

18:35 KST에 사용자 숨김 인증으로 운영 Render의 실행 ID별 저장 보고서를 다시 조회했다. 내려받은 서버 보고서 전체가 동등했고, 공개 원본 SHA-256과 대조 영수증의 해시가 일치했다. 같은 후보를 운영 Java에서 다시 검증해 DSL, 256개 상태, 거짓 수락·거짓 거절 각 0건을 확인했다. 빈 슬롯 1개로 시작해 요청 20건 후 커밋 1건, 성공 응답 1건, 잔여 0이었다. 커밋한 합성 사용자와 성공 응답 사용자는 모두 1이었고 슬롯도 일치했다. 결과는 SUCCEEDED / PASS였다. 응답 사용자 번호를 0으로 바꾼 읽기 전용 대조군은 FAIL이었다. API 대조는 PostgreSQL에 저장된 관측을 조회했다. 운영 DB 원시 테이블을 별도 SQL 세션에서 재조회하지는 않았다. [원본 보고서](../benchmarks/production-booking-20261130.json) · [Render 영수증 및 DSL](../benchmarks/production-booking-check-20261130.json)

## S16 · 공개 심사 경로와 제출 전 검증

Spark Hosting에 `/judge.html`을 게시했다. 새 Chrome 세션에서 운영자 토큰 없이 두 관측을 바꿔 보고 후보의 다섯 조건을 비교하고 원본과 영수증을 다운로드했다. 23개 파일의 외부 응답 바이트를 대조했다. 심사 페이지는 정적 파일만 읽는다. 새 Java·DB 작업은 로컬 워크벤치에서 직접 수행할 수 있다. Maven 86/86, 프런트엔드 21/21, Stage 5 59/59, 집계·배포 계약 5/5가 통과했다. 기존 320px 레이아웃 회귀에서 발견한 메뉴 넘침을 수정하고 재검증했다. 실제 사용자 비교 실험 접수는 0건이며 시간 단축, 편의성 및 경쟁 제품 대비 우위는 미검증이다. [종합 검증](submission/RELEASE.md)

## S17 · 영어 시연 및 Devpost 제출 준비

공개 원본 코드에 소유자가 선택한 Apache-2.0을 적용했다. 영어 README, 심사 안내, Devpost 초안, 영어 음성·자막을 포함한 2분 17초 시연 MP4를 준비했다. 영상은 실제 로컬 Java 검증 동작과 배포된 화면에서 조회한 운영 증거를 담았다. 제출용 링크와 영상은 소유자의 로컬 패키지에 있다. 공개 YouTube 영상 URL 등록과 Devpost 최종 제출은 남아 있다. 마감은 2026-12-01 07:00 KST다. [영문 제출 초안](submission/DEVPOST.md) · [심사 절차](submission/JUDGING.md) · [라이선스](../LICENSE)
