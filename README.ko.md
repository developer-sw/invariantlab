# InvariantLab 실행 및 검증 가이드

[프로젝트 소개](README.md) · [공개 데모](https://invariantlab-hybrid-spike.web.app/judge.html) · [영문 가이드](README.en.md)

| 확인할 내용 | 준비물 | 시작 위치 |
| --- | --- | --- |
| 제출 당시 정상 예약과 잘못된 성공 응답 비교 | 브라우저 | [공개 데모](https://invariantlab-hybrid-spike.web.app/judge.html) |
| 저장된 보고서와 대조 기록의 일치 여부 | Node.js 24 | 아래 오프라인 검증 명령 |
| 새 예약 및 포인트 차감 실행 | JDK 21, Maven 3.9 이상, Node.js 24, Docker Desktop, Chrome | [로컬 실행](README.md#run-the-workbench-locally) |
| 실제 AI로 예약 요구사항 해석 | 로컬 실행 환경, 본인의 Firebase 웹 앱과 App Check 설정 | [Firebase 설정 안내](docs/FIREBASE.md) |

## 저장된 결과 확인

공개 데모에서 **Guarded run**을 선택하면 DB와 성공 응답의 사용자 ID가 모두 `1`입니다. **Seeded reporting fault**로 바꾸면 응답 ID만 `0`이 되고 다섯 조건 중 **Correct winners**만 실패합니다. **Inspect the Java DSL and oracle recheck**에서 검증에 쓰인 규칙을 볼 수 있습니다.

저장소 루트에서 다음 명령을 실행하면 패키지 설치나 서버 연결 없이 [원본 보고서](benchmarks/production-booking-20261130.json)와 [재검증 기록](benchmarks/production-booking-check-20261130.json)을 확인합니다.

```sh
node benchmarks/verify-production-booking.mjs
```

스크립트는 두 파일의 무결성, 실행 ID, 검증 규칙과 관측값을 검사합니다. 2026년 11월 30일에는 운영자 인증을 거쳐 Render API에서 다시 조회한 서버 보고서가 내려받은 보고서와 일치했습니다. 당시 대조 범위는 서버에 저장된 보고서까지이며 별도 SQL 세션에서 원본 테이블을 다시 조회하지 않았습니다.

## 서버와 워크벤치 준비

[로컬 실행 절차](README.md#run-the-workbench-locally)에 따라 서버와 프론트엔드를 실행합니다. Windows용 [시작 스크립트](scripts/Start-Backend.ps1)는 기존 DB 설정이 없으면 첫 실행 때 비밀번호를 생성해 저장소 루트의 `.env`에 저장합니다. 이 파일은 Git 추적 대상에서 제외됩니다.

| 서비스 | 로컬 주소 |
| --- | --- |
| 워크벤치 | [http://127.0.0.1:5173/](http://127.0.0.1:5173/) |
| 저장된 결과 비교 | [http://127.0.0.1:5173/judge.html](http://127.0.0.1:5173/judge.html) |
| Spring API | `127.0.0.1:8080`으로 Vite가 `/api` 요청을 전달 |
| PostgreSQL | `127.0.0.1:55432/invariantlab` |

[운영자용 워크벤치](https://invariantlab-hybrid-spike.web.app/)는 Firebase Hosting에서 제공하며 배포 당시 연결한 API 주소는 `https://invariantlab-api.onrender.com`입니다. 이 주소는 운영자 인증이 필요한 API 서버입니다. [공개 데모](https://invariantlab-hybrid-spike.web.app/judge.html)와 로컬 실행은 이 서버에 의존하지 않습니다.

## 잘못된 예약 규칙 재현

1. 로컬 워크벤치에서 **Single-slot booking**, **Parallel requests** 20, **Exactly one commit**을 선택합니다.
2. **Use manual template**을 누른 뒤 **Candidate JSON**을 아래 내용으로 교체합니다. 이 규칙은 예약이 한 건 이하로 저장됐는지만 봅니다.

```json
{
  "status": "READY",
  "parallelRequests": 20,
  "assertions": [
    { "field": "COMMITTED", "op": "LE", "value": "1" }
  ]
}
```

3. **Validate against reference policy**를 누르면 `REJECTED ORACLE`과 `127 false accepts`가 표시됩니다. **Counterexample**에서 첫 반례를 확인합니다. 이 상태에서는 DB 실행 버튼이 비활성화됩니다.
4. **Use manual template**으로 전체 규칙을 복원하고 다시 검증합니다. `MATCH IN BOUNDED DOMAIN`을 확인한 뒤 실행에 동의하고 **Run verification**을 누릅니다.
5. **Run evidence**에서 예약자와 성공 응답 사용자를 비교하고 **Export JSON**으로 결과를 저장합니다. 실행마다 먼저 예약한 사용자 번호는 달라질 수 있습니다.

[규칙 문법과 반례 산출 방식](docs/ENGINE.md) · [브라우저 회귀 테스트](frontend/test/browser-smoke.mjs)

## 동일한 포인트 차감 요청 재시도

**Idempotent points debit**을 선택해 요청 수를 20으로 설정하고 고정된 실험 조건을 확인합니다. 실행에 동의한 뒤 **Run verification**을 누릅니다.

| 단계 | 기대 결과 |
| --- | --- |
| 1,000점에서 10점을 차감한 직후 예외 발생 | 롤백 후 잔액 1,000점, 원장 0건 |
| 같은 키와 금액으로 20회 병렬 재시도 | 잔액 990점, 원장 1건, 응답 20개가 같은 영수증을 반환 |
| 같은 키로 11점 차감 요청 | 금액 불일치로 거부, 잔액 990점 유지 |

[PostgreSQL 재현 기록](docs/POSTGRES.md) · [실제 트랜잭션 코드](backend/src/main/java/lab/invariant/db/FixtureService.java)

## Firebase AI Logic으로 실행

[설정 예시](experiments/stage05-firebase/.env.example)를 참고해 같은 폴더의 `.env.local`을 준비하고 [App Check 설정](docs/FIREBASE.md)을 완료합니다. `frontend/.env.local`이 있으면 워크벤치는 해당 파일을 우선합니다. 설정을 변경하면 Vite를 다시 시작합니다.

1. 예약 예문을 선택하고 **Firebase App Check**를 펼친 뒤 **Verify App Check**를 누릅니다. **Extract intent**로 시나리오, 정책, 요청 수를 확인합니다.
2. 사용자가 요구사항에 맞는 정책과 요청 수를 따로 선택합니다. 고정 전제조건을 확인한 뒤 **Compile approved intent**를 누릅니다.
3. 검증 결과를 확인하고 실행에 동의한 뒤 **Run verification**을 누릅니다. 보고서에서 요청한 추론 모드와 SDK가 반환한 실제 추론 위치를 따로 확인합니다.

제출 당시 예약 실행은 기기에서 처리했습니다. 별도의 공개 문서 실험에서는 기기 우선 요청이 클라우드로 전환됐습니다. [기기 추론 기록](benchmarks/production-booking-20261130.json) · [클라우드 전환 기록](benchmarks/firebase-hybrid-document-rule-20261130.json)

## 자동화 테스트

저장소 루트에서 실행합니다. 백엔드 통합 테스트는 Testcontainers로 임시 PostgreSQL을 생성합니다. 프론트엔드의 `test:judge`는 빌드 결과와 설치된 Chrome을 사용합니다.

```powershell
mvn -B -ntp -f backend/pom.xml clean verify
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
node scripts/Verify-Hosting.mjs
npm.cmd --prefix frontend run test:judge
```

서버와 프론트엔드가 실행 중이면 `node frontend/test/browser-smoke.mjs`로 수동 예약과 포인트 시나리오도 자동으로 검증할 수 있습니다.

[CI 설정](.github/workflows/verify.yml) · [AI 비교 실험](benchmarks/INTENT_STUDY.md) · [참가자 실험 절차](docs/PARTICIPANT_STUDY.md) · [Firebase Hosting 배포](docs/DEPLOYMENT.md) · [Render 배포](docs/RENDER.md) · [제출 전 점검 기록](docs/submission/RELEASE.md)
