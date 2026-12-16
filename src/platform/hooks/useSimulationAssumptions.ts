import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApiClient } from "@/platform/api/api.client";
import { simulationAssumptionAdapter } from "@/platform/api/simulationAssumptionApi";
import { ASSUMPTION_TEXT } from "@/platform/components/simulation/assumptionText";
import {
  applyStateOf,
  applySteps,
  changeFingerprint,
  hasAssumptionChanges,
  hasUncomputedAssumptions,
  toAssumptionRequests,
  toSimulationAssumptionCandidates,
  toSimulationAssumptions,
  verdictOfBinding,
  verdictOfRun,
  verdictOfSaveRun,
  verdictOfWrite,
  type AdapterFailure,
  type AdapterResult,
  type ApplyOutcome,
  type ApplyTiming,
  type ApplyVerdict,
  type AssumptionApplyState,
  type AssumptionApplyStepKey,
  type AssumptionChange,
  type AssumptionRequests,
  type ScenarioVariableList,
  type SimulationAssumption,
  type SimulationAssumptionAdapter,
  type SimulationAssumptionCandidate,
  type VariableCandidateCatalog,
} from "@/platform/lib/simulationAssumption";
import { generateNonce } from "@/platform/utils/security.utils";
import { ABORTED, abortable, pollDelayMs, sleep, withDeadline } from "./polling";
import type { SimulationResultStatus, SimulationRuleSetRef, SimulationSavedStatePicker } from "./useSimulationResult";

// 앱 화면에서 시나리오의 가정을 읽고, 고쳐서 다시 계산하는 hook (AOS-9764).
//
// 첫 인자는 `SIMULATION_RULE_SETS.<key>` 만 — 빌드 플러그인(aos-dataflow)이 그 key 로 Rule Set 을 추적한다.
// 요청은 `simulationAssumptionAdapter(apiClient)` 가 고른 요청부(로컬 더미 모드면 목, 그 밖에는 실제 API)로 보낸다. 조회 hook 은 reject 하지 않고, 403 은 error 가 아니라 forbidden 이다.

export interface UseSimulationAssumptionsOptions {
  /** `[Tenant Context]` 의 tenant_id */
  tenantId: string;
  /** null 이나 빈 문자열이면 아직 고르지 않은 것이다 — 조회하지 않고 idle 이다 */
  scenarioId: string | null | undefined;
}

export interface SimulationAssumptionList {
  status: SimulationResultStatus;
  /** 가정 카드에 그대로 넘길 글. 서버 순서 그대로다 */
  variables: SimulationAssumption[];
  /** 가정 집합의 revision. 다시 계산할 때 `expectedVariableRevision` 으로 넘긴다 */
  revision: number | null;
  /**
   * 서버에 지금 반영된 가정 계획의 hash. 반영이 성공하거나 저장본을 복원할 때만 바뀐다.
   * 읽기 전이거나 계획이 없거나 서버가 보내지 않으면 null 이다. `useApplyAssumptions` 에 hook 반환을 그대로 넘기면 쓰인다.
   * hook 은 늘 채운다. 선택 필드인 것은 이 필드 이전에 앱이 직접 만든 가정 목록 객체가 그대로 컴파일되게 하려는 것이다 (AOS-9979)
   */
  variablePlanHash?: string | null;
  /** 가정 더하기에서 고를 수 있는 칸 (편집할 수 있는 속성만) */
  candidates: SimulationAssumptionCandidate[];
  isForbidden: boolean;
  /** status 가 error 일 때만 있다 */
  error: Error | null;
  /** 같은 조건으로 다시 읽는다. 다시 읽는 동안 받은 가정은 그대로 둔다 */
  refetch: () => void;
}

interface Loaded<T> {
  /** 어느 조회의 결과인지 — 조건이 바뀐 첫 렌더에 이전 조회의 값을 내지 않는다 */
  key: string | null;
  status: SimulationResultStatus;
  data: T | null;
  error: Error | null;
}

const NOT_LOADED: Loaded<never> = { key: null, status: "idle", data: null, error: null };

function failureError(failure: AdapterFailure): Error {
  return new Error(failure.message ?? "Request failed");
}

function causeError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

/**
 * 같은 조회를 다시 읽는 동안에는 이전 상태를 그대로 둔다. 실패(응답 실패 · reject)해도 같은 조회에서 받은 값은 남기고 error 다.
 * 403 만 값을 비우고 forbidden 이다 (저장본 목록과 같은 규칙)
 */
function useAdapterQuery<T>(
  key: string,
  enabled: boolean,
  load: (signal: AbortSignal) => Promise<{ ok: true; data: T } | AdapterFailure>,
): Omit<Loaded<T>, "key"> & { refetch: () => void } {
  const [loaded, setLoaded] = useState<Loaded<T>>(NOT_LOADED);
  const [nonce, setNonce] = useState(0);
  // load 는 렌더마다 새로 만들어진다. key 가 같으면 같은 조회이므로 마지막 것만 들고 key 로 다시 읽는다
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    if (!enabled) {
      setLoaded(NOT_LOADED);
      return;
    }
    const controller = new AbortController();
    setLoaded((prev) => (prev.key === key && prev.status !== "idle" ? prev : { key, status: "running", data: null, error: null }));
    const settle = (next: Omit<Loaded<T>, "key">) => {
      if (!controller.signal.aborted) setLoaded({ key, ...next });
    };
    const failWith = (error: Error) =>
      setLoaded((prev) => (controller.signal.aborted ? prev : { key, status: "error", data: prev.key === key ? prev.data : null, error }));
    loadRef.current(controller.signal)
      .then((result) => {
        if (result.ok) return settle({ status: "success", data: result.data, error: null });
        if (result.status === 403) return settle({ status: "forbidden", data: null, error: null });
        failWith(failureError(result));
      })
      .catch((cause: unknown) => failWith(causeError(cause)));
    return () => controller.abort();
  }, [key, enabled, nonce]);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);
  const current = loaded.key === key;
  return {
    status: current ? loaded.status : enabled ? "running" : "idle",
    data: current ? loaded.data : null,
    error: current ? loaded.error : null,
    refetch,
  };
}

/** 시나리오의 가정과 더할 수 있는 칸 — 가정 목록 · 후보 두 조회를 함께 읽는다 */
export function useSimulationAssumptions(
  ruleSet: SimulationRuleSetRef,
  { tenantId, scenarioId }: UseSimulationAssumptionsOptions,
): SimulationAssumptionList {
  const adapter = simulationAssumptionAdapter(useApiClient());
  const enabled = typeof scenarioId === "string" && scenarioId !== "";
  const key = `${tenantId}|${ruleSet?.id}|${scenarioId ?? ""}`;
  const query = useAdapterQuery<{ list: ScenarioVariableList; catalog: VariableCandidateCatalog }>(key, enabled, async (signal) => {
    const ctx = { tenantId, signal };
    const [list, catalog] = await Promise.all([adapter.getVariables(scenarioId as string, ctx), adapter.getCandidates(scenarioId as string, ctx)]);
    if (!list.ok) return list;
    if (!catalog.ok) return catalog;
    return { ok: true, data: { list: list.data, catalog: catalog.data } };
  });

  const variables = useMemo(
    () => (query.data ? toSimulationAssumptions(query.data.list.variables, query.data.catalog) : []),
    [query.data],
  );
  const candidates = useMemo(() => (query.data ? toSimulationAssumptionCandidates(query.data.catalog) : []), [query.data]);

  return {
    status: query.status,
    variables,
    revision: query.data?.list.variableRevision ?? null,
    variablePlanHash: query.data?.list.variablePlanHash ?? null,
    candidates,
    isForbidden: query.status === "forbidden",
    error: query.error,
    refetch: query.refetch,
  };
}

export interface SimulationCanExecute {
  /** 이 회사에서 다시 계산(시뮬레이션 실행)을 할 수 있는가. 시나리오 단위가 아니다. 확인하기 전이나 확인하지 못하면 false 다 */
  canExecute: boolean;
  status: SimulationResultStatus;
  refetch: () => void;
}

/**
 * 다시 계산 버튼을 열지 — 실행 권한이 조건 없이(scope ALL) 있을 때만 연다.
 * 화면 잠금용이다. 최종 판정은 서버(쓰기 요청의 403)가 한다
 */
export function useSimulationCanExecute({ tenantId }: { tenantId: string }): SimulationCanExecute {
  const adapter = simulationAssumptionAdapter(useApiClient());
  const query = useAdapterQuery(tenantId, true, (signal) => adapter.canExecute({ tenantId, signal }));
  return {
    canExecute: query.status === "success" && query.data?.allowed === true && query.data.scope === "ALL",
    // 권한 확인 자체가 거절되면 잠그기만 한다 — 오류와 같은 화면이다
    status: query.status === "forbidden" ? "error" : query.status,
    refetch: query.refetch,
  };
}

// ─── 다시 계산

/** 반영 · Run 을 각각 기다리는 상한. 서버 Run 상한(140분)보다 길게 둔다 — 짧으면 서버가 끝낼 계산을 화면이 실패로 보인다 */
const MAX_POLL_MS = 150 * 60 * 1000;
/** 이어받은 진행이 이미 상한을 넘겼어도 조회 하나는 이만큼 기다린다 — 서버가 끝냈으면 그 결과를 낸다 */
const MIN_POLL_REQUEST_MS = 30_000;
const MAX_POLL_FAILURES = 3;
/** 새 저장본이 목록에 보일 때까지 기다리는 시간과 그동안 목록을 다시 읽는 간격 */
const REFRESH_LIMIT_MS = 20_000;
const REFRESH_RETRY_MS = 5_000;
const REFRESH_CHECK_MS = 200;
const CHECKPOINT_VERSION = 1;
const IDLE_STATE: AssumptionApplyState = { stage: "idle" };
const UNCOMPUTED_IDLE_STATE: AssumptionApplyState = { stage: "idle", uncomputed: true };

interface CheckpointBase {
  /** 모양이 바뀌면 올린다. 다른 버전의 기록은 버린다 */
  v: typeof CHECKPOINT_VERSION;
  scenarioId: string;
  /** 저장 실행 요청의 key. 접수 응답 전에 끊겨도 같은 key 로 다시 보내면 서버가 같은 Run 으로 모은다 */
  idempotencyKey: string;
  name: string | null;
  applyStartedAt: number;
  /** 이 흐름이 보낸 편집(`changeFingerprint`). 응답 없이 끊긴 뒤 다시 누를 때 이것과 견줘 고쳤는지 본다 — 화면의 가정은 다시 읽기 전 값일 수 있다.
   *  이전 빌드가 남긴 기록에는 없고, 그때는 화면의 가정과 견준다 */
  sentChange?: string;
}

/** 같은 탭에서 화면을 다시 열면 이어받을 진행 위치. 반영 접수 뒤부터 남긴다. 응답 없이 끝난 저장 실행(`unanswered`)만은 다시 열 때 이어받지 않고 다시 누를 때 이어받는다 */
type ApplyCheckpoint = CheckpointBase &
  (
    | { phase: "binding"; bindingId: string }
    | {
        phase: "saving";
        planHash: string | null;
        applyMs: number;
        computeStartedAt: number;
        /** 저장 실행이 응답 없이 끝나 사용자가 실패를 봤다 — 화면을 다시 열면 그 실패를 보이고, 가정을 고치지 않고 다시 누를 때만 이어받는다 */
        unanswered?: true;
      }
    | { phase: "run"; runId: string; applyMs: number; computeStartedAt: number }
  );

/** 가정을 저장하고 반영을 접수하기 전 — 이 구간은 이어받지 않는다(다시 보내면 가정을 두 번 저장한다) */
type ApplyStart = CheckpointBase & { phase: "write"; requests: Extract<AssumptionRequests, { ok: true }>; expectedVariableRevision: number };

function checkpointKey(tenantId: string, scenarioId: string) {
  return `aos:simulation-apply:${tenantId}:${scenarioId}`;
}

// 저장소가 막힌 환경(사생활 보호 모드 · 샌드박스 iframe)에서는 이어받기만 빠지고 흐름은 그대로 간다
function remember(key: string, checkpoint: ApplyCheckpoint) {
  try {
    sessionStorage.setItem(key, JSON.stringify(checkpoint));
  } catch {
    /* 이어받기 없이 진행한다 */
  }
}

function forget(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* 지울 기록도 남지 않았다 */
  }
}

const PHASES: readonly ApplyCheckpoint["phase"][] = ["binding", "saving", "run"];

function recall(key: string, scenarioId: string): ApplyCheckpoint | null {
  let record: Partial<ApplyCheckpoint> | null = null;
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    record = JSON.parse(raw) as Partial<ApplyCheckpoint>;
  } catch {
    record = null;
  }
  if (record?.v === CHECKPOINT_VERSION && record.scenarioId === scenarioId && PHASES.includes(record.phase as ApplyCheckpoint["phase"])) {
    return record as ApplyCheckpoint;
  }
  forget(key);
  return null;
}

interface ApplyFlow {
  adapter: SimulationAssumptionAdapter;
  tenantId: string;
  scenarioId: string;
  checkpointKey: string;
  signal: AbortSignal;
  /** 진행 중 단계를 화면에 낸다 */
  show: (step: AssumptionApplyStepKey, timing: ApplyTiming) => void;
  /** 저장본 목록을 다시 읽고 새 저장본이 목록에 보이는지 본다 */
  refresh: (savedStateId: string, signal: AbortSignal) => Promise<boolean | typeof ABORTED>;
}

type FlowResult = {
  outcome: ApplyOutcome;
  timing: ApplyTiming;
  savedStateId: string | null;
  /** 저장 실행이 응답 없이 끝났다 — 서버가 Run 을 이미 만들었을 수 있어, 다시 누르면 같은 key 로 이어받게 진행 위치를 남긴다 */
  keepCheckpoint: boolean;
};

const failedAt = (step: AssumptionApplyStepKey): ApplyVerdict => ({ kind: "failed", step, message: null });

/** 단계 시작 시각 기준 남은 상한(최소 30초)에서 끊기는 signal — 응답하지 않는 요청 하나에 running 에 멈추지 않게 */
function requestDeadline(startedAt: number, signal: AbortSignal) {
  return withDeadline(signal, Math.max(startedAt + MAX_POLL_MS - Date.now(), MIN_POLL_REQUEST_MS));
}

/**
 * 끝 상태가 나올 때까지 조회한다. 연속 실패 · 상한은 조회하던 단계의 실패다.
 * 상한은 조회한 뒤에 본다 — 오래 떠났다 이어받은 진행도 서버가 이미 끝냈으면 그 결과를 낸다.
 * 응답하지 않는 조회도 남은 상한에서 끊는다 — 끊지 않으면 상한을 보는 자리에 닿지 못해 running 에 멈춘다
 */
async function poll<T>(
  fetchOnce: (signal: AbortSignal) => Promise<AdapterResult<T>>,
  judge: (data: T) => ApplyVerdict,
  step: AssumptionApplyStepKey,
  startedAt: number,
  signal: AbortSignal,
): Promise<ApplyVerdict | typeof ABORTED> {
  let failures = 0;
  for (;;) {
    const deadline = requestDeadline(startedAt, signal);
    const result = await abortable(fetchOnce(deadline.signal), deadline.signal);
    deadline.dispose();
    if (result === ABORTED) return signal.aborted ? ABORTED : failedAt(step);
    if (result.ok) {
      failures = 0;
      const verdict = judge(result.data);
      if (verdict.kind !== "pending") return verdict;
    } else {
      if (result.status === 403) return { kind: "forbidden" };
      failures += 1;
      if (failures >= MAX_POLL_FAILURES) return failedAt(step);
    }
    if (Date.now() - startedAt > MAX_POLL_MS) return failedAt(step);
    await sleep(pollDelayMs(Date.now() - startedAt), signal);
    if (signal.aborted) return ABORTED;
  }
}

/** 고친 가정을 PATCH 로, 새 가정을 POST 로 저장한다. 새 가정만이면 그 사이 가정이 바뀌었는지 revision 으로 먼저 대조한다 */
async function writeAssumptions(start: ApplyStart, flow: ApplyFlow): Promise<ApplyVerdict | null | typeof ABORTED> {
  const ctx = { tenantId: flow.tenantId, signal: flow.signal };
  const { update, declarations } = start.requests;
  if (update) {
    const updated = await abortable(flow.adapter.updateVariables(flow.scenarioId, update, ctx), flow.signal);
    if (updated === ABORTED) return ABORTED;
    if (!updated.ok) return verdictOfWrite(updated, { conflictOn409: true });
  } else {
    // POST 는 revision 을 검사하지 않는다 — 다른 사람이 바꾼 가정 위에 말없이 얹지 않게 여기서 대조한다
    const current = await abortable(flow.adapter.getVariables(flow.scenarioId, ctx), flow.signal);
    if (current === ABORTED) return ABORTED;
    if (!current.ok) return verdictOfWrite(current, { conflictOn409: false });
    if (current.data.variableRevision !== start.expectedVariableRevision) return { kind: "conflict" };
  }
  for (const declaration of declarations) {
    const declared = await abortable(flow.adapter.declareVariable(flow.scenarioId, declaration, ctx), flow.signal);
    if (declared === ABORTED) return ABORTED;
    if (!declared.ok) return verdictOfWrite(declared, { conflictOn409: false });
  }
  return null;
}

/** 가정 저장 → 반영 → 저장 실행 → Run → 새로 고침. 반영 접수 뒤로는 진행 위치를 남겨, 화면을 다시 열면 그 위치부터 이어 간다 */
async function proceed(from: ApplyStart | ApplyCheckpoint, flow: ApplyFlow): Promise<FlowResult | typeof ABORTED> {
  const ctx = { tenantId: flow.tenantId, signal: flow.signal };
  const { idempotencyKey, name, applyStartedAt, scenarioId, sentChange } = from;
  const base: CheckpointBase = { v: CHECKPOINT_VERSION, scenarioId, idempotencyKey, name, applyStartedAt, sentChange };
  const timing: ApplyTiming = {};
  let step: AssumptionApplyStepKey = "apply";
  const end = (outcome: ApplyOutcome): FlowResult => ({ outcome, timing, savedStateId: null, keepCheckpoint: false });
  const endWith = (verdict: ApplyVerdict): FlowResult =>
    // 진행 갈래(pending · planned · accepted · computed)가 여기 오면 서버가 약속에 없는 답을 준 것이다
    end(verdict.kind === "pending" || verdict.kind === "planned" || verdict.kind === "accepted" || verdict.kind === "computed" ? { kind: "failed", step, message: null } : verdict);
  const enter = (next: AssumptionApplyStepKey) => {
    step = next;
    flow.show(step, timing);
  };

  let at: ApplyStart | ApplyCheckpoint = from;
  let savedStateId: string | null = null;
  enter(at.phase === "write" || at.phase === "binding" ? "apply" : "compute");
  if (at.phase === "saving" || at.phase === "run") {
    timing.applyMs = at.applyMs;
    flow.show(step, timing);
  }

  while (savedStateId === null) {
    switch (at.phase) {
      case "write": {
        const written = await writeAssumptions(at, flow);
        if (written === ABORTED) return ABORTED;
        // 가정 저장에서 실패했으면 서버 가정은 그대로다 — 버튼은 편집이 서버 값과 다를 때만 다시 연다
        if (written) return endWith(written.kind === "failed" ? { ...written, nothingSaved: true } : written);
        const accepted = await abortable(flow.adapter.requestBinding(scenarioId, ctx), flow.signal);
        if (accepted === ABORTED) return ABORTED;
        if (!accepted.ok) return endWith(verdictOfWrite(accepted, { conflictOn409: false }));
        at = { ...base, phase: "binding", bindingId: accepted.data.bindingId };
        remember(flow.checkpointKey, at);
        break;
      }
      case "binding": {
        const { bindingId } = at;
        const verdict = await poll((signal) => flow.adapter.getBinding(scenarioId, bindingId, { ...ctx, signal }), verdictOfBinding, "apply", applyStartedAt, flow.signal);
        if (verdict === ABORTED) return ABORTED;
        if (verdict.kind !== "planned") return endWith(verdict);
        const computeStartedAt = Date.now();
        timing.applyMs = computeStartedAt - applyStartedAt;
        at = { ...base, phase: "saving", planHash: verdict.planHash, applyMs: timing.applyMs, computeStartedAt };
        remember(flow.checkpointKey, at);
        enter("compute");
        break;
      }
      case "saving": {
        const { planHash, applyMs, computeStartedAt } = at;
        const deadline = requestDeadline(computeStartedAt, flow.signal);
        const saved = await abortable(
          flow.adapter.saveRun(scenarioId, { expectedVariablePlanHash: planHash, idempotencyKey, name }, { ...ctx, signal: deadline.signal }),
          deadline.signal,
        );
        deadline.dispose();
        if (saved === ABORTED && flow.signal.aborted) return ABORTED;
        // 응답을 받지 못했다(상한으로 끊김 · 전송 오류) — 서버가 받았는지 알 수 없다
        if (saved === ABORTED || (!saved.ok && saved.status === null)) {
          remember(flow.checkpointKey, { ...at, unanswered: true });
          return { ...endWith(failedAt("compute")), keepCheckpoint: true };
        }
        const verdict = verdictOfSaveRun(saved);
        if (verdict.kind === "computed") {
          savedStateId = verdict.savedStateId;
          timing.computeMs = Date.now() - computeStartedAt;
        } else if (verdict.kind === "accepted") {
          at = { ...base, phase: "run", runId: verdict.runId, applyMs, computeStartedAt };
          remember(flow.checkpointKey, at);
        } else {
          return endWith(verdict);
        }
        break;
      }
      case "run": {
        const { runId, computeStartedAt } = at;
        const verdict = await poll((signal) => flow.adapter.getRun(runId, { ...ctx, signal }), verdictOfRun, "compute", computeStartedAt, flow.signal);
        if (verdict === ABORTED) return ABORTED;
        if (verdict.kind !== "computed") return endWith(verdict);
        savedStateId = verdict.savedStateId;
        timing.computeMs = Date.now() - computeStartedAt;
        break;
      }
    }
  }

  const refreshStartedAt = Date.now();
  enter("refresh");
  const listed = await flow.refresh(savedStateId, flow.signal);
  if (listed === ABORTED) return ABORTED;
  if (!listed) return end({ kind: "failed", step: "refresh", message: null });
  timing.refreshMs = Date.now() - refreshStartedAt;
  return { outcome: { kind: "done" }, timing, savedStateId, keepCheckpoint: false };
}

export interface UseApplyAssumptionsOptions {
  /** `[Tenant Context]` 의 tenant_id */
  tenantId: string;
  /** 다시 계산할 시나리오. null 이나 빈 문자열이면 run 은 아무것도 하지 않는다 */
  scenarioId: string | null | undefined;
  /**
   * 같은 시나리오의 저장본 목록. 계산이 끝나면 다시 읽고, 새 저장본이 보여야 끝난다.
   * select 가 있으면 done 으로 끝날 때 select(null) 로 최신 저장본을 따라가게 되돌린다 — 앱이 계산 전이나 계산 중에 고른 옛 저장본도 풀린다.
   * useSimulationSavedStates 의 반환을 그대로 넘긴다. 필드만 골라 넘기면 select 가 빠져 되돌리지 않는다
   */
  picker: Pick<SimulationSavedStatePicker, "savedStates" | "status" | "refetch"> & Partial<Pick<SimulationSavedStatePicker, "select">>;
  /**
   * 같은 시나리오의 가정. 편집 값을 요청으로 옮길 서버 값이 여기 있고, 끝나면 다시 읽는다.
   * variablePlanHash 가 있으면 현재 저장본과 견줘, 반영됐지만 계산되지 않은 가정을 idle 의 uncomputed 로 알린다
   */
  assumptions: Pick<SimulationAssumptionList, "variables" | "candidates" | "refetch" | "variablePlanHash">;
}

export interface ApplyAssumptions {
  /** `<AssumptionApplyStatus state>` 에 그대로 넘긴다 */
  state: AssumptionApplyState;
  /**
   * 끝났을 때 새 저장본 id. 화면은 hook 이 최신 저장본으로 되돌리므로 따로 고르지 않아도 된다.
   * 최신이 아니라 이 저장본 자체를 고정해 보이려면 picker.select 에 이 id 를 넘긴다
   */
  savedStateId: string | null;
  /** state 가 failed 일 때만 있다. message 가 없으면 기본 문구다 */
  error: Error | null;
  /**
   * 진행 중이면 무시한다. 끝난 뒤 다시 부르면 새로 시작한다.
   * 저장 실행이 응답 없이 끝난 뒤 다시 부르면, 넘긴 편집이 비었거나 그 실행이 보낸 편집과 같을 때 그 저장 실행을 같은 key · 이름으로 이어받는다
   * (이때 `name` · `expectedVariableRevision` 은 쓰지 않는다). 다르면 그 저장 실행을 버리고 새로 시작한다
   */
  run: (change: AssumptionChange, options: { name?: string | null; expectedVariableRevision: number }) => void;
}

interface ApplyView {
  /** 어느 시나리오의 진행인지 — 시나리오를 바꾼 첫 렌더에 이전 시나리오의 상태를 내지 않는다 */
  key: string | null;
  state: AssumptionApplyState;
  savedStateId: string | null;
}

function errorOf(state: AssumptionApplyState): Error | null {
  if (state.stage !== "failed") return null;
  if (state.message) return new Error(state.message);
  const refreshFailed = state.steps.some((step) => step.key === "refresh" && step.status === "failed");
  return new Error(refreshFailed ? ASSUMPTION_TEXT.refreshFailedFallback : ASSUMPTION_TEXT.failedFallback);
}

/** 가정을 고쳐 다시 계산하고, 새 저장본이 목록에 보일 때까지 세 단계(반영 · 계산 · 새로 고침)를 낸다 */
export function useApplyAssumptions(
  ruleSet: SimulationRuleSetRef,
  { tenantId, scenarioId, picker, assumptions }: UseApplyAssumptionsOptions,
): ApplyAssumptions {
  const adapter = simulationAssumptionAdapter(useApiClient());
  const key = scenarioId ? checkpointKey(tenantId, scenarioId) : null;
  const [view, setView] = useState<ApplyView>({ key: null, state: IDLE_STATE, savedStateId: null });
  const controller = useRef<AbortController | null>(null);
  // 흐름은 여러 렌더에 걸쳐 돈다 — 마지막에 받은 목록 · 가정을 본다
  const latest = useRef({ adapter, picker, assumptions });
  useEffect(() => {
    latest.current = { adapter, picker, assumptions };
  });

  /** 저장본 목록을 다시 읽고, 새 저장본이 목록에 보일 때까지 기다린다. 목록이 실패 · 권한 없음이거나 20초가 지나면 false */
  const untilListed = useCallback(async (savedStateId: string, signal: AbortSignal): Promise<boolean | typeof ABORTED> => {
    const startedAt = Date.now();
    let nextRetryAt = startedAt;
    for (;;) {
      const { picker: list } = latest.current;
      if (list.savedStates.some((item) => item.id === savedStateId)) return true;
      const now = Date.now();
      if (now - startedAt >= REFRESH_LIMIT_MS) return false;
      if (now >= nextRetryAt) {
        // 처음 다시 읽기 전 상태는 이번 계산과 상관없다 — 다시 읽은 뒤에도 실패 · 권한 없음이면 끝낸다
        if (nextRetryAt > startedAt && (list.status === "error" || list.status === "forbidden")) return false;
        list.refetch();
        nextRetryAt += REFRESH_RETRY_MS;
      }
      await sleep(REFRESH_CHECK_MS, signal);
      if (signal.aborted) return ABORTED;
    }
  }, []);

  const start = useCallback(
    (from: ApplyStart | ApplyCheckpoint) => {
      if (!key || !scenarioId) return;
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      const showState = (state: AssumptionApplyState, savedStateId: string | null = null) => {
        if (!current.signal.aborted) setView({ key, state, savedStateId });
      };
      const flow: ApplyFlow = {
        adapter: latest.current.adapter,
        tenantId,
        scenarioId,
        checkpointKey: key,
        signal: current.signal,
        show: (step, timing) => showState({ stage: "running", steps: applySteps(timing, { key: step, status: "running" }) }),
        refresh: (savedStateId, signal) => untilListed(savedStateId, signal),
      };
      const settle = (result: FlowResult | typeof ABORTED) => {
        if (result === ABORTED || current.signal.aborted) return;
        if (!result.keepCheckpoint) forget(key);
        controller.current = null;
        // 결과와 상관없이 가정을 다시 읽는다 — 가정은 이미 저장됐을 수 있고(충돌이면 다른 사람이 바꿨다), 새로 고침 단계는
        // 저장본 목록만 본다. 다시 읽어 두어야 다시 누를 때 옛 revision 으로 보내 스스로 충돌을 내지 않는다
        latest.current.assumptions.refetch();
        // 옛 저장본을 고른 채였어도 다시 계산이 끝나면 최신 저장본(보통 방금 계산한 것)을 보인다 — 앱 코드가 이 규칙을 몰라도 지켜지게 hook 이 되돌린다 (AOS-10055)
        if (result.outcome.kind === "done") latest.current.picker.select?.(null);
        showState(applyStateOf(result.outcome, result.timing), result.savedStateId);
      };
      proceed(from, flow).then(settle, () => settle({ outcome: { kind: "failed", step: "apply", message: null }, timing: {}, savedStateId: null, keepCheckpoint: false }));
    },
    // ruleSet 은 빌드 플러그인이 추적하는 key 다. 요청은 시나리오 단위라 흐름에는 쓰지 않는다
    [key, scenarioId, tenantId, untilListed],
  );

  // 시나리오를 열면 떠나서 끊긴 진행을 이어받고, 떠나면 조회만 멈춘다(진행 위치는 남긴다).
  // 응답 없이 끝나 실패를 보인 저장 실행은 사용자가 다시 누를 때만 이어받는다 — 누르지 않은 요청을 보내지 않고,
  // 떠나기 전에 본 계산 단계 실패를 그대로 보여 다시 누를 수 있게 둔다
  useEffect(() => {
    if (!key || !scenarioId) return;
    const checkpoint = recall(key, scenarioId);
    if (checkpoint?.phase === "saving" && checkpoint.unanswered === true) {
      setView({ key, state: applyStateOf({ kind: "failed", step: "compute", message: null }, { applyMs: checkpoint.applyMs }), savedStateId: null });
    } else if (checkpoint) start(checkpoint);
    return () => {
      controller.current?.abort();
      controller.current = null;
      // 끊긴 진행은 돌아와도 이어받을 기록이 없을 수 있다(가정 저장 중 · 저장소를 못 씀) — 멈춘 running 을 남기지 않는다.
      // 기록이 있으면 돌아올 때 이어받기가 running 을 다시 낸다
      setView((prev) => (prev.key === key && prev.state.stage === "running" ? { key: null, state: IDLE_STATE, savedStateId: null } : prev));
    };
  }, [key, scenarioId, start]);

  const run = useCallback<ApplyAssumptions["run"]>(
    (change, { name = null, expectedVariableRevision }) => {
      if (!key || !scenarioId || controller.current) return;
      const { assumptions: current } = latest.current;
      // 응답 없이 끊긴 저장 실행이 남아 있고 그 뒤 가정을 고치지 않았으면, 가정을 다시 저장하지 않고 같은 key 로 저장 실행부터 이어받는다.
      // 다시 누른 것은 계산을 새로 기다리겠다는 뜻이라 상한은 지금부터 잰다 — 옛 시작 시각이면 상한을 이미 넘겨 곧바로 실패한다.
      // 새 시각을 기록에도 남기고 응답 없음 표시는 지워, 응답 전에 떠났다 돌아오면 마운트가 같은 상한으로 이어받는다.
      // 가정을 고쳤으면 옛 저장 실행은 버리고 고친 값으로 처음부터 한다 — 이어받으면 고친 값이 보내지지 않은 채 끝남을 보인다
      // 고쳤는지는 그 실행이 보낸 편집과 견준다. 화면의 가정은 다시 읽기가 실패했거나 돌아오기 전이면 저장 전 값이라 같은 편집도 고친 것으로 보인다.
      // 편집이 비어 있으면 고치지 않은 것이다 — 다시 연 화면은 편집 상태가 없고, 보낸 편집은 이미 서버 가정이다
      const unanswered = recall(key, scenarioId);
      const noEdits = change.updated.length === 0 && change.created.length === 0;
      const edited =
        !noEdits &&
        (unanswered?.sentChange === undefined ? hasAssumptionChanges(change, current.variables) : changeFingerprint(change) !== unanswered.sentChange);
      if (unanswered?.phase === "saving" && unanswered.unanswered === true && !edited) {
        const resumed: ApplyCheckpoint = { ...unanswered, unanswered: undefined, computeStartedAt: Date.now() };
        remember(key, resumed);
        start(resumed);
        return;
      }
      const requests = toAssumptionRequests(change, { assumptions: current.variables, candidates: current.candidates, expectedVariableRevision });
      if (!requests.ok) {
        setView({ key, state: { stage: "failed", steps: applySteps({}), message: requests.message }, savedStateId: null });
        return;
      }
      // 새로 시작하면 남은 기록을 바로 버린다 — 반영 접수 전에 떠났다 돌아와도 옛 저장 실행을 이어받지 않는다
      forget(key);
      start({
        v: CHECKPOINT_VERSION,
        scenarioId,
        idempotencyKey: generateNonce(),
        name,
        applyStartedAt: Date.now(),
        sentChange: changeFingerprint(change),
        phase: "write",
        requests,
        expectedVariableRevision,
      });
    },
    [key, scenarioId, start],
  );

  // 다른 탭 · 콘솔에서 계산이 끝나 시나리오의 현재 저장본이 바뀌면 가정을 다시 읽는다 — 가정의 계획과 현재 저장본을 같은 시점으로
  // 맞춰야 계산되지 않은 가정을 잘못 알리지 않는다. 현재 저장본이 목록에 없다가 생긴 것도 바뀐 것이다(저장본이 없던 시나리오).
  // 이 시나리오의 목록을 처음 받을 때, 시나리오를 바꾼 직후, 이 화면의 흐름이 도는 동안(끝나면 흐름이 다시 읽는다)은 다시 읽지 않는다 (AOS-9979)
  const currentSavedStateId = picker.savedStates.find((item) => item.scenarioId === scenarioId && item.isCurrent)?.id ?? null;
  const listReceived = picker.status === "success";
  const seenCurrent = useRef<{ key: string | null; received: boolean; id: string | null }>({ key: null, received: false, id: null });
  useEffect(() => {
    const seen = seenCurrent.current;
    // 목록을 아직 못 받았거나 다시 읽다 실패한 동안에는 마지막으로 받은 목록의 현재 저장본을 그대로 기억한다
    if (seen.key === key && !listReceived) return;
    seenCurrent.current = { key, received: listReceived, id: currentSavedStateId };
    if (seen.key !== key || !seen.received || currentSavedStateId === null || seen.id === currentSavedStateId) return;
    if (controller.current) return;
    latest.current.assumptions.refetch();
  }, [key, currentSavedStateId, listReceived]);

  const viewState = view.key === key ? view.state : IDLE_STATE;
  // 진행 · 결과를 보이는 동안에는 그것을 그대로 낸다 — 계산되지 않은 가정은 아무것도 보이지 않을 때(새로 고친 뒤)만 알린다
  const uncomputed =
    viewState.stage === "idle" && hasUncomputedAssumptions({ scenarioId, variablePlanHash: assumptions.variablePlanHash }, picker.savedStates);
  const state = uncomputed ? UNCOMPUTED_IDLE_STATE : viewState;
  const error = useMemo(() => errorOf(state), [state]);
  return { state, savedStateId: view.key === key ? view.savedStateId : null, error, run };
}
