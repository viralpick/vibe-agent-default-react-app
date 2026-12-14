import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdapterContext, SimulationAssumptionAdapter } from "@/platform/lib/simulationAssumption";
import {
  createSimulationAssumptionMock,
  simulationAssumptionAdapter,
  UNBOUND_SIMULATION_ASSUMPTION_ADAPTER,
} from "./simulationAssumptionMock";

const ctx = (): AdapterContext => ({ tenantId: "7", signal: new AbortController().signal });

/** 반영 폴링이 끝날 때까지 읽는다 */
async function bindToEnd(adapter: SimulationAssumptionAdapter) {
  const accepted = await adapter.requestBinding("s1", ctx());
  if (!accepted.ok) return accepted;
  for (;;) {
    const binding = await adapter.getBinding("s1", accepted.data.bindingId, ctx());
    if (!binding.ok || (binding.data.status !== "PENDING" && binding.data.status !== "RUNNING")) return binding;
  }
}

async function runToEnd(adapter: SimulationAssumptionAdapter, runId: string) {
  const statuses: string[] = [];
  for (;;) {
    const run = await adapter.getRun(runId, ctx());
    if (!run.ok) return { statuses, run };
    statuses.push(run.data.status);
    if (run.data.status === "SUCCESS" || run.data.status === "FAILED") return { statuses, run };
  }
}

const SAVE = { expectedVariablePlanHash: "plan-hash-1", idempotencyKey: "key-1", name: null };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("목 어댑터 — 결과 이름마다 서버 응답을 재현한다", () => {
  it("success: 가정 · 후보를 주고, 반영은 PENDING → RUNNING → SUCCEEDED, 저장 실행은 202 뒤 Run 이 QUEUED → RUNNING → SUCCESS", async () => {
    const mock = createSimulationAssumptionMock({ outcome: "success", delayMs: 0 });

    const variables = await mock.getVariables("s1", ctx());
    expect(variables.ok && variables.data.variableRevision).toBe(3);
    expect(variables.ok && variables.data.variables.length).toBeGreaterThan(0);
    const candidates = await mock.getCandidates("s1", ctx());
    expect(candidates.ok && candidates.data.objects.length).toBeGreaterThan(0);

    const accepted = await mock.requestBinding("s1", ctx());
    expect(accepted).toEqual({ ok: true, data: { bindingId: "binding-1", status: "PENDING" } });
    const statuses: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const binding = await mock.getBinding("s1", "binding-1", ctx());
      if (binding.ok) statuses.push(binding.data.status);
    }
    expect(statuses).toEqual(["PENDING", "RUNNING", "SUCCEEDED"]);

    const saved = await mock.saveRun("s1", SAVE, ctx());
    expect(saved).toEqual({ ok: true, data: { status: "ACCEPTED", runId: "run-1" } });
    const { statuses: runStatuses, run } = await runToEnd(mock, "run-1");
    expect(runStatuses).toEqual(["QUEUED", "RUNNING", "SUCCESS"]);
    expect(run.ok && run.data.savedStateId).toBe("saved-mock-1");
  });

  it("같은 idempotencyKey 로 다시 보내면 같은 Run 으로 답한다", async () => {
    const mock = createSimulationAssumptionMock({ outcome: "success", delayMs: 0 });

    const first = await mock.saveRun("s1", SAVE, ctx());
    const again = await mock.saveRun("s1", SAVE, ctx());
    const other = await mock.saveRun("s1", { ...SAVE, idempotencyKey: "key-2" }, ctx());

    expect(first.ok && first.data.runId).toBe("run-1");
    expect(again.ok && again.data.runId).toBe("run-1");
    expect(other.ok && other.data.runId).toBe("run-2");
  });

  it("conflict: PATCH 가 409 이고, 처음 읽은 뒤에는 revision 이 바뀌어 있다", async () => {
    const mock = createSimulationAssumptionMock({ outcome: "conflict", delayMs: 0 });

    const first = await mock.getVariables("s1", ctx());
    const patched = await mock.updateVariables("s1", { expectedVariableRevision: 3, variables: [] }, ctx());
    const second = await mock.getVariables("s1", ctx());

    expect(first.ok && first.data.variableRevision).toBe(3);
    expect(patched).toMatchObject({ ok: false, status: 409, code: "VARIABLE_REVISION_CONFLICT" });
    expect(second.ok && second.data.variableRevision).toBe(4);
  });

  it("conflict: 화면이 몇 번 읽었든(dev StrictMode 는 두 번) 다음 읽기의 revision 은 화면이 본 것과 다르다", async () => {
    const mock = createSimulationAssumptionMock({ outcome: "conflict", delayMs: 0 });

    await mock.getVariables("s1", ctx());
    const shown = await mock.getVariables("s1", ctx());
    const compared = await mock.getVariables("s1", ctx());

    expect(shown.ok && compared.ok && compared.data.variableRevision).not.toBe(shown.ok && shown.data.variableRevision);
  });

  it("forbidden: 쓰기는 모두 403 이고 읽기는 된다", async () => {
    const mock = createSimulationAssumptionMock({ outcome: "forbidden", delayMs: 0 });
    const declaration = { label: "x", objectType: "product", property: "cost", operation: "SET" as const, value: 1, selector: [] };

    expect(await mock.updateVariables("s1", { expectedVariableRevision: 3, variables: [] }, ctx())).toMatchObject({ ok: false, status: 403 });
    expect(await mock.declareVariable("s1", declaration, ctx())).toMatchObject({ ok: false, status: 403 });
    expect(await mock.requestBinding("s1", ctx())).toMatchObject({ ok: false, status: 403 });
    expect(await mock.saveRun("s1", SAVE, ctx())).toMatchObject({ ok: false, status: 403 });
    expect((await mock.getVariables("s1", ctx())).ok).toBe(true);
  });

  it.each([
    ["forbiddenBinding", "SIMULATION_EXECUTION_NOT_PERMITTED"],
    ["bindingFailed", "VARIABLE_BINDING_UNRESOLVABLE"],
  ] as const)("%s: 반영이 FAILED + %s 와 사용자 안내로 끝난다", async (outcome, errorCode) => {
    const binding = await bindToEnd(createSimulationAssumptionMock({ outcome, delayMs: 0 }));

    expect(binding).toMatchObject({ ok: true, data: { status: "FAILED", errorCode } });
    expect(binding.ok && binding.data.errorMessage).toBeTruthy();
  });

  it.each([
    ["noChanges", { status: "NO_CHANGES" }],
    ["blocked", { status: "BLOCKED" }],
    ["executedReplay", { status: "EXECUTED", savedState: { savedStateId: "saved-mock-1" } }],
    ["executedFailed", { status: "EXECUTED", outcome: "FAILED" }],
  ] as const)("%s: 저장 실행이 200 으로 답한다", async (outcome, expected) => {
    const saved = await createSimulationAssumptionMock({ outcome, delayMs: 0 }).saveRun("s1", SAVE, ctx());

    expect(saved).toMatchObject({ ok: true, data: expected });
  });

  it.each([
    ["runFailed", "SIMULATION_RUN_FAILED"],
    ["publishConflict", "PUBLISH_CONFLICT"],
  ] as const)("%s: Run 이 FAILED + %s 로 끝난다", async (outcome, failureCode) => {
    const mock = createSimulationAssumptionMock({ outcome, delayMs: 0 });
    await mock.saveRun("s1", SAVE, ctx());

    const { run } = await runToEnd(mock, "run-1");

    expect(run).toMatchObject({ ok: true, data: { status: "FAILED", failureCode } });
    expect(run.ok && run.data.failureMessage).toBeTruthy();
  });

  it("delayMs 만큼 기다린 뒤 답한다", async () => {
    vi.useFakeTimers();
    const mock = createSimulationAssumptionMock({ outcome: "success", delayMs: 1500 });
    let answered = false;

    void mock.getVariables("s1", ctx()).then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(1499);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(answered).toBe(true);
  });

  it("요청마다 무엇을 실었는지 남긴다", async () => {
    const mock = createSimulationAssumptionMock({ outcome: "success", delayMs: 0 });

    await mock.saveRun("s1", SAVE, ctx());

    expect(mock.calls).toEqual([{ request: "saveRun", scenarioId: "s1", body: SAVE, tenantId: "7" }]);
  });
});

describe("미연결 어댑터 — 게시 번들의 기본값", () => {
  it("요청을 보내지 않고 모든 요청을 전송 실패로 답한다", async () => {
    // apiClient(axios)는 jsdom 에서 XHR 로 보낸다 — fetch 와 XHR 둘 다 막혀 있어야 요청이 없다
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const xhrSpy = vi.spyOn(XMLHttpRequest.prototype, "open");
    const adapter = UNBOUND_SIMULATION_ASSUMPTION_ADAPTER;

    const results = await Promise.all([
      adapter.getVariables("s1", ctx()),
      adapter.getCandidates("s1", ctx()),
      adapter.updateVariables("s1", { expectedVariableRevision: 1, variables: [] }, ctx()),
      adapter.declareVariable("s1", { label: "x", objectType: "o", property: "p", operation: "SET", value: 1, selector: [] }, ctx()),
      adapter.requestBinding("s1", ctx()),
      adapter.getBinding("s1", "b", ctx()),
      adapter.saveRun("s1", SAVE, ctx()),
      adapter.getRun("r", ctx()),
      adapter.canExecute(ctx()),
    ]);

    for (const result of results) expect(result).toMatchObject({ ok: false, status: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    xhrSpy.mockRestore();
  });

  it("로컬 더미 모드가 아니면 미연결 어댑터를 고른다", () => {
    vi.stubEnv("VITE_AOS_PREVIEW", "");

    expect(simulationAssumptionAdapter()).toBe(UNBOUND_SIMULATION_ASSUMPTION_ADAPTER);
  });

  it("로컬 더미 모드면 목 어댑터를 고른다", () => {
    vi.stubEnv("VITE_AOS_PREVIEW", "mock");

    expect(simulationAssumptionAdapter()).not.toBe(UNBOUND_SIMULATION_ASSUMPTION_ADAPTER);
  });
});
