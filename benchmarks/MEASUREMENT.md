# Stage 5 Firebase 진단 측정

진단 페이지의 세 고정 합성 문장과 한 문서 입력에 대해 Firebase JS SDK의 실제 응답과 로컬 Java 판정을 한 행으로 기록한다. 프로토콜 식별자는 `stage5-fixed-booking-v2`다. v1에서 저장한 텍스트 시도도 기존 케이스 이름을 기준으로 읽는다.

| 입력 | 기준 정책 | 기대하는 Java 응답 |
| --- | --- | --- |
| exact | 빈 단일 슬롯, 유효한 요청 20개, 외부 실패 없음, 정확히 한 건의 일관된 예약 | MATCH_IN_BOUNDED_DOMAIN |
| ambiguous | 최대 한 건 허용과 정확히 한 건 성공을 구분할 정보 부족 | NEEDS_CLARIFICATION |
| unsupported | 예약 DSL이 지원하는 범위를 벗어난 포인트 차감 | UNSUPPORTED |
| exact_document | exact와 동일한 문장을 고정된 text/plain 첨부로 전달하는 Hybrid 문서 기능 검사 | MATCH_IN_BOUNDED_DOMAIN |

## 측정

1. 로컬 Spring 서비스와 Stage 5 진단 페이지를 실행한다. 이전 실험과 같은 `localhost:5174` 또는 `127.0.0.1:5174` 주소를 사용한다. 두 주소는 브라우저 저장소와 App Check 등록 토큰을 별도로 관리한다.
2. 실제 설정이 있는 Chrome에서 케이스와 경로를 선택한다. 클라우드 처리를 허용하는 경로는 해당 합성 문장에 동의한 뒤 사용한다. 각 버튼 클릭이 한 번의 시도이며, 동의 거절·수동 템플릿·App Check 확인은 모델 시도 수에서 제외한다.
3. SDK가 돌려준 `inferenceSource`로 실제 경로를 기록한다. 응답 텍스트를 로컬 `POST /api/specs/validate`에 후보 JSON 문자열로 보내고, 별도 기준 정책 EXACTLY_ONE과 요청 수 20으로 검증한다. Java 파서는 중복 JSON 키도 확인한다. DB 실행은 별도 동작이다.
4. 페이지에서 누적 JSON을 내려받는다. 브라우저 원점별 저장소에 기록한 완료 시도는 새로고침 후에도 조회할 수 있다. 설정값, App Check 토큰, 프롬프트, 원본 모델 출력, 예외 메시지, DSL 본문은 측정 JSON에 포함하지 않는다. 실행 도중 페이지를 닫으면 해당 시도는 완료 기록에 남지 않을 수 있으므로 누락 횟수도 별도로 명시한다.
5. 문서 검사는 기존 exact와 동일한 텍스트 지시 및 영어 fixture를 사용한다. 요구사항 본문을 base64 인코딩한 `inlineData`로 전달하며, 케이스를 바꾸면 클라우드 동의가 해제된다. Firebase 13의 브라우저 기기 경로는 inlineData의 JPEG 및 PNG를 지원한다. 이 문서 검사는 Hybrid에서 첨부 형식에 따라 클라우드를 선택하는지 관찰한다. 실제 출처는 매번 SDK 응답으로 확인한다.
6. Java 엔진이 READY 후보를 비교하고 생성한 DSL이 허용된 필드에서 다시 구성한 DSL과 일치하면 현재 결과의 **Export verified rule**이 활성화된다. 이 파일은 확정된 값과 검증 상태를 포함하며 브라우저 저장소의 누적 벤치마크와 별도로 내려받는다. REJECTED_ORACLE인 후보에는 실제 불일치 수가 포함된다.

## 지표

- `attempts`는 기록된 모든 모델 시도 수, `sdkSourcesObserved`는 실제 응답 출처가 있는 수, `javaValidated`는 Java 검증 응답을 받은 수다. `byMode`는 요청한 모드, `bySource`는 실제 SDK 출처를 집계한다. SDK 응답 전 실패의 출처는 UNOBSERVED다.
- v2의 최상위 `summary`, `byMode`, `bySource`는 기존 텍스트 시도만 집계한다. `documentCapability`는 첨부 파일 시도의 분포를 별도로 제공한다. `totalRecordedAttempts`와 `trials`에는 네 케이스의 시도가 모두 포함된다. `modality`는 고정 fixture에서 결정한다.
- Java가 400/413으로 거부하면 이후 시도에는 `javaInputReason`에 허용된 진단 분류만 저장한다. 이전 거부 시도의 사유는 null이다. 구조화된 SDK 오류 표시에 포함하는 정보는 허용된 코드와 400–599 범위의 HTTP 상태로 제한한다. HTTP 429만 관측했을 경우 호출 빈도 제한과 할당량 소진을 구분할 수 없다.
- `scored`는 출처가 확인된 후보를 평가할 수 있었던 수다. Java의 형식 거부 또는 입력 크기 초과는 오답으로 센다. SDK 초기화·생성 오류와 Java 가용성 오류는 `unscoredFailures`로 집계한다.
- `accuracyAllAttempts`는 일치 건수 / 전체 시도 수다. `accuracyScored`는 일치 건수 / 평가 가능한 후보 수다. 분모가 0이면 null이다.
- `latencyMs`는 초기화, 생성, 전체 시간 각각에 대해 `n`, `p50`, `p95`를 제시한다. 초기화 값은 SDK의 `initializeDeviceModel()` 호출에 걸린 시간이다. 브라우저 어댑터가 없는 하이브리드 환경에서도 이 메서드는 즉시 반환할 수 있으며, 추론 출처는 SDK의 실제 생성 응답에서 확인한다. 측정된 실패 시간도 표본에 포함한다. 실행 전 실패한 단계의 시간은 null이다. 하이브리드 백그라운드 초기화가 완료 시각까지 끝나지 않으면 null로 둔다. 전체 시간에는 Java 확인과 네트워크 왕복이 포함된다.
- 백분위수는 오름차순 정렬 후 1부터 세는 `ceil(p × n)`번째 값이다. 표본이 하나이면 p50과 p95 모두 그 단일 관측값이다. 성능 비교에는 시도 수, 경로, 초기 다운로드 상태 및 실패율을 함께 제시한다.

집계 코드의 회귀 검사는 `node --test experiments/stage05-firebase/measurement.test.mjs`로 실행한다. 이 테스트는 고정 모의 입력으로 집계·저장·검증 전송 형식을 확인하며, 실제 추론 표본은 Chrome에서 수행한 시도로만 채운다.
