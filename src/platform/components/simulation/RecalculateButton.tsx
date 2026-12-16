import { useId } from "react";
import type { AssumptionApplyState } from "@/platform/lib/simulationAssumption";
import { ASSUMPTION_TEXT } from "./assumptionText";

/** 권한이 없으면 locked, 서버 값과 다른 가정이 없으면 unchanged, 이미 계산 중이면 running */
export type RecalculateAvailability = "ready" | "locked" | "unchanged" | "running";

/**
 * 버튼을 열지 정한다. 계산 중 → 권한 → 직전 실패 · 계산되지 않은 가정 → 바꾼 가정 순서로 본다.
 * 직전 실행이 반영 · 계산 단계에서 실패했으면 바꾼 가정이 없어도 연다 — 저장한 가정은 실패와 무관하게 서버에 남아 편집이 서버 값과
 * 같아지므로, 열지 않으면 같은 가정으로 다시 계산할 길이 없다. 가정 저장 자체의 실패(서버에 남은 것 없음), 값 오류(요청 없이
 * 끝나 실패한 단계가 없음), 새로 고침 실패(저장본은 이미 생김)는 열지 않는다 — 열면 같은 가정으로 저장본이 하나 더 생긴다 (AOS-9766)
 */
export function recalculateAvailability(state: AssumptionApplyState, canExecute: boolean, changed: boolean): RecalculateAvailability {
  if (state.stage === "running") return "running";
  if (!canExecute) return "locked";
  return changed || isRetryableFailure(state) || isUncomputedIdle(state) ? "ready" : "unchanged";
}

/** 반영만 되고 계산되지 않은 가정이 서버에 남아 있다 — 열지 않으면 편집이 서버 값과 같아 그 가정으로 계산할 길이 없다 (AOS-9979) */
function isUncomputedIdle(state: AssumptionApplyState): boolean {
  return state.stage === "idle" && state.uncomputed === true;
}

function isRetryableFailure(state: AssumptionApplyState): boolean {
  return state.stage === "failed" && !state.nothingSaved && state.steps.some((step) => step.status === "failed" && step.key !== "refresh");
}

/** 잠긴 까닭을 버튼 설명으로 보인다 */
const LOCKED_NOTE: Partial<Record<RecalculateAvailability, string>> = {
  locked: ASSUMPTION_TEXT.recalculateLocked,
  unchanged: ASSUMPTION_TEXT.recalculateUnchanged,
};

export interface RecalculateButtonProps {
  availability: RecalculateAvailability;
  onRecalculate: () => void;
}

export function RecalculateButton({ availability, onRecalculate }: RecalculateButtonProps) {
  const lockedNoteId = useId();
  const lockedNote = LOCKED_NOTE[availability];
  return (
    <div className="space-y-1.5">
      <p className="text-body text-text-secondary">{ASSUMPTION_TEXT.recalculateWarning}</p>
      <button
        type="button"
        onClick={onRecalculate}
        disabled={availability !== "ready"}
        aria-describedby={lockedNote ? lockedNoteId : undefined}
        className="rounded-nested bg-bg-inverse-soft px-3 py-1.5 text-body text-text-on-inverse disabled:opacity-50"
      >
        {availability === "running" ? ASSUMPTION_TEXT.recalculateRunning : ASSUMPTION_TEXT.recalculate}
      </button>
      {lockedNote ? (
        <p id={lockedNoteId} className="text-body text-text-tertiary">
          {lockedNote}
        </p>
      ) : null}
    </div>
  );
}
