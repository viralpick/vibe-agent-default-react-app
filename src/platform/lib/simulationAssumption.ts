/**
 * 앱 화면에서 가정을 고쳐 다시 계산하는 흐름의 단계 · 결과 이름. 단계 · 상태 문자열은 콘솔 Ask 패널의
 * ask_simulation 계약(apply · compute · refresh, pending · running · done · failed)과 같은 값이다.
 */
export type AssumptionApplyStepKey = "apply" | "compute" | "refresh";
export type AssumptionApplyStepStatus = "pending" | "running" | "done" | "failed";

export interface AssumptionApplyStep {
  key: AssumptionApplyStepKey;
  status: AssumptionApplyStepStatus;
  /** 없으면 시간을 그리지 않는다 */
  elapsedMs?: number;
}

export type AssumptionApplyState =
  | { stage: "idle" }
  | { stage: "running"; steps: AssumptionApplyStep[] }
  /** elapsedMs 는 세 단계 전체에 걸린 시간. changedCount 는 기준값과 달라진 칸 수이고, 있을 때만 결과 요약을 보인다 */
  | {
      stage: "done";
      steps: AssumptionApplyStep[];
      elapsedMs: number;
      changedCount?: { before: number; after: number };
    }
  /** message 는 사용자에게 그대로 보여 줄 문구만 넘긴다(오류 코드 · 내부 메시지는 넘기지 않는다). 없으면 실패한 단계에 맞는 기본 문구를 보인다 */
  | { stage: "failed"; steps: AssumptionApplyStep[]; message: string | null }
  /** 아래 넷은 앱 화면에만 있는 결과다. conflict · forbidden 은 아무것도 저장되지 않아 안내 문구만 보인다 */
  | { stage: "conflict" }
  | { stage: "forbidden" }
  /** no_changes · blocked 는 가정 반영이 끝난 뒤 저장 실행이 돌려준 결과다. steps 를 넘기면 단계 목록을 문구 위에 보인다 */
  | { stage: "no_changes"; steps?: AssumptionApplyStep[] }
  | { stage: "blocked"; steps?: AssumptionApplyStep[] };
