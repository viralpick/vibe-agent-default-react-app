import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AssumptionCard, type AssumptionEditFields } from "./AssumptionCard";

const fieldValue = (name: string) => screen.getByText(name, { selector: "dt" }).nextElementSibling?.textContent;

describe("가정 카드", () => {
  it("Ask 패널과 같은 대상 · 방법 · 조건 칸과 지금 값 덧말로 보인다", () => {
    render(<AssumptionCard target="제품 원가" method="percent" value="10" condition="카테고리 = A" current="5,000" />);

    expect(fieldValue("대상")).toBe("제품 원가");
    expect(fieldValue("방법")).toBe("% 조정 · +10%지금 5,000");
    expect(fieldValue("조건")).toBe("카테고리 = A");
  });

  it("지금 값이 비어 있으면 덧말을 붙이지 않는다", () => {
    render(<AssumptionCard target="제품 원가" method="percent" value="10" condition="카테고리 = A" current="" />);

    expect(fieldValue("방법")).toBe("% 조정 · +10%");
  });
});

const editFields = (overrides: Partial<AssumptionEditFields> = {}): AssumptionEditFields => ({
  method: "percent",
  methods: ["percent", "set"],
  value: "10",
  onMethodChange: vi.fn(),
  onValueChange: vi.fn(),
  ...overrides,
});

describe("가정 카드 — 편집 칸", () => {
  it("방법과 값을 바꾸면 부르는 쪽에 알리고, 칸의 값은 스스로 바꾸지 않는다", async () => {
    const edit = editFields();
    render(<AssumptionCard target="제품 원가" condition="카테고리 = A" edit={edit} />);

    await userEvent.type(screen.getByRole("textbox", { name: "값" }), "5");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "방법" }), "값으로 고정");

    expect(edit.onValueChange).toHaveBeenCalledWith("105");
    expect(screen.getByRole("textbox", { name: "값" })).toHaveValue("10");
    expect(edit.onMethodChange).toHaveBeenCalledWith("set");
  });
});

describe("가정 카드 — 숫자가 아닌 대상과 읽기 전용", () => {
  it("고를 수 있는 방법이 값으로 고정뿐이면 선택지도 하나다", () => {
    render(
      <AssumptionCard target="등급" condition="전체" edit={editFields({ method: "set", methods: ["set"], value: "B" })} />,
    );

    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["값으로 고정"]);
  });

  it("숫자 대상(% 조정을 고를 수 있음)에만 숫자 키패드를 띄운다", () => {
    const { unmount } = render(
      <AssumptionCard target="등급" condition="전체" edit={editFields({ method: "set", methods: ["set"], value: "B" })} />,
    );
    expect(screen.getByRole("textbox", { name: "값" })).not.toHaveAttribute("inputmode");
    unmount();

    render(<AssumptionCard target="제품 원가" condition="전체" edit={editFields()} />);
    expect(screen.getByRole("textbox", { name: "값" })).toHaveAttribute("inputmode", "decimal");
  });

  it("방법이 고를 수 있는 목록 밖이면 빈 칸을 보이고, 방법을 고르면 부르는 쪽에 알린다", async () => {
    const edit = editFields({ method: "percent", methods: ["set"], value: "서울" });
    render(<AssumptionCard target="판매 지역" condition="전체" edit={edit} />);

    const select = screen.getByRole("combobox", { name: "방법" });
    expect(select).toHaveValue("");
    expect(screen.getByRole("option", { name: "방법을 고르세요" })).toBeInTheDocument();

    await userEvent.selectOptions(select, "값으로 고정");
    expect(edit.onMethodChange).toHaveBeenCalledWith("set");
  });

  it("편집 칸을 넘기지 않으면 고칠 칸이 없다", () => {
    render(<AssumptionCard target="제품 원가" method="delta" value="100" condition="전체" />);

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});

describe("가정 카드 — 방법 칸 글", () => {
  it("편집 중 값을 바꾸면 위쪽 방법 칸 글도 그 값으로 바뀐다", () => {
    const { rerender } = render(<AssumptionCard target="제품 원가" condition="전체" edit={editFields({ value: "10" })} />);
    expect(fieldValue("방법")).toBe("% 조정 · +10%");

    rerender(<AssumptionCard target="제품 원가" condition="전체" edit={editFields({ value: "15" })} />);
    expect(fieldValue("방법")).toBe("% 조정 · +15%");
  });

  it("서버에 더하기로 저장된 가정은 읽기 전용으로 Ask 패널과 같은 글을 보인다", () => {
    render(<AssumptionCard target="제품 원가" method="delta" value="5" condition="전체" />);

    expect(fieldValue("방법")).toBe("더하기 · +5");
  });
});
