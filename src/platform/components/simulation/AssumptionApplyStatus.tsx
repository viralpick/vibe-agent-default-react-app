import { AlertCircle, Check, ChevronDown, Circle } from "lucide-react";
import { useState } from "react";
import { ASSUMPTION_TEXT, formatElapsed } from "./assumptionText";

import type {
  AssumptionApplyState,
  AssumptionApplyStep,
  AssumptionApplyStepStatus,
} from "@/platform/lib/simulationAssumption";

export type {
  AssumptionApplyState,
  AssumptionApplyStep,
  AssumptionApplyStepKey,
  AssumptionApplyStepStatus,
} from "@/platform/lib/simulationAssumption";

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
