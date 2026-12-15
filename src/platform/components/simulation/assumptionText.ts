// 콘솔 Ask 패널(APP-82)의 가정 변경 카드와 같은 문구 · 단계 이름 · 시간 형식이다.
// 두 화면이 나란히 보이므로 한쪽을 바꾸면 다른 쪽도 함께 바꾼다 (AOS-9763).

/** 앱 화면에서 고를 수 있는 방법. 서버 조작 PERCENT_CHANGE · SET 과 짝이다. 서버의 DELTA 는 편집하지 않는다 */
export type AssumptionMethod = "percent" | "set";

/** 카드에 보일 수 있는 방법. 편집하지 않는 서버의 DELTA(더하기)도 읽기 전용으로 보인다 */
export type AssumptionDisplayMethod = AssumptionMethod | "delta";

export const ASSUMPTION_TEXT = {
  methods: { percent: "% 조정", set: "값으로 고정", delta: "더하기" },
  fields: {
    target: "대상",
    method: "방법",
    condition: "조건",
    current: (value: string) => `지금 ${value}`,
    value: "값",
  },
  steps: {
    apply: "가정 추가 · 반영",
    compute: "저장 실행 · 계산",
    computeRunning: "저장 실행 · 계산 중",
    refresh: "대시보드 새로 고치기",
  },
  /** 단계 아이콘의 접근 이름. 화면에는 보이지 않는다 */
  stepStatus: { pending: "대기", running: "진행 중", done: "끝남", failed: "실패" },
  // Ask 패널은 "… 바꾸고 알려 드릴게요." 다. 앱 화면은 대화창이 없어 끝난 뒤 따로 알리지 않으므로 이 한 줄만 다르다.
  runningNote: "계산 중이에요. 끝나면 대시보드가 새 결과로 바뀌어요.",
  stepsSummary: (count: number, elapsed: string) => `${count}단계 · ${elapsed}`,
  changedSummary: (before: number, after: number) => `기준값과 달라진 칸 ${before}개 → ${after}개`,
  recalculate: "다시 계산",
  recalculateWarning: "다시 계산하면 이 시나리오를 쓰는 모든 화면의 결과가 바뀌어요. 계산은 몇 분 걸려요.",
  recalculateRunning: "다시 계산 중",
  recalculateLocked: "실행 권한이 있는 사람만 다시 계산할 수 있어요.",
  // 서버 값과 다른 가정이 없으면 버튼을 잠근다. 서버는 같은 가정으로도 새 저장본을 만들기 때문이다 (AOS-9766)
  recalculateUnchanged: "바꾼 가정이 없어요. 가정을 고치면 다시 계산할 수 있어요.",
  addAssumption: "가정 추가",
  candidatePlaceholder: "바꿀 대상을 고르세요",
  methodPlaceholder: "방법을 고르세요",
  noCandidates: "더할 수 있는 대상이 없어요",
  failedFallback: "다시 계산하지 못했어요. 잠시 후 다시 시도해 주세요.",
  // 숫자 대상에 숫자로 읽히지 않는 값을 적으면 요청을 보내지 않고 이 문구로 끝낸다 (AOS-9764)
  valueNotNumber: "값을 숫자로 적어 주세요.",
  // 참 · 거짓 대상에 true · false 가 아닌 값을 적으면 요청을 보내지 않고 이 문구로 끝낸다 (AOS-9766)
  valueNotBoolean: "값을 true 또는 false 로 적어 주세요.",
  // 저장 실행 · 계산은 끝나 저장본이 생긴 뒤다. 다시 계산을 누르게 하지 않는다
  refreshFailedFallback: "계산은 끝났어요. 화면을 새로 고쳐 결과를 확인해 주세요.",
  outcome: {
    conflict: "다른 사람이 먼저 가정을 바꿨어요. 바뀐 가정을 확인한 뒤 다시 계산해 주세요.",
    forbidden: "다시 계산할 권한이 없어요. 실행 권한은 관리자에게 요청해 주세요.",
    // 서버는 가정이 같아도 다시 계산한다. NO_CHANGES 는 바꾼 가정이 닿는 계산(Rule)이 없을 때만 온다 (AOS-9766)
    no_changes: "이번에 바꾼 가정을 쓰는 계산이 없어 새로 계산하지 않았어요.",
    blocked: "지금 가정으로는 계산할 수 없어요. 가정을 고친 뒤 다시 계산해 주세요.",
  },
} as const;

/** 1초 미만은 1초로 올리고 분 · 초로 나눈다 */
export function formatElapsed(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes === 0) return `${seconds}초`;
  if (seconds === 0) return `${minutes}분`;
  return `${minutes}분 ${seconds}초`;
}

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d*))?$/;

/** 숫자로 읽히면 부호 · 정수부 · 끝 0 을 뗀 소수부. 아니면 null */
function parseDecimal(text: string): { negative: boolean; integer: string; fraction: string } | null {
  const match = DECIMAL.exec(text);
  if (!match) return null;
  const integer = match[2].replace(/^0+(?=\d)/, "");
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  const negative = match[1] === "-" && !(integer === "0" && fraction === "");
  return { negative, integer, fraction };
}

function magnitude({ integer, fraction }: { integer: string; fraction: string }): string {
  // 서버와 같이 정수만 천 단위 쉼표를 넣고, 소수는 그대로 쓴다
  if (fraction === "") return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${integer}.${fraction}`;
}

/** 값으로 고정의 값 글. 음수는 하이픈 그대로 */
function plainValue(text: string): string {
  const number = parseDecimal(text);
  if (!number) return text;
  return `${number.negative ? "-" : ""}${magnitude(number)}`;
}

/** % 조정 · 더하기의 값 글. 0 이상은 +, 음수는 수학 빼기 기호(−) */
function signedValue(text: string): string {
  const number = parseDecimal(text);
  if (!number) return text;
  return `${number.negative ? "\u2212" : "+"}${magnitude(number)}`;
}

/**
 * Ask 패널의 방법 글(서버가 만든다)과 같은 규칙이다. value 는 입력 중인 글자 그대로라 앞뒤 공백을 떼고,
 * 비었으면 방법 이름만 쓴다. 숫자로 읽히지 않는 값은 글자 그대로 쓴다
 */
export function formatMethodLine(method: AssumptionDisplayMethod, value: string): string {
  const name = ASSUMPTION_TEXT.methods[method];
  const trimmed = value.trim();
  if (trimmed === "") return name;
  switch (method) {
    case "percent":
      // 칸에 % 까지 쳐도 한 번만 쓴다
      return `${name} · ${signedValue(trimmed.replace(/%$/, ""))}%`;
    case "delta":
      return `${name} · ${signedValue(trimmed)}`;
    case "set":
      return `${name} · ${plainValue(trimmed)}`;
  }
}

/** 가정이 걸리는 대상. Ask 패널과 같이 `{오브젝트} · {속성}` 이다 */
export function formatTargetLine(objectName: string, propertyName: string): string {
  return `${objectName} · ${propertyName}`;
}

export type AssumptionConditionOperator = "EQ" | "IN" | "GT" | "GTE" | "LT" | "LTE" | "BETWEEN";

/** 조건 하나. property 는 사람이 읽는 속성 이름(표시 이름이 없으면 API 이름)이다 */
export interface AssumptionConditionText {
  property: string;
  operator: AssumptionConditionOperator;
  values: readonly unknown[];
}

const CONDITION_WORDS: Record<Exclude<AssumptionConditionOperator, "BETWEEN">, string> = {
  EQ: "같음",
  IN: "중 하나",
  GT: "초과",
  GTE: "이상",
  LT: "미만",
  LTE: "이하",
};

/** Ask 패널의 조건 글(서버가 만든다)과 같은 규칙이다. 조건이 없으면 그 오브젝트 전체다 */
export function formatConditionLine(conditions: readonly AssumptionConditionText[]): string {
  const parts = conditions.map(({ property, operator, values }) => {
    const texts = values.map((value) => plainValue(String(value)));
    if (operator === "BETWEEN") return `${property} ${texts.join("~")} 사이`;
    return `${property} ${CONDITION_WORDS[operator]} ${texts.join(", ")}`;
  });
  return parts.join(" · ") || "전체";
}
