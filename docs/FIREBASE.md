# Firebase와 브라우저 검증

## 로컬 실행

Node 24.18.0, npm 11.16.0, Firebase JS SDK 13.0.0, Vite 7.3.8로 두 앱을 빌드했다. 워크벤치는 React 19.3.1과 TypeScript 5.9.3을 사용한다. 각 디렉터리의 lockfile로 동일한 패키지를 설치할 수 있다.

```powershell
cd experiments/stage05-firebase
npm.cmd ci
npm.cmd test
npm.cmd run build
npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

```powershell
cd frontend
npm.cmd ci
npm.cmd test
npm.cmd run build
npm.cmd run dev
```

진단 페이지는 [127.0.0.1:5174](http://127.0.0.1:5174), 제품 워크벤치는 [127.0.0.1:5173](http://127.0.0.1:5173)에서 연다. 워크벤치는 동일 출처의 `/api`를 127.0.0.1:8080으로 프록시한다. 시나리오 목록과 Java 검증 및 DB 실행에는 백엔드가 필요하다.

이번 환경에서 Stage 5 테스트 54개와 제품 프론트엔드 단위 테스트 6개가 통과했다. Stage 5에서 `javac --release 21 InvariantDslSpike.java BridgeCheck.java`, `java BridgeCheck generated.dsl`도 실행했다. 수동 fixture의 DSL과 독립 기준은 256개 상태에서 false accept 0, false reject 0이었다.

## App Check 및 실제 측정

1. `experiments/stage05-firebase/.env.example`의 네 항목을 같은 폴더의 `.env.local`에 입력한다. 파일이 이미 있으면 기존 파일을 편집한다. 워크벤치도 이 파일을 읽으며, `frontend/.env.local`이 있으면 워크벤치는 해당 파일을 우선한다. Vite의 `VITE_*` 값은 최종 브라우저 번들에 포함된다. Gemini 서버 키와 서비스 계정 키, App Check 디버그 토큰은 이 파일에 넣지 않는다.
2. Chrome Desktop에서 위 진단 주소를 열고 **Check App Check**를 클릭한다. 이 버튼은 SDK 토큰 발급을 요청한 후 성공 여부, 경과 시간과 오류 분류만 표시한다. 개발용 디버그 토큰은 해당 브라우저의 DevTools에서 사용자가 직접 확인하고 Firebase 콘솔의 App Check 앱 메뉴 **Manage debug tokens**에 등록한다. 같은 브라우저 프로필과 주소에서 다시 검사한다. 포트가 달라지면 출처별 저장 공간도 달라진다. 토큰의 공유 및 화면 녹화를 피하고 실험 종료 후 콘솔에서 폐기한다. [공식 디버그 제공업체 안내](https://firebase.google.com/docs/app-check/web/debug-provider)
3. 공개 합성 예제를 선택하고 **Local only**를 클릭한다. 영어 요구사항으로 기기 초기화와 모델 다운로드를 시작한다. SDK 응답에서 확인한 출처가 ON_DEVICE인 경우에만 로컬 추론으로 집계한다. 승인한 합성 입력에는 별도 동의 체크 후 **Cloud only**, **Hybrid**를 선택할 수 있다. Hybrid 결과의 IN_CLOUD는 그 요청의 실제 경로를 가리킨다. [Hybrid 시작하기](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) · [실행 모드 및 추론 출처](https://firebase.google.com/docs/ai-logic/hybrid/web/configuration-options)
4. 각 경로의 측정에 같은 합성 예제와 요청 수를 사용한다. 모델 다운로드는 여러 분 걸릴 수 있다. Hybrid 초기화와 추론은 겹칠 수 있어 완료 시간을 관찰하지 못한 초기화는 비워 둔다. 반례 탐색 결과와 원본 코드의 오프라인 비교 결과의 출처를 각각 기록한다. 실제 호출 결과와 표본수는 [구현 현황](IMPLEMENTATION_STATUS.md)과 [측정 방법](../benchmarks/MEASUREMENT.md)에서 확인한다.

## 정책과 SDK 수정

워크벤치에서 요구사항을 편집하면 동의를 해제하고 모드를 기기 전용으로 재설정한다. 클라우드와 기기 우선 경로는 승인된 고정 공개 합성 문장(제품 예제 두 개와 참가 과제 네 개)과 문자열이 정확히 일치하고 공개 합성 분류와 명시적 동의가 함께 있을 때만 사용할 수 있다. 참가 페이지는 네 과제만 제시하고, 54회 진단 실험 페이지는 해시로 고정한 여덟 문장만 사용한다. SDK의 기기 어댑터를 생성할 수 없는 브라우저에서는 로컬 경로의 모델 호출을 차단한다. App Check 및 모델 다운로드는 별도 네트워크 동작이므로 검증 대상인 원문 추론 경로와 구분한다.

`frontend`에서 `npm.cmd run test:privacy`를 실행하면 설치된 Chrome의 별도 프로필에서 프로덕션 브라우저 번들을 검사한다. 테스트 전용 설정을 사용하고 외부 요청을 브라우저에서 차단한다. 기기 모델 API가 없는 경우와 API가 미사용 가능 상태를 반환하는 경우를 각각 모의했다. 두 경우 모두 화면에서 후보 생성을 중단했고, 브라우저가 시도한 추론 요청 및 합성 표식이 들어간 요청은 각각 0건이었다. 실제 사용자 데이터 및 Firebase 추론은 이 회귀 테스트의 측정 대상에서 제외한다.

설치된 Firebase 13.0.0의 `InferenceSource` 값은 `on_device`, `in_cloud`다. 앱은 SDK 열거형과 비교한 뒤 화면에 대문자 이름을 표시한다. 클라우드 스키마를 지정하면 `inCloudParams.model`을 같이 지정해야 하므로 SDK 기본 모델인 `gemini-3.5-flash-lite`를 사용한다. 기기에는 JSON 스키마의 일반 객체를, 클라우드에는 MIME 유형과 생성 스키마를 전달한다. [공식 구조화 출력 문서](https://firebase.google.com/docs/ai-logic/hybrid/web/generate-structured-output)

워크벤치의 수동 명세는 EXACTLY_ONE 또는 AT_MOST_ONE 정책을 입력으로 받는다. 후자는 일관된 0건과 일관된 1건을 각각 허용한다. 모델의 v1 후보는 원문을 브라우저에 보관하며 로컬 사전 검사 뒤에 Java로 보낸다. 원문 요구사항은 API 입력에서 제외한다. 정책과 요청 수를 변경하거나 후보를 편집하면 기존 검증과 실행 승인이 해제된다. 실행 보고서가 담는 실제 PostgreSQL 관측과 읽기 전용 오류 대조군은 각각 출처가 표시된다. 왼쪽의 SQLite 요약은 보존된 6차 결과 파일에서 읽는다.

Stage 5의 초기 `core.mjs`, 35개 오프라인 테스트, DSL, Java 브리지와 결과 로그는 원래 실험 파일이다. 최초 진입점과 환경별 manifest 원문은 프로젝트 운영자의 로컬 인수인계 자료에 보존했다. 현재 SDK가 필요한 재현은 상위 폴더의 앱을 사용한다.

2026-11-30 후속 실험은 Stage 5의 `/intent-study.html`에서 같은 Chrome 프로필과 App Check를 사용해 실행했다. 전체 명세 생성과 의도 추출을 각각 27회 시도했고, 53개의 SDK 출처와 오류 1건을 기록했다. 저장소 루트에서 `node benchmarks/verify-intent-baseline.mjs`와 `node benchmarks/verify-intent-study.mjs`로 기존 증거, 새 원본, 입력 해시와 집계를 외부 호출 없이 검증할 수 있다. [실측과 재현 절차](../benchmarks/INTENT_STUDY.md)
