# 개발자 참가자 비교 연구

같은 영어 예약 요구사항에 대해 사람이 수동 템플릿을 사용했을 때와 Firebase Hybrid의 제안을 검토했을 때를 비교한다. 참가자 한 명이 고정 문장 4개를 두 방식으로 각각 한 번씩 처리한다. 비교 단위는 **참가자 × 같은 문장**이다. 앞서 실행한 Firebase 모델 54회는 별도의 기계 실험이다. [기계 실험 프로토콜과 결과](../benchmarks/INTENT_STUDY.md)

## 참가자에게 전달할 안내

영어로 제시되는 합성 요구사항을 읽고, 업무 규칙을 검토하는 개발자 또는 QA 담당자 입장에서 판단해 주세요. 이름, 이메일, 소속을 입력하는 칸은 없습니다. 같은 문장이 한 번 더 나타납니다. 두 번째에도 본인의 판단을 기록해 주세요.

1. 진행자가 제공한 Chrome 프로필에서 지정받은 연구 링크를 엽니다. 자신의 역할을 선택하고 기록에 동의하면 **Start participation**을 누릅니다. **Reveal next task**를 누르는 순간 해당 문장의 시간이 시작됩니다.
2. 수동 과제에서는 **Booking policy guide**와 요구사항을 읽고 본인의 결론과 요청 수를 선택합니다. 꼭 한 건, 최대 한 건, 명확화 필요, 지원 범위 밖 중에서 선택할 수 있습니다. 요청 수가 제시되지 않았으면 0을 입력합니다.
3. Hybrid 과제에서는 화면에 표시된 합성 문장의 기기·클라우드 처리에 동의하는 경우에만 **Request Hybrid suggestion**을 누릅니다. 실제 추론 출처와 세 필드를 검토한 뒤 **Use it as a reference** 또는 **Reject the suggestion**을 선택합니다. 제안은 입력칸에 자동으로 채워지지 않습니다. 본인이 승인할 정책과 요청 수를 직접 입력합니다.
4. 명확화가 필요하면 고객에게 먼저 물을 질문 하나를 선택합니다. 결론을 바꿀 수 있습니다. 자신의 최종 결론과 요청 수를 확인한 뒤 **Submit reviewed decision**을 누릅니다. 선택이 종료된 과제는 다시 고치지 않습니다.
5. 실행할 수 있는 예약 규칙이면 DB 요청에 대해 별도의 확인란과 **Run approved verification** 버튼이 나타납니다. 동의한 경우에만 누릅니다. 실제 테스트는 합성 슬롯 한 개에서 실행됩니다. **Skip this task**로 건너뛸 수 있습니다.
6. 방해가 있으면 **Pause study**를 누릅니다. 같은 브라우저 프로필과 같은 주소에서 **Resume study**로 이어갈 수 있습니다. 참여를 끝내고 싶으면 **Withdraw from study**를 선택합니다. 마지막에는 **Export study JSON**을 누르고, 원할 때만 연구 진행자에게 파일을 전달합니다.

AI 응답이 실패하거나 형식이 맞지 않을 때는 **Record AI unavailable**로 기록할 수 있습니다. **Continue using manual template**를 선택하면 수동 전환으로 기록됩니다. 네트워크 오류로 DB 요청의 수신 여부가 불명확해지면 같은 요청을 다시 보내지 않습니다.

## 진행자 준비

기본 구성에서는 Windows 로컬 PC에서 Spring·PostgreSQL·워크벤치를 기동한다. Firebase 웹 설정과 App Check가 준비된 Chrome 프로필에서 진행한다. 참가자에게 토큰이나 `.env.local`을 공유할 필요가 없다. [로컬 실행](../README.md) · [Firebase 설정](FIREBASE.md)

- 첫 참가자에게 [배정 A](http://127.0.0.1:5173/participant.html?arm=A), 다음 참가자에게 [배정 B](http://127.0.0.1:5173/participant.html?arm=B)를 주고 교대로 배정한다. 기본 주소에는 무작위 배정이 적용된다. 배정은 익명 세션에 저장되어 재접속 때 바뀌지 않는다. 참가자 한 명의 저장소에는 활성 연구 하나만 둔다.
- 루프백 주소는 링크를 연 기기 자신을 가리킨다. 다른 기기의 참가자는 그 기기에서 동일한 프로젝트와 API를 기동하거나, 진행자가 준비한 PC를 사용한다. 실제 원격 연구 URL을 쓰려면 그 URL의 같은 출처에 연구 페이지·쓰기 가능한 보호된 API·격리 DB·해당 도메인의 App Check가 연결되어야 한다. 배포 경로가 하위 디렉터리이면 그 경로의 `participant.html?arm=A` 또는 `?arm=B`를 연다. API에 연결할 수 없는 정적 배포에서 페이지는 새 참여 시작을 차단한다.
- 합성 입력과 허용 범위, 표시되는 안내는 양 방식에서 동일하다. 평가 문서나 정답표를 참가자에게 먼저 보여주지 않는다. 정답을 이미 본 사람, 연구 구현자, 일반 참가자의 기록을 합칠 때는 이 차이를 명시한다. 초대 및 결과 전달은 진행자와 참가자가 직접 한다.
- 한 PC를 여러 사람이 쓰면 이전 참가자가 결과를 저장한 뒤 **Erase local study record**를 직접 확인한다. 다른 기기로 옮기거나 `localhost`와 `127.0.0.1` 사이를 바꾸면 기존 기록을 자동으로 이어받을 수 없다.
- 사례나 정답을 이미 봤는지는 진행자가 익명 세션 ID에 대응해 별도로 기록한다. 예를 들어 프로젝트 개발자 본인이 과제를 수행하면 `사전 노출: 구현 및 정답 검토`라고 적는다. 이름이나 연락처는 필요 없다. 사전 노출 여부를 모르면 미확인으로 둔다. 참가자 한 명의 시간·성공률은 그 개인의 관측값으로만 보고하며 개발자 집단의 일반적인 효과로 해석할 수 없다.

## 설계와 판정

기존 승인 문장 `h01–h04`의 텍스트를 그대로 사용한다. 첫 네 과제와 뒤 네 과제에서 같은 문장의 방법을 뒤집고, 두 번째 구간의 문장 순서를 두 자리 이동한다. A와 B가 같은 순번에서 쓰는 방식은 서로 반대다. 한 참가자가 네 문장을 각각 두 번 보는 동안 기억·연습 효과가 남는다. 우선 첫 구간 결과를 따로 표시하고, 반복 구간을 포함한 참가자 내 짝 비교를 함께 보고한다. [고정 문장 파일](../benchmarks/intent-corpus.json)

| 경로 | 참가자가 확인한 뒤 일어나는 일 |
|---|---|
| 수동 예약 | 워크벤치의 `manualCandidate`가 선택한 정책·수량의 DSL 후보 JSON을 만든다. 유효한 예약 수량에 대해 Java `/api/specs/validate`가 사전 고정한 독립 기준 정책과 비교한다. |
| Hybrid 예약 | 실제 Firebase SDK가 요구사항을 추출한다. 원 제안, SDK 출처와 시간은 수정값과 별도로 기록한다. 참가자의 선택을 Java `/api/intents/compile`에 보내 고정 기준과 수량이 일치하는지 검사한다. |
| 보류 또는 기준과 양립하지 않는 수량 | 같은 Java 의도 검사에서 보류·미지원·충돌을 확인한다. 보류한 결론과 요청 수의 정확성은 각각 기록한다. |
| DB 실행 | 올바른 실행 가능한 결정, Java 오라클 일치, 참가자의 별도 실행 승인 세 조건을 충족해야 `POST /api/runs`가 호출된다. 반환된 실행 ID로 실제 상태와 관측 보고서를 조회한다. |

페이지가 참가자의 해석을 독립 기준값으로 복사하지 않는다. 고정된 합성 평가 기준은 제출 시 사용한다. 브라우저 프로그램의 소스를 검사하는 행위까지 막는 블라인드 설계는 아니다. 검증 중 참가자는 실행 동의나 보류 결과를 보고 앞선 선택에 대해 추론할 수 있다.

## 내보내기와 해석

파일에는 임의 UUID, 자가 선택 역할, 배정, 방식·회차·문장 ID, 수정 횟수, 확인 질문, AI 제안·출처·시간, 독립 선택, 판정, DB 실행 ID와 합성 관측값이 들어간다. 원문 요구사항·자유기술·토큰·개인 연락처는 수집하지 않는다. 연구 데이터는 이 브라우저 출처의 저장소에 남고, 진행자가 참가자의 파일을 자동으로 수신하지 않는다.

- `timeToFirstSubmissionMs`는 화면에 문장이 나타난 때부터 첫 제출까지다. `timeToDecisionMs`는 최종 해석 승인까지, `timeToDatabaseApprovalMs`는 별도 DB 승인까지다. `timeToFinalApprovalMs`는 마지막으로 기록한 승인을 사용한다. `elapsedMs`는 문장 표시에서 최종 보류·차단·응답·중단까지다. 명시적 일시정지 구간과 탭 숨김 횟수를 기록한다. 벽시계 경과 시간에는 사람이 잠시 자리를 비운 시간과 SDK·DB 대기도 포함된다.
- `changes`는 이미 선택한 결정·질문·확정한 수량을 바꾼 횟수다. 수량은 입력칸에서 포커스를 옮길 때 확정한다. `correctionFields`는 반환된 AI 제안과 최종 선택이 다른 필드다. `clarificationAddressesZeroOutcome`는 모호성 과제에서 실제로 0건 허용 여부를 묻는 질문을 골랐는지 나타낸다.
- 배정된 방식과 실제 사용 경로를 구분한다. `MANUAL_AFTER_AI_FAILURE`는 Hybrid의 성공 표본에서 제외하고 실패 후 전환으로 별도 집계한다. 정답률과 시간에는 참가자 수·완성된 과제 수·사용 가능한 짝의 수를 명시한다. DB `PASS`는 트랜잭션의 결과다. 올바른 명확화·미지원 선택도 업무 판단의 정답이 될 수 있다.
- `COMPLETED`는 여덟 순번이 모두 마감되었다는 뜻이다. 건너뜀·AI 실패·불명확한 접수는 각 과제의 `outcome`에서 구별한다. `ACTIVE`, `PAUSED`, `WITHDRAWN` 내보내기는 불완전 기록으로 집계한다. 조용히 브라우저를 닫은 사람은 명시적 철회로 단정할 수 없다. 실제로 제출받은 파일만 참가 증거로 계산한다.

## 실제 참가 파일 오프라인 집계

자발적으로 받은 연구 JSON만 모은 로컬 폴더를 지정한다. 개별 파일 여러 개를 공백으로 구분해서 입력해도 된다. 저장소 루트에서 Node.js 22.18 이상으로 실행하며 네트워크와 데이터베이스는 사용하지 않는다.

```powershell
node --experimental-strip-types frontend/src/participant-summary.mjs 'C:\study\exports'
```

표준 출력의 `exportedParticipants`, `participantStatus`와 `arm`을 먼저 확인한다. 같은 익명 ID의 중간·최종 파일은 가장 최근 내보내기 하나만 남기며, 이미 마감된 과제를 서로 다르게 기록한 파일이 있으면 오류를 내고 중단한다. 한 사람이 브라우저 저장소를 지워 새 ID를 만들면 파일만으로는 동일인을 알아낼 수 없으므로 진행자는 참가자마다 한 세션의 기록만 받는다. `excludedSmokeFiles`는 분리한 QA 파일 수다. 자동 데이터만 입력하면 참가자 0, 성공률·중앙값은 `null`이다.

| 집계 경로 | 의미와 분모 |
|---|---|
| `byAssignedMethod.MANUAL / HYBRID.assignedTaskSuccess` | 각 방식에 배정한 전체 과제를 분모로 사용한다. 참가 파일 2개면 방식별 8개다. 올바른 결정 및 실제 DB PASS, 올바른 미지원 보류, 또는 적절한 명확화 질문과 보류를 성공으로 센다. 미시작·중단·AI 실패·수동 전환은 분모에 남는다. |
| `policyCorrectAmongJudged` | 판정 표본에서 참가자의 최종 결정이 고정 기준의 네 가지 정책 중 하나와 정확히 일치한 비율이다. 수량 및 명확화 질문의 내용은 별도 지표로 평가한다. |
| `countCorrectAmongJudged`, `policyAndCountCorrectAmongJudged` | 모든 판정 과제에서 각각 요청 수만 일치한 비율과 정책·요청 수가 동시에 일치한 비율이다. 명확화·미지원 결정에도 같은 엄격한 수량 비교가 적용된다. |
| `decisionCorrectAmongJudged` | 기존 규칙의 해석 승인 지표다. 실행 가능한 예약은 정책과 수량을 모두 확인하고, 보류는 결정만 확인한다. 순수 정책 정확도는 `policyCorrectAmongJudged`에서 읽는다. |
| `javaBlockedWrongExecutableAmongJudged` | 참가자가 최종 제출한 실행형 정책(꼭 한 건·최대 한 건) 중 고정 정책 또는 수량이 틀리고 Java 응답까지 확인한 건이 분모다. 그중 실제 상태가 `CONFLICT` 또는 `REJECTED_ORACLE`이고 차단으로 종료되어 DB 실행 ID가 없는 건이 분자다. `byStatus`가 두 상태의 건수를 제공한다. 수량 부족으로 명확화를 반환한 건은 분모에만 들어간다. |
| `appropriateClarificationAmongJudgedAmbiguous`, `correctHoldAmongJudgedUnsupported` | 각각 해당 요구사항에서 판단에 성공한 비율이다. 단순히 명확화를 선택했는지와 0건을 허용하는지 실제로 확인했는지를 구분한다. |
| `judgedApproval`, `judgedCompletion` | 위 판정 표본의 노출→최종 승인, 노출→종료 벽시계 시간의 `n`과 밀리초 중앙값이다. 건너뜀·미완료·수동 전환의 짧거나 긴 대기는 섞이지 않는다. 정답만 골라 계산하지 않는다. |
| `terminalOutcomes`, `openUnfinished`, `unopened` | 스킵·서비스 장애·수신 불확실·차단·보류·DB 종결 등 전체 배정 과제의 관찰 상태다. `manualAfterAiFailure`는 배정 방식에 남지만 두 방식의 성공·판정 시간 어디에도 들어가지 않는다. |
| `firstPeriod`, `repeatPeriod`, `withinParticipantCase` | 첫 노출과 반복 노출은 별도로 확인한다. 동일 참가자·문장에서 두 방법 모두 판정된 짝만 시간 차이 및 성공 비교에 들어간다. 시간 차이는 Hybrid에서 수동을 뺀 밀리초다. |

판정 표본은 배정 방식으로 마감되었고 Java 응답이 기록된 DB 종결·보류·차단 과제다. Hybrid는 사용 가능한 모델 원 제안이 관찰되어야 한다. 참가자가 화면에서 수정하거나 거부하여 Java에 보내지 않은 모델 원 제안과, Java의 응답을 받지 못한 과제는 Java 차단률의 분모에서 제외한다. 참가자나 해당 오제안이 0이면 해당 비율은 `0/0`, `rate: null`이다.

수정 빈도는 `decisionChangesAmongJudged`, `countChangesAmongJudged`, `correctedProposalsAmongJudged`에서 확인한다. 받은 제안 수와 명시적으로 거부한 수는 `usableProposals`, `rejectedProposals`에 있다. 과제별 승인 판정과 정책·수량·시나리오 중 어느 필드를 수정했는지는 익명 원본의 `reviewedCorrect`, `countCorrect`, `correctionFields`로 확인한다. 오프라인 집계는 최종 결정과 수량을 고정 사례 기준과 다시 대조한다. 배정 기준 성공률과 판정 표본 정답률의 분모를 함께 적는다.

## 자동 검증과 실제 참가의 구분

```powershell
npm.cmd --prefix frontend run build
node --experimental-strip-types --test frontend/test/participant.test.mjs frontend/test/participant-summary.test.mjs
node frontend/test/participant-browser.mjs
```

브라우저 검증은 로컬 API와 PostgreSQL을 실행한 상태에서 수행한다. 자동 전용 `?smoke=1`은 별도의 키·다운로드 이름과 `kind=AUTOMATED_SMOKE`를 쓴다. Chrome 테스트는 일회성 프로필에서 로컬 모델 대역과 실제 SDK를 사용하고 외부 요청을 차단한다. 실제 Java 검증 API와 PostgreSQL을 호출하며 성과 지표용 결과 파일을 남기지 않는다.

2026-11-30에 참여 순서·수정 비교·재개·철회를 다룬 단위 테스트 4개와 중복 파일·집계 분모·시간 짝·오류 경로·고정 기준 검산을 다룬 집계 테스트 4개를 통과했다. Chrome 자동 검증은 하위 경로의 프로덕션 번들에서 여덟 과제를 수행했고, 명시적으로 승인한 합성 DB 실행 3건이 PASS였다. 수동 후보를 Java 오라클이 거부한 경우, 제안 거부·명확화, 추론 실패와 수동 전환, 부분 기록 내보내기도 확인했다. 이 수치는 **사람 참가자 0명에 해당하는 QA 실행**이다. 실제 참여 보고서는 참가자가 독립적으로 완료하고 자발적으로 제공한 JSON으로 작성한다.
