import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSimulationAssumptionMock,
  type SimulationAssumptionMockOutcome,
} from "@/platform/api/simulationAssumptionMock";
import { useApplyAssumptions, useSimulationAssumptions, useSimulationCanExecute } from "@/platform/hooks/useSimulationAssumptions";
import { useSimulationSavedStates, type SimulationSavedStateSummary } from "@/platform/hooks/useSimulationResult";
import { hasAssumptionChanges, type SimulationAssumptionAdapter } from "@/platform/lib/simulationAssumption";
import type { AssumptionMethod } from "./assumptionText";
import { AssumptionApplyStatus } from "./AssumptionApplyStatus";
import { AssumptionCard } from "./AssumptionCard";
import { RecalculateButton, recalculateAvailability } from "./RecalculateButton";

// 앱이 FE-1 부품과 가정 hook 을 어떻게 잇는지 보이는 조합 — 템플릿에는 조합 패널을 두지 않고 테스트 안에만 둔다 (AOS-9764)

let adapter: SimulationAssumptionAdapter;
vi.mock("@/platform/api/simulationAssumptionApi", () => ({ simulationAssumptionAdapter: () => adapter }));
// 저장본 고르기 hook 이 읽는 목록 — 서버의 저장본 목록(server.savedStates)을 목록 응답 모양으로 돌려준다
const listClient = {
  get: (path: string) =>
    path === "/simulation/saved-states"
      ? Promise.resolve({ data: { data: { savedStates: server.savedStates.map(catalogItemOf) } } })
      : Promise.reject(new Error(`예상하지 않은 조회 ${path}`)),
};
vi.mock("@/platform/api/api.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/api/api.client")>()),
  useApiClient: () => listClient,
}));

function catalogItemOf(item: SimulationSavedStateSummary) {
  return {
    savedStateId: item.id,
    savedStateName: item.name,
    sequenceNo: item.sequenceNo,
    scenarioId: item.scenarioId,
    scenarioName: item.scenarioName,
    createdAt: item.savedAt,
    ruleSetVersion: item.ruleSetVersion,
    isCurrent: item.isCurrent,
    variablePlanHash: item.variablePlanHash,
  };
}

const RULE_SET = { id: "rule-set-1" };

function summary(id: string): SimulationSavedStateSummary {
  return { id, name: null, sequenceNo: 1, scenarioId: "s1", scenarioName: "시나리오", savedAt: "2026-12-14T00:00:00Z", ruleSetVersion: 1, isCurrent: false, variablePlanHash: null };
}

/**
 * 서버의 가정 계획과 저장본 목록 (AOS-9979). 반영이 성공하면 시나리오 계획이 바뀌고, 계산이 저장본을 만들면 그때의 계획으로 계산한
 * 저장본이 현재가 된다. planHash 가 undefined 면 계획을 보내지 않는 구버전 서버다
 */
interface PlanServer {
  planHash?: string | null;
  savedStates: SimulationSavedStateSummary[];
  /** 가정 목록을 읽은 횟수 */
  variableReads?: number;
}
let server: PlanServer;

function withPlan(base: SimulationAssumptionAdapter): SimulationAssumptionAdapter {
  const saved = (savedStateId: string) => {
    const others = server.savedStates.filter((item) => item.id !== savedStateId).map((item) => ({ ...item, isCurrent: false }));
    server.savedStates = [{ ...summary(savedStateId), isCurrent: true, variablePlanHash: server.planHash ?? null }, ...others];
  };
  return {
    ...base,
    getVariables: async (scenarioId, ctx) => {
      server.variableReads = (server.variableReads ?? 0) + 1;
      const result = await base.getVariables(scenarioId, ctx);
      return result.ok && server.planHash !== undefined ? { ...result, data: { ...result.data, variablePlanHash: server.planHash } } : result;
    },
    getBinding: async (scenarioId, bindingId, ctx) => {
      const result = await base.getBinding(scenarioId, bindingId, ctx);
      if (result.ok && result.data.status === "SUCCEEDED" && server.planHash !== undefined) server.planHash = result.data.planHash;
      return result;
    },
    saveRun: async (scenarioId, body, ctx) => {
      const result = await base.saveRun(scenarioId, body, ctx);
      if (result.ok && result.data.status === "EXECUTED" && result.data.savedState) saved(result.data.savedState.savedStateId);
      return result;
    },
    getRun: async (runId, ctx) => {
      const result = await base.getRun(runId, ctx);
      if (result.ok && result.data.status === "SUCCESS" && result.data.savedStateId) saved(result.data.savedStateId);
      return result;
    },
  };
}

function AssumptionPanel({ scenarioId }: { scenarioId: string }) {
  const [savedStates, setSavedStates] = useState<SimulationSavedStateSummary[]>(() => server.savedStates);
  const picker = { savedStates, status: "success" as const, refetch: () => setSavedStates(server.savedStates) };
  const assumptions = useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId });
  const permission = useSimulationCanExecute({ tenantId: "7" });
  const apply = useApplyAssumptions(RULE_SET, { tenantId: "7", scenarioId, picker, assumptions });
  const [edits, setEdits] = useState<Record<string, { method: AssumptionMethod; value: string }>>({});

  const change = { updated: Object.entries(edits).map(([variableId, edit]) => ({ variableId, ...edit })), created: [] };
  const recalculate = () => apply.run(change, { name: null, expectedVariableRevision: assumptions.revision ?? 0 });
  const availability = recalculateAvailability(apply.state, permission.canExecute, hasAssumptionChanges(change, assumptions.variables));

  return (
    <div>
      {assumptions.variables.map((assumption) => {
        if (assumption.methods.length === 0) {
          return <AssumptionCard key={assumption.id} target={assumption.target} condition={assumption.condition} method={assumption.method} value={assumption.value} />;
        }
        const edit = edits[assumption.id] ?? { method: assumption.method as AssumptionMethod, value: assumption.value };
        const change = (next: Partial<typeof edit>) => setEdits((prev) => ({ ...prev, [assumption.id]: { ...edit, ...next } }));
        return (
          <AssumptionCard
            key={assumption.id}
            target={assumption.target}
            condition={assumption.condition}
            edit={{ ...edit, methods: assumption.methods, onMethodChange: (method) => change({ method }), onValueChange: (value) => change({ value }) }}
          />
        );
      })}
      <RecalculateButton availability={availability} onRecalculate={recalculate} />
      <AssumptionApplyStatus state={apply.state} />
    </div>
  );
}

/** 시간을 조금씩 넘기며 그때마다 보인 안내 글을 모은다 */
async function advance(ms: number, seen: Set<string>) {
  for (let passed = 0; passed < ms; passed += 100) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const status = screen.queryByRole("status");
    if (status?.textContent) seen.add(status.textContent);
  }
}

async function renderPanel(outcome: SimulationAssumptionMockOutcome) {
  adapter = withPlan(createSimulationAssumptionMock({ outcome, delayMs: 0 }));
  const view = render(<AssumptionPanel scenarioId="s1" />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return view;
}

function recalculate() {
  fireEvent.click(screen.getByRole("button", { name: "다시 계산" }));
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  server = { savedStates: [] };
});

afterEach(() => {
  vi.useRealTimers();
});

describe("가정을 고쳐 다시 계산하는 화면 — 바꾼 가정이 없을 때", () => {
  it("처음에는 고친 것이 없어 버튼이 잠기고, 값을 고치면 열리며, 서버 값으로 되돌리면 다시 잠긴다", async () => {
    await renderPanel("success");
    const button = screen.getByRole("button", { name: "다시 계산" });
    const original = (screen.getAllByLabelText("값")[0] as HTMLInputElement).value;

    expect(button).toBeDisabled();
    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: "10" } });
    expect(button).toBeEnabled();
    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: original } });
    expect(button).toBeDisabled();
  });

  it("계산이 실패하면 가정은 이미 반영돼 서버 값과 같아도 같은 가정으로 다시 계산할 수 있다", async () => {
    await renderPanel("runFailed");

    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: "10" } });
    recalculate();
    await advance(10_000, new Set());

    expect(screen.getByRole("status")).toHaveTextContent("계산 중 오류가 나서 저장하지 못했어요.");
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeEnabled();
  });
});

describe("가정을 고쳐 다시 계산하는 화면 — 가정 저장 실패", () => {
  it("가정 저장이 실패하면 서버 가정은 그대로라, 편집을 서버 값으로 되돌리면 버튼이 잠긴다", async () => {
    await renderPanel("success");
    adapter = { ...adapter, updateVariables: () => Promise.resolve({ ok: false, status: 500, code: null, message: "Request failed" }) };
    const original = (screen.getAllByLabelText("값")[0] as HTMLInputElement).value;

    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: "10" } });
    recalculate();
    await advance(1_000, new Set());

    expect(screen.getByRole("button", { name: "다시 계산" })).toBeEnabled();
    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: original } });
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeDisabled();
  });

  it("가정은 저장됐고 반영 접수만 실패했으면, 서버 값과 같아도 같은 가정으로 다시 계산할 수 있다", async () => {
    await renderPanel("success");
    adapter = { ...adapter, requestBinding: () => Promise.resolve({ ok: false, status: 500, code: null, message: "Request failed" }) };

    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: "10" } });
    recalculate();
    await advance(1_000, new Set());

    expect(screen.getByRole("button", { name: "다시 계산" })).toBeEnabled();
  });
});

describe("가정을 고쳐 다시 계산하는 화면", () => {
  it("값을 고쳐 다시 계산하면 세 단계를 차례로 보이고, 끝나면 접힌 요약을 보인다", async () => {
    await renderPanel("success");
    expect(screen.getByText("제품 · 원가")).toBeInTheDocument();
    expect(screen.getByText("판매가 10,000~50,000 사이")).toBeInTheDocument();

    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: "10" } });
    expect(screen.getByText("% 조정 · +10%")).toBeInTheDocument();
    recalculate();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("button", { name: "다시 계산 중" })).toBeDisabled();

    const seen = new Set<string>();
    await advance(10_000, seen);

    const texts = [...seen].join("\n");
    expect(texts).toContain("가정 추가 · 반영");
    expect(texts).toContain("저장 실행 · 계산 중");
    expect(texts).toContain("대시보드 새로 고치기");
    expect(screen.getByRole("button", { name: /3단계 · \d+초/ })).toHaveAttribute("aria-expanded", "false");
    // 끝나면 가정을 다시 읽어 서버 값이 고친 값과 같아지므로, 더 고치기 전까지 버튼이 잠긴다
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "다시 계산" })).toHaveAccessibleDescription("바꾼 가정이 없어요. 가정을 고치면 다시 계산할 수 있어요.");
  });

  it.each([
    ["conflict", "다른 사람이 먼저 가정을 바꿨어요. 바뀐 가정을 확인한 뒤 다시 계산해 주세요.", false],
    ["forbidden", "다시 계산할 권한이 없어요. 실행 권한은 관리자에게 요청해 주세요.", false],
    ["noChanges", "이번에 바꾼 가정을 쓰는 계산이 없어 새로 계산하지 않았어요.", true],
    ["blocked", "지금 가정으로는 계산할 수 없어요. 가정을 고친 뒤 다시 계산해 주세요.", true],
    ["runFailed", "계산 중 오류가 나서 저장하지 못했어요.", true],
  ] as const)("%s 면 그 결과의 문구를 보인다", async (outcome, text, withSteps) => {
    await renderPanel(outcome);

    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: "10" } });
    recalculate();
    await advance(10_000, new Set());

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(text);
    expect(status.querySelector("ol") !== null).toBe(withSteps);
  });
});

describe("가정을 고쳐 다시 계산하는 화면 — 새로 고친 뒤 (AOS-9979)", () => {
  /** 계산을 한 번 마친 서버 — 시나리오 계획과 현재 저장본이 같은 계획이다 */
  function computedServer() {
    server = { planHash: "plan-hash-0", savedStates: [{ ...summary("saved-0"), isCurrent: true, variablePlanHash: "plan-hash-0" }] };
  }

  async function recalculateWithEdit(seen = new Set<string>()) {
    fireEvent.change(screen.getAllByLabelText("값")[0], { target: { value: "10" } });
    recalculate();
    await advance(10_000, seen);
  }

  /** 페이지를 새로 고친 것처럼 화면을 내리고 다시 연다. 이어받을 기록은 남기지 않는다 */
  async function reload(view: ReturnType<typeof render>, outcome: SimulationAssumptionMockOutcome) {
    view.unmount();
    sessionStorage.clear();
    return renderPanel(outcome);
  }

  it("계산이 실패한 뒤 새로 고치면 바꾼 가정이 없어도 다시 계산할 수 있고, 계산이 끝나면 잠긴다", async () => {
    computedServer();
    const view = await renderPanel("runFailed");
    await recalculateWithEdit();

    const reloaded = await reload(view, "success");
    const button = screen.getByRole("button", { name: "다시 계산" });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAccessibleDescription();

    recalculate();
    await advance(10_000, new Set());

    expect(screen.getByRole("button", { name: /3단계 · \d+초/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeDisabled();
    await reload(reloaded, "success");
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeDisabled();
  });

  it.each([
    ["noChanges", "이번에 바꾼 가정을 쓰는 계산이 없어 새로 계산하지 않았어요.", false],
    ["blocked", "지금 가정으로는 계산할 수 없어요. 가정을 고친 뒤 다시 계산해 주세요.", false],
    ["runFailed", "계산 중 오류가 나서 저장하지 못했어요.", true],
  ] as const)("%s 로 끝나 계획이 갈려도 결과 문구를 보이는 동안은 그 결과대로 판정하고, 새로 고친 뒤에야 연다", async (outcome, text, enabledWhileShown) => {
    computedServer();
    const view = await renderPanel(outcome);
    await recalculateWithEdit();

    expect(server.planHash).not.toBe("plan-hash-0");
    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(screen.getByRole("button", { name: "다시 계산" }).hasAttribute("disabled")).toBe(!enabledWhileShown);

    await reload(view, "success");

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeEnabled();
  });

  it("계산이 끝난 뒤 새로 고치면 바꾼 가정이 없을 때 잠겨 있다", async () => {
    computedServer();
    const view = await renderPanel("success");
    await recalculateWithEdit();

    await reload(view, "success");

    expect(screen.getByRole("button", { name: "다시 계산" })).toBeDisabled();
  });

  it("이 화면의 계산이 현재 저장본을 바꾼 것으로는 가정을 따로 다시 읽지 않는다 — 끝날 때 한 번만 읽는다", async () => {
    computedServer();
    await renderPanel("success");
    expect(server.variableReads).toBe(1);

    await recalculateWithEdit();

    expect(server.savedStates[0]).toMatchObject({ id: "saved-mock-1", isCurrent: true });
    expect(server.variableReads).toBe(2);
  });

  it("구버전 서버(계획을 보내지 않음)에서는 계산이 실패한 뒤 새로 고치면 지금처럼 잠긴다", async () => {
    const view = await renderPanel("runFailed");
    await recalculateWithEdit();

    await reload(view, "success");

    expect(screen.getByRole("button", { name: "다시 계산" })).toBeDisabled();
  });

  it("반영이 실패하면 서버 계획이 그대로라 새로 고친 뒤 잠긴다 — 반영 실패는 다시 계산할 계획이 없다", async () => {
    computedServer();
    const view = await renderPanel("bindingFailed");
    await recalculateWithEdit();

    await reload(view, "success");

    expect(screen.getByRole("button", { name: "다시 계산" })).toBeDisabled();
  });
});

describe("저장본 드롭다운을 둔 화면 — 다시 계산이 끝나면 최신 저장본을 보인다 (AOS-10055)", () => {
  const EDIT_COST = { updated: [{ variableId: "variable-cost", method: "percent" as const, value: "10" }], created: [] };
  /** 렌더마다 본 진행 단계와 드롭다운이 가리킨 저장본 */
  let renders: { stage: string; selected: string | null }[];

  /** 앱 화면처럼 고르기 hook 을 드롭다운과 다시 계산 hook 에 함께 쓴다. alsoSelectOnDone 은 옛 가이드대로 앱 코드도 되돌리는 화면이다 */
  function SavedStatePanel({ alsoSelectOnDone = false }: { alsoSelectOnDone?: boolean }) {
    const picker = useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1" });
    const assumptions = useSimulationAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1" });
    const apply = useApplyAssumptions(RULE_SET, { tenantId: "7", scenarioId: "s1", picker, assumptions });
    const { stage } = apply.state;
    const { select } = picker;
    useEffect(() => {
      if (alsoSelectOnDone && stage === "done") select(null);
    }, [alsoSelectOnDone, stage, select]);
    renders.push({ stage, selected: picker.selected?.id ?? null });

    return (
      <div>
        <select aria-label="저장본" value={picker.selected?.id ?? ""} onChange={(event) => picker.select(event.target.value)}>
          {picker.savedStates.map((item) => (
            <option key={item.id} value={item.id}>
              {item.id}
            </option>
          ))}
        </select>
        <p>{picker.followsLatest ? "최신 저장본을 보는 중" : "고른 저장본을 보는 중"}</p>
        <button type="button" onClick={() => apply.run(EDIT_COST, { name: null, expectedVariableRevision: assumptions.revision ?? 0 })}>
          저장본 다시 계산
        </button>
      </div>
    );
  }

  async function renderSavedStatePanel(props: { alsoSelectOnDone?: boolean } = {}) {
    adapter = withPlan(createSimulationAssumptionMock({ outcome: "success", delayMs: 0 }));
    server.savedStates = [{ ...summary("saved-2"), isCurrent: true }, summary("saved-1")];
    renders = [];
    render(<SavedStatePanel {...props} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  function dropdown() {
    return screen.getByLabelText("저장본") as HTMLSelectElement;
  }

  async function recalculateAndWait() {
    fireEvent.click(screen.getByRole("button", { name: "저장본 다시 계산" }));
    await advance(10_000, new Set());
  }

  it("옛 저장본을 고른 채 다시 계산하면, 끝나는 렌더부터 드롭다운이 방금 만든 저장본을 가리킨다", async () => {
    await renderSavedStatePanel();
    fireEvent.change(dropdown(), { target: { value: "saved-1" } });
    expect(screen.getByText("고른 저장본을 보는 중")).toBeInTheDocument();

    await recalculateAndWait();

    expect(renders.some((seen) => seen.stage === "done")).toBe(true);
    expect(dropdown().value).toBe("saved-mock-1");
    expect(screen.getByText("최신 저장본을 보는 중")).toBeInTheDocument();
    expect(renders.filter((seen) => seen.stage === "done").map((seen) => seen.selected)).not.toContain("saved-1");
  });

  it("최신을 따라가던 화면은 끝난 뒤에도 방금 만든 저장본을 가리킨다", async () => {
    await renderSavedStatePanel();
    expect(dropdown().value).toBe("saved-2");

    await recalculateAndWait();

    expect(renders.some((seen) => seen.stage === "done")).toBe(true);
    expect(dropdown().value).toBe("saved-mock-1");
    expect(screen.getByText("최신 저장본을 보는 중")).toBeInTheDocument();
  });

  it("옛 가이드대로 앱 코드도 끝날 때 최신으로 되돌려도 결과가 같다", async () => {
    await renderSavedStatePanel({ alsoSelectOnDone: true });
    fireEvent.change(dropdown(), { target: { value: "saved-1" } });

    await recalculateAndWait();

    expect(dropdown().value).toBe("saved-mock-1");
    expect(screen.getByText("최신 저장본을 보는 중")).toBeInTheDocument();
    expect(renders.at(-1)).toEqual({ stage: "done", selected: "saved-mock-1" });
  });
});
