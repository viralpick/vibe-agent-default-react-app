import { describe, expect, it } from "vitest";
import { formatElapsed, formatMethodLine } from "./assumptionText";

describe("걸린 시간 글", () => {
  it("걸린 시간은 분과 초로 쓴다", () => {
    expect(formatElapsed(112000)).toBe("1분 52초");
    expect(formatElapsed(120000)).toBe("2분");
    expect(formatElapsed(3000)).toBe("3초");
  });
});

describe("걸린 시간 글의 경계", () => {
  it("1초 미만과 0은 1초로 쓴다", () => {
    expect(formatElapsed(200)).toBe("1초");
    expect(formatElapsed(0)).toBe("1초");
  });
});

describe("방법 글", () => {
  it("% 조정은 부호를 붙인 퍼센트로, 값으로 고정은 값 그대로 쓴다", () => {
    expect(formatMethodLine("percent", "10")).toBe("% 조정 · +10%");
    expect(formatMethodLine("percent", "-5")).toBe("% 조정 · -5%");
    expect(formatMethodLine("set", "1200")).toBe("값으로 고정 · 1200");
  });

  it("% 조정 값에 부호를 이미 쳤거나 앞뒤 공백이 있으면 부호를 한 번만 쓴다", () => {
    expect(formatMethodLine("percent", "+10")).toBe("% 조정 · +10%");
    expect(formatMethodLine("percent", " -5 ")).toBe("% 조정 · -5%");
  });

  it("값이 비었거나 공백뿐이면 방법 이름만 쓴다", () => {
    expect(formatMethodLine("percent", "")).toBe("% 조정");
    expect(formatMethodLine("set", "  ")).toBe("값으로 고정");
  });
});
