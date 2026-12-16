# 시뮬레이션 가정 hook API 연동 가이드

앱 화면에서 가정을 고쳐 다시 계산하는 hook 셋(AOS-9764)은 실제 API 어댑터로 서버를 부릅니다(AOS-9766).
로컬 더미 모드에서만 목 어댑터가 서버 대신 답합니다. hook · 응답 해석 · 화면 문구는 어댑터와 상관없이 같습니다.

| 파일 | 맡는 일 |
| --- | --- |
| `src/platform/lib/simulationAssumption.ts` | 서버 타입, 서버 변수 → 화면 가정, 편집 값 → 요청 본문, 응답 → 결과 대응, 어댑터 타입 |
| `src/platform/hooks/useSimulationAssumptions.ts` | `useSimulationAssumptions` · `useSimulationCanExecute` · `useApplyAssumptions` |
| `src/platform/api/simulationAssumptionApi.ts` | 실제 API 어댑터(`createSimulationAssumptionApi`), 오류 변환, 요청부 고르기(`simulationAssumptionAdapter(apiClient)`) |
| `src/platform/api/simulationAssumptionMock.ts` | 목 어댑터, 로컬 더미 모드의 목 |
| `src/platform/components/simulation/assumptionText.ts` | Ask 패널과 같은 단계 이름 · 문구 · 대상 · 조건 글 |

## 지금 어떻게 동작하나

- 로컬 더미 모드(dev 서버 + `VITE_AOS_PREVIEW=mock`)에서는 목 어댑터가 `.cos/mocks/simulation-assumptions.json` 의 `outcome` · `delayMs` 로 결과를 재현합니다. `outcome` 값은 `success` · `executedReplay` · `conflict` · `forbidden` · `forbiddenBinding` · `bindingFailed` · `noChanges` · `blocked` · `executedFailed` · `runFailed` · `publishConflict` 입니다.
- 그 밖(게시 빌드 · 샌드박스 웹 프리뷰)에서는 실제 API 어댑터가 `useApiClient()` 로 서버를 부릅니다. 토큰 · 401 재시도는 다른 hook 과 같은 클라이언트 규칙을 따릅니다.
- 서버에 닿지 못하면(전송 오류) 가정 목록은 error, 실행 권한은 false(버튼 잠김), `run()` 은 기본 실패 문구로 끝납니다.

## hook 별로 부르는 API

경로는 `agentos-backend-v2` develop 의 `ScenarioController` · `SimulationRunController` · `AuthzController` 기준입니다. 모든 요청에 `X-Tenant-Id` 를 싣습니다(`useApiClient()` 규칙). 번호는 AOS-9758 구현 가이드의 API 번호입니다. 일괄 수정과 새 선언 중 어느 쪽이 A8 인지는 확인하지 못했습니다.

| 번호 | hook | 어댑터 함수 | 메서드 · 경로 | 보내는 것 | 쓰는 응답 필드 |
| --- | --- | --- | --- | --- | --- |
| A5 | `useSimulationAssumptions` | `getVariables` | `GET /simulation/scenarios/{scenarioId}/variables` | — | `variableRevision`, `variablePlanHash`(지금 반영된 계획. 계획이 없거나 구버전 서버면 없음), `variables[]`(`id` · `label` · `objectType` · `property` · `operation` · `valueKind` · `value` · `selector[]` · `minValue` · `maxValue` · `stepValue` · `kind`) |
| A6 | `useSimulationAssumptions` | `getCandidates` | `GET /simulation/scenarios/{scenarioId}/variable-candidates` | — | `objects[].objectType` · `displayName`, `properties[].name` · `displayName` · `valueKind` · `editable` |
| A14 | `useSimulationCanExecute` | `canExecute` | `GET /authz/passport/status` → (`enabled: true` 일 때만) `GET /authz/me/can` | `me/can` 에 `resource` · `action` 쿼리. 쓰기 API 가 요구하는 `simulation.runtime` · `execute` 를 싣습니다 | `enabled`(꺼져 있으면 서버가 쓰기를 막지 않으므로 버튼을 엽니다), `allowed`, `scope`(`ALL` 일 때만 버튼을 엽니다) |
| A8 · A9 | `useApplyAssumptions` | `updateVariables` | `PATCH /simulation/scenarios/{scenarioId}/variables` | `expectedVariableRevision`, `variables[]`(`variableId` · `label` · `objectType` · `property` · `operation` · `value` · `selector` · 범위 힌트 · `kind`) | 성공 여부, 409 |
| A5 | `useApplyAssumptions` | `getVariables` | `GET /simulation/scenarios/{scenarioId}/variables` | — | 고친 가정 없이 새 가정만 더할 때 `variableRevision` 대조 |
| — | `useApplyAssumptions` | — (앱이 넘긴 `picker`) | `GET /simulation/saved-states` | — | `savedStates[].isCurrent` · `variablePlanHash`(그 저장본을 계산한 계획). 현재 저장본이 바뀌면 가정을 다시 읽고, 반영됐지만 계산되지 않은 가정을 판정한다(AOS-9979) |
| A8 · A9 | `useApplyAssumptions` | `declareVariable` | `POST /simulation/scenarios/{scenarioId}/variables` | `label` · `objectType` · `property` · `operation` · `value` · `selector: []` | 성공 여부 |
| A10 | `useApplyAssumptions` | `requestBinding` | `POST /simulation/scenarios/{scenarioId}/variables/bindings` | — | `bindingId` · `status` |
| A11 | `useApplyAssumptions` | `getBinding` | `GET /simulation/scenarios/{scenarioId}/variables/bindings/{bindingId}` | — | `status`(PENDING · RUNNING · SUCCEEDED · FAILED), `planHash`, `errorCode`, `errorMessage` |
| A12 | `useApplyAssumptions` | `saveRun` | `POST /simulation/scenarios/{scenarioId}/saved-states` | `expectedVariablePlanHash`(반영 응답의 `planHash`), `idempotencyKey`(`run()` 마다 새로. 응답 없이 끊긴 저장 실행을 이어받을 때만 같은 key), `name` | `status`(BLOCKED · NO_CHANGES · EXECUTED · ACCEPTED), `runId`, `outcome`, `savedState.savedStateId`, `failureMessage` |
| A13 | `useApplyAssumptions` | `getRun` | `GET /simulation/runs/{runId}` | — | `status`(QUEUED · RUNNING · SUCCESS · FAILED), `savedStateId`, `failureMessage` |

어댑터 함수는 reject 하지 않고 `{ ok: true, data }` 또는 `{ ok: false, status, code, message }` 를 돌려줍니다. `status` 는 HTTP 상태(전송 오류 · 중단이면 `null`), `code` 는 오류 본문의 `meta.code`(예: 403 의 `AccessDenied`), `message` 는 전송 오류 글(진단용)입니다. 실제 API 어댑터는 서버 응답 봉투(`{ meta, data }`)의 `data` 만 돌려줍니다. 403 본문의 `meta.message` 도 화면에 보이지 않습니다. 쓰기 흐름은 `message` 를 화면에 보이지 않고 FE-1 의 고정 문구를 씁니다. 화면에 그대로 보이는 서버 문구는 반영 응답의 `errorMessage` 와 저장 실행 · Run 응답의 `failureMessage` 뿐이고, 진단 원문(`errorDetail` · `failureDetail`)은 보이지 않습니다. 함수는 reject 하지 않습니다 — reject 하면 hook 은 어느 단계였든 반영 단계 실패로 끝내고 이어받기 기록을 지웁니다.

조회 hook(`useSimulationAssumptions` · `useSimulationCanExecute`)은 다시 읽기가 실패하면(응답 실패 · reject) 같은 조회에서 받은 값을 남기고 `error` 입니다. 403 만 값을 비우고 `forbidden` 입니다. 저장본 목록과 같은 규칙입니다. `useSimulationCanExecute` 는 `success` 일 때만 버튼을 열어, 실패 뒤 남은 값으로 열리지 않습니다.

`refresh` 단계는 API 를 새로 부르지 않습니다. 앱이 넘긴 `picker.refetch()` 를 5초마다 부르고, 새 저장본 id 가 `picker.savedStates` 에 보이면 끝냅니다. 20초 안에 보이지 않으면 `failed`(refresh) 입니다. 앱이 목록을 따로 다시 읽어 새 저장본이 이미 보이면 바로 끝냅니다.

흐름이 끝나면 결과(`done` · `failed` · `conflict` · `forbidden` · `no_changes` · `blocked`)와 상관없이 hook 이 `assumptions.refetch()` 를 한 번 부릅니다. 가정 저장이 이미 성공했을 수 있어서, 다시 읽지 않으면 사용자가 다시 누를 때 옛 `revision` 으로 보내 스스로 `conflict` 를 냅니다. 앱은 끝난 뒤 따로 다시 읽지 않아도 됩니다. 다만 끝난 직후 이 조회 한 번이 돌아오기 전에 다시 누르면 아직 옛 `revision` 이라 `conflict` 로 보일 수 있습니다. 그때도 가정을 다시 읽으므로 한 번 더 누르면 됩니다.

`done` 으로 끝나면 hook 이 `picker.select?.(null)` 을 불러 최신 저장본을 따라가게 되돌립니다(AOS-10055). 사용자가 드롭다운에서 옛 저장본을 계산 전에 골랐든 계산 중에 골랐든, 끝난 화면은 목록의 최신 저장본(보통 방금 계산한 것)을 보입니다. 그래서 앱 코드에서 `picker.select(null)` 을 따로 부를 필요가 없습니다. 불러도 결과는 같습니다. 계산 중 화면을 떠났다 돌아와 이어받은 흐름도 `done` 으로 끝나면 그때 되돌립니다. 그 밖의 결과로 끝나거나 흐름이 중단되면(시나리오 변경 · 화면 떠남) 그 흐름은 선택을 바꾸지 않습니다. `select` 가 없는 picker 를 넘기면 되돌리지 않습니다. 그래서 `useSimulationSavedStates` 의 반환을 필드만 골라 담지 말고 그대로 `picker` 로 넘깁니다. `savedStates` · `status` · `refetch` 만 골라 넘기면 컴파일은 되지만 되돌리기가 빠집니다. 최신이 아니라 방금 만든 저장본 자체를 고정해 보이려면 반환된 `savedStateId` 로 고릅니다.

## 서버 응답 → 결과 대응

| 서버 응답 | 결과(`state.stage`) | 화면 |
| --- | --- | --- |
| PATCH 409(`VARIABLE_REVISION_CONFLICT`), 또는 새 가정만 더할 때 GET 의 `variableRevision` 이 다름 | `conflict` | 충돌 문구만 |
| 쓰기 API 403, 반영 FAILED + `SIMULATION_EXECUTION_NOT_PERMITTED` | `forbidden` | 권한 문구만 |
| 저장 실행 200 `NO_CHANGES` | `no_changes` | 단계 목록(반영 끝남) 위에 문구 "이번에 바꾼 가정을 쓰는 계산이 없어 새로 계산하지 않았어요." — 가정이 같아서가 아니라 바꾼 가정이 닿는 Rule 이 없을 때 온다 |
| 저장 실행 200 `BLOCKED` | `blocked` | 단계 목록(반영 끝남) 위에 문구 |
| 저장 실행 202 `ACCEPTED` | 다음 단계 | Run 폴링 |
| 저장 실행 200 `EXECUTED` + `savedState` + `outcome` 이 FAILED 아님 | 다음 단계 | 새로 고치기 |
| 저장 실행 200 `EXECUTED` 인데 `savedState` 없음 또는 `outcome` FAILED | `failed`(compute) | `failureMessage` 또는 기본 문구 |
| 반영 FAILED(`VARIABLE_BINDING_UNRESOLVABLE` 포함) | `failed`(apply) | `errorMessage` 또는 기본 문구 |
| Run FAILED(`PUBLISH_CONFLICT` 포함) | `failed`(compute) | `failureMessage` 또는 기본 문구 |
| Run SUCCESS + `savedStateId` | 다음 단계 | 새로 고치기 → `done` |
| 폴링 150분 초과(응답하지 않는 조회 요청 · 저장 실행 요청도 단계 시작 기준 남은 상한, 최소 30초에서 끊음), 조회 3번 연속 실패, 그 밖의 오류 | `failed`(그 단계) | 기본 문구 |

판정 코드는 `simulationAssumption.ts` 의 `verdictOfWrite` · `verdictOfBinding` · `verdictOfSaveRun` · `verdictOfRun` 에 있습니다.

## 바꾼 가정이 없으면 버튼을 잠근다

서버는 가정이 직전과 같아도 저장 실행을 받아 새 Run · 새 저장본을 만듭니다. `NO_CHANGES` 는 "재계산할 Rule 이 없음" 일 때만 옵니다. 그래서 `[다시 계산]` 버튼을 아래 순서대로 엽니다. 앱은 `recalculateAvailability(apply.state, permission.canExecute, hasAssumptionChanges(change, assumptions.variables))` 의 결과를 `RecalculateButton` 의 `availability` 로 넘깁니다(AOS-9766).

| 조건 | `availability` | 화면 |
| --- | --- | --- |
| `apply.state.stage === "running"` | `running` | "다시 계산 중", 잠김 |
| `!permission.canExecute` | `locked` | 잠김 · 권한 안내 |
| `apply.state.stage === "failed"` 이고 실패한 단계가 반영(`apply`) · 계산(`compute`) | `ready` | 누를 수 있음. 저장한 가정은 실패와 무관하게 서버에 남아 편집이 서버 값과 같아지므로, 열지 않으면 같은 가정으로 다시 계산할 수 없다. 가정 저장 자체의 실패(`nothingSaved`, 서버 가정 그대로), 값 오류(요청 없이 끝남), 새로 고침(`refresh`) 실패(저장본은 이미 생김)는 이 행에 들지 않고 아래 행으로 판정한다 |
| `apply.state.stage === "idle"` 이고 `apply.state.uncomputed` | `ready` | 누를 수 있음. 서버에 반영됐지만 아직 계산되지 않은 가정이 있다 — 시나리오의 계획(`assumptions.variablePlanHash`)과 현재 저장본을 계산한 계획이 다르다. 진행 · 결과를 보이는 동안(`no_changes` · `blocked` 포함)은 이 행에 들지 않는다. 새로 고친 뒤 처음 열 때 판정된다(AOS-9979) |
| `!hasAssumptionChanges(change, assumptions.variables)` | `unchanged` | 잠김 · "바꾼 가정이 없어요. 가정을 고치면 다시 계산할 수 있어요." |
| 그 밖 | `ready` | 누를 수 있음 |

`hasAssumptionChanges` 는 가정을 더했거나, 고친 가정의 방법 · 값이 서버 값과 다르면 true 입니다. 값은 요청 본문과 같은 규칙(대상의 `valueKind`)으로 읽어 견주므로 `5` 와 `5%`(% 조정) · `True` 와 `true` 는 같은 값입니다. 숫자 · 참거짓으로 읽히지 않는 값은 바뀐 것으로 보아, 눌렀을 때 값 오류 문구를 받게 합니다. 다시 계산이 끝나면 가정을 다시 읽어 서버 값이 고친 값과 같아지므로 버튼은 다시 잠깁니다.

**새로 고친 뒤에도 계산되지 않은 가정으로 다시 계산할 수 있다.** 반영 뒤 계산이 저장본 없이 끝나고(계산 실패 · 바뀐 결과 없음 · 막힘 · 저장 실행을 접수하기 전에 화면을 닫음) 새 탭이나 다른 기기에서 다시 열면, `useApplyAssumptions` 가 `apply.state` 를 `{ stage: "idle", uncomputed: true }` 로 내 버튼이 열립니다. 판정은 서버 값으로 합니다: 시나리오에 지금 반영된 계획과, 그 시나리오의 현재 저장본(`isCurrent`)을 계산한 계획이 다르면 계산되지 않은 가정이 있습니다. 옛 저장본을 복원하면 계획도 그 저장본의 것으로 돌아가므로 잠깁니다. 앱은 `useSimulationAssumptions` 의 반환을 그대로 `assumptions` 로, 같은 시나리오의 저장본 목록을 `picker` 로 넘기면 됩니다. 다른 탭 · 콘솔에서 계산이 끝나 현재 저장본이 바뀌면 hook 이 가정을 한 번 다시 읽어 두 값의 시점을 맞춥니다. 서버가 두 계획 값을 보내지 않으면(구버전) 판정하지 않고 지금처럼 잠급니다. 같은 탭에서 새로 고치면 남은 진행을 이어받으므로, 진행 · 결과를 먼저 보이고 판정은 그 뒤에 합니다(AOS-9979).

**알려진 한계 — 반영 실패 뒤 새로 고침.** 반영 자체가 실패하면 서버의 계획이 바뀌지 않아, 새로 고친 뒤에는 저장된 가정이 서버 값과 같다는 이유로 `unchanged` 로 잠깁니다. 이때 가정 칸은 저장된 새 값을 보이지만 그 값은 반영되지 않았습니다. 같은 가정으로 다시 반영하려면 값을 다른 값으로 바꿔 한 번 계산한 뒤, 원래 값으로 되돌려 다시 계산합니다. 이 방법은 저장본을 두 개 만듭니다.

**알려진 한계 — 판정하지 않거나 잘못 여는 경우.** 아래 경우에는 계산되지 않은 가정을 알리지 않거나, 계산할 필요가 없는데 버튼이 열릴 수 있습니다.

- 현재 저장본이 저장본 목록(최근 20개)에 없으면 판정하지 않습니다. 저장본이 하나도 없는 시나리오에서 첫 계산이 실패한 경우도 여기에 듭니다.
- 현재 저장본이 가정을 한 번도 반영하기 전에 계산된 것이면 그 저장본의 계획 값이 없어 판정하지 않습니다. 처음 가정을 반영한 뒤 계산이 실패한 경우가 여기에 듭니다.
- 화면을 연 채로 다른 탭 · Ask 패널이 가정을 반영만 하고 계산이 실패하면, 현재 저장본이 바뀌지 않아 새로 고치기 전까지 알리지 않습니다.
- 다른 곳의 계산으로 현재 저장본이 바뀌면, 가정을 다시 읽어 오는 동안 버튼이 잠깐 열립니다. 그 사이 누르면 충돌로 끝나고 데이터는 바뀌지 않습니다.
- 현재 저장본이 바뀌어 가정을 다시 읽다 실패하면, 새로 고치기 전까지 옛 계획으로 판정해 버튼이 열려 있을 수 있습니다.
- 다른 곳의 계산이 아직 도는 동안 새로 고치면, 그 계산이 끝나기 전이라 버튼이 열립니다. 누르면 같은 가정으로 계산을 하나 더 접수합니다.

## 단계 이름과 문구는 Ask 패널과 같다

| 단계 key | 이름 |
| --- | --- |
| `apply` | 가정 추가 · 반영 |
| `compute` | 저장 실행 · 계산 (진행 중이면 "저장 실행 · 계산 중") |
| `refresh` | 대시보드 새로 고치기 |

큰 상태는 `running` · `done` · `failed` 이고, 앱 화면에만 있는 결과로 `conflict` · `forbidden` · `no_changes` · `blocked` 를 더했습니다. 문구는 `ASSUMPTION_TEXT` 한곳에 있고, 한쪽을 바꾸면 Ask 패널도 함께 바꿉니다. 지금은 `no_changes` 문구 하나가 다릅니다 — 이 화면은 "이번에 바꾼 가정을 쓰는 계산이 없어 새로 계산하지 않았어요." 로 고쳤고, Ask 패널(agent-app)은 아직 "바뀐 가정이 없어 다시 계산하지 않았습니다." 입니다. Ask 패널 쪽은 후속 작업에서 맞춥니다(AOS-9766). 카드의 대상 글은 `{오브젝트 표시 이름} · {속성 표시 이름}`, 조건 글은 Ask 서버의 조건 단어 표(같음 · 중 하나 · 초과 · 이상 · 미만 · 이하 · `a~b 사이`)를 따릅니다.

## 앱 → 콘솔 이벤트

`useSimulationSavedStates` 는 iframe 안에서 지금 고른 시나리오를 콘솔에 알립니다. 콘솔은 마지막으로 받은 값을 그대로 보관합니다.

```json
{ "type": "simulation.scenarioSelected", "scenarioId": "…", "ruleSetId": "…" }
{ "type": "simulation.scenarioSelected", "scenarioId": null, "ruleSetId": null }
```

- 시나리오가 정해지거나 바뀌면 첫째 모양을 한 번 보냅니다. 같은 값을 다시 보내지 않습니다.
- 다음 경우에는 선택 없음(둘째 모양)을 한 번 보냅니다. 콘솔은 받으면 보관한 선택을 지웁니다.
  - 선택을 비웠을 때(시나리오를 고른 다른 저장본 hook 이 없을 때)
  - 저장본 hook 이 사라졌을 때(시나리오를 고르지 않는 화면으로 이동, 다른 저장본 hook 이 없을 때)
  - 페이지를 내릴 때(`pagehide`, iframe 을 다시 불러오기 직전)
- 뒤로 가기 캐시(bfcache)로 페이지가 되살아나면(`pageshow` 의 `persisted`) 시나리오를 고른 채 남은 열 중 가장 최근에 고른 열의 값을 한 번 다시 보냅니다. 페이지를 내릴 때 보낸 선택 없음을 되돌리기 위해서입니다. 남은 열이 없으면 보내지 않습니다.
- 비교 열이 여럿이면 콘솔은 마지막으로 알린 열의 값을 보관합니다. 그 열이 비거나 사라지면 시나리오를 고른 채 남은 열 중 가장 최근에 고른 열의 값을 대신 보냅니다. 남은 열이 없을 때만 선택 없음을 보냅니다. 페이지를 내릴 때는 남은 열과 상관없이 선택 없음입니다.
- `enabled: false` 인 목록과 iframe 밖에서는 보내지 않습니다.
- 시나리오를 바꿀 때는 선택 없음이나 남은 열의 값을 사이에 끼우지 않습니다. 둘 다 다음 마이크로태스크에 보내고, 같은 커밋 안에서 새 값을 알리면 취소합니다.

대상 origin 은 기존 템플릿 → 호스트 메시지와 같은 `*` 입니다. 호스트 origin 이 환경마다 달라서이고, 콘솔이 origin 과 보낸 iframe 을 확인해 거릅니다.

## 이어받기

`run()` 이 반영 접수 뒤 단계에 들어가면 `sessionStorage` 의 `aos:simulation-apply:{tenantId}:{scenarioId}` 에 진행 상태(`bindingId` · `planHash` · `runId` · `idempotencyKey` 등)를 둡니다. 같은 탭에서 다시 마운트되면 그 단계의 조회부터 이어가고, 끝나면 지웁니다. 저장소를 쓸 수 없는 환경에서는 이어받지 않을 뿐 흐름은 그대로입니다.

저장 실행이 응답 없이 끝나면(상한으로 끊김 · 전송 오류 `status: null`) 계산 단계 실패로 보이되 진행 상태를 지우지 않습니다. 서버가 요청을 받아 Run 을 만들었을 수 있어서입니다. 그 뒤 `run()` 을 다시 부를 때 넘긴 편집이 그 실행이 보낸 편집과 같으면(가정을 고치지 않았으면) 이름을 쓰지 않고, 남은 상태의 `idempotencyKey` · `planHash` · 이름으로 저장 실행부터 다시 보냅니다. 계산 상한은 다시 부른 때부터 잽니다. 넘긴 편집이 다르면 남은 상태를 버리고 새 key 로 가정 저장부터 다시 시작합니다. 이어받으면 고친 값이 보내지지 않은 채 끝남을 보이기 때문입니다. 보낸 편집은 진행 상태에 함께 남깁니다(`sentChange`). 화면의 가정은 다시 읽기가 실패했거나 돌아오기 전이면 저장 전 값이라, 그것과 견주면 같은 편집도 고친 것으로 보이기 때문입니다. 이 필드가 없는 이전 빌드의 상태는 마지막으로 읽은 가정(`assumptions.variables`)과 견줍니다. 응답 없음 표시(`unanswered`)와 `sentChange` 는 버전 1 기록에 더한 선택 필드라, 이전 빌드로 되돌리면 그 빌드는 이 표시를 몰라 같은 탭에서 화면을 열 때 그 저장 실행을 같은 key 로 한 번 이어받습니다(누르지 않아도 보냄). 같은 key 라 서버는 같은 Run 으로 모읍니다. 넘긴 편집이 비어 있으면(고친 가정 · 더한 가정 없음) 고치지 않은 것으로 봅니다. 다시 연 화면은 편집 상태가 없고, 보낸 편집은 이미 서버 가정이기 때문입니다. 새로 시작하면 남은 상태는 그 자리에서 지웁니다. 이 상태는 다시 마운트될 때 이어받지 않습니다. 사용자는 이미 실패를 봤으므로 누르지 않은 요청을 보내지 않고, 화면은 떠나기 전과 같은 계산 단계 실패(`failed`)로 열어 다시 누를 수 있게 둡니다. 다시 부른 `run()` 이 응답을 받기 전에 화면을 떠났다면, 돌아올 때는 다른 진행처럼 이어받습니다. 서버가 답한 실패(403 · 500 · 무변경 · 차단 · 실행 실패)는 지금처럼 상태를 지우고, 다음 `run()` 은 새 key 로 처음부터 시작합니다.

## BE 계약 — 어댑터가 지킬 것

- 변수의 대상(`objectType` · `property`)은 PATCH 로 바꿀 수 없습니다. 다른 칼럼이면 POST 로 새로 선언합니다.
- PATCH 는 일괄입니다. 하나라도 실패하면 아무것도 바뀌지 않습니다. `expectedVariableRevision` 이 다르면 409 입니다.
- 새 선언(POST)에는 revision 전제가 없습니다. 그래서 고친 가정 없이 새 가정만 더할 때는 먼저 GET 으로 revision 을 대조합니다(Ask 서버와 같은 방식).
- 저장 실행의 200 은 접수가 아닙니다. 판정은 HTTP 상태가 아니라 응답의 `status` 로 합니다. 200 `EXECUTED` 는 같은 key 로 이미 끝난 결과이고, 계산 실패도 여기로 옵니다.
- 저장 실행에는 반영 응답의 `planHash` 를 `expectedVariablePlanHash` 로, `run()` 마다 새로 만든 `idempotencyKey` 를 싣습니다. 이어받기(떠났다 다시 마운트 · 응답 없이 끊긴 저장 실행 뒤 `run()`)는 같은 key 를 다시 보내 같은 Run 을 받습니다.
- 완료는 Run `SUCCESS` + `savedStateId` 로만 판단합니다. Run 은 계산이 끝나도 공개가 남아 있으면 `RUNNING` 이고, 공개 충돌은 `FAILED` + `PUBLISH_CONFLICT` 입니다.

## dev 에서 확인할 것

- 권한 기능이 꺼진 환경은 `/authz/passport/status` 의 `enabled: false` 로 알아보고 버튼을 엽니다. 켜진 환경에서 `/authz/me/can` 이 401 이면 버튼이 잠깁니다.
- AOS-9760 은 백엔드 develop 에 머지됐습니다. 그 전 서버가 떠 있는 환경은 권한 부족 반영을 `VARIABLE_BINDING_UNRESOLVABLE` 로 끝내므로, 거기서는 권한 부족 반영이 `forbidden` 이 아니라 `failed` 로 보입니다.
- Ask 서버는 `errorCode` 가 `REQUESTER_PASSPORT_` 로 시작할 때 권한 실패로 봅니다. AOS-9760 의 `SIMULATION_EXECUTION_NOT_PERMITTED` 를 Ask 쪽도 권한 실패로 볼지 맞춥니다.
- 값은 대상의 `valueKind` 로 읽어 보냅니다. DECIMAL 은 JSON 숫자, BOOLEAN 은 `true` · `false`(대소문자 없이 읽음), STRING · TIMESTAMP 는 칸에 적힌 글자 그대로(TIMESTAMP 는 `2027-01-01` 같은 ISO 글)입니다. 서버는 값을 암묵 변환하지 않아 BOOLEAN 에 글자 `"false"` 를 보내면 400 `OVERLAY_VALUE_TYPE_MISMATCH` 입니다. 백엔드 develop 로컬 스택에서 네 종류 모두 PATCH 200 을 확인했습니다(AOS-9766).
- BOOLEAN 칸에 `true` · `false` 가 아닌 값을 적으면 요청을 보내지 않고 "값을 true 또는 false 로 적어 주세요." 로 끝냅니다.
- DECIMAL 을 문자열로 보내야 정밀도가 지켜지는지는 확인하지 못했습니다.
- 409 본문에서 `VARIABLE_REVISION_CONFLICT` 가 어느 필드(`meta.code` 등)로 오는지 확인하지 못했습니다. 지금은 PATCH 의 409 를 모두 `conflict` 로 봅니다.
- Run 최대 시간(140분)의 서버 근거를 찾지 못했습니다. 폴링 상한 150분이 맞는지 시뮬레이션 실행기 쪽에 확인합니다.
- `done` 의 "기준값과 달라진 칸" 요약에 쓸 값이 이 흐름의 응답에 없습니다. 지금은 요약 문장 없이 접힌 단계만 보입니다.
