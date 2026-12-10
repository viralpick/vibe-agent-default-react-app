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
    expect(formatMethodLine("percent", "-5")).toBe("% 조정 · −5%");
    expect(formatMethodLine("set", "1200")).toBe("값으로 고정 · 1,200");
  });

  it("% 조정 값에 부호를 이미 쳤거나 앞뒤 공백이 있으면 부호를 한 번만 쓴다", () => {
    expect(formatMethodLine("percent", "+10")).toBe("% 조정 · +10%");
    expect(formatMethodLine("percent", " -5 ")).toBe("% 조정 · −5%");
  });

  it("값이 비었거나 공백뿐이면 방법 이름만 쓴다", () => {
    expect(formatMethodLine("percent", "")).toBe("% 조정");
    expect(formatMethodLine("set", "  ")).toBe("값으로 고정");
  });
});

// Ask 패널의 방법 글은 서버가 만든다. 같은 가정이 두 화면에서 같은 글로 보여야 한다
describe("방법 글 — Ask 패널과 같은 숫자 규칙", () => {
  it("정수는 천 단위 쉼표를 넣는다", () => {
    expect(formatMethodLine("percent", "1000")).toBe("% 조정 · +1,000%");
    expect(formatMethodLine("set", "1000000")).toBe("값으로 고정 · 1,000,000");
    expect(formatMethodLine("set", "1380")).toBe("값으로 고정 · 1,380");
  });

  it("% 조정 · 더하기의 음수는 수학 빼기 기호(−)를 쓴다", () => {
    expect(formatMethodLine("percent", "-2")).toBe("% 조정 · −2%");
    expect(formatMethodLine("delta", "-3")).toBe("더하기 · −3");
  });

  it("값으로 고정의 음수는 하이픈 그대로 쓴다", () => {
    expect(formatMethodLine("set", "-1200")).toBe("값으로 고정 · -1,200");
  });

  it("소수는 끝의 0 을 떼고, 소수 끝이 모두 0 이면 정수로 쓴다", () => {
    expect(formatMethodLine("delta", "5.50")).toBe("더하기 · +5.5");
    expect(formatMethodLine("percent", "10.0")).toBe("% 조정 · +10%");
  });

  it("더하기는 부호를 붙인 값으로 쓴다", () => {
    expect(formatMethodLine("delta", "5")).toBe("더하기 · +5");
  });

  it("숫자로 읽히지 않는 값은 글자 그대로 쓴다", () => {
    expect(formatMethodLine("set", "ABC")).toBe("값으로 고정 · ABC");
  });

  it("% 조정 값 끝에 % 를 쳤으면 한 번만 쓴다", () => {
    expect(formatMethodLine("percent", "10%")).toBe("% 조정 · +10%");
  });
});
