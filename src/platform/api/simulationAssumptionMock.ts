import { isLocalMockMode, loadMockFile, showLocalMockNotice } from "@/platform/hooks/localMock";
import type {
  AdapterContext,
  AdapterResult,
  SaveRunResponse,
  ScenarioVariableDeclaration,
  SimulationAssumptionAdapter,
  SimulationRunState,
  VariableBinding,
  VariableCandidateCatalog,
} from "@/platform/lib/simulationAssumption";

// 가정 hook 의 요청부 (AOS-9764).
//
// 이 티켓은 서버를 부르지 않는다. 로컬 더미 모드(`VITE_AOS_PREVIEW=mock npm run dev`)와 테스트에서는 목 어댑터가 서버 응답을
// 재현하고, 그 밖(게시 번들 · 샌드박스 웹 프리뷰)에서는 미연결 어댑터가 요청 없이 실패로 답한다. 실제 API 어댑터는 FE-3(AOS-9766)이
// 미연결 어댑터 자리에 넣는다.

/** 목 어댑터가 재현할 서버 응답 갈래 */
export type SimulationAssumptionMockOutcome =
  /** 반영 → 저장 실행 202 → Run SUCCESS + 저장본 */
  | "success"
  /** 저장 실행이 같은 key 의 기존 저장본을 200 EXECUTED 로 재현 */
  | "executedReplay"
  /** 가정 저장이 409 — 그 사이 다른 사람이 가정을 바꿨다 */
  | "conflict"
  /** 쓰기 요청이 모두 403 */
  | "forbidden"
  /** 반영이 실행 권한 없음(SIMULATION_EXECUTION_NOT_PERMITTED)으로 FAILED */
  | "forbiddenBinding"
  /** 반영이 그 밖의 이유(VARIABLE_BINDING_UNRESOLVABLE)로 FAILED */
  | "bindingFailed"
  /** 저장 실행이 200 NO_CHANGES — 다시 계산할 것이 없다 */
  | "noChanges"
  /** 저장 실행이 200 BLOCKED — 계산 전 점검에서 막혔다 */
  | "blocked"
  /** 저장 실행이 200 EXECUTED 인데 재현한 계산이 실패 */
  | "executedFailed"
  /** Run 이 계산 중 FAILED */
  | "runFailed"
  /** Run 이 공개 단계에서 다른 계산과 부딪혀 FAILED */
  | "publishConflict";

// 갈래를 더하고 여기 빠뜨리면 타입 오류다 — 빠진 갈래는 더미 파일에 적어도 success 로 바뀐다
const OUTCOME_NAMES: Record<SimulationAssumptionMockOutcome, true> = {
  success: true,
  executedReplay: true,
  conflict: true,
  forbidden: true,
  forbiddenBinding: true,
  bindingFailed: true,
  noChanges: true,
  blocked: true,
  executedFailed: true,
  runFailed: true,
  publishConflict: true,
};
const OUTCOMES = Object.keys(OUTCOME_NAMES) as SimulationAssumptionMockOutcome[];

export interface SimulationAssumptionMockOptions {
  outcome?: SimulationAssumptionMockOutcome;
  /** 요청마다 답하기 전에 기다리는 시간. 세 단계가 눈에 보이게 한다 */
  delayMs?: number;
}

export interface SimulationAssumptionMockCall {
  request: keyof SimulationAssumptionAdapter;
  tenantId: string;
  scenarioId?: string;
  bindingId?: string;
  runId?: string;
  body?: unknown;
}

export interface SimulationAssumptionMock extends SimulationAssumptionAdapter {
  /** 받은 요청을 순서대로 남긴다 */
  calls: SimulationAssumptionMockCall[];
}

const DEFAULT_DELAY_MS = 1500;
const MOCK_FILE_ID = "simulation-assumptions";
const BASE_REVISION = 3;
/** 반영 · Run 은 진행 중 상태를 두 번 보인 뒤 끝난다 */
const IN_PROGRESS_POLLS = 2;
const RUN_FAILED_MESSAGE = "계산 중 오류가 나서 저장하지 못했어요.";

const CATALOG: VariableCandidateCatalog = {
  objects: [
    {
      objectType: "product",
      displayName: "제품",
      properties: [
        { name: "cost", displayName: "원가", valueKind: "DECIMAL", editable: true },
        { name: "price", displayName: "판매가", valueKind: "DECIMAL", editable: true },
        { name: "category", displayName: "카테고리", valueKind: "STRING", editable: true },
        { name: "margin", displayName: "마진", valueKind: "DECIMAL", editable: false },
      ],
    },
  ],
};

function initialVariables(): ScenarioVariableDeclaration[] {
  return [
    {
      id: "variable-cost",
      label: "원가 인상",
      objectType: "product",
      property: "cost",
      operation: "PERCENT_CHANGE",
      valueKind: "DECIMAL",
      value: 5,
      selector: [{ property: "category", operator: "EQ", values: ["A"] }],
      kind: "INPUT",
    },
    {
      id: "variable-price",
      label: "판매가 조정",
      objectType: "product",
      property: "price",
      operation: "DELTA",
      valueKind: "DECIMAL",
      value: 1000,
      selector: [{ property: "price", operator: "BETWEEN", values: [10000, 50000] }],
      kind: "INPUT",
    },
  ];
}

function ok<T>(data: T): AdapterResult<T> {
  return { ok: true, data };
}

function fail(status: number, code: string): AdapterResult<never> {
  return { ok: false, status, code, message: `Request failed with status code ${status}` };
}

function wait(delayMs: number): Promise<void> {
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

/** 결과 이름 하나로 서버 응답 순서를 재현하는 어댑터. 상태(가정 · 폴링 횟수 · Run)는 이 객체 안에만 있다 */
export function createSimulationAssumptionMock({
  outcome = "success",
  delayMs = DEFAULT_DELAY_MS,
}: SimulationAssumptionMockOptions = {}): SimulationAssumptionMock {
  const calls: SimulationAssumptionMockCall[] = [];
  let variables = initialVariables();
  let revision = BASE_REVISION;
  let variableReads = 0;
  let declared = 0;
  let bindingPolls = 0;
  const runsByKey = new Map<string, string>();
  const runPolls = new Map<string, number>();
  const writable = outcome !== "forbidden";

  async function answer<T>(
    request: keyof SimulationAssumptionAdapter,
    ctx: AdapterContext,
    detail: Omit<SimulationAssumptionMockCall, "request" | "tenantId">,
    respond: () => AdapterResult<T>,
  ): Promise<AdapterResult<T>> {
    calls.push({ request, tenantId: ctx.tenantId, ...detail });
    await wait(delayMs);
    return respond();
  }

  return {
    calls,
    getVariables: (scenarioId, ctx) =>
      answer("getVariables", ctx, { scenarioId }, () => {
        variableReads += 1;
        // 읽을 때마다 그 사이 다른 사람이 가정을 바꾼 것처럼 보인다 — 화면이 몇 번 읽었든(dev StrictMode 는 두 번) 다음 대조 읽기는 다르다
        if (outcome === "conflict") revision = BASE_REVISION + variableReads - 1;
        return ok({ variableRevision: revision, variables });
      }),
    getCandidates: (scenarioId, ctx) => answer("getCandidates", ctx, { scenarioId }, () => ok(CATALOG)),
    updateVariables: (scenarioId, body, ctx) =>
      answer("updateVariables", ctx, { scenarioId, body }, () => {
        if (!writable) return fail(403, "FORBIDDEN");
        if (outcome === "conflict" || body.expectedVariableRevision !== revision) return fail(409, "VARIABLE_REVISION_CONFLICT");
        variables = variables.map((variable) => {
          const edit = body.variables.find((item) => item.variableId === variable.id);
          return edit ? { ...variable, operation: edit.operation, value: edit.value } : variable;
        });
        revision += 1;
        return ok({ variableRevision: revision, variables });
      }),
    declareVariable: (scenarioId, body, ctx) =>
      answer("declareVariable", ctx, { scenarioId, body }, () => {
        if (!writable) return fail(403, "FORBIDDEN");
        declared += 1;
        const variable: ScenarioVariableDeclaration = {
          ...body,
          id: `variable-new-${declared}`,
          valueKind: typeof body.value === "number" ? "DECIMAL" : "STRING",
          kind: "INPUT",
        };
        variables = [...variables, variable];
        revision += 1;
        return ok(variable);
      }),
    requestBinding: (scenarioId, ctx) =>
      answer("requestBinding", ctx, { scenarioId }, () => {
        if (!writable) return fail(403, "FORBIDDEN");
        bindingPolls = 0;
        return ok({ bindingId: "binding-1", status: "PENDING" as const });
      }),
    getBinding: (scenarioId, bindingId, ctx) =>
      answer<VariableBinding>("getBinding", ctx, { scenarioId, bindingId }, () => {
        bindingPolls += 1;
        if (bindingPolls === 1) return ok({ bindingId, status: "PENDING" as const, planHash: null });
        if (bindingPolls <= IN_PROGRESS_POLLS) return ok({ bindingId, status: "RUNNING" as const, planHash: null });
        if (outcome === "forbiddenBinding") {
          return ok({
            bindingId,
            status: "FAILED" as const,
            planHash: null,
            errorCode: "SIMULATION_EXECUTION_NOT_PERMITTED",
            errorMessage: "이 시나리오를 다시 계산할 권한이 없어요.",
          });
        }
        if (outcome === "bindingFailed") {
          return ok({
            bindingId,
            status: "FAILED" as const,
            planHash: null,
            errorCode: "VARIABLE_BINDING_UNRESOLVABLE",
            errorMessage: "가정이 가리키는 값을 찾지 못해 반영하지 못했어요.",
            errorDetail: "mock: selector matched no record",
          });
        }
        return ok({ bindingId, status: "SUCCEEDED" as const, planHash: "plan-hash-1" });
      }),
    saveRun: (scenarioId, body, ctx) =>
      answer<SaveRunResponse>("saveRun", ctx, { scenarioId, body }, () => {
        if (!writable) return fail(403, "FORBIDDEN");
        switch (outcome) {
          case "noChanges":
            return ok({ status: "NO_CHANGES" as const });
          case "blocked":
            return ok({ status: "BLOCKED" as const });
          case "executedReplay":
            return ok({ status: "EXECUTED" as const, runId: "run-1", outcome: "SUCCEEDED", savedState: { savedStateId: "saved-mock-1" } });
          case "executedFailed":
            return ok({
              status: "EXECUTED" as const,
              runId: "run-1",
              outcome: "FAILED",
              failureCode: "SIMULATION_RUN_FAILED",
              failureMessage: RUN_FAILED_MESSAGE,
            });
          default: {
            // 같은 idempotencyKey 는 같은 Run 으로 수렴한다
            const runId = runsByKey.get(body.idempotencyKey) ?? `run-${runsByKey.size + 1}`;
            runsByKey.set(body.idempotencyKey, runId);
            return ok({ status: "ACCEPTED" as const, runId });
          }
        }
      }),
    getRun: (runId, ctx) =>
      answer<SimulationRunState>("getRun", ctx, { runId }, () => {
        const polls = (runPolls.get(runId) ?? 0) + 1;
        runPolls.set(runId, polls);
        if (polls === 1) return ok({ runId, status: "QUEUED" as const });
        if (polls <= IN_PROGRESS_POLLS) return ok({ runId, status: "RUNNING" as const });
        if (outcome === "runFailed") {
          return ok({ runId, status: "FAILED" as const, failureCode: "SIMULATION_RUN_FAILED", failureMessage: RUN_FAILED_MESSAGE });
        }
        if (outcome === "publishConflict") {
          return ok({
            runId,
            status: "FAILED" as const,
            failureCode: "PUBLISH_CONFLICT",
            failureMessage: "다른 계산이 먼저 저장돼 이번 계산은 저장하지 못했어요.",
          });
        }
        return ok({ runId, status: "SUCCESS" as const, savedStateId: `saved-mock-${runId.replace("run-", "")}` });
      }),
    canExecute: (ctx) => answer("canExecute", ctx, {}, () => ok({ allowed: true, scope: "ALL" as const })),
  };
}

const UNBOUND: AdapterResult<never> = {
  ok: false,
  status: null,
  code: null,
  message: "simulation assumption adapter is not connected",
};
const unbound = () => Promise.resolve(UNBOUND);

/** 게시 번들의 요청부. 서버를 부르지 않고 모든 요청을 전송 실패로 답한다 */
export const UNBOUND_SIMULATION_ASSUMPTION_ADAPTER: SimulationAssumptionAdapter = {
  getVariables: unbound,
  getCandidates: unbound,
  updateVariables: unbound,
  declareVariable: unbound,
  requestBinding: unbound,
  getBinding: unbound,
  saveRun: unbound,
  getRun: unbound,
  canExecute: unbound,
};

/** `.cos/mocks/simulation-assumptions.json` 의 `{ outcome, delayMs }`. 없거나 모양이 틀리면 success · 1.5초 */
async function loadMockOptions(): Promise<SimulationAssumptionMockOptions> {
  const file = (await loadMockFile(MOCK_FILE_ID).catch(() => null)) as { outcome?: unknown; delayMs?: unknown } | null;
  const outcome = OUTCOMES.find((item) => item === file?.outcome);
  const delayMs = typeof file?.delayMs === "number" && file.delayMs >= 0 ? file.delayMs : undefined;
  return { outcome, delayMs };
}

let localMock: SimulationAssumptionAdapter | null = null;

/** 로컬 더미 모드의 목 어댑터. 첫 요청 때 더미 파일을 읽어 결과 이름을 고르고, 화면을 다시 그려도 같은 상태를 이어 쓴다 */
function localMockAdapter(): SimulationAssumptionAdapter {
  if (localMock) return localMock;
  let mock: Promise<SimulationAssumptionAdapter> | null = null;
  const ready = () => {
    showLocalMockNotice();
    mock ??= loadMockOptions().then(createSimulationAssumptionMock);
    return mock;
  };
  localMock = {
    getVariables: async (...args) => (await ready()).getVariables(...args),
    getCandidates: async (...args) => (await ready()).getCandidates(...args),
    updateVariables: async (...args) => (await ready()).updateVariables(...args),
    declareVariable: async (...args) => (await ready()).declareVariable(...args),
    requestBinding: async (...args) => (await ready()).requestBinding(...args),
    getBinding: async (...args) => (await ready()).getBinding(...args),
    saveRun: async (...args) => (await ready()).saveRun(...args),
    getRun: async (...args) => (await ready()).getRun(...args),
    canExecute: async (...args) => (await ready()).canExecute(...args),
  };
  return localMock;
}

/** 가정 hook 이 쓰는 요청부. 로컬 더미 모드면 목, 그 밖에는 미연결이다. 게시 빌드에서는 목 분기가 번들에서 빠진다 */
export function simulationAssumptionAdapter(): SimulationAssumptionAdapter {
  return isLocalMockMode() ? localMockAdapter() : UNBOUND_SIMULATION_ASSUMPTION_ADAPTER;
}
