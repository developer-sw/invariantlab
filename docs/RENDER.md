# S13 · Firebase Hosting과 Render 무료 API

Firebase Hosting에서 내려받은 워크벤치·참가 화면이 별도의 Render HTTPS API에 연결된다. Java는 예약 후보를 다시 검증하고 Render 내부 네트워크의 PostgreSQL에서 승인된 합성 거래만 실행한다. 이 구성은 단일 운영자 파일럿용이다. [Render Blueprint](../render.yaml) · [Spring 프로필](../backend/src/main/resources/application-render.properties)

## 무료 조건과 필요한 계정

2026-11-30 확인 기준 Render는 웹 서비스와 PostgreSQL 양쪽에 Free를 제공한다. Blueprint는 두 자원 모두 `plan: free`, 동일 리전 `singapore`, DB 외부 IP 허용 목록 `[]`로 지정한다. 무료 DB는 워크스페이스당 하나, 1GB이며 생성 30일 뒤 접근이 종료된다. 무료 DB에는 관리형 백업이 없다. 필요한 결과는 만료 전에 내려받는다. [무료 인스턴스 정책](https://render.com/docs/free) · [Blueprint의 IP 제한](https://render.com/docs/blueprint-spec#inbound-ip-rules)

무료 웹 서비스는 트래픽이 없는 상태가 15분 이어지면 정지하며 다음 요청에서 기동에 약 1분이 걸릴 수 있다. 웹 서비스 무상 실행 시간은 워크스페이스당 월 750시간이다. 빌드·전송량은 별도 포함량이 적용되며 결제 수단 설정에 따라 초과 시 과금 또는 제한될 수 있다. Render는 무료 인스턴스를 평가·취미 목적에 권장한다. [무료 서비스 한도](https://render.com/docs/free)

Render 계정이 없으면 계정 소유자의 가입이 필요하다. Blueprint를 배포하려면 프로젝트가 있는 Git 저장소를 Render에서 읽을 수 있어야 한다. 이 저장소 접근은 소유자가 선택한 저장소에 한정한다. 이미 운영 중인 Firebase 프로젝트의 Spark 플랜을 유지할 수 있다. Firebase Hosting은 정적 파일을 제공하고 API 앞단 HTTPS는 Render가 제공한다. [Render 웹 서비스 생성](https://render.com/docs/web-services) · [관리형 TLS](https://render.com/docs/tls)

## 소유자의 배포 절차

1. 승인된 Git 저장소·브랜치에 백엔드 소스와 루트 `render.yaml`을 준비한다. Render Dashboard에서 **New → Blueprint**로 해당 저장소를 선택한다. 계획 미리보기에서 웹 서비스 1개와 PostgreSQL 1개가 모두 **Free**이며 기존 자원을 변경하지 않는지 확인한다. 무료 DB가 이미 있는 워크스페이스에서는 먼저 그 자원의 소유·사용 현황을 확인한다. [Blueprint 설정](https://render.com/docs/infrastructure-as-code)
2. 초기 설정 화면의 `INVARIANTLAB_HOSTING_ORIGIN`에 사용할 Firebase Hosting의 정확한 HTTPS 출처 하나를 입력한다. 예시는 `https://your-site.web.app`이다. 이 프로필은 기본 Hosting 도메인 `web.app` 또는 `firebaseapp.com`을 지원한다. 경로, 포트, 끝의 슬래시와 와일드카드는 허용하지 않는다.
3. 웹 서비스의 기본 `onrender.com` 주소가 정해지면 `/healthz`의 HTTP 200을 확인한다. 운영자 토큰은 Blueprint가 서버 비밀 `INVARIANTLAB_OPERATOR_TOKEN`으로 생성한다. 권한 있는 운영자만 Render 설정에서 값을 확인해 자신의 비밀번호 관리자에 보관한다. 토큰 교체 시 서버 환경 변수를 새 256비트 임의 값으로 바꾸고 다시 배포한다. DB 연결 정보는 Render의 `fromDatabase` 참조로 전달한다. [비밀 생성과 DB 속성 참조](https://render.com/docs/blueprint-spec#setting-environment-variables)
4. 프런트엔드 빌드 시 `VITE_INVARIANTLAB_RENDER_API_ORIGIN`에는 발급된 API 주소만 지정한다. 예시는 `https://your-api.onrender.com`이다. 운영자 토큰은 게시 번들·저장소·URL에 넣지 않는다. Hosting 공식 에뮬레이터로 산출물을 확인하고, 소유자가 승인한 Firebase 프로젝트에 정적 빌드를 게시한다. [Hosting 빌드 및 검증](DEPLOYMENT.md#spark에서-정적-빌드-재현)
5. 등록한 Hosting 주소에서 화면을 열고 운영자 토큰을 입력한다. 시나리오 목록, 예약 후보 검증, 명시적 승인, 보고서 조회를 차례로 확인한다. 원격 성공 근거에는 서비스·DB 식별 자격 증명을 제외하고 시각, HTTP 상태, 합성 실행 UUID와 관측 결과를 기록한다.

| 경로 / 동작 | Render 프로필 동작 |
| --- | --- |
| `GET /healthz` | 상태 코드 200과 빈 본문. Render 상태 점검용 |
| `OPTIONS /api/…` | 등록한 단일 Origin, 정확한 API Host, HTTPS, GET/POST, Authorization/Content-Type 헤더만 허용. 승인된 preflight는 204 |
| `GET/POST /api/…` | 같은 네트워크 조건과 `Authorization: Bearer <운영자 토큰>` 필요. 누락·불일치 401, Origin 누락·불일치 403. 허용 Origin을 정확히 반환 |
| 브라우저 자격 증명 | fetch는 `credentials: omit`, 리디렉션은 거부. 운영자 토큰은 페이지 메모리에만 전달 |
| 거래 자원 | 실행 2개·대기 8개, 실거래 2–20개 합성 요청, 기한 60초. Hikari 최대 연결 8개, JVM 최대 힙 224MiB, 보존 7일 |
| DB 연결 | 내부 connectionString에서 호스트·포트·DB명만 추출. 사용자·비밀번호 별도 전달. `sslmode=require`로 평문 폴백 차단. Render 내부 DB 인증서는 자체 서명 방식 |

로컬 기본 프로필과 기존 Caddy 단일 호스트 모드는 각자의 경계를 유지한다. `SPRING_PROFILES_ACTIVE=render`를 설정한 배포에서만 교차 출처와 Bearer 인증을 사용한다. 기본 서비스는 지정한 포트에서 HTTP로 받고 외부 HTTPS 종단은 Render가 담당한다. [Render 네트워크·포트](https://render.com/docs/web-services#port-binding) · [Render 내부 PostgreSQL TLS](https://render.com/docs/postgresql-creating-connecting#ssl-modes-for-internal-connections)

## 로컬 재현

Java 21, Maven, Node.js, Linux Docker/Compose가 필요하다. Dockerfile은 `backend/pom.xml`과 주 소스만 포함하는 빌드 컨텍스트에서 애플리케이션을 패키징한다. Maven 검증은 별도 PostgreSQL Testcontainers와 전체 테스트를 사용한다. [소스 빌드](../backend/Dockerfile.render) · [로컬 릴리스 스모크](../scripts/Test-RenderRelease.mjs)

```powershell
mvn -B -ntp -f backend/pom.xml clean verify
node scripts/Test-RenderRelease.mjs
```

스모크는 테스트 전용 CA로 127.0.0.1에 HTTPS 연결하고 인증서 호스트 이름을 검증한다. 별도 컨테이너에서 PostgreSQL TLS와 두 합성 거래를 확인한 뒤 이 실행의 자원만 정리한다.

2026-11-30 Maven `clean verify`는 17:58:21 KST에 완료됐다. 86건 통과, 실패·오류·건너뜀 각 0건, Maven 경과 20.446초. 기존 79건에 Render 인증·CORS 5건, JDBC 주소·TLS 2건을 추가했다. Blueprint는 Render가 배포한 JSON Schema 및 두 `free` 플랜과 빈 DB IP 목록 검사를 통과했다. 공식 스키마 SHA-256은 `13248a0ed6e60d3ba2f770a62b2b3075deffcdb141502d7324b3566c9260444f`다. Render CLI가 설치된 계정에서는 `render blueprints validate render.yaml`로 플랫폼 검증도 실행할 수 있다. [공식 검증 방법](https://render.com/docs/blueprint-spec#validating-blueprints)

`node scripts/Test-RenderRelease.mjs`도 종료 코드 0으로 완료됐다. 웹 컨테이너에 512MiB와 CPU 0.1개를 할당한 뒤 루프백 19443에서 다음 결과를 관측했다.

| 관측 | 실제 결과 |
| --- | --- |
| 인증·CORS | 상태 점검 200, preflight 204, 누락·오류 토큰 401, 외부·누락 Origin 403, 운영자 시나리오 목록 200 |
| 보존된 h02 추출 → Java → DB | 기존 SDK 출처 `IN_CLOUD`, `EXACTLY_ONE` 6건. 독립 기준·보존 후보·DSL 일치. 실행 `f0405847-4c14-42e6-803f-33a393888f59`의 성공 ACK와 DB 커밋 사용자 ID 모두 1 |
| 포인트 | 실행 `d02f69b4-181c-42a7-8ab5-3a3a249afa1f`, 요청 8개, 커밋 1건, 잔액 990, 영수증 일치 |
| 내부 연결 | `pg_stat_ssl`에 나타난 앱 연결 4개 모두 TLS 1.3, Spring·PostgreSQL 호스트 공개 포트 각 0개 |

이 실행의 신규 모델 호출은 0회다. 위 UUID는 실행 후 정리된 로컬 전용 DB에 속한다. 실제 Render 운영자 계정의 자원 상태와 외부 HTTPS 관측은 해당 서비스 주소에서 별도로 확인해야 한다.
