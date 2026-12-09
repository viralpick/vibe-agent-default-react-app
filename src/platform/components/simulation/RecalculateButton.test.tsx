import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RecalculateButton } from "./RecalculateButton";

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
