import {
  ASSUMPTION_TEXT,
  formatConditionLine,
  formatTargetLine,
  type AssumptionConditionOperator,
  type AssumptionDisplayMethod,
  type AssumptionMethod,
} from "@/platform/components/simulation/assumptionText";

/**
 * 앱 화면에서 가정을 고쳐 다시 계산하는 흐름의 단계 · 결과 이름. 단계 · 상태 문자열은 콘솔 Ask 패널의
 * ask_simulation 계약(apply · compute · refresh, pending · running · done · failed)과 같은 값이다.
 */
export type AssumptionApplyStepKey = "apply" | "compute" | "refresh";
export type AssumptionApplyStepStatus = "pending" | "running" | "done" | "failed";

export interface AssumptionApplyStep {
  key: AssumptionApplyStepKey;
  status: AssumptionApplyStepStatus;
  /** 없으면 시간을 그리지 않는다 */
  elapsedMs?: number;
}

export type AssumptionApplyState =
  /**
   * uncomputed 는 서버에 반영됐지만 아직 계산되지 않은 가정이 있다는 뜻이다 — 반영 뒤 계산이 저장본 없이 끝났다(바뀐 결과 없음 · 막힘 ·
   * 계산 실패 · 저장 실행을 접수하기 전에 화면을 닫음). 새 탭 · 다른 기기에서 다시 열 때 낸다 — 같은 탭에서 새로 고치면 남은 진행을 이어받는다. 편집이 없어도 다시 계산할 수 있게 버튼을 연다 (AOS-9979)
   */
  | { stage: "idle"; uncomputed?: true }
  | { stage: "running"; steps: AssumptionApplyStep[] }
  /** elapsedMs 는 세 단계 전체에 걸린 시간. changedCount 는 기준값과 달라진 칸 수이고, 있을 때만 결과 요약을 보인다 */
  | {
      stage: "done";
      steps: AssumptionApplyStep[];
      elapsedMs: number;
      changedCount?: { before: number; after: number };
    }
  /**
   * message 는 사용자에게 그대로 보여 줄 문구만 넘긴다(오류 코드 · 내부 메시지는 넘기지 않는다). 없으면 실패한 단계에 맞는 기본 문구를 보인다.
   * nothingSaved 는 가정 저장(PATCH · POST · 대조용 GET)에서 끝나 서버 가정이 그대로라는 뜻이다. 반영 접수부터의 실패는 가정이 이미 저장돼 있다
   */
  | { stage: "failed"; steps: AssumptionApplyStep[]; message: string | null; nothingSaved?: true }
  /**
   * 아래 넷은 앱 화면에만 있는 결과다. conflict · forbidden 은 단계 목록 없이 안내 문구만 보인다.
   * conflict 는 가정을 저장하기 전에 난다. forbidden 은 가정을 저장한 뒤 반영 · 저장 실행 · Run 에서도 날 수 있다
   */
  | { stage: "conflict" }
  | { stage: "forbidden" }
  /** no_changes · blocked 는 가정 반영이 끝난 뒤 저장 실행이 돌려준 결과다. steps 를 넘기면 단계 목록을 문구 위에 보인다 */
  | { stage: "no_changes"; steps?: AssumptionApplyStep[] }
  | { stage: "blocked"; steps?: AssumptionApplyStep[] };

// ─── 서버 계약 (공개 API 응답 · 요청의 모양). 필드 이름은 서버 DTO 와 같다

export type ScenarioVariableOperation = "SET" | "DELTA" | "PERCENT_CHANGE";
export type SimulationValueKind = "DECIMAL" | "STRING" | "BOOLEAN" | "TIMESTAMP";

export interface ScenarioVariableCondition {
  property: string;
  values: unknown[];
  operator: AssumptionConditionOperator;
}

/** `GET /simulation/scenarios/{id}/variables` 의 변수 한 건 */
export interface ScenarioVariableDeclaration {
  id: string;
  label: string;
  objectType: string;
  property: string;
  operation: ScenarioVariableOperation;
  valueKind: SimulationValueKind;
  value: unknown;
  selector: ScenarioVariableCondition[];
  minValue?: number | string | null;
  maxValue?: number | string | null;
  stepValue?: number | string | null;
  /** INPUT 은 입력값을 바꾸고, BOUNDARY_OVERRIDE 는 Rule 이 계산하는 값을 고정한다(조작은 SET 만) */
  kind?: "INPUT" | "BOUNDARY_OVERRIDE";
}

export interface ScenarioVariableList {
  variableRevision: number;
  variables: ScenarioVariableDeclaration[];
  /** 지금 반영된 Variable 계획의 hash. 계획이 없으면 null 이고, 구버전 서버는 보내지 않는다 (AOS-9979) */
  variablePlanHash?: string | null;
}

/** `GET /simulation/scenarios/{id}/variable-candidates` 에서 이 흐름이 쓰는 필드 */
export interface VariableCandidateCatalog {
  objects: {
    objectType: string;
    displayName: string | null;
    properties: { name: string; displayName: string | null; valueKind: SimulationValueKind | null; editable: boolean }[];
  }[];
}

// ─── 화면에 넘길 모양

/** 서버 변수 한 건을 가정 카드에 바로 넘길 모양 */
export interface SimulationAssumption {
  id: string;
  /** "제품 · 원가" — Ask 패널 카드와 같은 규칙 */
  target: string;
  /** "카테고리 같음 A" · 조건이 없으면 "전체" */
  condition: string;
  method: AssumptionDisplayMethod;
  /** 서버 값을 글자로. 편집 칸의 처음 값이다 */
  value: string;
  /** 고칠 수 있는 방법. 빈 배열이면 읽기 전용(더하기) */
  methods: readonly AssumptionMethod[];
  /** 서버 원본. 요청 본문을 만들 때만 쓴다 */
  declaration: ScenarioVariableDeclaration;
}

/** 가정 더하기에서 고를 수 있는 칸 */
export interface SimulationAssumptionCandidate {
  /** `{objectType}/{property}` */
  id: string;
  /** "제품 · 원가" */
  label: string;
  objectType: string;
  property: string;
  /** 값 칸을 요청 값으로 읽는 기준. 카탈로그가 모르면 null 이고 글자 그대로 보낸다 */
  valueKind: SimulationValueKind | null;
  methods: readonly AssumptionMethod[];
}

const DISPLAY_METHOD: Record<ScenarioVariableOperation, AssumptionDisplayMethod> = {
  PERCENT_CHANGE: "percent",
  SET: "set",
  DELTA: "delta",
};

const NUMBER_METHODS: readonly AssumptionMethod[] = ["percent", "set"];
const SET_ONLY: readonly AssumptionMethod[] = ["set"];
const READ_ONLY: readonly AssumptionMethod[] = [];

/** 표시 이름이 없으면 API 이름을 그대로 쓴다(Ask 서버와 같다) */
function displayNames(catalog: VariableCandidateCatalog | null) {
  const objects = new Map<string, string>();
  const properties = new Map<string, string>();
  for (const object of catalog?.objects ?? []) {
    if (object.displayName) objects.set(object.objectType, object.displayName);
    for (const property of object.properties) {
      if (property.displayName) properties.set(`${object.objectType}/${property.name}`, property.displayName);
    }
  }
  return {
    object: (objectType: string) => objects.get(objectType) ?? objectType,
    property: (objectType: string, name: string) => properties.get(`${objectType}/${name}`) ?? name,
  };
}

function methodsOf(variable: ScenarioVariableDeclaration): readonly AssumptionMethod[] {
  // 앱 화면은 % 조정 · 값으로 고정 두 방법만 편집한다. 더하기는 콘솔 시나리오 화면에서 고친다
  if (variable.operation === "DELTA") return READ_ONLY;
  if (variable.kind === "BOUNDARY_OVERRIDE") return SET_ONLY;
  return variable.valueKind === "DECIMAL" ? NUMBER_METHODS : SET_ONLY;
}

export function toSimulationAssumptions(
  variables: readonly ScenarioVariableDeclaration[],
  catalog: VariableCandidateCatalog | null,
): SimulationAssumption[] {
  const names = displayNames(catalog);
  return variables.map((variable) => ({
    id: variable.id,
    target: formatTargetLine(names.object(variable.objectType), names.property(variable.objectType, variable.property)),
    condition: formatConditionLine(
      variable.selector.map((condition) => ({ ...condition, property: names.property(variable.objectType, condition.property) })),
    ),
    method: DISPLAY_METHOD[variable.operation],
    value: String(variable.value),
    methods: methodsOf(variable),
    declaration: variable,
  }));
}

export function toSimulationAssumptionCandidates(catalog: VariableCandidateCatalog | null): SimulationAssumptionCandidate[] {
  const names = displayNames(catalog);
  return (catalog?.objects ?? []).flatMap((object) =>
    object.properties
      .filter((property) => property.editable)
      .map((property) => ({
        id: `${object.objectType}/${property.name}`,
        label: formatTargetLine(names.object(object.objectType), names.property(object.objectType, property.name)),
        objectType: object.objectType,
        property: property.name,
        valueKind: property.valueKind,
        methods: property.valueKind === "DECIMAL" ? NUMBER_METHODS : SET_ONLY,
      })),
  );
}

// ─── 편집 값 → 요청 본문

/** 화면에서 확정한 편집. value 는 칸에 적힌 글자 그대로다 */
export interface AssumptionChange {
  updated: { variableId: string; method: AssumptionMethod; value: string }[];
  created: { candidateId: string; method: AssumptionMethod; value: string }[];
}

/** `POST /simulation/scenarios/{id}/variables` 본문 */
export interface VariableDeclarationBody {
  label: string;
  objectType: string;
  property: string;
  operation: ScenarioVariableOperation;
  value: unknown;
  selector: ScenarioVariableCondition[];
}

/** `PATCH /simulation/scenarios/{id}/variables` 본문. 하나라도 실패하면 아무것도 바뀌지 않는다 */
export interface VariableBatchBody {
  expectedVariableRevision: number;
  variables: (VariableDeclarationBody & {
    variableId: string;
    minValue?: number | string | null;
    maxValue?: number | string | null;
    stepValue?: number | string | null;
    kind?: "INPUT" | "BOUNDARY_OVERRIDE";
  })[];
}

export type AssumptionRequests =
  | { ok: true; update: VariableBatchBody | null; declarations: VariableDeclarationBody[] }
  /** message 는 사용자에게 보일 문구(값 오류)다. 화면이 넘길 수 없는 편집(모르는 가정 · 고칠 수 없는 방법)이면 null */
  | { ok: false; message: string | null };

const OPERATION: Record<AssumptionMethod, ScenarioVariableOperation> = { percent: "PERCENT_CHANGE", set: "SET" };
const NUMBER_TEXT = /^[+-]?\d+(\.\d+)?$/;
const NOT_NUMBER = Symbol("not-number");
const NOT_BOOLEAN = Symbol("not-boolean");
const BOOLEAN_TEXT: Record<string, boolean> = { true: true, false: false };

/**
 * 값 칸의 글자를 대상의 값 종류로 읽는다. 서버는 값을 암묵 변환하지 않아 BOOLEAN 대상에 글자 "false" 를 보내면 400 이다 (AOS-9766).
 * 숫자는 숫자로(% 조정 칸의 끝 % 는 뗀다), 참 · 거짓은 대소문자 없이 true · false 로, 그 밖(글자 · 날짜시각 ISO 글)은 글자 그대로 보낸다
 */
function requestValue(text: string, method: AssumptionMethod, valueKind: SimulationValueKind | null): unknown {
  const trimmed = text.trim();
  if (valueKind === "DECIMAL") {
    const numberText = method === "percent" ? trimmed.replace(/%$/, "") : trimmed;
    return NUMBER_TEXT.test(numberText) ? Number(numberText) : NOT_NUMBER;
  }
  if (valueKind === "BOOLEAN") return BOOLEAN_TEXT[trimmed.toLowerCase()] ?? NOT_BOOLEAN;
  return trimmed;
}

/** 서버 값과 다른 방법 · 값이 하나라도 있는가. 값은 요청 본문과 같은 규칙(대상의 값 종류)으로 읽어 서버 값과 견준다 */
export function hasAssumptionChanges(change: AssumptionChange, assumptions: readonly SimulationAssumption[]): boolean {
  if (change.created.length > 0) return true;
  return change.updated.some((edit) => {
    const declaration = assumptions.find((assumption) => assumption.id === edit.variableId)?.declaration;
    if (!declaration) return true;
    return OPERATION[edit.method] !== declaration.operation || !sameValue(requestValue(edit.value, edit.method, declaration.valueKind), declaration.value);
  });
}

/**
 * 반영됐지만 계산되지 않은 가정이 있는가 — 시나리오에 지금 반영된 계획과, 그 시나리오의 현재 저장본이 계산에 쓴 계획이 다르다.
 * 기준은 최신이 아니라 현재 저장본이다: 옛 저장본을 복원하면 계획도 그 저장본의 것으로 돌아간다.
 * 둘 중 하나라도 모르면(구버전 서버 · 계획 없음 · 계획 이전 저장본 · 현재 저장본이 목록 밖) 판정하지 않는다 (AOS-9979)
 */
export function hasUncomputedAssumptions(
  scenario: { scenarioId: string | null | undefined; variablePlanHash: string | null | undefined },
  savedStates: readonly { scenarioId: string; isCurrent?: boolean; variablePlanHash?: string | null }[],
): boolean {
  if (!scenario.scenarioId || !scenario.variablePlanHash) return false;
  const base = savedStates.find((item) => item.scenarioId === scenario.scenarioId && item.isCurrent);
  return base?.variablePlanHash != null && base.variablePlanHash !== scenario.variablePlanHash;
}

/** 편집을 견줄 수 있는 글자로 만든다. 값은 앞뒤 공백과 비율의 "%" 를 떼어, 같은 뜻의 입력이 같은 글자가 된다 */
export function changeFingerprint(change: AssumptionChange): string {
  const value = (text: string, method: AssumptionMethod) => (method === "percent" ? text.trim().replace(/%$/, "") : text.trim());
  return JSON.stringify({
    updated: change.updated.map((edit) => [edit.variableId, edit.method, value(edit.value, edit.method)]),
    created: change.created.map((edit) => [edit.candidateId, edit.method, value(edit.value, edit.method)]),
  });
}

// 서버는 같은 값을 다른 모양으로 돌려줄 수 있다(참/거짓을 "true" 로, 숫자를 "10.50" 으로) — 요청 값의 모양에 맞춰 견준다
function sameValue(requested: unknown, server: unknown): boolean {
  if (typeof requested === "number") return Number(server) === requested;
  if (typeof requested === "boolean") return String(server).toLowerCase() === String(requested);
  return typeof requested === "string" && String(server) === requested;
}

const UNSUPPORTED: AssumptionRequests = { ok: false, message: null };
const VALUE_NOT_NUMBER: AssumptionRequests = { ok: false, message: ASSUMPTION_TEXT.valueNotNumber };
const VALUE_NOT_BOOLEAN: AssumptionRequests = { ok: false, message: ASSUMPTION_TEXT.valueNotBoolean };

/** 값을 읽지 못했으면 화면에 보일 값 오류를, 읽었으면 null */
function valueError(value: unknown): AssumptionRequests | null {
  if (value === NOT_NUMBER) return VALUE_NOT_NUMBER;
  if (value === NOT_BOOLEAN) return VALUE_NOT_BOOLEAN;
  return null;
}


/**
 * 고친 가정은 방법 · 값만 바꾸고 이름 · 대상 · 조건 · 범위 힌트 · 유형은 서버 값 그대로 보낸다.
 * 더한 가정은 이름을 대상 글로, 조건을 없음(그 오브젝트 전체)으로 둔다 — 가정 더하기 칸에 조건 입력이 없다 (AOS-9764)
 */
export function toAssumptionRequests(
  change: AssumptionChange,
  context: {
    assumptions: readonly SimulationAssumption[];
    candidates: readonly SimulationAssumptionCandidate[];
    expectedVariableRevision: number;
  },
): AssumptionRequests {
  const updates: VariableBatchBody["variables"] = [];
  for (const edit of change.updated) {
    const assumption = context.assumptions.find((item) => item.id === edit.variableId);
    if (!assumption || !assumption.methods.includes(edit.method)) return UNSUPPORTED;
    const { declaration } = assumption;
    const value = requestValue(edit.value, edit.method, declaration.valueKind);
    const invalid = valueError(value);
    if (invalid) return invalid;
    updates.push({
      variableId: declaration.id,
      label: declaration.label,
      objectType: declaration.objectType,
      property: declaration.property,
      operation: OPERATION[edit.method],
      value,
      selector: declaration.selector,
      minValue: declaration.minValue,
      maxValue: declaration.maxValue,
      stepValue: declaration.stepValue,
      kind: declaration.kind,
    });
  }

  const declarations: VariableDeclarationBody[] = [];
  for (const added of change.created) {
    const candidate = context.candidates.find((item) => item.id === added.candidateId);
    if (!candidate || !candidate.methods.includes(added.method)) return UNSUPPORTED;
    const value = requestValue(added.value, added.method, candidate.valueKind);
    const invalid = valueError(value);
    if (invalid) return invalid;
    declarations.push({
      label: candidate.label,
      objectType: candidate.objectType,
      property: candidate.property,
      operation: OPERATION[added.method],
      value,
      selector: [],
    });
  }

  return {
    ok: true,
    update: updates.length > 0 ? { expectedVariableRevision: context.expectedVariableRevision, variables: updates } : null,
    declarations,
  };
}

// ─── 요청부(어댑터) 계약. 어댑터는 HTTP 수준 결과만 돌려주고, 결과 이름은 아래 대응 함수가 붙인다

export type AdapterResult<T> =
  | { ok: true; data: T }
  /** status 는 HTTP 상태(전송 오류면 null), code 는 서버 오류 코드(meta.code), message 는 전송 오류 글 — 화면에 보이지 않는다 */
  | { ok: false; status: number | null; code: string | null; message: string | null };

export type AdapterFailure = Extract<AdapterResult<unknown>, { ok: false }>;

export interface AdapterContext {
  tenantId: string;
  signal: AbortSignal;
}

export type VariableBindingStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED";

/** `POST /simulation/scenarios/{id}/variables/bindings` 응답 */
export interface VariableBindingAccepted {
  bindingId: string;
  status: VariableBindingStatus;
}

/** `GET /simulation/scenarios/{id}/variables/bindings/{bindingId}` 에서 이 흐름이 쓰는 필드. errorDetail 은 화면에 보이지 않는다 */
export interface VariableBinding {
  bindingId: string;
  status: VariableBindingStatus;
  planHash: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  errorDetail?: string | null;
}

/** `POST /simulation/scenarios/{id}/saved-states` 본문 */
export interface SaveRunBody {
  expectedVariablePlanHash: string | null;
  idempotencyKey: string;
  name: string | null;
}

/** 저장 실행 응답. 실행 여부는 HTTP 상태가 아니라 status 로 판정한다 */
export interface SaveRunResponse {
  status: "BLOCKED" | "NO_CHANGES" | "EXECUTED" | "ACCEPTED";
  runId?: string | null;
  outcome?: string | null;
  savedState?: { savedStateId: string } | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  failureDetail?: string | null;
}

/** `GET /simulation/runs/{runId}` 에서 이 흐름이 쓰는 필드 */
export interface SimulationRunState {
  runId: string;
  status: "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED";
  savedStateId?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  failureDetail?: string | null;
}

/**
 * `GET /authz/me/can` 응답. 권한 기능이 꺼진 환경에서는 서버가 쓰기를 막지 않으므로, 서버에 묻지 않고 요청부가
 * `{ allowed: true, scope: "ALL" }` 로 답한다 — 이때의 값은 "허용됨" 이 아니라 "판정하지 않음" 이다 (AOS-9766)
 */
export interface ExecutePermission {
  allowed: boolean;
  scope: "ALL" | "CONDITIONAL" | null;
}

/**
 * 가정 hook 이 부르는 요청. 실제 API 어댑터와 로컬 더미 모드의 목 어댑터가 이 모양을 따른다.
 * 함수는 reject 하지 않는다 — 전송 오류도 `{ ok: false, status: null }` 로 돌려준다. 다시 계산 흐름은 reject 를 반영 단계의 실패로 보고, 조회 hook 은 받은 값을 남긴 error 로 본다.
 * ctx.signal 이 끊기면 요청을 멈춘다. 반영 · Run 조회와 저장 실행은 hook 이 남은 상한에서 signal 을 끊고 그 단계의 실패로 본다
 */
export interface SimulationAssumptionAdapter {
  getVariables(scenarioId: string, ctx: AdapterContext): Promise<AdapterResult<ScenarioVariableList>>;
  getCandidates(scenarioId: string, ctx: AdapterContext): Promise<AdapterResult<VariableCandidateCatalog>>;
  updateVariables(scenarioId: string, body: VariableBatchBody, ctx: AdapterContext): Promise<AdapterResult<ScenarioVariableList>>;
  declareVariable(scenarioId: string, body: VariableDeclarationBody, ctx: AdapterContext): Promise<AdapterResult<ScenarioVariableDeclaration>>;
  requestBinding(scenarioId: string, ctx: AdapterContext): Promise<AdapterResult<VariableBindingAccepted>>;
  getBinding(scenarioId: string, bindingId: string, ctx: AdapterContext): Promise<AdapterResult<VariableBinding>>;
  saveRun(scenarioId: string, body: SaveRunBody, ctx: AdapterContext): Promise<AdapterResult<SaveRunResponse>>;
  getRun(runId: string, ctx: AdapterContext): Promise<AdapterResult<SimulationRunState>>;
  canExecute(ctx: AdapterContext): Promise<AdapterResult<ExecutePermission>>;
}

// ─── 응답 → 결과 대응

/** 끝난 결과. 적용 상태(AssumptionApplyState)의 stage 와 짝이다 */
export type ApplyOutcome =
  | { kind: "done" }
  | { kind: "conflict" }
  | { kind: "forbidden" }
  | { kind: "no_changes" }
  | { kind: "blocked" }
  /** message 는 서버의 사용자 안내(errorMessage · failureMessage)만. 코드 · 진단 원문 · 전송 오류 글은 넣지 않는다 */
  | { kind: "failed"; step: AssumptionApplyStepKey; message: string | null; nothingSaved?: true };

/** 응답 하나를 읽은 결과. 앞 넷은 다음 단계로 가는 갈래다 */
export type ApplyVerdict =
  | { kind: "pending" }
  | { kind: "planned"; planHash: string | null }
  | { kind: "accepted"; runId: string }
  | { kind: "computed"; savedStateId: string }
  | Exclude<ApplyOutcome, { kind: "done" }>;

/** 반영이 실행 권한 없이 끝났다(AOS-9760). 그 밖의 반영 실패 코드는 서버 안내 문구와 함께 실패로 보인다 */
const BINDING_NOT_PERMITTED = "SIMULATION_EXECUTION_NOT_PERMITTED";

function userMessage(text: string | null | undefined): string | null {
  const trimmed = text?.trim();
  return trimmed ? trimmed : null;
}

function failedAt(step: AssumptionApplyStepKey, message: string | null = null): ApplyVerdict {
  return { kind: "failed", step, message };
}

/** 가정 저장(PATCH · POST · 대조용 GET) · 반영 접수의 실패. 409 는 revision 전제가 있는 PATCH 에서만 충돌이다 */
export function verdictOfWrite(failure: AdapterFailure, { conflictOn409 }: { conflictOn409: boolean }): ApplyVerdict {
  if (failure.status === 403) return { kind: "forbidden" };
  if (failure.status === 409 && conflictOn409) return { kind: "conflict" };
  return failedAt("apply");
}

export function verdictOfBinding(binding: VariableBinding): ApplyVerdict {
  switch (binding.status) {
    case "PENDING":
    case "RUNNING":
      return { kind: "pending" };
    case "SUCCEEDED":
      return { kind: "planned", planHash: binding.planHash };
    case "FAILED":
      if (binding.errorCode === BINDING_NOT_PERMITTED) return { kind: "forbidden" };
      return failedAt("apply", userMessage(binding.errorMessage));
  }
}

export function verdictOfSaveRun(result: AdapterResult<SaveRunResponse>): ApplyVerdict {
  if (!result.ok) return result.status === 403 ? { kind: "forbidden" } : failedAt("compute");
  const response = result.data;
  // 저장 실행의 200 은 접수가 아니다 — 이미 답이 있는 요청(차단 · 무변경 · 같은 key 재현)이다. 접수는 status ACCEPTED(202)뿐이다 (AOS-9764)
  switch (response.status) {
    case "NO_CHANGES":
      return { kind: "no_changes" };
    case "BLOCKED":
      return { kind: "blocked" };
    case "ACCEPTED":
      return response.runId ? { kind: "accepted", runId: response.runId } : failedAt("compute");
    case "EXECUTED": {
      // 재현한 실행이 계산에 실패했으면 저장본이 없다
      const savedStateId = response.outcome === "FAILED" ? null : response.savedState?.savedStateId;
      if (savedStateId) return { kind: "computed", savedStateId };
      return failedAt("compute", userMessage(response.failureMessage));
    }
  }
}

export function verdictOfRun(run: SimulationRunState): ApplyVerdict {
  switch (run.status) {
    case "QUEUED":
    case "RUNNING":
      return { kind: "pending" };
    case "SUCCESS":
      // 완료는 SUCCESS + savedStateId 로만 판단한다. 공개가 남아 있으면 서버는 아직 RUNNING 이다
      return run.savedStateId ? { kind: "computed", savedStateId: run.savedStateId } : failedAt("compute");
    case "FAILED":
      return failedAt("compute", userMessage(run.failureMessage));
  }
}

// ─── 결과 → 적용 상태

const STEP_KEYS: readonly AssumptionApplyStepKey[] = ["apply", "compute", "refresh"];

/** 단계별 걸린 시간. 끝난 단계만 있다 */
export interface ApplyTiming {
  applyMs?: number;
  computeMs?: number;
  refreshMs?: number;
}

const ELAPSED_OF: Record<AssumptionApplyStepKey, keyof ApplyTiming> = { apply: "applyMs", compute: "computeMs", refresh: "refreshMs" };

/** current 앞 단계는 끝남(걸린 시간과 함께), current 는 그 상태, 뒤는 대기다. current 가 없으면 timing 에 있는 단계까지 끝남이다 */
export function applySteps(timing: ApplyTiming, current?: { key: AssumptionApplyStepKey; status: "running" | "failed" }): AssumptionApplyStep[] {
  const currentIndex = current ? STEP_KEYS.indexOf(current.key) : STEP_KEYS.length;
  return STEP_KEYS.map((key, index) => {
    if (index < currentIndex) {
      const elapsedMs = timing[ELAPSED_OF[key]];
      if (elapsedMs !== undefined) return { key, status: "done", elapsedMs };
      return { key, status: "pending" };
    }
    if (current && index === currentIndex) return { key, status: current.status };
    return { key, status: "pending" };
  });
}

export function applyStateOf(outcome: ApplyOutcome, timing: ApplyTiming): AssumptionApplyState {
  switch (outcome.kind) {
    case "conflict":
    case "forbidden":
      return { stage: outcome.kind };
    case "no_changes":
    case "blocked":
      return { stage: outcome.kind, steps: applySteps({ applyMs: timing.applyMs }) };
    case "failed":
      return {
        stage: "failed",
        steps: applySteps(timing, { key: outcome.step, status: "failed" }),
        message: outcome.message,
        ...(outcome.nothingSaved ? { nothingSaved: true as const } : {}),
      };
    case "done": {
      const steps = applySteps(timing);
      const elapsedMs = steps.reduce((sum, step) => sum + (step.elapsedMs ?? 0), 0);
      return { stage: "done", steps, elapsedMs };
    }
  }
}
