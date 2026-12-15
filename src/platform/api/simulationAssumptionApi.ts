import type { AxiosInstance } from "axios";
import { isLocalMockMode } from "@/platform/hooks/localMock";
import type { AdapterContext, AdapterFailure, AdapterResult, SimulationAssumptionAdapter } from "@/platform/lib/simulationAssumption";
import { localMockAdapter } from "./simulationAssumptionMock";

/** `simulation.runtime#execute`(시뮬레이션 실행) 권한 — 가정 저장 · 반영 · 저장 실행을 서버가 이 권한으로 막는다 */
const EXECUTE_PERMISSION = { resource: "simulation.runtime", action: "execute" } as const;

/** 서버 응답 봉투. 성공은 data, 실패는 meta.code · meta.message 에 담긴다 */
interface Envelope<T> {
  data: T;
}

/** HTTP 오류는 상태와 서버 오류 코드(meta.code)로, 전송 오류 · 중단은 상태 없음으로 옮긴다 */
function toAdapterFailure(cause: unknown): AdapterFailure {
  const response = (cause as { response?: { status?: unknown; data?: { meta?: { code?: unknown } } } } | null)?.response;
  const code = response?.data?.meta?.code;
  return {
    ok: false,
    status: typeof response?.status === "number" ? response.status : null,
    code: typeof code === "string" ? code : null,
    message: cause instanceof Error ? cause.message : null,
  };
}

async function request<T>(send: () => Promise<{ data: Envelope<T> }>): Promise<AdapterResult<T>> {
  try {
    const response = await send();
    return { ok: true, data: response.data.data };
  } catch (cause) {
    return toAdapterFailure(cause);
  }
}

/** 가정 hook 의 실제 요청부. 서버 응답 봉투를 벗기고, 오류는 reject 하지 않고 실패 결과로 돌려준다 */
export function createSimulationAssumptionApi(client: AxiosInstance): SimulationAssumptionAdapter {
  const config = (ctx: AdapterContext) => ({ headers: { "X-Tenant-Id": ctx.tenantId }, signal: ctx.signal });
  const scenario = (scenarioId: string) => `/simulation/scenarios/${encodeURIComponent(scenarioId)}`;
  return {
    getVariables: (scenarioId, ctx) => request(() => client.get(`${scenario(scenarioId)}/variables`, config(ctx))),
    getCandidates: (scenarioId, ctx) => request(() => client.get(`${scenario(scenarioId)}/variable-candidates`, config(ctx))),
    updateVariables: (scenarioId, body, ctx) => request(() => client.patch(`${scenario(scenarioId)}/variables`, body, config(ctx))),
    declareVariable: (scenarioId, body, ctx) => request(() => client.post(`${scenario(scenarioId)}/variables`, body, config(ctx))),
    requestBinding: (scenarioId, ctx) => request(() => client.post(`${scenario(scenarioId)}/variables/bindings`, null, config(ctx))),
    getBinding: (scenarioId, bindingId, ctx) =>
      request(() => client.get(`${scenario(scenarioId)}/variables/bindings/${encodeURIComponent(bindingId)}`, config(ctx))),
    // 저장 실행은 200(차단 · 무변경 · 재현) · 202(접수) 모두 성공으로 넘긴다. 실행 여부는 본문 status 로 lib 가 판정한다
    saveRun: (scenarioId, body, ctx) => request(() => client.post(`${scenario(scenarioId)}/saved-states`, body, config(ctx))),
    getRun: (runId, ctx) => request(() => client.get(`/simulation/runs/${encodeURIComponent(runId)}`, config(ctx))),
    canExecute: async (ctx) => {
      // 권한 기능이 꺼진 환경은 서버가 쓰기를 막지 않으므로 버튼도 연다 (AOS-9766)
      const passport = await request<{ enabled: unknown }>(() => client.get("/authz/passport/status", config(ctx)));
      if (!passport.ok) return passport;
      if (passport.data.enabled === false) return { ok: true, data: { allowed: true, scope: "ALL" } };
      if (passport.data.enabled !== true) return { ok: false, status: null, code: null, message: "unknown passport status" };
      return request(() => client.get("/authz/me/can", { ...config(ctx), params: EXECUTE_PERMISSION }));
    },
  };
}

/** 가정 hook 이 쓰는 요청부. 로컬 더미 모드면 목, 그 밖에는 실제 API 다. 게시 빌드에서는 목 분기가 번들에서 빠진다 */
export function simulationAssumptionAdapter(client: AxiosInstance): SimulationAssumptionAdapter {
  return isLocalMockMode() ? localMockAdapter() : createSimulationAssumptionApi(client);
}
