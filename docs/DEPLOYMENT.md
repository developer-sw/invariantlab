# InvariantLab 배포 및 실행 기록

Spring 컨테이너 하나가 빌드한 React 화면과 `/api`를 같은 출처에서 제공한다. 예약·포인트 실행 및 보고서 조회에는 Compose 전용 PostgreSQL을 사용한다. 호스트의 기본 주소는 `http://127.0.0.1:18080/`이다. 전용 서버에서는 승인받은 SSH 계정으로 접속하는 운영자와 평가자가 같은 구성을 쓸 수 있다.

## 비공개 배포

준비물은 Java 21, Maven, 프로젝트 프런트엔드를 빌드할 수 있는 Node.js/npm, Linux 컨테이너 모드 Docker 및 Compose v2다. 아래는 저장소 루트에서 실행하는 PowerShell 7.1 이상 예시다. Maven 테스트에서 Testcontainers가 본체 DB와 별도로 PostgreSQL을 기동한다.

```powershell
npm --prefix frontend ci
npm --prefix frontend run build
mvn -B -ntp -f backend/pom.xml clean verify
```

비밀번호 관리자에 서로 다른 두 비밀번호를 보관하고 다음 환경 변수로 전달한다. 첫 번째 자격 증명은 애플리케이션 스키마 내 테이블 생성과 접근에 사용하고, 두 번째는 PostgreSQL 부트스트랩 전용이다. 서버의 Docker 운영 권한을 가진 계정은 컨테이너 환경 설정을 열람할 수 있다. 자동화에서는 서비스 관리자의 비밀 저장소를 사용한다.

```powershell
$env:INVARIANTLAB_PRIVATE_DB_PASSWORD = Read-Host -MaskInput 'Application database password'
$env:INVARIANTLAB_PRIVATE_ADMIN_PASSWORD = Read-Host -MaskInput 'PostgreSQL administrator password'
docker compose -f backend/compose.private.yaml up --build -d
docker compose -f backend/compose.private.yaml ps
Invoke-RestMethod http://127.0.0.1:18080/api/scenarios
```

원격 호스트를 사용할 때는 접속자 PC에서 다음 명령을 실행한 뒤 브라우저로 같은 루프백 주소를 연다. `operator@your-host`는 자신의 승인된 SSH 계정과 서버 주소로 바꾼다. 이 구성의 접근 권한은 OS 계정과 SSH에 달려 있다. 운영자별 실행 권한이나 보고서 소유권이 필요한 공개 다중 사용자 서비스에는 별도 인증·인가가 필요하다.

```sh
ssh -N -L 127.0.0.1:18080:127.0.0.1:18080 operator@your-host
```

| 항목 | 구성 |
| --- | --- |
| HTTP | `127.0.0.1:${INVARIANTLAB_PRIVATE_PORT:-18080}`에만 바인딩. 브라우저 Origin은 해당 포트의 localhost 또는 127.0.0.1만 허용. 개발용 5173·5174는 예약 |
| 파일 | 검증한 Spring Boot JAR을 이미지에 복사. `frontend/dist`를 읽기 전용으로 마운트. 프런트엔드 산출물과 JAR을 같은 릴리스로 관리 |
| 앱 컨테이너 | UID/GID 10001, 읽기 전용 루트, 임시 디렉터리는 tmpfs, Linux capability 전체 제거 |
| PostgreSQL | 호스트 공개 포트 없음. 별도 named volume과 로그인 역할 사용. 새 볼륨 초기화 시 관리자 계정과 앱 계정을 분리. 앱 역할의 관리 권한·DB 생성·역할 생성·복제 비활성 |
| 재기동 | `docker compose -f backend/compose.private.yaml restart app`. DB 볼륨에 기록된 종료 상태와 관측 결과 유지 |

Compose의 PostgreSQL 초기화 SQL은 빈 볼륨에서 한 번 실행된다. 기존 볼륨의 계정 비밀번호 변경은 PostgreSQL 역할의 자격 증명과 컨테이너 환경 설정을 함께 갱신해야 한다. 일상 정지는 `docker compose -f backend/compose.private.yaml stop`으로 한다. 데이터 보존은 named volume의 수명에 따르므로 장기 보관이 필요한 보고서는 먼저 내보내거나 PostgreSQL 백업을 보관한다.

## 소유한 HTTPS 호스트에서 단일 운영자 파일럿

운영자 소유 서버와 DNS 이름이 있을 때 같은 Spring·PostgreSQL 패키지 앞에 Caddy를 둘 수 있다. HTTPS 게이트웨이만 443/TCP를 게시한다. Spring과 DB의 호스트 포트를 제거하고 Caddy↔Spring, Spring↔DB 통신을 각각 내부 Docker 네트워크에 배치한다. Caddy는 정적 파일과 API 모두에서 단일 `operator` 계정의 비밀번호를 검사하고, 인증 헤더를 제거한 뒤 Spring으로 전달한다. Spring은 설정한 호스트 및 HTTPS 헤더를 확인하고, 브라우저 Origin이 있으면 정확한 운영 출처와 대조한다. [운영자 프록시 구성](../backend/private-gateway/compose.gateway.yaml) · [Caddy 인증](https://caddyserver.com/docs/caddyfile/directives/basic_auth)

준비물은 Docker Compose 2.24.4 이상, 두 DB 비밀번호, DNS A/AAAA 레코드를 서버로 연결한 소문자 정규 호스트 이름, 해당 서버의 인바운드 443/TCP와 인증 기관으로의 아웃바운드 연결이다. 기존에 443을 점유한 서비스가 있다면 서버 운영자가 포트와 도메인을 먼저 조정해야 한다. TLS-ALPN 인증을 위해 해당 호스트의 443이 Caddy에 직접 연결되어야 한다. Caddy의 인증서 저장 볼륨도 보존한다. [Compose 병합 규칙](https://docs.docker.com/reference/compose-file/merge/) · [Caddy 자동 HTTPS](https://caddyserver.com/docs/automatic-https)

앞에서 만든 두 DB 환경 변수와 검증한 빌드를 사용한다. 운영자 비밀번호는 비밀번호 관리자에서 생성한다. 첫 명령은 배포에 사용하는 Caddy 이미지를 별도의 일회성 컨테이너에서 실행해 비밀번호를 대화식으로 입력받고 bcrypt 해시를 출력한다. 운영 환경 변수에는 그 해시를 넣는다. 아래 명령은 소유한 서버에서 운영자가 실행할 배포 절차다. [Caddy 해시 생성](https://caddyserver.com/docs/command-line#caddy-hash-password)

```powershell
docker run --rm -it --network none docker.io/library/caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 caddy hash-password --algorithm bcrypt
$env:INVARIANTLAB_PRIVATE_HTTPS_HOST = Read-Host 'Owned DNS hostname'
$env:INVARIANTLAB_GATEWAY_PASSWORD_HASH = Read-Host -MaskInput 'Operator bcrypt hash'
docker compose -f backend/compose.private.yaml -f backend/private-gateway/compose.gateway.yaml --profile gateway up --build -d
```

파일럿은 `https://<운영 호스트>/`에서 제공한다. 운영자 인증과 DB 실행 승인은 독립된 단계다. Firebase AI를 이 호스트에서 쓸 때는 해당 정확한 도메인을 운영 reCAPTCHA 웹 키에 등록한다. Spark의 Firebase Hosting 기본 호스트가 등록되어 있어도 새 파일럿 도메인은 별도로 확인해야 한다. 이 경로의 DNS·서버·네트워크 비용은 운영자 환경에 따른다.

### 로컬 TLS 재현 결과

`./scripts/Test-PrivateGateway.ps1`를 실행하면 전용 테스트 DNS 이름 `operator.invariantlab.test`의 연결을 루프백 18443으로 보낸다. 테스트별 CA 공개 인증서와 요청 호스트 이름으로 TLS를 검증한다. 이 PC의 Windows Schannel은 내부 CA의 폐기 상태를 조회할 수 없어 스크립트의 Node TLS 경로를 사용했다. OS 신뢰 저장소는 변경하지 않았다. [게이트웨이 검증 스크립트](../scripts/Test-PrivateGateway.ps1)

2026-11-30 최종 JAR과 Caddy 2.11.9에서 스모크 종료 코드 0을 확인했다. 루트 HTML·참가 HTML·JS·API는 무인증 401, 정상 운영자 인증 200이었다. 잘못된 비밀번호는 401, 다른 Origin의 실행 요청은 403이었다. 허용 HTTPS Origin에서 포인트 4건을 승인하자 202를 반환했고, 실제 보고서는 PASS, 차감 커밋 1건, 잔액 990점, 영수증 일치였다. Spring과 PostgreSQL의 호스트 포트 수는 각각 0이었다. 임시 스택·볼륨·CA 파일을 정리했다. 운영 도메인으로의 외부 접속과 공인 인증서 신규 발급은 소유 서버에서 별도로 검증해야 한다.

## 승인과 실행 수명

- 예약 정책 컴파일에는 허용된 세 개의 추출 필드, 독립 참조 정책과 일치하는 요청 수, 명시적 승인이 필요하다. 실행 API는 후보를 Java 오라클로 다시 검사하며 실행당 요청 수는 2–20이다. 포인트는 사전 정의된 합성 프로토콜을 사용한다.
- 한 앱 프로세스가 실행 2개와 대기 8개를 수용한다. 자리가 없으면 HTTP 429를 반환하고 거부된 실행 레코드를 제거한다. 대기 중 취소는 반복 호출 가능하고 실행이 시작된 뒤에는 HTTP 409를 반환한다.
- 결과와 마감 시각을 DB에 저장한다. 정상 종료를 시작하면 신규 접수가 닫히며 이 프로세스의 진행 중 작업은 `FAILED / ERROR`와 종료 사유를 기록한다. 비정상 종료로 남은 작업은 다음 기동 후 1초 간격 점검이 원래의 60초 마감을 넘긴 경우 실패로 바꾼다. 완료가 늦게 도착해도 이미 종료한 상태를 덮어쓸 수 없다. 진행 중 프로세스 종료 시 이미 커밋된 개별 합성 거래는 해당 실행 ID에 귀속된다.
- 비공개 Compose는 완료·실패·취소 기록을 기본 7일 보관한다. 매분 가장 오래된 실행 최대 100개를 해당 예약·포인트 데이터와 한 트랜잭션에서 삭제한다. `INVARIANTLAB_PRIVATE_RETENTION_DAYS`로 보관 일수를 조정하고 0으로 설정하면 자동 정리를 끈다. 기존 개발 환경 기본값은 0이다. 삭제 후 해당 ID 조회는 HTTP 404가 된다.
- 보고서의 예약 ACK와 커밋 사용자, 포인트 차감·영수증·롤백은 보호된 SQL을 실행한 실제 관측이다. 예약 보고서의 인덱스 변환 대조군은 저장된 응답을 메모리에서 다시 계산한 결과다. [관측과 DB 제약](POSTGRES.md)

## 검증 재현

JAR과 프런트엔드 빌드가 준비된 상태에서 아래 스크립트를 실행한다. 각 실행에서 별도 Compose 프로젝트·DB 볼륨·임의 비밀번호를 만들고 종료 시 그 실행의 자원만 정리한다. 기본 서비스의 8080 포트나 기록을 사용하지 않는다.

```powershell
./scripts/Test-PrivateDeployment.ps1 -Port 18080
```

스모크는 두 원본의 SHA-256을 고정한다. 첫 파일에서 실제 SDK 시행 `5/h02/EXTRACTION/ONLY_IN_CLOUD`의 보존된 세 필드를 읽고, 둘째 파일에 독립적으로 지정된 시나리오·정책·요청 수와 대조한다. Java가 다시 만든 후보 JSON·DSL 문자열은 보존된 값과 정확히 일치해야 한다. 그 후보로 예약을 승인해 실제 DB와 성공 응답을 비교한다. 스모크에는 기존 Java v2 예약과 포인트 거래, HTML/JS, Origin 거부 및 DB 권한·포트 검사도 포함된다. 재시작 후 같은 DB에서 세 보고서 전체를 다시 읽는다. 새 Firebase 모델 호출은 0회다. [원본 SDK 추출](../benchmarks/intent-firebase-study-20261130.json) · [독립 참조 기준](../benchmarks/intent-corpus.json)

### 2026-11-30 로컬 결과

- Maven `clean verify`는 17:41:22 KST 종료, Maven 경과 시간 18.701초. 전체 79건 통과, 실패·오류·건너뜀 각 0건. HTTP 7건, private Origin 및 HTTPS 호스트 4건, 수명·보존 3건, PostgreSQL 거래 21건, 의도 컴파일 21건, DSL 오라클 23건. Testcontainers는 PostgreSQL 17.12를 사용했다. 최종 JAR SHA-256은 `a5acc456de7e772de041cc0d02c38da580cac8fc3a15cf5f100ead0940daa6b9`다.
- 실제 실행 명령은 `./scripts/Test-PrivateDeployment.ps1 -Port 18080`이며 종료 코드는 0이었다. 보존된 h02의 SDK 출처는 `IN_CLOUD`, 관측값은 `BOOKING / EXACTLY_ONE / 6`이다. Java 후보·DSL 일치, 비교 256상태, 거짓 수락·거짓 거절 각 0건을 확인했다. 새 실행 `e2703194-c512-4b7f-9f23-8fa61d31f840`에서 성공 ACK와 PostgreSQL 커밋 사용자 ID는 모두 2였고 남은 정원은 0이었다.
- 기존 v2 예약 실행 `ff73a93f-df46-44d1-b6cd-f1195be86a16`은 사용자 4의 성공과 커밋이 일치했다. 포인트 실행 `650233aa-0f8d-4bf6-9fef-b183145e2480`은 롤백 직후 1,000점, 차감 후 990점, 응답 8개·DB 영수증 1개였다. 앱 재시작 후 세 보고서가 이전 내용과 일치했다. Spring은 호스트 루프백 한 포트에만 바인딩했고 PostgreSQL의 공개 포트는 0개였다. 이 세 ID는 검증 후 정리한 전용 DB에 속한다.
- 개발 서비스도 같은 JAR을 사용한다. 진행 중 작업과 API 연결이 0건일 때 해당 프로젝트 전용 콘솔로 정상 종료 신호를 보냈다. 동일 PostgreSQL 컨테이너를 유지했고, 변경 전후 50개 실행 행의 전체 내용 해시가 일치했다. 정상 종료 신호부터 새 API 준비까지 4.42초였고, 5173 프런트엔드 프록시와 8080 API 모두 예약·포인트 시나리오를 반환했다. 스키마는 Flyway v3다.

## Firebase Hosting, Cloud Run, App Check

### Spark에서 정적 빌드 재현

저장소의 Firebase Hosting 설정은 `frontend/dist`의 파일만 대상으로 한다. 에뮬레이터는 127.0.0.1의 5002 포트에서 동작한다. 아래 마지막 명령은 격리된 데모 프로젝트 이름을 사용해 정적 응답과 헤더를 검사한 뒤 자동으로 에뮬레이터를 종료한다. 검증에 사용한 Firebase CLI 버전은 15.37.0이다. [Hosting 설정](../firebase.json) · [검증 스크립트](../scripts/Verify-Hosting.mjs)

```powershell
npm --prefix frontend run build
node scripts/Verify-Hosting.mjs
firebase emulators:exec --only hosting --project demo-invariantlab "node scripts/Verify-Hosting.mjs --emulator"
```

서비스 소유자가 정적 게시를 승인한 뒤에는 동일 빌드와 루트 설정에서 `firebase deploy --only hosting --project <승인된-프로젝트-ID>`를 실행할 수 있다. 이 경로의 배포 범위는 정적 파일이다. 공식 에뮬레이터 최종 점검에서 14파일의 바이트·헤더가 일치했고 API·진단·환경 파일 경로는 404였다. 실제 기본 Hosting 주소를 조회한 시점에는 루트, 참가 화면, API 세 경로 모두 404였다. 콘솔의 웹 키 및 도메인 일치는 별도 관측으로 기록했다. [Hosting 실측 JSON](../benchmarks/s12-hosting-20261130.json) · [구현 상태](IMPLEMENTATION_STATUS.md)

2026-11-30 확인 기준 Firebase Hosting의 Spark 정적 사이트는 프로젝트당 저장소 10GB와 월 CDN 전송 10GB까지 무상이다. 비공개 Compose의 Spring·PostgreSQL은 별도 호스트에서 실행된다. 정적 사이트가 원격 방문자 PC의 로컬 API를 대신 실행할 수는 없다. [Firebase Hosting 한도](https://firebase.google.com/docs/hosting/usage-quotas-pricing)

Firebase Hosting에서 Cloud Run으로 요청을 전달하려면 무료 사용량 범위에서도 결제 계정 연결이 필요하며 Spark 프로젝트는 Blaze로 전환된다. Cloud SQL for PostgreSQL의 과금 항목에는 인스턴스, CPU, 메모리, 저장소와 네트워크가 있다. 이 문서의 검증 환경은 로컬 Docker다. [Firebase Hosting과 Cloud Run](https://firebase.google.com/docs/hosting/cloud-run) · [Cloud SQL 요금](https://cloud.google.com/sql/pricing)

현재 작업 큐는 실행을 접수한 단일 JVM이 소유한다. Cloud Run으로 이전할 때는 공개 API의 인증·인가, 비공개 DB 연결, 요청 응답 후 CPU 할당과 인스턴스 종료에 따른 작업 복구를 설계해야 한다. Cloud Run은 인스턴스 기반 과금과 최소 인스턴스를 조합해 요청 외 시간에 CPU를 배정할 수 있다. [Cloud Run 백그라운드 처리](https://docs.cloud.google.com/run/docs/configuring/billing-settings)

Firebase AI Logic을 배포 주소에서 사용하려면 reCAPTCHA Enterprise 웹 키에 실제 서비스 도메인을 등록하고 Firebase App Check에서 해당 웹 앱과 키를 연결한다. 공식 지침은 운영용 키에 localhost를 추가하지 않도록 명시한다. 운영 주소의 검증은 실제 브라우저에서 수행해야 한다. 비공개 루프백의 프런트엔드·Java·DB 스모크는 운영 도메인의 App Check 승인이나 원격 추론을 입증하지 않는다. [reCAPTCHA Enterprise 등록 및 도메인 설정](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) · [개발용 App Check](https://firebase.google.com/docs/app-check/web/debug-provider)
