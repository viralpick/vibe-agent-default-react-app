import { useId } from "react";
import { ASSUMPTION_TEXT } from "./assumptionText";

/** 권한이 없으면 locked, 이미 계산 중이면 running. 권한 판정은 부르는 쪽이 하고 여기서는 받은 값만 그린다 */
export type RecalculateAvailability = "ready" | "locked" | "running";

export interface RecalculateButtonProps {
  availability: RecalculateAvailability;
  onRecalculate: () => void;
}

export function RecalculateButton({ availability, onRecalculate }: RecalculateButtonProps) {
  const lockedNoteId = useId();
  const isLocked = availability === "locked";
  return (
    <div className="space-y-1.5">
      <p className="text-body text-text-secondary">{ASSUMPTION_TEXT.recalculateWarning}</p>
      <button
        type="button"
        onClick={onRecalculate}
        disabled={availability !== "ready"}
        aria-describedby={isLocked ? lockedNoteId : undefined}
        className="rounded-nested bg-bg-inverse-soft px-3 py-1.5 text-body text-text-on-inverse disabled:opacity-50"
      >
        {availability === "running" ? ASSUMPTION_TEXT.recalculateRunning : ASSUMPTION_TEXT.recalculate}
      </button>
      {isLocked ? (
        <p id={lockedNoteId} className="text-body text-text-tertiary">
          {ASSUMPTION_TEXT.recalculateLocked}
        </p>
      ) : null}
    </div>
  );
}
