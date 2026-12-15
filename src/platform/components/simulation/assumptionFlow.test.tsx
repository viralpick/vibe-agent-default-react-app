import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSimulationAssumptionMock,
  type SimulationAssumptionMockOutcome,
} from "@/platform/api/simulationAssumptionMock";
import { useApplyAssumptions, useSimulationAssumptions, useSimulationCanExecute } from "@/platform/hooks/useSimulationAssumptions";
import type { SimulationSavedStateSummary } from "@/platform/hooks/useSimulationResult";
import type { SimulationAssumptionAdapter } from "@/platform/lib/simulationAssumption";
import type { AssumptionMethod } from "./assumptionText";
import { AssumptionApplyStatus } from "./AssumptionApplyStatus";
import { AssumptionCard } from "./AssumptionCard";
import { RecalculateButton } from "./RecalculateButton";

// 앱이 FE-1 부품과 가정 hook 을 어떻게 잇는지 보이는 조합 — 템플릿에는 조합 패널을 두지 않고 테스트 안에만 둔다 (AOS-9764)

let adapter: SimulationAssumptionAdapter;
vi.mock("@/platform/api/simulationAssumptionMock", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/api/simulationAssumptionMock")>()),
  simulationAssumptionAdapter: () => adapter,
}));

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

  const recalculate = () =>
    apply.run(
      { updated: Object.entries(edits).map(([variableId, edit]) => ({ variableId, ...edit })), created: [] },
      { name: null, expectedVariableRevision: assumptions.revision ?? 0 },
    );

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
      <RecalculateButton
        availability={apply.state.stage === "running" ? "running" : permission.canExecute ? "ready" : "locked"}
        onRecalculate={recalculate}
      />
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
    expect(screen.getByRole("button", { name: "다시 계산" })).toBeEnabled();
  });

  it.each([
    ["conflict", "다른 사람이 먼저 가정을 바꿨어요. 바뀐 가정을 확인한 뒤 다시 계산해 주세요.", false],
    ["forbidden", "다시 계산할 권한이 없어요. 실행 권한은 관리자에게 요청해 주세요.", false],
    ["noChanges", "바뀐 가정이 없어 새로 계산하지 않았어요.", true],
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
