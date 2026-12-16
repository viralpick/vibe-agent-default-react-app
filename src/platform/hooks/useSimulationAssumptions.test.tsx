import { act, renderHook, waitFor } from "@testing-library/react";
import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSimulationAssumptionApi } from "@/platform/api/simulationAssumptionApi";
import { createSimulationAssumptionMock, type SimulationAssumptionMock } from "@/platform/api/simulationAssumptionMock";
import type { AssumptionChange, AdapterResult, SimulationAssumptionAdapter } from "@/platform/lib/simulationAssumption";
import { useApplyAssumptions, useSimulationAssumptions, useSimulationCanExecute } from "./useSimulationAssumptions";
import type { SimulationResultStatus, SimulationSavedStateSummary } from "./useSimulationResult";

let adapter: SimulationAssumptionAdapter;
// hook 이 어댑터에 넘긴 클라이언트. useApiClient() 를 거쳐야 iframe 토큰 공급자가 설치된다
const adapterClients: unknown[] = [];
vi.mock("@/platform/api/simulationAssumptionApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/api/simulationAssumptionApi")>()),
  simulationAssumptionAdapter: (client: unknown) => {
    adapterClients.push(client);
    return adapter;
  },
}));
const HOOK_CLIENT = { name: "useApiClient 가 돌려준 클라이언트" };
vi.mock("@/platform/api/api.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/api/api.client")>()),
  useApiClient: () => HOOK_CLIENT,
}));

const RULE_SET = { id: "rule-set-1" };

function failure(status: number | null): AdapterResult<never> {
  return { ok: false, status, code: null, message: "Request failed" };
}

/** 모든 요청이 전송 실패(상태 없음)로 끝나는 요청부 — 서버에 닿지 못한 화면 */
const unreachable = () => Promise.resolve(failure(null));
const UNREACHABLE_ADAPTER: SimulationAssumptionAdapter = {
  getVariables: unreachable,
  getCandidates: unreachable,
  updateVariables: unreachable,
  declareVariable: unreachable,
  requestBinding: unreachable,
  getBinding: unreachable,
  saveRun: unreachable,
  getRun: unreachable,
  canExecute: unreachable,
};

let mock: SimulationAssumptionMock;

beforeEach(() => {
  mock = createSimulationAssumptionMock({ outcome: "success", delayMs: 0 });
  adapter = mock;
  adapterClients.length = 0;
  sessionStorage.clear();
});

describe("가정 hook 셋 — 요청부", () => {
  it("useApiClient() 가 돌려준 클라이언트로 요청부를 고른다", async () => {
    renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));
    renderHook(() => useSimulationCanExecute({ tenantId: "7" }));
    const picker = { savedStates: [], status: "success" as const, refetch: vi.fn() };
    const assumptions = { variables: [], candidates: [], refetch: vi.fn() };
    renderHook(() => useApplyAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1", picker, assumptions }));

    await waitFor(() => expect(adapterClients.length).toBeGreaterThanOrEqual(3));
    expect(new Set(adapterClients)).toEqual(new Set([HOOK_CLIENT]));
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useSimulationAssumptions — 시나리오의 가정과 더할 수 있는 칸", () => {
  it("가정 · 후보를 함께 읽어 카드 글 · revision · 편집할 수 있는 후보를 돌려준다", async () => {
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));

    expect(hook.result.current.status).toBe("running");
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    expect(hook.result.current.revision).toBe(3);
    expect(hook.result.current.variables.map(({ target, condition, method, value, methods }) => ({ target, condition, method, value, methods }))).toEqual([
      { target: "제품 · 원가", condition: "카테고리 같음 A", method: "percent", value: "5", methods: ["percent", "set"] },
      { target: "제품 · 판매가", condition: "판매가 10,000~50,000 사이", method: "delta", value: "1000", methods: [] },
    ]);
    expect(hook.result.current.candidates.map((candidate) => candidate.label)).toEqual(["제품 · 원가", "제품 · 판매가", "제품 · 카테고리"]);
    expect(hook.result.current).toMatchObject({ isForbidden: false, error: null });
    expect(mock.calls).toEqual([
      { request: "getVariables", tenantId: "7", scenarioId: "s1" },
      { request: "getCandidates", tenantId: "7", scenarioId: "s1" },
    ]);
  });

  it("서버가 내려준 지금 반영된 계획의 hash 를 돌려주고, 없으면 null 이다 (AOS-9979)", async () => {
    adapter = { ...mock, getVariables: async () => ({ ok: true, data: { variableRevision: 3, variables: [], variablePlanHash: "h1" } }) };
    const withHash = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));
    await waitFor(() => expect(withHash.result.current.status).toBe("success"));
    expect(withHash.result.current.variablePlanHash).toBe("h1");

    // 구버전 서버는 필드를 보내지 않는다
    adapter = mock;
    const withoutHash = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s2" }));
    await waitFor(() => expect(withoutHash.result.current.status).toBe("success"));
    expect(withoutHash.result.current.variablePlanHash).toBeNull();
  });

  it.each([null, undefined, ""])("시나리오를 아직 고르지 않았으면(%j) 조회하지 않고 idle 이다", (scenarioId) => {
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId }));

    expect(hook.result.current).toMatchObject({ status: "idle", variables: [], candidates: [], revision: null });
    expect(mock.calls).toEqual([]);
  });

  it("시나리오가 바뀌면 이전 조회를 끊고 새 시나리오의 결과만 낸다", async () => {
    const signals: AbortSignal[] = [];
    const slow = new Promise<never>(() => {});
    adapter = {
      ...mock,
      getVariables: (scenarioId, ctx) => {
        signals.push(ctx.signal);
        return scenarioId === "a" ? slow : mock.getVariables(scenarioId, ctx);
      },
    };
    const hook = renderHook(({ scenarioId }) => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId }), {
      initialProps: { scenarioId: "a" },
    });

    hook.rerender({ scenarioId: "b" });
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    expect(signals[0].aborted).toBe(true);
    expect(hook.result.current.revision).toBe(3);
  });

  it("403 은 오류가 아니라 forbidden 이다", async () => {
    adapter = { ...mock, getVariables: () => Promise.resolve(failure(403)) };
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));

    await waitFor(() => expect(hook.result.current.status).toBe("forbidden"));
    expect(hook.result.current).toMatchObject({ isForbidden: true, error: null, variables: [] });
  });

  it.each([500, null])("그 밖의 실패(%j)는 error 다", async (status) => {
    adapter = { ...mock, getCandidates: () => Promise.resolve(failure(status)) };
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.isForbidden).toBe(false);
    expect(hook.result.current.error).toBeInstanceOf(Error);
  });

  it("refetch 는 같은 조건으로 다시 읽고, 다시 읽는 동안 받은 가정을 그대로 둔다", async () => {
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    act(() => hook.result.current.refetch());

    expect(hook.result.current.status).toBe("success");
    expect(hook.result.current.variables).toHaveLength(2);
    await waitFor(() => expect(mock.calls.filter((call) => call.request === "getVariables")).toHaveLength(2));
    expect(mock.calls.at(-2)).toEqual({ request: "getVariables", tenantId: "7", scenarioId: "s1" });
  });

  it("받은 뒤 다시 읽기가 reject 되면 받은 가정을 남기고 error 다", async () => {
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    adapter = { ...mock, getVariables: () => Promise.reject(new Error("adapter broke its contract")) };
    act(() => hook.result.current.refetch());
    await waitFor(() => expect(hook.result.current.status).toBe("error"));

    expect(hook.result.current.variables).toHaveLength(2);
    expect(hook.result.current.revision).toBe(3);
    expect(hook.result.current.error?.message).toBe("adapter broke its contract");
  });

  it("받은 뒤 다시 읽기가 403 이면 받은 가정을 비우고 forbidden 이다", async () => {
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    adapter = { ...mock, getVariables: () => Promise.resolve(failure(403)) };
    act(() => hook.result.current.refetch());
    await waitFor(() => expect(hook.result.current.status).toBe("forbidden"));

    expect(hook.result.current).toMatchObject({ variables: [], revision: null, isForbidden: true });
  });

  it("처음 읽기가 reject 되면 값 없이 error 다", async () => {
    adapter = { ...mock, getVariables: () => Promise.reject(new Error("adapter broke its contract")) };
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current).toMatchObject({ variables: [], revision: null });
  });

  it("서버에 닿지 못하면 error 다", async () => {
    adapter = UNREACHABLE_ADAPTER;
    const hook = renderHook(() => useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" }));

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
  });
});

describe("useSimulationCanExecute — 다시 계산 버튼을 열지", () => {
  it.each([
    [{ allowed: true, scope: "ALL" as const }, true],
    [{ allowed: true, scope: "CONDITIONAL" as const }, false],
    [{ allowed: false, scope: null }, false],
  ])("%j 이면 canExecute 가 %s 다", async (permission, expected) => {
    adapter = { ...mock, canExecute: () => Promise.resolve({ ok: true as const, data: permission }) };
    const hook = renderHook(() => useSimulationCanExecute({ tenantId: "7" }));

    expect(hook.result.current).toMatchObject({ canExecute: false, status: "running" });
    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    expect(hook.result.current.canExecute).toBe(expected);
  });

  it.each([401, 500, null])("확인하지 못하면(%j) 잠근다", async (status) => {
    adapter = { ...mock, canExecute: () => Promise.resolve(failure(status)) };
    const hook = renderHook(() => useSimulationCanExecute({ tenantId: "7" }));

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.canExecute).toBe(false);
  });

  it("서버에 닿지 못하면 잠근다", async () => {
    adapter = UNREACHABLE_ADAPTER;
    const hook = renderHook(() => useSimulationCanExecute({ tenantId: "7" }));

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.canExecute).toBe(false);
  });

  it("받은 뒤 확인이 reject 되면 받은 권한이 남아도 잠근다", async () => {
    const hook = renderHook(() => useSimulationCanExecute({ tenantId: "7" }));
    await waitFor(() => expect(hook.result.current.canExecute).toBe(true));

    adapter = { ...mock, canExecute: () => Promise.reject(new Error("adapter broke its contract")) };
    act(() => hook.result.current.refetch());
    await waitFor(() => expect(hook.result.current.status).toBe("error"));

    expect(hook.result.current.canExecute).toBe(false);
  });

  it("refetch 는 권한을 다시 확인한다", async () => {
    const hook = renderHook(() => useSimulationCanExecute({ tenantId: "7" }));
    await waitFor(() => expect(hook.result.current.canExecute).toBe(true));

    act(() => hook.result.current.refetch());

    await waitFor(() => expect(mock.calls.filter((call) => call.request === "canExecute")).toHaveLength(2));
  });
});

// ─── 다시 계산 흐름

const EDIT_COST: AssumptionChange = { updated: [{ variableId: "variable-cost", method: "percent", value: "10" }], created: [] };
const ADD_TWO: AssumptionChange = {
  updated: [],
  created: [
    { candidateId: "product/cost", method: "set", value: "1200" },
    { candidateId: "product/category", method: "set", value: "B" },
  ],
};
const CHECKPOINT_KEY = "aos:simulation-apply:7:s1";

function summary(id: string): SimulationSavedStateSummary {
  return { id, name: null, sequenceNo: 1, scenarioId: "s1", scenarioName: "시나리오", savedAt: "2026-12-14T00:00:00Z", ruleSetVersion: 1, isCurrent: false, variablePlanHash: null };
}

/**
 * 앱 화면처럼 가정 hook · 저장본 목록 · 다시 계산 hook 을 함께 쓴다. 저장본 목록은 refetch 때 picker.listed 로 바뀐다.
 * pollList 는 화면이 30초마다 목록을 따로 다시 읽는 것을 흉내 낸다 — 다시 계산 흐름의 refetch 로 세지 않는다.
 * selectable 이면 picker 에 select 를 싣는다 — 처음에는 옛 저장본을 고른 드롭다운이고, 부른 값은 picker.selects 에 쌓인다
 */
function renderFlow(initialScenarioId: string | null = "s1", { selectable = false }: { selectable?: boolean } = {}) {
  const picker = {
    listed: ["saved-mock-1"],
    status: "success" as SimulationResultStatus,
    refetches: 0,
    chosen: "saved-old" as string | null,
    selects: [] as (string | null)[],
  };
  const select = (savedStateId: string | null) => {
    picker.selects.push(savedStateId);
    picker.chosen = savedStateId;
  };
  const stages: string[] = [];
  let listNow: () => void = () => {};
  const hook = renderHook(
    ({ scenarioId }) => {
      const assumptions = useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId });
      const [savedStates, setSavedStates] = useState<SimulationSavedStateSummary[]>([]);
      listNow = () => setSavedStates(picker.listed.map(summary));
      const apply = useApplyAssumptions(RULE_SET, {
        tenantId: "7",
        scenarioId,
        assumptions,
        picker: {
          savedStates,
          status: picker.status,
          refetch: () => {
            picker.refetches += 1;
            setSavedStates(picker.listed.map(summary));
          },
          select: selectable ? select : undefined,
        },
      });
      const { state } = apply;
      const label = state.stage === "running" ? `running:${state.steps.find((step) => step.status === "running")?.key}` : state.stage;
      if (stages.at(-1) !== label) stages.push(label);
      return { assumptions, apply };
    },
    { initialProps: { scenarioId: initialScenarioId } },
  );
  return { hook, picker, stages, pollList: () => listNow() };
}

/** 시간을 step 씩 넘기고 그때마다 렌더를 반영한다 — 한 act 로 넘기면 그 안의 렌더가 끝에 한 번만 일어나 목록 변화를 볼 수 없다 */
async function advance(ms: number, step = 100) {
  for (let passed = 0; passed < ms || passed === 0; passed += step) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(step, Math.max(ms - passed, 0)));
    });
    if (ms === 0) break;
  }
}

/** 그 요청이 나갈 때까지 시간을 조금씩 넘긴다 */
async function advanceUntil(request: keyof SimulationAssumptionAdapter) {
  for (let i = 0; i < 1000 && !requests().includes(request); i += 1) await advance(100);
  expect(requests()).toContain(request);
}

function requests(from = 0) {
  return mock.calls.slice(from).map((call) => call.request);
}

function bodiesOf(request: string) {
  return mock.calls.filter((call) => call.request === request).map((call) => call.body);
}

describe("useApplyAssumptions — 가정을 고쳐 다시 계산한다", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  async function started(flow = renderFlow()) {
    await advance(0);
    expect(flow.hook.result.current.assumptions.status).toBe("success");
    return flow;
  }

  function run(flow: ReturnType<typeof renderFlow>, change: AssumptionChange, name: string | null = "가격 +10%") {
    act(() => flow.hook.result.current.apply.run(change, { name, expectedVariableRevision: 3 }));
  }

  it("고친 가정을 저장 → 반영 → 저장 실행 → Run → 새로 고침 순서로 끝내고 새 저장본 id 를 낸다", async () => {
    const flow = await started();
    const before = mock.calls.length;

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(requests(before)).toEqual([
      "updateVariables",
      "requestBinding",
      "getBinding",
      "getBinding",
      "getBinding",
      "saveRun",
      "getRun",
      "getRun",
      "getRun",
      "getVariables",
      "getCandidates",
    ]);
    expect(bodiesOf("updateVariables")[0]).toMatchObject({ expectedVariableRevision: 3, variables: [{ variableId: "variable-cost", operation: "PERCENT_CHANGE", value: 10 }] });
    expect(bodiesOf("saveRun")).toEqual([{ expectedVariablePlanHash: "plan-hash-1", idempotencyKey: expect.any(String), name: "가격 +10%" }]);
    expect(flow.picker.refetches).toBeGreaterThanOrEqual(1);
    expect(flow.stages).toEqual(["idle", "running:apply", "running:compute", "running:refresh", "done"]);
    const { state, savedStateId, error } = flow.hook.result.current.apply;
    expect(state).toMatchObject({
      stage: "done",
      steps: [
        { key: "apply", status: "done", elapsedMs: expect.any(Number) },
        { key: "compute", status: "done", elapsedMs: expect.any(Number) },
        { key: "refresh", status: "done", elapsedMs: expect.any(Number) },
      ],
      elapsedMs: expect.any(Number),
    });
    expect(savedStateId).toBe("saved-mock-1");
    expect(error).toBeNull();
    expect(sessionStorage.getItem(CHECKPOINT_KEY)).toBeNull();
  });

  it("새 가정만이면 PATCH 없이 revision 을 대조하고 하나씩 선언한다", async () => {
    const flow = await started();
    const before = mock.calls.length;

    run(flow, ADD_TWO);
    await advance(10_000);

    expect(requests(before).slice(0, 4)).toEqual(["getVariables", "declareVariable", "declareVariable", "requestBinding"]);
    expect(bodiesOf("declareVariable")).toEqual([
      { label: "제품 · 원가", objectType: "product", property: "cost", operation: "SET", value: 1200, selector: [] },
      { label: "제품 · 카테고리", objectType: "product", property: "category", operation: "SET", value: "B", selector: [] },
    ]);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("고친 가정과 새 가정이 함께면 PATCH 가 먼저이고 revision 대조 조회는 없다", async () => {
    const flow = await started();
    const before = mock.calls.length;

    run(flow, { updated: EDIT_COST.updated, created: [ADD_TWO.created[0]] });
    await advance(10_000);

    expect(requests(before).slice(0, 3)).toEqual(["updateVariables", "declareVariable", "requestBinding"]);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("PATCH 가 409 면 conflict 이고 반영을 접수하지 않는다", async () => {
    mock = createSimulationAssumptionMock({ outcome: "conflict", delayMs: 0 });
    adapter = mock;
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toEqual({ stage: "conflict" });
    expect(requests()).not.toContain("requestBinding");
    expect(sessionStorage.getItem(CHECKPOINT_KEY)).toBeNull();
  });

  it("새 가정만인데 그 사이 revision 이 바뀌었으면 conflict 이고 선언하지 않는다", async () => {
    mock = createSimulationAssumptionMock({ outcome: "conflict", delayMs: 0 });
    adapter = mock;
    const flow = await started();

    run(flow, ADD_TWO);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toEqual({ stage: "conflict" });
    expect(requests()).not.toContain("declareVariable");
  });

  it.each([
    ["가정 저장", "updateVariables", "requestBinding"],
    ["반영 접수", "requestBinding", "getBinding"],
    ["저장 실행", "saveRun", "getRun"],
  ] as const)("%s 이 403 이면 forbidden 이고 다음 요청이 없다", async (_name, request, next) => {
    adapter = { ...mock, [request]: () => Promise.resolve(failure(403)) };
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toEqual({ stage: "forbidden" });
    expect(requests()).not.toContain(next);
  });

  it("반영이 실행 권한 없음으로 끝나면 forbidden 이고 저장 실행을 하지 않는다", async () => {
    mock = createSimulationAssumptionMock({ outcome: "forbiddenBinding", delayMs: 0 });
    adapter = mock;
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toEqual({ stage: "forbidden" });
    expect(requests()).not.toContain("saveRun");
  });

  it.each([
    ["VARIABLE_BINDING_UNRESOLVABLE", "가정이 가리키는 값을 찾지 못해 반영하지 못했어요."],
    ["REQUESTER_PASSPORT_EXPIRED", "로그인이 만료됐어요. 다시 로그인해 주세요."],
  ])("반영이 %s 로 끝나면 반영 단계 실패이고 서버 안내를 그대로 낸다", async (errorCode, errorMessage) => {
    adapter = {
      ...mock,
      getBinding: (_scenarioId, bindingId) =>
        Promise.resolve({ ok: true as const, data: { bindingId, status: "FAILED" as const, planHash: null, errorCode, errorMessage, errorDetail: "internal" } }),
    };
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toEqual({
      stage: "failed",
      steps: [
        { key: "apply", status: "failed" },
        { key: "compute", status: "pending" },
        { key: "refresh", status: "pending" },
      ],
      message: errorMessage,
    });
    expect(flow.hook.result.current.apply.error?.message).toBe(errorMessage);
  });

  it.each(["noChanges", "blocked"] as const)("저장 실행이 %s 면 반영까지 끝난 단계로 멈추고 Run · 새로 고침이 없다", async (outcome) => {
    mock = createSimulationAssumptionMock({ outcome, delayMs: 0 });
    adapter = mock;
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toEqual({
      stage: outcome === "noChanges" ? "no_changes" : "blocked",
      steps: [
        { key: "apply", status: "done", elapsedMs: expect.any(Number) },
        { key: "compute", status: "pending" },
        { key: "refresh", status: "pending" },
      ],
    });
    expect(requests()).not.toContain("getRun");
    expect(flow.picker.refetches).toBe(0);
  });

  it.each(["runFailed", "noChanges", "blocked", "bindingFailed"] as const)(
    "%s 로 끝나면 저장한 가정을 다시 읽어, 지금 revision 으로 다시 누르면 충돌이 아니다",
    async (outcome) => {
      mock = createSimulationAssumptionMock({ outcome, delayMs: 0 });
      adapter = mock;
      const flow = await started();
      const before = flow.hook.result.current.assumptions.revision;

      run(flow, EDIT_COST);
      await advance(10_000);
      const after = flow.hook.result.current.assumptions.revision;
      act(() => flow.hook.result.current.apply.run(EDIT_COST, { name: null, expectedVariableRevision: after ?? -1 }));
      await advance(10_000);

      expect(after).not.toBe(before);
      expect(flow.hook.result.current.apply.state.stage).not.toBe("conflict");
    },
  );

  it("목록이 Run 결과보다 먼저 새 저장본을 받아도 끝난 뒤 가정을 다시 읽어, 다시 누르면 충돌이 아니다", async () => {
    let flow!: ReturnType<typeof renderFlow>;
    let polled = false;
    adapter = {
      ...mock,
      getRun: (runId, ctx) => {
        // Run 이 끝나기 전에 화면의 주기 다시 읽기가 새 저장본을 먼저 받는다
        if (!polled) {
          polled = true;
          flow.pollList();
        }
        return mock.getRun(runId, ctx);
      },
    };
    flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
    expect(flow.hook.result.current.assumptions.revision).toBe(4);

    flow.picker.listed = ["saved-mock-1", "saved-mock-2"];
    act(() => flow.hook.result.current.apply.run(EDIT_COST, { name: null, expectedVariableRevision: flow.hook.result.current.assumptions.revision ?? -1 }));
    await advance(10_000);

    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("충돌로 끝나면 가정을 다시 읽어 바뀐 가정을 보인다", async () => {
    mock = createSimulationAssumptionMock({ outcome: "conflict", delayMs: 0 });
    adapter = mock;
    const flow = await started();
    const reads = requests().filter((request) => request === "getVariables").length;

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state.stage).toBe("conflict");
    expect(requests().filter((request) => request === "getVariables").length).toBeGreaterThan(reads);
  });

  it("저장 실행이 같은 key 의 저장본을 재현하면 Run 을 조회하지 않고 새로 고쳐 끝낸다", async () => {
    mock = createSimulationAssumptionMock({ outcome: "executedReplay", delayMs: 0 });
    adapter = mock;
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(requests()).not.toContain("getRun");
    expect(flow.hook.result.current.apply).toMatchObject({ state: { stage: "done" }, savedStateId: "saved-mock-1" });
  });

  it.each([
    ["executedFailed", "계산 중 오류가 나서 저장하지 못했어요."],
    ["runFailed", "계산 중 오류가 나서 저장하지 못했어요."],
    ["publishConflict", "다른 계산이 먼저 저장돼 이번 계산은 저장하지 못했어요."],
  ] as const)("%s 면 계산 단계 실패이고 서버 안내를 그대로 낸다", async (outcome, message) => {
    mock = createSimulationAssumptionMock({ outcome, delayMs: 0 });
    adapter = mock;
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toEqual({
      stage: "failed",
      steps: [
        { key: "apply", status: "done", elapsedMs: expect.any(Number) },
        { key: "compute", status: "failed" },
        { key: "refresh", status: "pending" },
      ],
      message,
    });
  });

  it("Run 이 SUCCESS 인데 저장본 id 가 없으면 계산 단계 실패다", async () => {
    adapter = { ...mock, getRun: (runId) => Promise.resolve({ ok: true as const, data: { runId, status: "SUCCESS" as const, savedStateId: null } }) };
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }], message: null });
  });

  it("새로 고친 목록에 20초 안에 저장본이 보이지 않으면 새로 고침 단계 실패이고, 그동안 5초마다 다시 읽는다", async () => {
    const flow = await started();
    flow.picker.listed = [];
    const reads = requests().filter((request) => request === "getVariables").length;

    run(flow, EDIT_COST);
    await advance(30_000);

    // 새로 고침 단계는 목록만 다시 읽고, 끝난 뒤 가정을 한 번 다시 읽는다
    expect(requests().filter((request) => request === "getVariables").length).toBe(reads + 1);

    expect(flow.hook.result.current.apply.state).toEqual({
      stage: "failed",
      steps: [
        { key: "apply", status: "done", elapsedMs: expect.any(Number) },
        { key: "compute", status: "done", elapsedMs: expect.any(Number) },
        { key: "refresh", status: "failed" },
      ],
      message: null,
    });
    expect(flow.picker.refetches).toBe(4);
    expect(flow.hook.result.current.apply.error?.message).toBe("계산은 끝났어요. 화면을 새로 고쳐 결과를 확인해 주세요.");
  });

  it.each(["error", "forbidden"] as const)("저장본 목록이 %s 면 새로 고침 단계 실패다", async (status) => {
    const flow = await started();
    flow.picker.listed = [];
    flow.picker.status = status;

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "done" }, { status: "failed" }] });
  });

  it.each([500, null])("가정 저장이 %j 로 실패하면 반영 단계 실패이고 안내가 없다", async (status) => {
    adapter = { ...mock, updateVariables: () => Promise.resolve(failure(status)) };
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "failed" }, { status: "pending" }, { status: "pending" }], message: null });
  });

  it("Run 조회가 연달아 세 번 실패하면 계산 단계 실패이고, 두 번 실패 뒤 회복하면 이어 간다", async () => {
    let failures = 0;
    const failing = (limit: number): SimulationAssumptionAdapter["getRun"] => (runId, ctx) => {
      if (failures < limit) {
        failures += 1;
        return Promise.resolve(failure(503));
      }
      return mock.getRun(runId, ctx);
    };

    adapter = { ...mock, getRun: failing(3) };
    const broken = await started();
    run(broken, EDIT_COST);
    await advance(30_000);
    expect(broken.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }], message: null });
    broken.hook.unmount();

    failures = 0;
    sessionStorage.clear();
    mock = createSimulationAssumptionMock({ outcome: "success", delayMs: 0 });
    adapter = { ...mock, getRun: failing(2) };
    const recovering = await started(renderFlow());
    run(recovering, EDIT_COST);
    await advance(30_000);
    expect(recovering.hook.result.current.apply.state.stage).toBe("done");
  });

  it("Run 이 150분 넘게 끝나지 않으면 계산 단계 실패이고, 140분에 끝나면 성공이다", async () => {
    const runFinishingAt = (finishMs: number): SimulationAssumptionAdapter["getRun"] => {
      let startedAt: number | null = null;
      return (runId) => {
        startedAt ??= Date.now();
        const done = Date.now() - startedAt >= finishMs;
        return Promise.resolve({ ok: true as const, data: done ? { runId, status: "SUCCESS" as const, savedStateId: "saved-mock-1" } : { runId, status: "RUNNING" as const } });
      };
    };

    adapter = { ...mock, getRun: runFinishingAt(Number.POSITIVE_INFINITY) };
    const endless = await started();
    run(endless, EDIT_COST);
    await advance(149 * 60_000, 60_000);
    expect(endless.hook.result.current.apply.state.stage).toBe("running");
    await advance(2 * 60_000, 10_000);
    expect(endless.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }] });
    endless.hook.unmount();

    sessionStorage.clear();
    mock = createSimulationAssumptionMock({ outcome: "success", delayMs: 0 });
    adapter = { ...mock, getRun: runFinishingAt(140 * 60_000) };
    const slow = await started(renderFlow());
    run(slow, EDIT_COST);
    await advance(139 * 60_000, 60_000);
    await advance(2 * 60_000, 500);
    expect(slow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("Run 조회 요청이 응답하지 않아도 150분이 지나면 계산 단계 실패이고 다시 누를 수 있다", async () => {
    let getRunCalls = 0;
    adapter = { ...mock, getRun: (runId, ctx) => (++getRunCalls >= 2 ? new Promise(() => {}) : mock.getRun(runId, ctx)) };
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(149 * 60_000, 60_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("running");
    await advance(2 * 60_000, 10_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }] });
    const patches = bodiesOf("updateVariables").length;
    run(flow, EDIT_COST);
    expect(bodiesOf("updateVariables").length).toBe(patches + 1);
  });

  it("저장 실행 요청이 응답하지 않아도 150분이 지나면 계산 단계 실패이고 요청을 끊는다", async () => {
    const signals: AbortSignal[] = [];
    adapter = {
      ...mock,
      saveRun: (_scenarioId, _body, ctx) => {
        signals.push(ctx.signal);
        return new Promise(() => {});
      },
    };
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(149 * 60_000, 60_000);
    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "running", steps: [{ status: "done" }, { status: "running" }, { status: "pending" }] });
    await advance(2 * 60_000, 10_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }] });
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
  });

  it("150분이 지난 이어받기 기록도 한 번은 물어, 서버가 끝냈으면 끝냄으로 보인다", async () => {
    const longAgo = Date.now() - 3 * 60 * 60_000;
    sessionStorage.setItem(
      CHECKPOINT_KEY,
      JSON.stringify({ v: 1, scenarioId: "s1", idempotencyKey: "k-1", name: null, applyStartedAt: longAgo, phase: "run", runId: "run-1", applyMs: 1_000, computeStartedAt: longAgo + 1_000 }),
    );
    adapter = { ...mock, getRun: (runId) => Promise.resolve({ ok: true as const, data: { runId, status: "SUCCESS" as const, savedStateId: "saved-mock-1" } }) };

    const flow = renderFlow();
    await advance(10_000);

    expect(flow.hook.result.current.apply).toMatchObject({ state: { stage: "done" }, savedStateId: "saved-mock-1" });
  });

  it("응답 없이 끊긴 저장 실행은 다시 누르면 가정을 다시 저장하지 않고 같은 key 로 이어받는다", async () => {
    const sent: { idempotencyKey: string; name: string | null }[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? new Promise(() => {}) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const flow = await started();
    run(flow, EDIT_COST, "가격 +10%");
    await advance(151 * 60_000, 60_000);
    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }] });
    const writes = requests().filter((request) => request === "updateVariables" || request === "requestBinding").length;

    run(flow, EDIT_COST, "다른 이름");
    await advance(10_000);

    expect(requests().filter((request) => request === "updateVariables" || request === "requestBinding").length).toBe(writes);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
    expect(sessionStorage.getItem(CHECKPOINT_KEY)).toBeNull();
  });

  it("저장 실행이 전송 오류로 끝나도 다시 누르면 같은 key 로 이어받는다", async () => {
    const sent: unknown[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const flow = await started();
    run(flow, EDIT_COST);
    await advance(10_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("failed");

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(bodiesOf("updateVariables")).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("응답 없이 끊긴 저장 실행 뒤 가정을 다시 고쳐 누르면, 옛 저장 실행을 이어받지 않고 고친 값을 새 key 로 처음부터 적용한다", async () => {
    const sent: { idempotencyKey: string }[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const flow = await started();
    run(flow, EDIT_COST);
    await advance(10_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("failed");

    const editedAgain: AssumptionChange = { updated: [{ variableId: "variable-cost", method: "percent", value: "20" }], created: [] };
    act(() => flow.hook.result.current.apply.run(editedAgain, { name: null, expectedVariableRevision: flow.hook.result.current.assumptions.revision ?? -1 }));
    await advance(10_000);

    const updates = bodiesOf("updateVariables") as { variables: { value: unknown }[] }[];
    expect(updates).toHaveLength(2);
    expect(updates[1].variables[0].value).toBe(20);
    expect(sent).toHaveLength(2);
    expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
    expect(sessionStorage.getItem(CHECKPOINT_KEY)).toBeNull();
  });

  it("응답 없이 끊긴 뒤 가정 다시 읽기도 실패해 화면에 옛 값이 남아도, 같은 편집으로 다시 누르면 같은 key 로 이어받는다", async () => {
    const sent: { idempotencyKey: string }[] = [];
    let reads = 0;
    adapter = {
      ...mock,
      getVariables: (scenarioId, ctx) => {
        reads += 1;
        return reads === 1 ? mock.getVariables(scenarioId, ctx) : Promise.reject(new Error("offline"));
      },
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const flow = await started();
    run(flow, EDIT_COST);
    await advance(10_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("failed");
    expect(reads).toBeGreaterThan(1);

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(bodiesOf("updateVariables")).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(sent[1].idempotencyKey).toBe(sent[0].idempotencyKey);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("끊긴 저장 실행 뒤 고쳐 눌러 새로 시작하면 옛 기록을 곧바로 버려, 반영 접수 전에 떠났다 돌아와도 옛 저장 실행을 이어받지 않는다", async () => {
    const sent: { idempotencyKey: string }[] = [];
    let bindings = 0;
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
      requestBinding: (scenarioId, ctx) => {
        bindings += 1;
        return bindings === 2 ? new Promise(() => {}) : mock.requestBinding(scenarioId, ctx);
      },
    };
    const first = await started();
    run(first, EDIT_COST);
    await advance(10_000);
    expect(first.hook.result.current.apply.state.stage).toBe("failed");

    const editedAgain: AssumptionChange = { updated: [{ variableId: "variable-cost", method: "percent", value: "20" }], created: [] };
    act(() => first.hook.result.current.apply.run(editedAgain, { name: null, expectedVariableRevision: first.hook.result.current.assumptions.revision ?? -1 }));
    await advance(1_000);
    expect(bindings).toBe(2);
    first.hook.unmount();

    const second = await started(renderFlow());
    expect(second.hook.result.current.apply.state.stage).toBe("idle");
    act(() => second.hook.result.current.apply.run(editedAgain, { name: null, expectedVariableRevision: second.hook.result.current.assumptions.revision ?? -1 }));
    await advance(10_000);

    expect(sent).toHaveLength(2);
    expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
    expect(second.hook.result.current.apply.state.stage).toBe("done");
  });

  it("저장소를 쓸 수 없으면 응답 없이 끊긴 저장 실행 뒤 다시 누를 때 새 key 로 처음부터 한다", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const sent: { idempotencyKey: string }[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const flow = await started();
    run(flow, EDIT_COST);
    await advance(10_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("failed");

    act(() => flow.hook.result.current.apply.run(EDIT_COST, { name: null, expectedVariableRevision: flow.hook.result.current.assumptions.revision ?? -1 }));
    await advance(10_000);

    expect(bodiesOf("updateVariables")).toHaveLength(2);
    expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("다시 눌러 이어받은 저장 실행이 응답하기 전에 떠났다 돌아와도, 상한은 다시 누른 때부터 재고 끝낸다", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent: unknown[] = [];
    adapter = {
      ...mock,
      saveRun: async (scenarioId, body, ctx) => {
        sent.push(body);
        if (sent.length === 1) return new Promise(() => {});
        if (sent.length === 2) await held;
        return mock.saveRun(scenarioId, body, ctx);
      },
    };
    const first = await started();
    run(first, EDIT_COST);
    await advance(151 * 60_000, 60_000);
    expect(first.hook.result.current.apply.state.stage).toBe("failed");

    run(first, EDIT_COST);
    await advance(1_000);
    expect(sent).toHaveLength(2);
    first.hook.unmount();
    release();

    const second = renderFlow();
    await advance(10_000);

    expect(sent).toHaveLength(3);
    expect(second.hook.result.current.apply.state.stage).toBe("done");
  });

  it.each([
    ["전송 오류", () => Promise.resolve(failure(null)), 10_000],
    ["150분 상한", () => new Promise<never>(() => {}), 151 * 60_000],
  ] as const)("응답 없이 끊긴 저장 실행(%s)은 화면을 다시 열면 보내지 않고 계산 단계 실패로 보이며, 다시 누를 때 같은 key 로 이어받는다", async (_name, firstAnswer, untilFailed) => {
    const sent: unknown[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? firstAnswer() : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const first = await started();
    run(first, EDIT_COST);
    await advance(untilFailed, 60_000);
    expect(first.hook.result.current.apply.state.stage).toBe("failed");
    first.hook.unmount();

    const second = await started(renderFlow());
    await advance(10_000);
    expect(sent).toHaveLength(1);
    expect(second.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }] });

    run(second, EDIT_COST);
    await advance(10_000);

    expect(bodiesOf("updateVariables")).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(second.hook.result.current.apply.state.stage).toBe("done");
  });

  it("응답 없이 끊긴 저장 실행 뒤 다시 연 화면은 편집이 비어 있어도, 고치지 않고 누르면 같은 key 로 이어받는다", async () => {
    const sent: unknown[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const first = await started();
    run(first, EDIT_COST);
    await advance(10_000);
    first.hook.unmount();

    // 다시 연 화면은 편집 상태가 없다 — 고친 값은 이미 서버 가정이라 넘기는 편집이 비어 있다
    const second = await started(renderFlow());
    run(second, { updated: [], created: [] }, null);
    await advance(10_000);

    expect(bodiesOf("updateVariables")).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(second.hook.result.current.apply.state.stage).toBe("done");
  });

  it("응답 없이 끊긴 저장 실행 뒤 화면을 다시 열고 가정을 고쳐 누르면, 고친 값을 새 key 로 처음부터 적용한다", async () => {
    const sent: { idempotencyKey: string }[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const first = await started();
    run(first, EDIT_COST);
    await advance(10_000);
    first.hook.unmount();

    const second = await started(renderFlow());
    const editedAgain: AssumptionChange = { updated: [{ variableId: "variable-cost", method: "percent", value: "20" }], created: [] };
    act(() => second.hook.result.current.apply.run(editedAgain, { name: null, expectedVariableRevision: second.hook.result.current.assumptions.revision ?? -1 }));
    await advance(10_000);

    const updates = bodiesOf("updateVariables") as { variables: { value: unknown }[] }[];
    expect(updates).toHaveLength(2);
    expect(updates[1].variables[0].value).toBe(20);
    expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
    expect(second.hook.result.current.apply.state.stage).toBe("done");
  });

  it.each([
    ["서버 값과 같은 편집이면 같은 key 로 이어받는다", { updated: [{ variableId: "variable-cost", method: "percent", value: "5" }], created: [] } as AssumptionChange, true],
    ["서버 값과 다른 편집이면 새 key 로 처음부터 한다", EDIT_COST, false],
  ])("이전 빌드가 남긴 저장 실행 기록(보낸 편집 없음)이 응답 없이 끊긴 뒤 다시 누르면 화면의 가정과 견준다 — %s", async (_name, change, resumes) => {
    sessionStorage.setItem(
      CHECKPOINT_KEY,
      JSON.stringify({ v: 1, scenarioId: "s1", idempotencyKey: "k-1", name: null, applyStartedAt: Date.now(), phase: "saving", planHash: "plan-hash-1", applyMs: 1_000, computeStartedAt: Date.now() }),
    );
    const sent: { idempotencyKey: string }[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return sent.length === 1 ? Promise.resolve(failure(null)) : mock.saveRun(scenarioId, body, ctx);
      },
    };
    const flow = renderFlow();
    await advance(10_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("failed");
    expect(JSON.parse(sessionStorage.getItem(CHECKPOINT_KEY) ?? "null")).toMatchObject({ unanswered: true });
    expect(JSON.parse(sessionStorage.getItem(CHECKPOINT_KEY) ?? "null")).not.toHaveProperty("sentChange");

    run(flow, change);
    await advance(10_000);

    expect(sent).toHaveLength(2);
    expect(bodiesOf("updateVariables")).toHaveLength(resumes ? 0 : 1);
    if (resumes) expect(sent[1].idempotencyKey).toBe("k-1");
    else expect(sent[1].idempotencyKey).not.toBe("k-1");
  });

  it("떠나서 끊긴 150분 지난 저장 실행 기록에 서버가 Run 을 새로 접수하면, Run 을 한 번 조회하고 끝나지 않았으면 계산 단계 실패다", async () => {
    const longAgo = Date.now() - 3 * 60 * 60_000;
    sessionStorage.setItem(
      CHECKPOINT_KEY,
      JSON.stringify({ v: 1, scenarioId: "s1", idempotencyKey: "k-1", name: null, applyStartedAt: longAgo, phase: "saving", planHash: "plan-hash-1", applyMs: 1_000, computeStartedAt: longAgo + 1_000 }),
    );

    const flow = renderFlow();
    await advance(60_000);

    expect(bodiesOf("saveRun")).toEqual([{ expectedVariablePlanHash: "plan-hash-1", idempotencyKey: "k-1", name: null }]);
    expect(requests().filter((request) => request === "getRun")).toHaveLength(1);
    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }] });
  });

  it.each([
    ["전송 오류", null, "failed", "saving"],
    ["500", 500, "failed", null],
    ["403", 403, "forbidden", null],
  ] as const)("저장 실행이 응답 없이 끝날 때만 진행 위치를 남긴다 — %s", async (_name, status, stage, kept) => {
    adapter = { ...mock, saveRun: () => Promise.resolve(failure(status)) };
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state.stage).toBe(stage);
    if (stage === "failed") expect(flow.hook.result.current.apply.state).toMatchObject({ steps: [{ status: "done" }, { status: "failed" }, { status: "pending" }] });
    expect(JSON.parse(sessionStorage.getItem(CHECKPOINT_KEY) ?? "null")?.phase ?? null).toBe(kept);
  });

  it.each([
    ["1초 뒤 같은 key 의 저장본을 재현하면 끝낸다", 1_000, "done"],
    ["답하지 않으면 30초 뒤 계산 단계 실패다", Number.POSITIVE_INFINITY, "failed"],
  ] as const)("150분이 지난 저장 실행 기록도 요청 하나는 30초 기다린다 — %s", async (_name, answerAfterMs, stage) => {
    const longAgo = Date.now() - 3 * 60 * 60_000;
    sessionStorage.setItem(
      CHECKPOINT_KEY,
      JSON.stringify({ v: 1, scenarioId: "s1", idempotencyKey: "k-1", name: null, applyStartedAt: longAgo, phase: "saving", planHash: "plan-hash-1", applyMs: 1_000, computeStartedAt: longAgo + 1_000 }),
    );
    const replay = createSimulationAssumptionMock({ outcome: "executedReplay", delayMs: 0 });
    const sent: unknown[] = [];
    adapter = {
      ...mock,
      saveRun: (scenarioId, body, ctx) => {
        sent.push(body);
        return Number.isFinite(answerAfterMs) ? new Promise((resolve) => setTimeout(() => resolve(replay.saveRun(scenarioId, body, ctx)), answerAfterMs)) : new Promise(() => {});
      },
    };

    const flow = renderFlow();
    await advance(29_000);
    if (stage === "failed") expect(flow.hook.result.current.apply.state.stage).toBe("running");
    await advance(10_000);

    expect(flow.hook.result.current.apply.state.stage).toBe(stage);
    expect(sent).toEqual([{ expectedVariablePlanHash: "plan-hash-1", idempotencyKey: "k-1", name: null }]);
  });

  it("150분이 지난 이어받기 기록의 조회가 조금 늦게 답해도 기다려 끝냄으로 보인다", async () => {
    const longAgo = Date.now() - 3 * 60 * 60_000;
    sessionStorage.setItem(
      CHECKPOINT_KEY,
      JSON.stringify({ v: 1, scenarioId: "s1", idempotencyKey: "k-1", name: null, applyStartedAt: longAgo, phase: "run", runId: "run-1", applyMs: 1_000, computeStartedAt: longAgo + 1_000 }),
    );
    adapter = {
      ...mock,
      getRun: (runId) =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: true as const, data: { runId, status: "SUCCESS" as const, savedStateId: "saved-mock-1" } }), 1_000)),
    };

    const flow = renderFlow();
    await advance(10_000);

    expect(flow.hook.result.current.apply).toMatchObject({ state: { stage: "done" }, savedStateId: "saved-mock-1" });
  });

  it("진행 중에 다시 누르면 무시하고, 끝난 뒤 다시 누르면 새 key 로 다시 시작한다", async () => {
    const flow = await started();

    run(flow, EDIT_COST);
    run(flow, EDIT_COST);
    await advance(10_000);
    expect(bodiesOf("updateVariables")).toHaveLength(1);

    flow.picker.listed = ["saved-mock-1", "saved-mock-2"];
    act(() => flow.hook.result.current.apply.run(EDIT_COST, { name: null, expectedVariableRevision: 4 }));
    await advance(10_000);

    const keys = bodiesOf("saveRun").map((body) => (body as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("화면을 떠나면 조회를 멈춘다", async () => {
    const flow = await started();
    run(flow, EDIT_COST);
    await advanceUntil("getRun");

    flow.hook.unmount();
    const after = mock.calls.length;
    await advance(60_000);

    expect(mock.calls.length).toBe(after);
  });

  it.each([
    ["반영 조회 중", "getBinding"],
    ["Run 조회 중", "getRun"],
  ] as const)("%s 떠났다 돌아오면 같은 id 로 이어서 조회하고 가정을 다시 저장하지 않는다", async (_name, polling) => {
    const first = await started();
    run(first, EDIT_COST);
    await advanceUntil(polling);
    first.hook.unmount();
    expect(JSON.parse(sessionStorage.getItem(CHECKPOINT_KEY) ?? "null")).toMatchObject({ v: 1, scenarioId: "s1" });

    const second = renderFlow();
    await advance(10_000);

    expect(bodiesOf("updateVariables")).toHaveLength(1);
    expect(bodiesOf("saveRun")).toHaveLength(1);
    expect(second.hook.result.current.apply).toMatchObject({ state: { stage: "done" }, savedStateId: "saved-mock-1" });
  });

  it("저장 실행 응답 전에 떠났다 돌아오면 같은 key 로 다시 보내 같은 Run 을 이어 본다", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    adapter = {
      ...mock,
      saveRun: async (scenarioId, body, ctx) => {
        const answer = mock.saveRun(scenarioId, body, ctx);
        if (bodiesOf("saveRun").length === 1) await held;
        return answer;
      },
    };
    const first = await started();
    run(first, EDIT_COST);
    await advance(5_000);
    expect(bodiesOf("saveRun")).toHaveLength(1);
    first.hook.unmount();
    release();

    const second = renderFlow();
    await advance(10_000);

    const keys = bodiesOf("saveRun").map((body) => (body as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(mock.calls.filter((call) => call.request === "getRun").map((call) => call.runId))).toEqual(new Set(["run-1"]));
    expect(second.hook.result.current.apply.state.stage).toBe("done");
  });

  it("저장소를 쓸 수 없어도 끝까지 간다", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const flow = await started();

    run(flow, EDIT_COST);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it.each([
    ["버전이 다른 기록", { v: 0, scenarioId: "s1", phase: "run", runId: "run-9" }],
    ["다른 시나리오의 기록", { v: 1, scenarioId: "s2", phase: "run", runId: "run-9" }],
    ["모양이 틀린 기록", "{not json"],
  ])("%s 은 버리고 idle 이다", async (_name, record) => {
    sessionStorage.setItem(CHECKPOINT_KEY, typeof record === "string" ? record : JSON.stringify(record));

    const flow = renderFlow();
    await advance(1_000);

    expect(flow.hook.result.current.apply.state).toEqual({ stage: "idle" });
    expect(requests()).not.toContain("getRun");
    expect(sessionStorage.getItem(CHECKPOINT_KEY)).toBeNull();
  });

  it("진행 중에 시나리오를 바꾸면 새 시나리오는 idle 이고, 돌아오면 이어받는다", async () => {
    const flow = await started();
    run(flow, EDIT_COST);
    await advanceUntil("getRun");

    flow.hook.rerender({ scenarioId: "s2" });
    await advance(0);
    expect(flow.hook.result.current.apply.state).toEqual({ stage: "idle" });
    const runPolls = mock.calls.filter((call) => call.request === "getRun").length;
    await advance(10_000);
    expect(mock.calls.filter((call) => call.request === "getRun")).toHaveLength(runPolls);

    flow.hook.rerender({ scenarioId: "s1" });
    await advance(10_000);
    expect(flow.hook.result.current.apply.state.stage).toBe("done");
  });

  it("가정을 저장하는 중에 시나리오를 바꿨다 돌아오면 idle 이고 다시 누를 수 있다", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    adapter = {
      ...mock,
      updateVariables: async (scenarioId, body, ctx) => {
        if (bodiesOf("updateVariables").length === 0) await held;
        return mock.updateVariables(scenarioId, body, ctx);
      },
    };
    const flow = await started();
    run(flow, EDIT_COST);
    await advance(0);
    expect(flow.hook.result.current.apply.state.stage).toBe("running");

    flow.hook.rerender({ scenarioId: "s2" });
    await advance(0);
    flow.hook.rerender({ scenarioId: "s1" });
    release();
    await advance(1_000);
    expect(flow.hook.result.current.apply.state).toEqual({ stage: "idle" });
    expect(requests()).not.toContain("requestBinding");

    // 끊기 전에 나간 PATCH 는 서버에 반영됐다 — 다시 누르면 새로 시작하고, 옛 revision 이라 conflict 로 알린다
    run(flow, EDIT_COST);
    await advance(10_000);
    expect(bodiesOf("updateVariables")).toHaveLength(2);
    expect(flow.hook.result.current.apply.state).toEqual({ stage: "conflict" });
  });

  it("숫자 대상에 숫자가 아닌 값이면 요청을 보내지 않고 값 오류로 끝난다", async () => {
    const flow = await started();
    const before = mock.calls.length;

    run(flow, { updated: [{ variableId: "variable-cost", method: "set", value: "abc" }], created: [] });
    await advance(1_000);

    expect(mock.calls.length).toBe(before);
    expect(flow.hook.result.current.apply.state).toEqual({
      stage: "failed",
      steps: [
        { key: "apply", status: "pending" },
        { key: "compute", status: "pending" },
        { key: "refresh", status: "pending" },
      ],
      message: "값을 숫자로 적어 주세요.",
    });
  });

  it("시나리오를 고르지 않았으면 아무것도 하지 않는다", async () => {
    const flow = renderFlow(null);
    await advance(0);

    run(flow, EDIT_COST);
    await advance(1_000);

    expect(flow.hook.result.current.apply.state).toEqual({ stage: "idle" });
    expect(mock.calls).toEqual([]);
  });

  it("서버에 닿지 못하면 안내 없는 실패로 끝난다", async () => {
    adapter = UNREACHABLE_ADAPTER;
    const flow = renderFlow();
    await advance(0);

    run(flow, { updated: [], created: [] });
    await advance(1_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", message: null });
    expect(flow.hook.result.current.apply.error?.message).toBe("다시 계산하지 못했어요. 잠시 후 다시 시도해 주세요.");
  });
});

describe("useApplyAssumptions — 끝나면 최신 저장본을 따라간다 (AOS-10055)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  async function startedSelectable() {
    const flow = renderFlow("s1", { selectable: true });
    await advance(0);
    return flow;
  }

  function run(flow: ReturnType<typeof renderFlow>) {
    act(() => flow.hook.result.current.apply.run(EDIT_COST, { name: null, expectedVariableRevision: 3 }));
  }

  it("옛 저장본을 고른 채 다시 계산이 끝나면 고른 것을 풀어 최신 저장본을 따라가게 한다", async () => {
    const flow = await startedSelectable();

    run(flow);
    await advance(10_000);

    expect(flow.hook.result.current.apply.state.stage).toBe("done");
    expect(flow.picker.selects).toEqual([null]);
    expect(flow.picker.chosen).toBeNull();
  });

  it("계산 중 떠났다 돌아와 이어받은 흐름이 끝나도 최신 저장본을 따라가게 한다", async () => {
    const first = await startedSelectable();
    run(first);
    await advanceUntil("getRun");
    first.hook.unmount();

    const second = renderFlow("s1", { selectable: true });
    await advance(10_000);

    expect(second.hook.result.current.apply.state.stage).toBe("done");
    expect(second.picker.selects).toEqual([null]);
    expect(first.picker.selects).toEqual([]);
  });

  it.each(["conflict", "forbidden", "forbiddenBinding", "bindingFailed", "noChanges", "blocked", "runFailed", "executedFailed"] as const)(
    "새 저장본 없이 %s 로 끝나면 고른 저장본을 그대로 둔다",
    async (outcome) => {
      mock = createSimulationAssumptionMock({ outcome, delayMs: 0 });
      adapter = mock;
      const flow = await startedSelectable();

      run(flow);
      await advance(10_000);

      expect(flow.hook.result.current.apply.state.stage).not.toMatch(/^(idle|running|done)$/);
      expect(flow.picker.selects).toEqual([]);
      expect(flow.picker.chosen).toBe("saved-old");
    },
  );

  it("저장본이 20초 안에 목록에 보이지 않아 새로 고침 단계 실패로 끝나면 고른 저장본을 그대로 둔다", async () => {
    const flow = await startedSelectable();
    flow.picker.listed = [];

    run(flow);
    await advance(30_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "failed", steps: [{}, {}, { key: "refresh", status: "failed" }] });
    expect(flow.picker.selects).toEqual([]);
    expect(flow.picker.chosen).toBe("saved-old");
  });

  it("계산 중 시나리오를 바꾸면 옛 시나리오의 선택을 건드리지 않는다", async () => {
    const flow = await startedSelectable();
    run(flow);
    await advanceUntil("getRun");

    flow.hook.rerender({ scenarioId: "s2" });
    await advance(10_000);

    expect(flow.picker.selects).toEqual([]);
  });
});

describe("useApplyAssumptions — 실제 API 요청부로 서버와 주고받는다", () => {
  interface Sent {
    method: string;
    url: string;
    tenantId: unknown;
    body: unknown;
  }

  /** 서버가 답하는 순서대로 axios 응답을 만든다. 가정 · 후보 조회는 목 어댑터의 데이터를 그대로 돌려준다 */
  function fakeServer(answer: (method: string, url: string, count: number) => { status: number; data: unknown } | undefined) {
    const sent: Sent[] = [];
    const counts = new Map<string, number>();
    const client = axios.create({
      adapter: async (config: InternalAxiosRequestConfig) => {
        const method = (config.method ?? "").toUpperCase();
        const url = config.url ?? "";
        sent.push({ method, url, tenantId: config.headers?.["X-Tenant-Id"], body: typeof config.data === "string" ? JSON.parse(config.data) : null });
        const count = (counts.get(`${method} ${url}`) ?? 0) + 1;
        counts.set(`${method} ${url}`, count);
        const ctx = { tenantId: "7", signal: new AbortController().signal };
        let reply = answer(method, url, count);
        if (!reply && method === "GET" && url.endsWith("/variables")) reply = envelope(await mock.getVariables("s1", ctx));
        if (!reply && method === "GET" && url.endsWith("/variable-candidates")) reply = envelope(await mock.getCandidates("s1", ctx));
        if (!reply) throw new Error(`unexpected request ${method} ${url}`);
        const response: AxiosResponse = { data: reply.data, status: reply.status, statusText: "", headers: {}, config };
        if (reply.status >= 200 && reply.status < 300) return response;
        throw new AxiosError(`Request failed with status code ${reply.status}`, AxiosError.ERR_BAD_RESPONSE, config, null, response);
      },
    });
    return { client, sent };
  }

  function envelope(result: AdapterResult<unknown>) {
    if (!result.ok) throw new Error("mock data unavailable");
    return { status: 200, data: { meta: { code: "Success", message: "" }, data: result.data } };
  }

  const success = (data: unknown, status = 200) => ({ status, data: { meta: { code: "Success", message: "" }, data } });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("가정 저장부터 새 저장본이 목록에 보일 때까지 끝내고, 반영의 planHash 로 저장 실행한다", async () => {
    const server = fakeServer((method, url, count) => {
      if (method === "PATCH" && url === "/simulation/scenarios/s1/variables") return success({ scenarioId: "s1", variableRevision: 4, variables: [] });
      if (method === "POST" && url === "/simulation/scenarios/s1/variables/bindings") return success({ bindingId: "b1", status: "PENDING" });
      if (method === "GET" && url === "/simulation/scenarios/s1/variables/bindings/b1")
        return success(count === 1 ? { bindingId: "b1", status: "RUNNING", planHash: null } : { bindingId: "b1", status: "SUCCEEDED", planHash: "plan-real-1" });
      if (method === "POST" && url === "/simulation/scenarios/s1/saved-states") return success({ status: "ACCEPTED", runId: "r1" }, 202);
      if (method === "GET" && url === "/simulation/runs/r1")
        return success(count === 1 ? { runId: "r1", status: "QUEUED" } : { runId: "r1", status: "SUCCESS", savedStateId: "saved-real-1" });
      return undefined;
    });
    adapter = createSimulationAssumptionApi(server.client);
    const flow = renderFlow();
    flow.picker.listed = ["saved-real-1"];
    await advance(0);
    expect(flow.hook.result.current.assumptions.status).toBe("success");

    act(() => flow.hook.result.current.apply.run(EDIT_COST, { name: "가격 +10%", expectedVariableRevision: 3 }));
    await advance(20_000);

    expect(flow.hook.result.current.apply.state).toMatchObject({ stage: "done" });
    expect(flow.hook.result.current.apply.savedStateId).toBe("saved-real-1");
    const saveRun = server.sent.find((request) => request.url === "/simulation/scenarios/s1/saved-states");
    expect(saveRun?.body).toEqual({ expectedVariablePlanHash: "plan-real-1", idempotencyKey: expect.any(String), name: "가격 +10%" });
    expect(server.sent.every((request) => request.tenantId === "7")).toBe(true);
  });

  it("가정 저장이 403 이면 서버 문구가 있어도 고정 문구의 forbidden 이다", async () => {
    const server = fakeServer((method) =>
      method === "PATCH"
        ? { status: 403, data: { meta: { code: "AccessDenied", message: "이 시나리오를 바꾸거나 다시 계산할 권한이 없습니다." }, data: null } }
        : undefined,
    );
    adapter = createSimulationAssumptionApi(server.client);
    const flow = renderFlow();
    await advance(0);

    act(() => flow.hook.result.current.apply.run(EDIT_COST, { name: null, expectedVariableRevision: 3 }));
    await advance(1_000);

    expect(flow.hook.result.current.apply.state).toEqual({ stage: "forbidden" });
    expect(server.sent.map((request) => request.method)).not.toContain("POST");
  });
});

describe("useApplyAssumptions — 반영됐지만 계산되지 않은 가정 (AOS-9979)", () => {
  const current = (variablePlanHash: string | null): SimulationSavedStateSummary => ({ ...summary("saved-1"), isCurrent: true, variablePlanHash });

  function renderApply(assumptionsPlan: { variablePlanHash?: string | null }, savedStates: SimulationSavedStateSummary[]) {
    const picker = { savedStates, status: "success" as const, refetch: vi.fn() };
    const assumptions = { variables: [], candidates: [], refetch: vi.fn(), ...assumptionsPlan };
    return renderHook(() => useApplyAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1", picker, assumptions }));
  }

  it("진행 상태가 없고 현재 저장본이 다른 계획으로 계산됐으면 idle 에 uncomputed 를 싣는다", () => {
    const hook = renderApply({ variablePlanHash: "h2" }, [current("h1")]);

    expect(hook.result.current.state).toEqual({ stage: "idle", uncomputed: true });
    expect(hook.result.current.error).toBeNull();
  });

  it("현재 저장본이 지금 계획으로 계산됐으면 표시 없는 idle 이다", () => {
    const hook = renderApply({ variablePlanHash: "h1" }, [current("h1")]);

    expect(hook.result.current.state).toEqual({ stage: "idle" });
  });

  it("가정에 계획 hash 가 없으면(구버전 서버 · hook 반환을 넘기지 않은 앱) 표시 없는 idle 이다", () => {
    const hook = renderApply({}, [current("h1")]);

    expect(hook.result.current.state).toEqual({ stage: "idle" });
  });
});

describe("useApplyAssumptions — 다른 곳에서 계산이 끝나 현재 저장본이 바뀌면 가정을 다시 읽는다 (AOS-9979)", () => {
  const saved = (id: string, isCurrent: boolean, scenarioId = "s1"): SimulationSavedStateSummary => ({ ...summary(id), scenarioId, isCurrent, variablePlanHash: `plan-${id}` });

  interface ListProps {
    savedStates: SimulationSavedStateSummary[];
    scenarioId: string;
    status?: SimulationResultStatus;
    planHash?: string | null;
  }

  function renderWithList(initial: SimulationSavedStateSummary[], { status = "success", planHash = null }: Partial<ListProps> = {}) {
    const refetch = vi.fn();
    const hook = renderHook<ReturnType<typeof useApplyAssumptions>, ListProps>(
      ({ savedStates, scenarioId, status = "success", planHash = null }) =>
        useApplyAssumptions(RULE_SET, {
          tenantId: "7",
          scenarioId,
          picker: { savedStates, status, refetch: vi.fn() },
          assumptions: { variables: [], candidates: [], refetch, variablePlanHash: planHash },
        }),
      { initialProps: { savedStates: initial, scenarioId: "s1", status, planHash } },
    );
    return { hook, refetch };
  }

  it("처음 받은 목록으로는 다시 읽지 않고, 현재 저장본이 바뀌면 한 번 다시 읽는다", () => {
    const { hook, refetch } = renderWithList([], { status: "running" });
    hook.rerender({ savedStates: [saved("S1", true)], scenarioId: "s1" });
    expect(refetch).not.toHaveBeenCalled();

    hook.rerender({ savedStates: [saved("S2", true), saved("S1", false)], scenarioId: "s1" });
    expect(refetch).toHaveBeenCalledTimes(1);

    // 같은 현재 저장본으로 목록만 다시 받으면 읽지 않는다
    hook.rerender({ savedStates: [saved("S2", true), saved("S1", false)], scenarioId: "s1" });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("목록을 다시 읽다 실패한 동안에는 마지막 현재 저장본을 기억해, 다음에 받은 목록에서 바뀌었으면 다시 읽는다", () => {
    const { hook, refetch } = renderWithList([saved("S1", true)]);

    hook.rerender({ savedStates: [saved("S1", true)], scenarioId: "s1", status: "error" });
    expect(refetch).not.toHaveBeenCalled();

    hook.rerender({ savedStates: [saved("S2", true), saved("S1", false)], scenarioId: "s1", status: "success" });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("현재 저장본이 목록에 없다가 생겨도 다시 읽는다 — 저장본이 없던 시나리오에서 다른 곳의 계산이 끝남", () => {
    const { hook, refetch } = renderWithList([saved("S-old", false)]);
    expect(refetch).not.toHaveBeenCalled();

    hook.rerender({ savedStates: [saved("S-new", true), saved("S-old", false)], scenarioId: "s1" });

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("다시 읽은 가정의 계획이 새 현재 저장본과 같아지면 계산되지 않은 가정이 없다", () => {
    const { hook, refetch } = renderWithList([saved("S1", true)], { planHash: "plan-S1" });
    expect(hook.result.current.state).toEqual({ stage: "idle" });

    hook.rerender({ savedStates: [saved("S2", true), saved("S1", false)], scenarioId: "s1", planHash: "plan-S1" });
    expect(refetch).toHaveBeenCalledTimes(1);
    // 다시 읽어 오기 전까지는 옛 계획이라 잠깐 열린다 — 가이드의 알려진 한계
    expect(hook.result.current.state).toEqual({ stage: "idle", uncomputed: true });
    hook.rerender({ savedStates: [saved("S2", true), saved("S1", false)], scenarioId: "s1", planHash: "plan-S2" });

    expect(hook.result.current.state).toEqual({ stage: "idle" });
  });

  it("다른 시나리오의 현재 저장본이 바뀌거나 시나리오를 바꾼 것은 다시 읽을 까닭이 아니다", () => {
    const { hook, refetch } = renderWithList([saved("S1", true), saved("T1", true, "s2")]);

    hook.rerender({ savedStates: [saved("S1", true), saved("T2", true, "s2")], scenarioId: "s1" });
    hook.rerender({ savedStates: [saved("S1", true), saved("T2", true, "s2")], scenarioId: "s2" });

    expect(refetch).not.toHaveBeenCalled();
  });
});
