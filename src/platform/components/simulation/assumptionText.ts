// 콘솔 Ask 패널(APP-82)의 가정 변경 카드와 같은 문구 · 단계 이름 · 시간 형식이다.
// 두 화면이 나란히 보이므로 한쪽을 바꾸면 다른 쪽도 함께 바꾼다 (AOS-9763).

/** 앱 화면에서 고를 수 있는 방법. 서버 조작 PERCENT_CHANGE · SET 과 짝이다. 서버의 DELTA 는 편집하지 않는다 */
export type AssumptionMethod = "percent" | "set";

export const ASSUMPTION_TEXT = {
  methods: { percent: "% 조정", set: "값으로 고정" },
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
  addAssumption: "가정 추가",
  candidatePlaceholder: "바꿀 대상을 고르세요",
  methodPlaceholder: "방법을 고르세요",
  noCandidates: "더할 수 있는 대상이 없어요",
  failedFallback: "다시 계산하지 못했어요. 잠시 후 다시 시도해 주세요.",
  // 저장 실행 · 계산은 끝나 저장본이 생긴 뒤다. 다시 계산을 누르게 하지 않는다
  refreshFailedFallback: "계산은 끝났어요. 화면을 새로 고쳐 결과를 확인해 주세요.",
  outcome: {
    conflict: "다른 사람이 먼저 가정을 바꿨어요. 바뀐 가정을 확인한 뒤 다시 계산해 주세요.",
    forbidden: "다시 계산할 권한이 없어요. 실행 권한은 관리자에게 요청해 주세요.",
    no_changes: "바뀐 가정이 없어 새로 계산하지 않았어요.",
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

/** value 는 입력 중인 글자 그대로다. 앞뒤 공백은 떼고, 비었으면 방법 이름만, % 조정은 부호가 없으면 + 를 붙인다 */
export function formatMethodLine(method: AssumptionMethod, value: string): string {
  const name = ASSUMPTION_TEXT.methods[method];
  const trimmed = value.trim();
  if (trimmed === "") return name;
  switch (method) {
    case "percent":
      return `${name} · ${/^[+-]/.test(trimmed) ? trimmed : `+${trimmed}`}%`;
    case "set":
      return `${name} · ${trimmed}`;
  }
}
