import { AlertCircle, Check, ChevronDown, Circle } from "lucide-react";
import { useState } from "react";
import { ASSUMPTION_TEXT, formatElapsed } from "./assumptionText";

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

function stepName(step: AssumptionApplyStep): string {
  if (step.key === "compute" && step.status === "running") return ASSUMPTION_TEXT.steps.computeRunning;
  return ASSUMPTION_TEXT.steps[step.key];
}

function StepIcon({ status }: { status: AssumptionApplyStepStatus }) {
  switch (status) {
    case "done":
      return (
        <Check
          role="img"
          aria-label={ASSUMPTION_TEXT.stepStatus.done}
          className="size-4 text-status-success"
          strokeWidth={2}
        />
      );
    case "running":
      return (
        <span
          role="img"
          aria-label={ASSUMPTION_TEXT.stepStatus.running}
          className="size-4 animate-spin rounded-full border-2 border-text-tertiary border-t-transparent"
        />
      );
    case "failed":
      return (
        <AlertCircle
          role="img"
          aria-label={ASSUMPTION_TEXT.stepStatus.failed}
          className="size-4 text-status-danger"
          strokeWidth={2}
        />
      );
    case "pending":
      return (
        <Circle
          role="img"
          aria-label={ASSUMPTION_TEXT.stepStatus.pending}
          className="size-4 text-text-disabled"
          strokeWidth={1.5}
        />
      );
  }
}

function StepList({ steps }: { steps: AssumptionApplyStep[] }) {
  return (
    <ol className="space-y-1.5">
      {steps.map((step) => (
        <li
          key={step.key}
          className={`flex items-center gap-2 text-body ${step.status === "pending" ? "text-text-disabled" : "text-text-secondary"}`}
        >
          <StepIcon status={step.status} />
          <span>{stepName(step)}</span>
          {step.elapsedMs !== undefined ? (
            <span className="text-text-tertiary">{formatElapsed(step.elapsedMs)}</span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** 서버 글이 없을 때의 기본 문구. 새로 고치기만 실패했으면 계산은 끝난 것이다 */
function failedFallback(steps: AssumptionApplyStep[]): string {
  const failed = steps.find((step) => step.status === "failed");
  return failed?.key === "refresh" ? ASSUMPTION_TEXT.refreshFailedFallback : ASSUMPTION_TEXT.failedFallback;
}

function DoneSummary({ steps, elapsedMs }: { steps: AssumptionApplyStep[]; elapsedMs: number }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className="flex items-center gap-2 text-body text-text-secondary"
      >
        <Check className="size-4 text-status-success" strokeWidth={2} />
        <span>{ASSUMPTION_TEXT.stepsSummary(steps.length, formatElapsed(elapsedMs))}</span>
        <ChevronDown
          className={isOpen ? "size-4 rotate-180 transition-transform" : "size-4 transition-transform"}
          strokeWidth={1.5}
        />
      </button>
      {isOpen ? <StepList steps={steps} /> : null}
    </div>
  );
}

export function AssumptionApplyStatus({ state }: { state: AssumptionApplyState }) {
  switch (state.stage) {
    case "idle":
      return null;
    case "running":
      return (
        <div role="status" aria-live="polite" className="space-y-2">
          <p className="text-body-lg text-text-primary">{ASSUMPTION_TEXT.runningNote}</p>
          <StepList steps={state.steps} />
        </div>
      );
    case "done":
      return (
        <div role="status" aria-live="polite" className="space-y-2">
          <DoneSummary steps={state.steps} elapsedMs={state.elapsedMs} />
          {state.changedCount ? (
            <p className="text-body text-text-primary">
              {ASSUMPTION_TEXT.changedSummary(state.changedCount.before, state.changedCount.after)}
            </p>
          ) : null}
        </div>
      );
    case "failed":
      return (
        <div role="status" aria-live="polite" className="space-y-2">
          <StepList steps={state.steps} />
          <p className="text-body text-status-danger">{state.message ?? failedFallback(state.steps)}</p>
        </div>
      );
    case "conflict":
    case "forbidden":
      return (
        <div role="status" aria-live="polite">
          <p className="text-body text-text-primary">{ASSUMPTION_TEXT.outcome[state.stage]}</p>
        </div>
      );
    case "no_changes":
    case "blocked":
      return (
        <div role="status" aria-live="polite" className="space-y-2">
          {state.steps ? <StepList steps={state.steps} /> : null}
          <p className="text-body text-text-primary">{ASSUMPTION_TEXT.outcome[state.stage]}</p>
        </div>
      );
  }
  const unhandled: never = state;
  return unhandled;
}
