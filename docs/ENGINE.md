# 예약 규칙 엔진

`OracleEngine.validate(candidate, policy, approvedRequests)`는 원본 후보 JSON과 별도로 선택한 기준 정책 및 요청 수를 받는다. 기준 정책은 서버의 Java 코드에 정의한다. 실행 결과는 같은 엔진의 `evaluate(dsl, policy, outcome, observedFacts)`로 판정한다.

## 입력

Stage 5의 `READY` 후보는 `status`, `parallelRequests`, `assertions`를 가진다. 하나의 assertion은 `field`, `op`, `value` 세 키를 가지며 값은 문자열이다. 후보의 요청 수는 정수이고 독립 승인값과 같아야 한다. DSL과 명세 검증은 2~100개 요청을 지원하며 로컬 실행 API는 최대 20개로 제한한다. `NEEDS_CLARIFICATION` 및 `UNSUPPORTED` 응답은 요청 수 0과 빈 assertions 배열로 표현한다. 이때 비교 상태 수는 0이며 실행할 DSL을 생성하지 않는다.

| 필드 | 연산자 | 허용 리터럴 |
| --- | --- | --- |
| COMMITTED, SUCCESSES, REMAINING | EQ, LE, GE | 0~100의 십진 정수 문자열 |
| SLOT_MATCH, WINNER_MATCH | EQ | true 또는 false의 문자열 |

후보 JSON과 DSL의 입력 길이는 각각 최대 4,096자다. 후보 검사에서는 모든 객체의 중복 JSON 키, 알 수 없는 속성, 자료형 오류, 뒤에 덧붙인 JSON 값, 한 분기 안에서 중복된 필드를 거부한다.

## 두 기준 정책

모든 요청이 유효하고 외부 오류가 없으며 최초 슬롯이 비어 있을 때, `EXACTLY_ONE/v1`은 커밋 1건, 성공 1건, 잔량 0, 슬롯과 예약자의 일치를 요구한다. `AT_MOST_ONE/v1`은 동일한 결과 또는 커밋 0건·성공 0건·잔량 1인 일관된 결과를 허용한다. 빈 결과의 두 식별자 일치 플래그는 비교할 불일치가 없으므로 true로 표현한다. 이 정책과 후보의 DSL 문법에는 독립적으로 버전을 부여한다.

Stage 4의 DSL v1은 `assert=FIELD OP VALUE` 행들의 AND를 평가한다. v2는 정확히 두 개의 AND 분기 중 하나가 성립하면 후보를 통과시킨다. JSON에는 `assertions` 자리에 `alternatives`를 쓰고 두 개의 assertion 배열을 넣는다. 두 분기가 같은 경우, 한 분기가 비어 있는 경우, 두 문법을 섞은 경우는 거부한다. 다음은 최대 한 건 정책과 일치하는 v2 내보내기다.

```text
version=2
scenario=BOOKING
parallelRequests=20
requires=EMPTY_SLOT,ALL_REQUESTS_VALID,NO_EXTERNAL_FAILURE
assert.1=COMMITTED EQ 1
assert.1=SUCCESSES EQ 1
assert.1=REMAINING EQ 0
assert.1=SLOT_MATCH EQ true
assert.1=WINNER_MATCH EQ true
assert.2=COMMITTED EQ 0
assert.2=SUCCESSES EQ 0
assert.2=REMAINING EQ 1
assert.2=SLOT_MATCH EQ true
assert.2=WINNER_MATCH EQ true
```

## 반례와 실행 판정

v1은 과거 비교와 동일하게 커밋 수 0~3, 성공 수 0~3, 잔량 −1~2, 두 식별자 플래그로 구성된 합성 상태 256개를 평가한다. v2는 각 수치 조건의 임계값과 양옆 정수도 해당 축에 추가한다. 커밋 및 성공 수는 음수 값을 제외한다. 응답의 `comparedStates`가 실제 평가한 조합 수다. 예를 들어 정확한 규칙에 `COMMITTED EQ 99`만 요구하는 추가 분기를 붙이면 448개를 비교하여 잘못 허용한 상태 64개를 잡는다.

`falseAccept`는 후보만 통과한 수, `falseReject`는 기준 정책만 통과한 수다. 첫 반례는 관측값, 두 판정, 위반 필드 및 분기별 실패 필드를 제공한다. 이 합성 공간은 기준 정책과 후보의 어긋남을 찾기 위한 것으로 실제 장애 발생률을 추정하는 표본으로 사용할 수 없다. 실행 시에는 실제 관측값을 그대로 평가한다. 전제조건 중 하나라도 빠지면 NOT_APPLICABLE이고, 전제조건이 갖춰진 경우 후보와 독립 정책을 모두 충족해야 PASS다.

## 재현 기록

2026-11-30 KST에 JDK 21.0.11+10으로 3·4·7차 원본 Java를 재컴파일했다. 아래 명령은 각 실험 폴더에서 실행한다. `$out`은 미리 만든 프로젝트의 `.local/recheck/<단계명>` 절대 경로다.

| 실험 | 명령 | 관측 결과 |
| --- | --- | --- |
| 3 | `javac --release 21 -d $out OracleSpike.java`, `java -cp $out OracleSpike` | 전체 규칙에서 비정상 10/10 검출, 정상 오탐 0/2 |
| 4 | `javac --release 21 -d $out InvariantDslSpike.java`, `java -cp $out InvariantDslSpike` | 256개 상태에서 최대 건수/정확 건수/전체 규칙의 falseAccept는 각각 127/63/0. 오류 명세 15/15 거부, 전제조건 누락 3/3 구분 |
| 7 | `javac --release 21 -d $out InvariantDslSpike.java Compare.java`, `java -cp $out Compare`, `node manual-check.mjs` | 직접 규칙과 DSL 각각 283/283 기준과 일치, 부분 규칙 비교 7,680/7,680 일치, 수동 템플릿 99/99 |

정식 구현은 `backend`에서 `mvn -Dtest=OracleEngineTest test`로 실행한다. JDK 21과 JUnit Platform 1.12.2로 확인한 23개 테스트에는 중복 JSON 키, 독립 승인, DSL 왕복, v2 조건부 정책, 전제조건 누락, 기존 합성 범위 밖의 반례가 포함된다.
