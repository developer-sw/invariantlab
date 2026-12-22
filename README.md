# InvariantLab

**동시 예약의 정합성과 포인트 차감의 멱등성을 검증하는 백엔드 테스트 도구**

Java 21 · Spring Boot · PostgreSQL 17 · Firebase AI Logic · React · TypeScript

[Google Firebase #BuildHybridAI 2026](https://firebasehybridaihackathon.devpost.com/) 해커톤 · Web/Chrome 부문 · 개인 출품 · 2026.11.30

**[로그인 없이 데모 보기](https://invariantlab-hybrid-spike.web.app/judge.html)** · [운영자용 워크벤치](https://invariantlab-hybrid-spike.web.app/) · [시연 영상 2분 17초](https://www.youtube.com/watch?v=e_ZS0d_gxn8) · [Devpost 출품작](https://devpost.com/software/invariantlab) · [English](README.en.md)

## 예약은 한 건, 성공 응답도 한 건인데 왜 실패할까요?

정원이 한 명인 시간대에 20명이 동시에 예약을 시도하는 상황을 재현했습니다. **DB에 저장된 예약자와 성공 응답을 받은 사람이 달라도** 건수만 확인하는 테스트는 통과합니다. InvariantLab은 실행 전에 테스트 규칙이 이런 오류를 걸러낼 수 있는지 확인하고, 실행 후에는 DB 기록과 응답을 대조합니다.

[공개 데모](https://invariantlab-hybrid-spike.web.app/judge.html)에서 **Guarded run**과 **Seeded reporting fault**를 번갈아 선택하면 차이를 확인할 수 있습니다.

| 비교 항목 | 정상 실행 | 응답 ID 오류 재현 |
| --- | ---: | ---: |
| 저장된 예약 / 성공 응답 | 1건 / 1건 | 1건 / 1건 |
| 남은 자리 | 0개 | 0개 |
| DB에 저장된 예약자 | 1번 | 1번 |
| 성공 응답의 사용자 | 1번 | **0번** |
| 건수만 검사한 결과 | 통과 | 통과 |
| **InvariantLab 판정** | **PASS** | **FAIL** |

공개 데모는 배포 환경에서 가상 사용자 20명으로 실행한 결과와, 같은 기록에서 응답 ID만 바꾼 사례를 브라우저에서 다시 판정합니다. 새로운 AI 호출이나 DB 쓰기는 발생하지 않습니다.

[실행 원본 JSON](benchmarks/production-booking-20261130.json) · [Render 저장 보고서 대조 및 Java 재검증 결과](benchmarks/production-booking-check-20261130.json)

<details>
<summary>실행 화면 4장 펼치기 · 요구사항 입력부터 PostgreSQL 검증까지</summary>

| ① 영어 요구사항 입력 | ② 기기에서 시나리오·정책·요청 수 추출 |
| --- | --- |
| [![예약 조건과 병렬 요청 수를 설정한 워크벤치](docs/images/01-workbench.png)](docs/images/01-workbench.png) | [![기기에서 예약, 정확히 한 건, 요청 20건을 추출한 결과](docs/images/02-on-device-intent.png)](docs/images/02-on-device-intent.png) |
| **③ Java가 생성한 규칙과 반례 검사 결과** | **④ PostgreSQL 실행과 오류 재현 결과** |
| [![승인된 예약 규칙을 합성 상태 256개에서 비교한 결과](docs/images/03-java-oracle.png)](docs/images/03-java-oracle.png) | [![정상 실행은 PASS, 응답 사용자 오류는 FAIL로 판정한 보고서](docs/images/04-postgresql-evidence.png)](docs/images/04-postgresql-evidence.png) |

</details>

## 백엔드 설계와 검증 결과

### 1. 테스트가 놓치는 반례 찾기

“정확히 한 명이 예약에 성공해야 한다”와 “최대 한 명까지 성공할 수 있다”는 **아무도 성공하지 않았을 때** 판정이 갈립니다. Java 검증 엔진은 테스트 조건을 전용 규칙 언어(DSL)로 변환합니다. 그런 다음 사용자가 선택한 기준 정책과 테스트 규칙이 서로 다르게 판정하는 첫 사례를 찾습니다.

빈자리 하나에 유효한 요청만 들어오고 외부 장애가 없다는 전제에서, `EXACTLY_ONE` 정책을 기준으로 합성 상태 256개를 비교했습니다.

| 테스트가 확인한 조건 | 잘못 통과시킨 상태 수 |
| --- | ---: |
| 예약 저장 건수 ≤ 1 | 127 |
| 예약 저장 건수 = 1 | 63 |
| 저장 1건, 성공 응답 1건, 잔여 0개, 예약 시간대 일치 | 1 |
| 위 네 조건과 **예약자 일치** | **0** |

마지막까지 남은 반례가 공개 데모의 사용자 불일치입니다. 이 수치는 정해진 상태 조합을 비교한 결과이며 실제 서비스의 장애 발생률을 뜻하지 않습니다.

[규칙 엔진](backend/src/main/java/lab/invariant/engine/OracleEngine.java) · [정책과 탐색 범위](docs/ENGINE.md) · [조건별 실험 원본](experiments/stage04-dsl/results.txt)

### 2. 동시성 제어와 포인트 차감의 멱등성

실행마다 별도의 `run_id`로 데이터를 격리했습니다. 로컬 PostgreSQL 17에서 시나리오별로 **병렬 작업 20개씩 10회** 반복했습니다.

| 문제 | 구현 | 관측 결과 |
| --- | --- | --- |
| 동시 예약 | 조건부 `UPDATE`와 예약 저장을 한 트랜잭션으로 묶고 시간대별 중복 저장을 기본키로 차단 | 매회 예약 1건, 잔여 0개, 예약자와 성공 응답 사용자 일치 |
| 차감 중 예외 | 원장 기록과 잔액 차감을 한 트랜잭션으로 묶고 차감 직후 예외를 발생시켜 롤백 검증 | 롤백 후 원장 0건, 잔액 1,000점 |
| 중복 차감 요청 | `(run_id, request_key)`가 같으면 금액을 대조하고 기존 영수증 반환 | 10점 차감 요청 20건에 원장 1건, 잔액 990점, 영수증 1종 |

포인트 원장에 `INSERT ... ON CONFLICT DO NOTHING`을 실행하고, 새 행을 저장한 요청만 잔액을 차감합니다. 중복 요청은 `READ COMMITTED`에서 별도 조회로 먼저 커밋된 거래를 확인합니다. 같은 키로 다른 금액을 요청하면 거부합니다.

[트랜잭션 구현](backend/src/main/java/lab/invariant/db/FixtureService.java) · [DB 제약 조건](backend/src/main/resources/db/migration/V1__fixtures.sql) · [통합 테스트](backend/src/test/java/lab/invariant/db/FixtureServiceTest.java) · [실험 기록](docs/POSTGRES.md)

### 3. AI가 제안한 규칙을 그대로 실행하지 않는 이유

처음에는 AI가 테스트 조건 전체를 생성했습니다. 27회 모두 JSON 문법은 맞았지만 16회는 Java 입력 형식 검사를 통과하지 못했습니다. 그래서 AI의 역할을 **시나리오·정책·요청 수 추출**로 좁히고, 사용자가 별도로 승인한 값과 일치할 때 Java가 규칙을 생성하도록 설계했습니다.

```mermaid
flowchart TD
    B["Firebase AI Logic 추출값"] --> D{"정책과 요청 수가 일치하나요?"}
    C["사용자 승인값"] --> D
    D -->|불일치| E["실행 보류"]
    D -->|일치| F["Java 규칙 생성 및 반례 탐색"]
    F -->|반례 발견| E
    F -->|검증 통과 후 실행 승인| G["PostgreSQL 예약 실행 및 응답 대조"]
```

같은 Chrome 환경에서 영어 예문 8개와 추론 모드 3종을 사용해 두 방식을 총 54회 비교했습니다.

| 측정 항목 | AI가 전체 규칙 생성 | AI가 의도 추출 후 Java가 규칙 생성 |
| --- | ---: | ---: |
| 기대한 규칙 또는 보류 판단과 일치 | 4/27 (14.8%) | **19/27 (70.4%)** |
| 기기 전용 모드 생성 시간 중앙값 | 13.088초 | 5.040초 |

프롬프트, 출력 형식, Java의 정책 지원 범위를 함께 바꿨고 실행 오류 1건도 집계에 포함했습니다. 새 방식도 모호한 요구사항에 대해 6번 중 2번만 추가 설명을 요청했습니다. 이 때문에 AI의 해석과 별개로 사용자가 정책을 승인하는 절차를 유지했습니다.

[AI 비교 실험](benchmarks/INTENT_STUDY.md) · [54회 원자료](benchmarks/intent-firebase-study-20261130.json) · [Java 규칙 생성 코드](backend/src/main/java/lab/invariant/engine/IntentCompiler.java)

## 구현 범위와 배포 구조

**개인 프로젝트**로 문제 정의, 설계, 구현, 테스트와 배포를 맡았습니다. ChatGPT와 Codex를 조사·구현·디버깅·테스트에 활용했고, Firebase와 Render 설정, 정책 승인, 배포 환경의 실행 결과 대조를 직접 진행했습니다.

| 영역 | 기술 및 설계 |
| --- | --- |
| 웹 | React · TypeScript · Vite로 만든 워크벤치와 공개 데모를 Firebase Hosting에 배포했습니다. |
| Hybrid AI | [Firebase AI Logic](frontend/src/firebase.ts)과 App Check를 연동했습니다. [입력 정책](frontend/src/rules.ts)에 따라 직접 편집한 문장은 기기에서만 처리하고, 사용자가 동의한 내장 공개 예문에만 클라우드 추론을 허용합니다. |
| 백엔드 | Java 21 · Spring Boot · Spring JDBC를 사용했습니다. [비동기 실행 API](docs/API.md)는 [동시 실행 2건, 대기 8건](backend/src/main/java/lab/invariant/api/RunService.java)으로 제한하고 작업 완료 여부와 업무 규칙 판정을 분리합니다. |
| 데이터 및 배포 | Flyway로 스키마를 관리하고 [Render](render.yaml)에 Docker 기반 Spring API와 비공개 PostgreSQL 17을 배포했습니다. |
| 테스트 | JUnit · Testcontainers · [GitHub Actions](https://github.com/developer-sw/invariantlab/actions/workflows/verify.yml)를 사용합니다. [제출 당시 검증](docs/submission/RELEASE.md)에서 백엔드 86개, 프론트엔드 21개, Firebase 실험 모듈 59개 테스트가 통과했습니다. |

현재 지원 범위는 내장된 단일 슬롯 예약과 가상 포인트 차감입니다. 임의의 외부 API나 운영 DB를 연결하는 기능은 지원하지 않습니다. [배포된 워크벤치](https://invariantlab-hybrid-spike.web.app/)에서 새 검증을 실행하려면 운영자 인증이 필요합니다.

<a name="run-the-workbench-locally"></a>

## 로컬 실행

수동 템플릿으로 새 DB 검증을 실행할 때는 Firebase 계정이나 배포 서버의 운영자 토큰이 필요 없습니다. JDK 21, Maven 3.9 이상, Node.js 24, Docker Desktop(Linux 컨테이너)을 준비하고 저장소 루트에서 PowerShell 창 두 개를 엽니다.

```powershell
# 창 1에서 PostgreSQL과 Spring Boot 실행
.\scripts\Start-Backend.ps1
```

```powershell
# 창 2에서 프론트엔드 실행
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

[로컬 워크벤치](http://127.0.0.1:5173/)에서 **Single-slot booking**과 **Exactly one commit**을 선택합니다. **Use manual template → Validate against reference policy**를 누르고 규칙을 확인한 뒤, 실행 승인란을 선택하고 **Run verification**을 누릅니다.

[반례 재현 및 테스트 가이드](README.ko.md) · [Firebase 설정](docs/FIREBASE.md) · [배포 절차](docs/RENDER.md) · [English setup](README.en.md#run-the-workbench-locally) · [Apache 2.0](LICENSE)
