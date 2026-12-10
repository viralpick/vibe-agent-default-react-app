import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AssumptionAddForm, type AssumptionAddFormProps } from "./AssumptionAddForm";

const candidates = [
  { id: "cost", label: "제품 원가" },
  { id: "price", label: "판매가" },
];

const props = (overrides: Partial<AssumptionAddFormProps> = {}): AssumptionAddFormProps => ({
  candidates,
  candidateId: "cost",
  onCandidateChange: vi.fn(),
  edit: { method: "percent", methods: ["percent", "set"], value: "10", onMethodChange: vi.fn(), onValueChange: vi.fn() },
  onAdd: vi.fn(),
  ...overrides,
});

describe("가정 더하기", () => {
  it("대상을 고르고 가정 추가를 누르면 부르는 쪽에 알린다", async () => {
    const p = props({ candidateId: null });
    const { rerender } = render(<AssumptionAddForm {...p} />);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "대상" }), "판매가");
    expect(p.onCandidateChange).toHaveBeenCalledTimes(1);
    expect(p.onCandidateChange).toHaveBeenCalledWith("price");

    rerender(<AssumptionAddForm {...p} candidateId="price" />);
    await userEvent.click(screen.getByRole("button", { name: "가정 추가" }));
    expect(p.onAdd).toHaveBeenCalledTimes(1);
  });
});

describe("가정 더하기 — 잠김", () => {
  it.each([
    ["대상을 고르기 전", { candidateId: null }],
    ["값이 빈 동안", { edit: { method: "percent", methods: ["percent", "set"], value: "", onMethodChange: vi.fn(), onValueChange: vi.fn() } }],
  ] as const)("%s 에는 가정 추가가 잠긴다", async (_, overrides) => {
    const p = props(overrides as Partial<AssumptionAddFormProps>);
    render(<AssumptionAddForm {...p} />);
    const button = screen.getByRole("button", { name: "가정 추가" });

    await userEvent.click(button);

    expect(button).toBeDisabled();
    expect(p.onAdd).not.toHaveBeenCalled();
  });
});

describe("가정 더하기 — 후보 없음", () => {
  it("더할 수 있는 대상이 없으면 안내를 보이고 고르기 칸과 버튼이 잠긴다", () => {
    render(<AssumptionAddForm {...props({ candidates: [], candidateId: null })} />);

    expect(screen.getByText("더할 수 있는 대상이 없어요")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "대상" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "가정 추가" })).toBeDisabled();
  });
});

describe("가정 더하기 — 목록에 없는 대상", () => {
  it.each([
    ["후보가 비었는데 고른 대상이 남아 있을 때", { candidates: [], candidateId: "cost" }],
    ["고른 대상이 후보 목록에 없을 때", { candidateId: "gone" }],
  ] as const)("%s 에는 고르기 칸이 비어 보이고 가정 추가가 잠긴다", async (_, overrides) => {
    const p = props(overrides as Partial<AssumptionAddFormProps>);
    render(<AssumptionAddForm {...p} />);
    const button = screen.getByRole("button", { name: "가정 추가" });

    await userEvent.click(button);

    expect(screen.getByRole("combobox", { name: "대상" })).toHaveValue("");
    expect(button).toBeDisabled();
    expect(p.onAdd).not.toHaveBeenCalled();
  });
});

describe("가정 더하기 — 고를 수 없는 방법", () => {
  it("방법이 고를 수 있는 목록 밖이면 가정 추가가 잠긴다", async () => {
    const p = props({
      edit: { method: "percent", methods: ["set"], value: "서울", onMethodChange: vi.fn(), onValueChange: vi.fn() },
    });
    render(<AssumptionAddForm {...p} />);

    const button = screen.getByRole("button", { name: "가정 추가" });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(p.onAdd).not.toHaveBeenCalled();
  });
});
