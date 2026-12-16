import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { applySteps, type AssumptionApplyState } from "@/platform/lib/simulationAssumption";
import { RecalculateButton, recalculateAvailability } from "./RecalculateButton";

const warning = "다시 계산하면 이 시나리오를 쓰는 모든 화면의 결과가 바뀌어요. 계산은 몇 분 걸려요.";

describe("[다시 계산] 버튼", () => {
  it("누를 수 있으면 경고와 함께 보이고, 누르면 한 번 알린다", async () => {
    const onRecalculate = vi.fn();
    render(<RecalculateButton availability="ready" onRecalculate={onRecalculate} />);

    await userEvent.click(screen.getByRole("button", { name: "다시 계산" }));

    expect(onRecalculate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(warning)).toBeInTheDocument();
  });
});

describe("[다시 계산] 버튼 — 잠김", () => {
  it("권한이 없으면 잠기고 눌러도 알리지 않으며, 잠김 안내를 버튼 설명으로 가리킨다", async () => {
    const onRecalculate = vi.fn();
    render(<RecalculateButton availability="locked" onRecalculate={onRecalculate} />);
    const button = screen.getByRole("button", { name: "다시 계산" });

    await userEvent.click(button);

    expect(button).toBeDisabled();
    expect(onRecalculate).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleDescription("실행 권한이 있는 사람만 다시 계산할 수 있어요.");
  });
});

describe("[다시 계산] 버튼 — 바꾼 가정 없음", () => {
  it("바꾼 가정이 없으면 잠기고 눌러도 알리지 않으며, 고치면 누를 수 있다는 안내를 버튼 설명으로 가리킨다", async () => {
    const onRecalculate = vi.fn();
    render(<RecalculateButton availability="unchanged" onRecalculate={onRecalculate} />);
    const button = screen.getByRole("button", { name: "다시 계산" });

    await userEvent.click(button);

    expect(button).toBeDisabled();
    expect(onRecalculate).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleDescription("바꾼 가정이 없어요. 가정을 고치면 다시 계산할 수 있어요.");
  });
});

describe("[다시 계산] 버튼 — 계산 중", () => {
  it("계산 중이면 잠기고 '다시 계산 중' 으로 보이며 눌러도 알리지 않는다", async () => {
    const onRecalculate = vi.fn();
    render(<RecalculateButton availability="running" onRecalculate={onRecalculate} />);
    const button = screen.getByRole("button", { name: "다시 계산 중" });

    await userEvent.click(button);

    expect(button).toBeDisabled();
    expect(onRecalculate).not.toHaveBeenCalled();
  });
});

describe("recalculateAvailability — 버튼을 열지 정하는 순서", () => {
  const idle: AssumptionApplyState = { stage: "idle" };
  const running: AssumptionApplyState = { stage: "running", steps: [] };
  const uncomputed: AssumptionApplyState = { stage: "idle", uncomputed: true };
  const message = "계산 중 오류가 나서 저장하지 못했어요.";
  const failedAt = (key: "apply" | "compute" | "refresh"): AssumptionApplyState => ({
    stage: "failed",
    steps: applySteps({}, { key, status: "failed" }),
    message,
  });
  const failed = failedAt("compute");
  // 가정 저장(PATCH · POST)이 실패하면 서버에 남은 것이 없다
  const saveFailed: AssumptionApplyState = { ...(failedAt("apply") as Extract<AssumptionApplyState, { stage: "failed" }>), nothingSaved: true };
  // 값 오류는 요청 없이 끝나 실패한 단계가 없다
  const valueError: AssumptionApplyState = { stage: "failed", steps: applySteps({}), message: "값을 true 또는 false 로 적어 주세요." };

  it.each([
    ["계산 중이면 권한 · 편집과 상관없이 running", running, true, true, "running"],
    ["권한이 없으면 편집이 있어도 locked", idle, false, true, "locked"],
    ["권한이 없으면 직전 실행이 실패했어도 locked", failed, false, false, "locked"],
    ["바꾼 가정이 있으면 ready", idle, true, true, "ready"],
    ["바꾼 가정이 없으면 unchanged", idle, true, false, "unchanged"],
    ["직전 계산이 실패했으면 바꾼 가정이 없어도 ready", failed, true, false, "ready"],
    ["직전 반영이 실패했으면 바꾼 가정이 없어도 ready", failedAt("apply"), true, false, "ready"],
    ["가정 저장이 실패해 서버에 남은 것이 없으면 바꾼 가정이 없을 때 unchanged", saveFailed, true, false, "unchanged"],
    ["가정 저장이 실패해도 고친 가정이 그대로 있으면 ready", saveFailed, true, true, "ready"],
    ["값 오류로 요청 없이 끝났으면 바꾼 가정이 없을 때 unchanged", valueError, true, false, "unchanged"],
    ["저장본이 생긴 뒤 새로 고침만 실패했으면 바꾼 가정이 없을 때 unchanged", failedAt("refresh"), true, false, "unchanged"],
    // AOS-9979 — 반영됐지만 계산되지 않은 가정이 서버에 남아 있으면 편집이 없어도 다시 계산할 길을 연다
    ["반영만 되고 계산되지 않은 가정이 있으면 바꾼 가정이 없어도 ready", uncomputed, true, false, "ready"],
    ["계산되지 않은 가정이 있어도 권한이 없으면 locked", uncomputed, false, false, "locked"],
    // 결과 문구를 보이는 동안에는 잠근다 — 같은 가정으로 다시 눌러도 같은 결과다. 새로 고친 뒤에야 계산되지 않은 가정으로 연다
    ["바뀐 결과 없음을 보이는 동안에는 바꾼 가정이 없을 때 unchanged", { stage: "no_changes" }, true, false, "unchanged"],
    ["막힘을 보이는 동안에는 바꾼 가정이 없을 때 unchanged", { stage: "blocked" }, true, false, "unchanged"],
  ] as const)("%s", (_, state, canExecute, changed, expected) => {
    expect(recalculateAvailability(state, canExecute, changed)).toBe(expected);
  });
});
