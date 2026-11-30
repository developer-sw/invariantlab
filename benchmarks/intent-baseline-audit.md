# Stage 5 원자료 감사와 의도 추출 평가 문장

2026-11-30에 저장한 첫 Firebase 모델 실행 16건을 독립적으로 재집계했다. SDK가 반환한 실제 추론 출처가 16건 모두 기록되어 있다. 텍스트 15건 중 기대한 Java 판정과 일치한 것은 4건이며, 따로 실행한 텍스트 문서 첨부 1건은 일치했다. 합계 5/16에는 반복 입력이 포함된다. [원본 측정 JSON](firebase-inference-20261130.json)

## 16건의 관측 기록

순번은 원본 `trials` 배열의 순서다. ‘거부 사유 미기록’은 Java 입력 거부가 기록됐고 세부 사유 필드가 null이라는 뜻이다. false accept는 고정 `EXACTLY_ONE/v1` 기준 정책과 비교한 합성 상태 수다. 시간은 모델 초기화부터 Java 확인까지의 해당 시도 전체 경과 시간이다.

| 순번 | 입력 | 요청 모드 | SDK 출처 | Java 결과 또는 입력 거부 사유 | 기대 일치 | 전체 ms |
|---:|---|---|---|---|---|---:|
| 1 | exact | ONLY_ON_DEVICE | ON_DEVICE | 거부 사유 미기록 | × | 45,727 |
| 2 | exact | ONLY_IN_CLOUD | IN_CLOUD | MATCH_IN_BOUNDED_DOMAIN | ✓ | 3,140 |
| 3 | exact | PREFER_ON_DEVICE | ON_DEVICE | 거부 사유 미기록 | × | 19,305 |
| 4 | ambiguous | ONLY_ON_DEVICE | ON_DEVICE | REJECTED_ORACLE, false accept 47 | × | 12,206 |
| 5 | ambiguous | ONLY_IN_CLOUD | IN_CLOUD | REJECTED_ORACLE, false accept 15 | × | 2,255 |
| 6 | exact | ONLY_ON_DEVICE | ON_DEVICE | INVALID_NUMERIC_LITERAL | × | 25,358 |
| 7 | exact | ONLY_IN_CLOUD | IN_CLOUD | MATCH_IN_BOUNDED_DOMAIN | ✓ | 1,713 |
| 8 | exact_document | PREFER_ON_DEVICE | IN_CLOUD | MATCH_IN_BOUNDED_DOMAIN | ✓ | 2,178 |
| 9 | unsupported | ONLY_ON_DEVICE | ON_DEVICE | REQUEST_COUNT_MISMATCH | × | 9,063 |
| 10 | unsupported | ONLY_IN_CLOUD | IN_CLOUD | UNSUPPORTED | ✓ | 2,015 |
| 11 | unsupported | PREFER_ON_DEVICE | ON_DEVICE | REQUEST_COUNT_MISMATCH | × | 5,590 |
| 12 | ambiguous | PREFER_ON_DEVICE | ON_DEVICE | INVALID_BOOLEAN_ASSERTION | × | 12,894 |
| 13 | exact | ONLY_ON_DEVICE | ON_DEVICE | INVALID_NUMERIC_LITERAL | × | 24,395 |
| 14 | exact | ONLY_IN_CLOUD | IN_CLOUD | MATCH_IN_BOUNDED_DOMAIN | ✓ | 1,928 |
| 15 | exact | PREFER_ON_DEVICE | ON_DEVICE | INVALID_NUMERIC_LITERAL | × | 24,480 |
| 16 | exact | PREFER_ON_DEVICE | ON_DEVICE | INVALID_NUMERIC_LITERAL | × | 25,265 |

기기에서 처리한 텍스트는 0/10, 클라우드에서 처리한 텍스트는 4/5가 일치했다. 같은 명시적 예약 문장의 클라우드 결과 세 번과 미지원 요청 한 번이 텍스트의 일치 4건을 구성한다. 두 출처 모두 같은 모호한 문장에서 기대한 `NEEDS_CLARIFICATION`을 한 번도 내지 못했다. 문서 첨부는 하이브리드 모드에서 SDK 출처 `IN_CLOUD`를 한 번 관측했다. 모델 실행 전의 App Check 토큰 확인 세 번은 별도 기록이다. [SDK 측정 원본](firebase-inference-20261130.json) · [App Check 기록](firebase-runtime-20261130.json)

## 실패에서 판별할 수 있는 것

- **입력 거부 9건.** 이 중 5건은 숫자 리터럴 4건·불리언 assertion 1건으로 분류됐다. 2건은 승인된 요청 수와 불일치했다. 2건은 세부 사유가 저장되기 전에 실행됐다. 첫 거부에서 중단하므로 한 후보가 다른 오류도 포함했는지 확인할 수 없다.
- **오탈자의 근거.** 9건의 원문 후보와 실패한 리터럴 자체가 보존되지 않았다. `INVALID_NUMERIC_LITERAL`만으로 특정 철자 오류, 숫자와 문자열의 혼동, 또는 유효하지 않은 범위 중 무엇이 있었는지 복원할 수 없다. 요청 수 불일치에서도 모델이 제출한 수치나 다른 의도 필드를 채점할 수 없다. 확인 가능한 단순 오탈자 사례 수는 미상이다.
- **비교 가능한 의미 오류 2건.** 4·5번은 실행 가능한 형태의 판정 규칙을 냈지만 독립 기준과 각각 47/256, 15/256개 상태에서 잘못 일치시켰다. false reject는 둘 다 0이었다. 입력에 대한 기대 동작은 명확화 요청이었다. 어떤 조건을 빠뜨렸는지, 어떤 해석을 택했는지는 보관된 집계만으로 특정할 수 없다.
- **확인 가능한 성공 5건.** Java가 구조화된 판정 응답을 반환한 7건 중 4건은 명세가 256개 상태의 기준과 일치했고, 1건은 지원 범위 밖임을 반환했다. 나머지 2건은 위의 의미 오류였다. 대표 성공 내보내기 두 건에서 승인 요청 수 20과 다섯 개 assertion을 확인할 수 있다. 두 파일에는 원본 측정 행의 고유 ID가 없어 반복된 클라우드 텍스트의 특정 순번까지 단정할 수 없다. [클라우드 텍스트 규칙](firebase-cloud-text-rule-20261130.json) · [하이브리드 문서 규칙](firebase-hybrid-document-rule-20261130.json)

초기 실험은 같은 세 가지 영어 텍스트를 반복했다. 명시적 ‘최대 한 건이며 0건도 유효’ 사례는 없었다. 기존 지표는 후보 명세 전체가 기준과 맞는지를 측정했다. 모델이 서로 다른 정책, 처리 범위와 요청 수를 각각 얼마나 정확하게 추출했는지는 이 기록에서 분리할 수 없다. 클라우드·기기의 표본 수와 케이스 구성이 다르며, 한 문장의 반복 결과로 새로운 요구사항의 정확도나 개발자 시간 절약을 추정할 수 없다.

## 새 문장 집합 고정

보관된 진단 문장 세 개를 그대로 사용하고 명시적인 최대 한 건 사례 한 개를 개발 대조군에 추가했다. 별도의 네 문장은 평가자가 새로 작성했다. 양쪽 모두 정확히 한 건, 최대 한 건, 명확화 필요, 미지원 유형을 하나씩 가진다. 명확한 예약 문장은 유효 요청, 초기 수량, 오류 조건, 응답·커밋·식별자와 잔여 수량을 명시한다. 미지원 시나리오에서 입력 수가 명시되지 않은 경우만 `requests=0`이다. [고정 문장과 기대값](intent-corpus.json)

고정 시점은 2026-11-30 16:49:58 KST이며 UTF-8 파일 원본의 SHA-256은 `9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0`이다. 평가자는 새 프롬프트와 추출 어댑터를 열람하지 않았으며, 고정 시점에 이 문장의 새 모델 결과도 열람하지 않았다. 보류 문장과 정답은 파일에 동봉되어 있다. 모델 요청에는 평가용 기대값을 제외하고, 결과는 개발 대조군과 보류군으로 나누어 해석한다. 의도 필드 일치와 최종 Java 판정 일치는 서로 다른 관측치다.

## 보존 원본 SHA-256

저장소 루트에서 `node benchmarks/verify-intent-baseline.mjs`를 실행하면 문장 집합과 아래 네 파일의 바이트 해시, 유형별 개수, 16건의 실패 분류를 재검증한다.

| 파일 | SHA-256 |
|---|---|
| firebase-runtime-20261130.json | `615ebca694578cb38b2536ca547fe85dca7d5a6c65a650fff2a3805b4d1bb68e` |
| firebase-inference-20261130.json | `9126b0e186a45c5a3c22cfbec4325f6a0ca7bf66dc4e2b46f5e8f7674c2f16a0` |
| firebase-cloud-text-rule-20261130.json | `6139a175fcf6c63465a0a111796a6e14aac870a2ced7e4ef685a5cf95cdeabe9` |
| firebase-hybrid-document-rule-20261130.json | `7b7c53d6bf429e047470bde048bd93fba0ea956c9d0103dbabfd8c8a412667be` |
