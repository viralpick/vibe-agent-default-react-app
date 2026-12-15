import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AssumptionApplyStatus, type AssumptionApplyStep } from "./AssumptionApplyStatus";

const stepLines = () => within(screen.getByRole("list")).getAllByRole("listitem").map((li) => li.textContent);

describe("적용 상태 — 계산 중", () => {
  it("안내 글과 세 단계를 Ask 패널과 같은 이름 · 순서로 보인다", () => {
    const steps: AssumptionApplyStep[] = [
      { key: "apply", status: "done", elapsedMs: 1200 },
      { key: "compute", status: "running" },
      { key: "refresh", status: "pending" },
    ];
    render(<AssumptionApplyStatus state={{ stage: "running", steps }} />);

    expect(screen.getByText("계산 중이에요. 끝나면 대시보드가 새 결과로 바뀌어요.")).toBeInTheDocument();
    expect(stepLines()).toEqual(["가정 추가 · 반영1초", "저장 실행 · 계산 중", "대시보드 새로 고치기"]);
  });
});

describe("적용 상태 — 단계 이름과 시간", () => {
  it("계산 단계가 끝나면 진행 중 이름을 쓰지 않는다", () => {
    const steps: AssumptionApplyStep[] = [
      { key: "apply", status: "done" },
      { key: "compute", status: "done" },
      { key: "refresh", status: "running" },
    ];
    render(<AssumptionApplyStatus state={{ stage: "running", steps }} />);

    expect(screen.getByText("저장 실행 · 계산")).toBeInTheDocument();
    expect(screen.queryByText("저장 실행 · 계산 중")).not.toBeInTheDocument();
  });

  it("시간이 없는 단계는 이름만 보인다", () => {
    const steps: AssumptionApplyStep[] = [
      { key: "apply", status: "done" },
      { key: "compute", status: "running" },
      { key: "refresh", status: "pending" },
    ];
    render(<AssumptionApplyStatus state={{ stage: "running", steps }} />);

    expect(stepLines()[0]).toBe("가정 추가 · 반영");
  });
});

describe("적용 상태 — 실패", () => {
  const failedSteps: AssumptionApplyStep[] = [
    { key: "apply", status: "done", elapsedMs: 1000 },
    { key: "compute", status: "failed" },
    { key: "refresh", status: "pending" },
  ];

  it("서버 오류 글이 있으면 그대로 보이고, 실패한 단계에 실패 표시가 있다", () => {
    render(<AssumptionApplyStatus state={{ stage: "failed", steps: failedSteps, message: "Run 이 실패했습니다" }} />);

    expect(screen.getByText("Run 이 실패했습니다")).toBeInTheDocument();
    const computeLine = screen.getAllByRole("listitem")[1];
    expect(within(computeLine).getByRole("img", { name: "실패" })).toBeInTheDocument();
  });

  it("서버 오류 글이 없으면 기본 문구를 보인다", () => {
    render(<AssumptionApplyStatus state={{ stage: "failed", steps: failedSteps, message: null }} />);

    expect(screen.getByText("다시 계산하지 못했어요. 잠시 후 다시 시도해 주세요.")).toBeInTheDocument();
  });

  it("새로 고치기 단계만 실패하고 서버 오류 글이 없으면 계산은 끝났다고 알린다", () => {
    const steps: AssumptionApplyStep[] = [
      { key: "apply", status: "done" },
      { key: "compute", status: "done" },
      { key: "refresh", status: "failed" },
    ];
    render(<AssumptionApplyStatus state={{ stage: "failed", steps, message: null }} />);

    expect(screen.getByText("계산은 끝났어요. 화면을 새로 고쳐 결과를 확인해 주세요.")).toBeInTheDocument();
    expect(screen.queryByText("다시 계산하지 못했어요. 잠시 후 다시 시도해 주세요.")).not.toBeInTheDocument();
  });
});

describe("적용 상태 — 끝남", () => {
  const doneSteps: AssumptionApplyStep[] = [
    { key: "apply", status: "done", elapsedMs: 1000 },
    { key: "compute", status: "done", elapsedMs: 100000 },
    { key: "refresh", status: "done", elapsedMs: 11000 },
  ];

  it("단계를 접고 단계 수와 걸린 시간만 보인다", () => {
    render(<AssumptionApplyStatus state={{ stage: "done", steps: doneSteps, elapsedMs: 112000 }} />);

    const summary = screen.getByRole("button", { name: "3단계 · 1분 52초" });
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("가정 추가 · 반영")).not.toBeInTheDocument();
  });
});

describe("적용 상태 — 끝난 단계 펼치기", () => {
  it("접힌 요약을 누르면 단계가 펼쳐진다", async () => {
    const steps: AssumptionApplyStep[] = [
      { key: "apply", status: "done", elapsedMs: 1000 },
      { key: "compute", status: "done", elapsedMs: 100000 },
      { key: "refresh", status: "done", elapsedMs: 11000 },
    ];
    render(<AssumptionApplyStatus state={{ stage: "done", steps, elapsedMs: 112000 }} />);

    await userEvent.click(screen.getByRole("button", { name: "3단계 · 1분 52초" }));

    expect(screen.getByRole("button", { name: "3단계 · 1분 52초" })).toHaveAttribute("aria-expanded", "true");
    expect(stepLines()).toEqual(["가정 추가 · 반영1초", "저장 실행 · 계산1분 40초", "대시보드 새로 고치기11초"]);
  });
});

describe("적용 상태 — 결과 요약", () => {
  const steps: AssumptionApplyStep[] = [
    { key: "apply", status: "done" },
    { key: "compute", status: "done" },
    { key: "refresh", status: "done" },
  ];
  const summary = "기준값과 달라진 칸 2개 → 3개";

  it("달라진 칸 수가 있으면 결과 요약 문장을 보인다", () => {
    render(<AssumptionApplyStatus state={{ stage: "done", steps, elapsedMs: 3000, changedCount: { before: 2, after: 3 } }} />);

    expect(screen.getByText(summary)).toBeInTheDocument();
  });

  it("달라진 칸 수가 없으면 결과 요약 문장을 보이지 않는다", () => {
    render(<AssumptionApplyStatus state={{ stage: "done", steps, elapsedMs: 3000 }} />);

    expect(screen.queryByText(/기준값과 달라진 칸/)).not.toBeInTheDocument();
  });
});

describe("적용 상태 — 앱 화면에만 있는 결과", () => {
  it.each([
    ["conflict", "다른 사람이 먼저 가정을 바꿨어요. 바뀐 가정을 확인한 뒤 다시 계산해 주세요."],
    ["forbidden", "다시 계산할 권한이 없어요. 실행 권한은 관리자에게 요청해 주세요."],
    ["no_changes", "이번에 바꾼 가정을 쓰는 계산이 없어 새로 계산하지 않았어요."],
    ["blocked", "지금 가정으로는 계산할 수 없어요. 가정을 고친 뒤 다시 계산해 주세요."],
  ] as const)("%s 이면 안내 문구만 보이고 단계 목록은 없다", (stage, text) => {
    render(<AssumptionApplyStatus state={{ stage }} />);

    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it.each([
    ["no_changes", "이번에 바꾼 가정을 쓰는 계산이 없어 새로 계산하지 않았어요."],
    ["blocked", "지금 가정으로는 계산할 수 없어요. 가정을 고친 뒤 다시 계산해 주세요."],
  ] as const)("%s 에 단계 목록을 넘기면 가정 반영까지 끝난 단계와 문구를 함께 보인다", (stage, text) => {
    const steps: AssumptionApplyStep[] = [
      { key: "apply", status: "done", elapsedMs: 800 },
      { key: "compute", status: "pending" },
      { key: "refresh", status: "pending" },
    ];
    render(<AssumptionApplyStatus state={{ stage, steps }} />);

    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(stepLines()).toEqual(["가정 추가 · 반영1초", "저장 실행 · 계산", "대시보드 새로 고치기"]);
    expect(within(screen.getAllByRole("listitem")[0]).getByRole("img", { name: "끝남" })).toBeInTheDocument();
  });

  it("대기 상태는 아무것도 그리지 않는다", () => {
    const { container } = render(<AssumptionApplyStatus state={{ stage: "idle" }} />);

    expect(container).toBeEmptyDOMElement();
  });
});
