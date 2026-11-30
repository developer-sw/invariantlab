# PostgreSQL 실증 기록

2026-11-30 KST, Windows 11에서 Eclipse Temurin 21.0.11, Maven 3.9.16, Docker Desktop Engine 29.9.3으로 실행했다. 데이터베이스는 PostgreSQL 17.12였다. 제품 Compose와 DB 회귀 테스트가 사용하는 이미지 digest는 `sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73`이다.

| 실행 대상 | 관측 결과 | Surefire 경과 시간 |
| --- | --- | --- |
| Stage 6 원본의 `rollbackThenRetry` 한 메서드 | 1/1 통과. 실패 주입 뒤 원장 0건·잔액 1000, 동일 키 재시도 뒤 1건·990 | 21.71초 |
| Stage 6 보호 분기 전용 사본 | 3/3 통과. 예약 10회 모두 성공 1·커밋 1·잔여 0·두 식별자 일치·원본 DSL PASS. 포인트 10회 모두 1건·990·영수증 한 종류. 롤백 후 재시도 통과 | 5.732초 |
| 제품 `FixtureServiceTest` | 21/21 통과. 예약 10회, 포인트 10회, 같은 실행 ID의 재초기화 거부 1회 | 6.988초 |

각 묶음에서 실패·오류·스킵은 0건이었다. 두 반복 실험은 각각 20개 병렬 작업 × 10회 × 2개 시나리오다. 원본 전체의 보호 해제 분기는 미실행이다. 인수인계 CSV의 과거 SQLite 관측과 여기서 새로 실행한 PostgreSQL 결과는 출처가 다르다.

## 제품 동작과 관측 근거

- 예약은 한 트랜잭션에서 조건부 수량 차감과 예약 INSERT를 수행한다. DB가 실행별 슬롯의 유일성과 잔여 수량 범위를 강제한다. 관측 루틴은 커밋 후 읽은 예약자 ID 목록과 작업이 돌려준 성공 ID 목록을 비교한다. 작업 개수와 DB 동시 접속 수는 다를 수 있다.
- 포인트는 실행 ID와 요청 키의 조합을 기본키로 사용한다. 최초 INSERT와 잔액 차감을 한 트랜잭션에 넣었다. 중복 요청은 기존 금액을 대조하고 DB에 저장된 영수증을 반환한다. 고정 시나리오에서 payload는 금액 한 필드다. 각 반복에서 20개 응답 모두 같은 영수증, 한 건 저장, 잔액 990을 확인했다. 금액을 11로 바꾼 재요청은 거부했고 이후 잔액도 990이었다.
- 포인트 실험마다 차감 직후 예외를 발생시키고 새 쿼리에서 롤백된 잔액과 원장 건수를 확인한다. 이어 같은 키로 재시도한다. 실제 SQL은 `FixtureService.java`에 있으며, 입력이 결정하는 값은 제한된 시나리오와 요청 건수다.
- Flyway `V1__fixtures.sql`이 격리 자원과 제약을 만든다. 제품 테스트가 앱의 `V2__run_history.sql`까지 새 테스트 DB에 적용한 사실을 로그에서 확인했다. 예외나 시간 초과가 발생한 실행에는 일부 작업이 이미 커밋됐을 수 있다. UUID별로 자원을 격리한다.

## 재현

Docker가 실행 중이고 JDK 21과 Maven 3.9가 필요하다. 아래 두 명령은 Testcontainers가 임시 PostgreSQL 컨테이너를 생성한다. Compose 설치본 및 DB 비밀번호가 없어도 두 테스트를 실행할 수 있다.

```powershell
./scripts/Test-Stage6.ps1 -MavenRepository .local/m2
mvn -B -ntp -f backend/pom.xml '-Dtest=FixtureServiceTest' test
```

공개 Stage 6 스크립트가 임시 작업 폴더에 보호 전용 `GuardedPostgresTest`, DSL, Maven 설정과 테스트 리소스를 복사한다. 과거 롤백 테스트 메서드를 줄바꿈 정규화 후 SHA-256으로 검사한다. 메서드 해시는 `caf50c7ed3e190d2c6cf10bedd3490658d9c2735ea0e3b0f6a49d6b3b33bed80`이다. 롤백 단독 1개와 보호 전용 전체 3개를 별도 컨테이너에서 실행하고 Surefire XML의 통과·실패·스킵 수를 검증한다. 전체 검증은 예약과 멱등 처리를 각각 요청 20개씩 10회 반복하고, 응답·저장된 사용자·잔여 수량·잔액·영수증·재시도와 페이로드 불일치를 확인한다.

로컬에는 과거 원본의 SHA-256 `7b146b60daec4be5563d7cd5710e0e968283c07d666a01baf229e1a847f7d25d` 및 16:03 KST 보호 분기 검증(원본 롤백 1/1, 보호 사본 3/3)을 보존했다. 당시 선택된 사본의 해시는 `4731e06ef3c209ec7d9f9af950a13bb68ef9e3b1d82c63ca7c818b395e05c48a`다. 현재 스크립트의 작업 위치는 `.local/stage06-checks/`다. Windows에서는 PATH와 IntelliJ에서 Maven을 탐색하며 `-Maven`으로 직접 지정할 수도 있다.

로컬 앱은 `INVARIANTLAB_DB_PASSWORD`를 Compose와 Java 프로세스에 동일하게 전달하고 `docker compose up -d --wait postgres`로 기동한다. Compose 프로젝트 이름은 `invariantlab`, 로컬 접속 주소는 `127.0.0.1:55432/invariantlab`, 사용자는 `invariantlab`이다. 데이터는 프로젝트의 named volume에 남는다. 최초 기동 뒤 비밀번호를 바꾸면 기존 PostgreSQL 역할의 비밀번호도 일치시켜야 한다.

## 해결한 실행 오류

1. Docker Desktop Linux 엔진이 정지해 있었다. `docker desktop start` 뒤 데몬 연결을 확인했다.
2. PATH에 Maven이 없었고 최초 격리 실행은 Maven Central 호스트를 찾지 못했다. 설치된 IntelliJ Maven을 선택하고 의존성 다운로드 권한을 받아 재실행했다.
3. 제품 첫 실행은 Testcontainers 1.21.4가 태그와 digest를 함께 적은 이름을 PostgreSQL 이미지로 인식하지 못해 초기화에 실패했다. Testcontainers에 동일 이미지의 표준 `postgres@sha256:…` 참조를 전달해 21개 테스트를 재실행했다. Compose는 태그와 digest를 함께 사용한다.

제품의 Spring Boot는 3.5.16이다. Stage 6의 독립 Maven 모듈은 3.5.8을 사용했다. 커넥션 분리와 PostgreSQL 중복 처리의 기준은 [Spring Boot 3.5 Testcontainers 문서](https://docs.spring.io/spring-boot/3.5/reference/testing/testcontainers.html)와 [PostgreSQL 17 INSERT 문서](https://www.postgresql.org/docs/17/sql-insert.html)에 있다.

## Windows에서 CI 검증 재현

Docker Desktop을 Linux 컨테이너 모드로 실행하고 JDK 21, Maven 3.9, Node 24.18.0 및 npm을 준비한다. 저장소 루트의 PowerShell에서 실행한다. 웹 단위 테스트와 번들 생성에는 Firebase 설정값이 필요하지 않다.

```powershell
docker version
if ($LASTEXITCODE) { throw 'Docker Engine unavailable' }
mvn -B -ntp -f backend/pom.xml verify
if ($LASTEXITCODE) { throw 'Backend verification failed' }
.\scripts\Test-Stage6.ps1
foreach ($module in @('frontend', 'experiments/stage05-firebase')) {
    npm.cmd --prefix $module ci
    if ($LASTEXITCODE) { throw "Install failed for $module" }
    npm.cmd --prefix $module test
    if ($LASTEXITCODE) { throw "Tests failed for $module" }
    npm.cmd --prefix $module run build
    if ($LASTEXITCODE) { throw "Build failed for $module" }
}
```

`.github/workflows/verify.yml`은 같은 검증을 Ubuntu 24.04의 Docker·Java 작업과 두 웹 작업으로 실행하도록 구성했다. 2026-11-30 공식 릴리스의 커밋 SHA를 고정했다. [checkout v7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1) · [setup-java v6.3.0](https://github.com/actions/setup-java/releases/tag/v6.3.0) · [setup-node v7.1.0](https://github.com/actions/setup-node/releases/tag/v7.1.0)

로컬에서 actionlint 1.7.12로 워크플로를 검사했고 종료 코드는 0이었다. GitHub 호스팅 러너의 첫 원격 실행은 대기 상태다.
