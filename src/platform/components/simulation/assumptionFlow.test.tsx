import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSimulationAssumptionMock,
  type SimulationAssumptionMockOutcome,
} from "@/platform/api/simulationAssumptionMock";
import { useApplyAssumptions, useSimulationAssumptions, useSimulationCanExecute } from "@/platform/hooks/useSimulationAssumptions";
import type { SimulationSavedStateSummary } from "@/platform/hooks/useSimulationResult";
import { hasAssumptionChanges, type SimulationAssumptionAdapter } from "@/platform/lib/simulationAssumption";
import type { AssumptionMethod } from "./assumptionText";
import { AssumptionApplyStatus } from "./AssumptionApplyStatus";
import { AssumptionCard } from "./AssumptionCard";
import { RecalculateButton, recalculateAvailability } from "./RecalculateButton";

// 앱이 FE-1 부품과 가정 hook 을 어떻게 잇는지 보이는 조합 — 템플릿에는 조합 패널을 두지 않고 테스트 안에만 둔다 (AOS-9764)

let adapter: SimulationAssumptionAdapter;
vi.mock("@/platform/api/simulationAssumptionApi", () => ({ simulationAssumptionAdapter: () => adapter }));

const RULE_SET = { id: "rule-set-1" };

function summary(id: string): SimulationSavedStateSummary {
  return { id, name: null, sequenceNo: 1, scenarioId: "s1", scenarioName: "시나리오", savedAt: "2026-12-14T00:00:00Z", ruleSetVersion: 1 };
}

function AssumptionPanel({ scenarioId }: { scenarioId: string }) {
  const [savedStates, setSavedStates] = useState<SimulationSavedStateSummary[]>([]);
  const picker = { savedStates, status: "success" as const, refetch: () => setSavedStates([summary("saved-mock-1")]) };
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
  adapter = createSimulationAssumptionMock({ outcome, delayMs: 0 });
  render(<AssumptionPanel scenarioId="s1" />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

function recalculate() {
  fireEvent.click(screen.getByRole("button", { name: "다시 계산" }));
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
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
