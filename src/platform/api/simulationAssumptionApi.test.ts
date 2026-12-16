import axios, { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdapterContext } from "@/platform/lib/simulationAssumption";
import { createSimulationAssumptionApi, simulationAssumptionAdapter } from "./simulationAssumptionApi";

interface SentRequest {
  method: string;
  url: string;
  tenantId: unknown;
  body: unknown;
  params: unknown;
}

type Reply = { status: number; data?: unknown } | "network-error";

/** 서버 대신 답하는 axios 어댑터. 보낸 요청을 기록하고, 2xx 가 아니면 axios 가 만드는 것과 같은 AxiosError 로 거절한다 */
function fakeServer(reply: (config: InternalAxiosRequestConfig) => Reply = () => ({ status: 200, data: { meta: { code: "Success", message: "" }, data: null } })) {
  const sent: SentRequest[] = [];
  const adapter: AxiosAdapter = async (config) => {
    sent.push({
      method: (config.method ?? "").toUpperCase(),
      url: config.url ?? "",
      tenantId: config.headers?.["X-Tenant-Id"],
      body: typeof config.data === "string" ? JSON.parse(config.data) : (config.data ?? null),
      params: config.params ?? null,
    });
    const answer = reply(config);
    if (answer === "network-error") throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config);
    const response: AxiosResponse = { data: answer.data ?? "", status: answer.status, statusText: "", headers: {}, config };
    if (answer.status >= 200 && answer.status < 300) return response;
    throw new AxiosError(`Request failed with status code ${answer.status}`, AxiosError.ERR_BAD_RESPONSE, config, null, response);
  };
  return { client: axios.create({ adapter }), sent };
}

const ok = (data: unknown) => ({ status: 200, data: { meta: { code: "Success", message: "" }, data } });
const ctx = (signal = new AbortController().signal): AdapterContext => ({ tenantId: "7", signal });

describe("실제 API 어댑터 — 조회", () => {
  it("가정 목록을 시나리오 경로로 묻고 응답 봉투의 data 를 돌려준다", async () => {
    const list = { scenarioId: "s1", variableRevision: 3, variables: [] };
    const { client, sent } = fakeServer(() => ok(list));

    const result = await createSimulationAssumptionApi(client).getVariables("s1", ctx());

    expect(result).toEqual({ ok: true, data: list });
    expect(sent).toEqual([{ method: "GET", url: "/simulation/scenarios/s1/variables", tenantId: "7", body: null, params: null }]);
  });

  it("가정 목록의 계획 hash 를 그대로 넘긴다 (AOS-9979)", async () => {
    const list = { variableRevision: 3, variables: [], variablePlanHash: "plan-hash-1" };
    const { client } = fakeServer(() => ok(list));

    const result = await createSimulationAssumptionApi(client).getVariables("s1", ctx());

    expect(result.ok && result.data.variablePlanHash).toBe("plan-hash-1");
  });
});

describe("실제 API 어댑터 — 실패를 reject 하지 않고 결과로 돌려준다", () => {
  it.each([
    { name: "403 실행 권한 없음", reply: { status: 403, data: { meta: { code: "AccessDenied", message: "이 시나리오를 바꾸거나 다시 계산할 권한이 없습니다." }, data: null } }, expected: { status: 403, code: "AccessDenied" } },
    { name: "409 가정 revision 불일치", reply: { status: 409, data: { meta: { code: "Conflict", message: "conflict" }, data: null } }, expected: { status: 409, code: "Conflict" } },
    { name: "404", reply: { status: 404, data: { meta: { code: "NotFound", message: "" }, data: null } }, expected: { status: 404, code: "NotFound" } },
    { name: "500", reply: { status: 500, data: { meta: { code: "InternalServerError", message: "" }, data: null } }, expected: { status: 500, code: "InternalServerError" } },
    { name: "본문 없는 502", reply: { status: 502, data: "" }, expected: { status: 502, code: null } },
  ])("$name 은 상태와 meta.code 를 담은 실패다", async ({ reply, expected }) => {
    const { client } = fakeServer(() => reply);

    const result = await createSimulationAssumptionApi(client).getVariables("s1", ctx());

    expect(result).toMatchObject({ ok: false, ...expected });
  });
});

describe("실제 API 어댑터 — 전송 오류와 중단", () => {
  it("네트워크 오류는 상태 없는 실패다", async () => {
    const { client } = fakeServer(() => "network-error");

    const result = await createSimulationAssumptionApi(client).getVariables("s1", ctx());

    expect(result).toMatchObject({ ok: false, status: null, code: null });
  });

  it("이미 끊긴 signal 이면 요청을 보내지 않고 상태 없는 실패로 돌려준다", async () => {
    const { client, sent } = fakeServer();
    const controller = new AbortController();
    controller.abort();

    const result = await createSimulationAssumptionApi(client).getVariables("s1", ctx(controller.signal));

    expect(result).toMatchObject({ ok: false, status: null });
    expect(sent).toEqual([]);
  });
});

describe("실제 API 어댑터 — 나머지 조회", () => {
  it("가정 후보를 시나리오 경로로 묻는다", async () => {
    const catalog = { scenarioId: "s1", candidates: [] };
    const { client, sent } = fakeServer(() => ok(catalog));

    const result = await createSimulationAssumptionApi(client).getCandidates("s1", ctx());

    expect(result).toEqual({ ok: true, data: catalog });
    expect(sent[0]).toMatchObject({ method: "GET", url: "/simulation/scenarios/s1/variable-candidates", tenantId: "7" });
  });
});

describe("실제 API 어댑터 — 폴링 조회", () => {
  it("반영 상태를 반영 id 경로로 묻는다", async () => {
    const binding = { bindingId: "b 1", status: "RUNNING" };
    const { client, sent } = fakeServer(() => ok(binding));

    const result = await createSimulationAssumptionApi(client).getBinding("s1", "b 1", ctx());

    expect(result).toEqual({ ok: true, data: binding });
    expect(sent[0]).toMatchObject({ method: "GET", url: "/simulation/scenarios/s1/variables/bindings/b%201", tenantId: "7" });
  });

  it("Run 상태를 Run 경로로 묻는다", async () => {
    const run = { runId: "r1", status: "RUNNING" };
    const { client, sent } = fakeServer(() => ok(run));

    const result = await createSimulationAssumptionApi(client).getRun("r1", ctx());

    expect(result).toEqual({ ok: true, data: run });
    expect(sent[0]).toMatchObject({ method: "GET", url: "/simulation/runs/r1", tenantId: "7" });
  });
});

describe("실제 API 어댑터 — 쓰기", () => {
  it("가정 일괄 수정은 받은 본문 그대로 PATCH 한다", async () => {
    const body = { expectedVariableRevision: 3, variables: [{ variableId: "v1", value: 1.5 }] };
    const list = { scenarioId: "s1", variableRevision: 4, variables: [] };
    const { client, sent } = fakeServer(() => ok(list));

    const result = await createSimulationAssumptionApi(client).updateVariables("s1", body as never, ctx());

    expect(result).toEqual({ ok: true, data: list });
    expect(sent[0]).toMatchObject({ method: "PATCH", url: "/simulation/scenarios/s1/variables", tenantId: "7", body });
  });

  it("새 가정 선언은 받은 본문 그대로 POST 한다", async () => {
    const body = { label: "단가", objectType: "o", property: "p", operation: "SET", value: 1, selector: [] };
    const declared = { variableId: "v9" };
    const { client, sent } = fakeServer(() => ok(declared));

    const result = await createSimulationAssumptionApi(client).declareVariable("s1", body as never, ctx());

    expect(result).toEqual({ ok: true, data: declared });
    expect(sent[0]).toMatchObject({ method: "POST", url: "/simulation/scenarios/s1/variables", tenantId: "7", body });
  });

  it("반영 접수는 본문 없이 POST 한다", async () => {
    const accepted = { bindingId: "b1", status: "PENDING" };
    const { client, sent } = fakeServer(() => ok(accepted));

    const result = await createSimulationAssumptionApi(client).requestBinding("s1", ctx());

    expect(result).toEqual({ ok: true, data: accepted });
    expect(sent[0]).toMatchObject({ method: "POST", url: "/simulation/scenarios/s1/variables/bindings", tenantId: "7", body: null });
  });

  it.each([
    { name: "202 ACCEPTED", status: 202, data: { status: "ACCEPTED", runId: "r1" } },
    { name: "200 NO_CHANGES", status: 200, data: { status: "NO_CHANGES" } },
    { name: "200 EXECUTED", status: 200, data: { status: "EXECUTED", runId: "r0", savedState: { savedStateId: "ss0" } } },
  ])("저장 실행 $name 은 성공으로 넘기고 판정은 본문 status 에 맡긴다", async ({ status, data }) => {
    const body = { idempotencyKey: "k1", planHash: "h1" };
    const { client, sent } = fakeServer(() => ({ status, data: { meta: { code: "Success", message: "" }, data } }));

    const result = await createSimulationAssumptionApi(client).saveRun("s1", body as never, ctx());

    expect(result).toEqual({ ok: true, data });
    expect(sent[0]).toMatchObject({ method: "POST", url: "/simulation/scenarios/s1/saved-states", tenantId: "7", body });
  });
});

describe("실제 API 어댑터 — 요청 중 중단", () => {
  it("응답 전에 signal 이 끊기면 상태 없는 실패로 돌려준다", async () => {
    const controller = new AbortController();
    const client = axios.create({
      adapter: (config) =>
        new Promise((_, reject) => {
          config.signal?.addEventListener?.("abort", () => reject(new axios.CanceledError(undefined, undefined, config)));
        }),
    });

    const pending = createSimulationAssumptionApi(client).getRun("r1", ctx(controller.signal));
    controller.abort();

    expect(await pending).toMatchObject({ ok: false, status: null, code: null });
  });
});

describe("실제 API 어댑터 — 실행 권한", () => {
  const passport = (enabled: unknown) => ok({ enabled });
  const can = { allowed: true, scope: "ALL" };

  it("권한 기능이 켜져 있으면 시뮬레이션 실행 권한을 묻고 그 답을 돌려준다", async () => {
    const { client, sent } = fakeServer((config) => (config.url === "/authz/passport/status" ? passport(true) : ok(can)));

    const result = await createSimulationAssumptionApi(client).canExecute(ctx());

    expect(result).toEqual({ ok: true, data: can });
    expect(sent.map((request) => request.url)).toEqual(["/authz/passport/status", "/authz/me/can"]);
    expect(sent[1]).toMatchObject({ method: "GET", tenantId: "7", params: { resource: "simulation.runtime", action: "execute" } });
  });

  it("권한 기능이 꺼져 있으면 실행 권한을 묻지 않고 전부 허용으로 돌려준다", async () => {
    const { client, sent } = fakeServer(() => passport(false));

    const result = await createSimulationAssumptionApi(client).canExecute(ctx());

    expect(result).toEqual({ ok: true, data: { allowed: true, scope: "ALL" } });
    expect(sent.map((request) => request.url)).toEqual(["/authz/passport/status"]);
  });

  it("실행 권한 조회가 401 이면 실패다", async () => {
    const { client } = fakeServer((config) =>
      config.url === "/authz/passport/status" ? passport(true) : { status: 401, data: { meta: { code: "Unauthorized", message: "" }, data: null } },
    );

    expect(await createSimulationAssumptionApi(client).canExecute(ctx())).toMatchObject({ ok: false, status: 401 });
  });

  it("권한 기능 상태 조회가 500 이면 실행 권한을 묻지 않고 실패다", async () => {
    const { client, sent } = fakeServer(() => ({ status: 500, data: { meta: { code: "InternalServerError", message: "" }, data: null } }));

    expect(await createSimulationAssumptionApi(client).canExecute(ctx())).toMatchObject({ ok: false, status: 500 });
    expect(sent).toHaveLength(1);
  });

  it("권한 기능 상태가 불린이 아니면 실행 권한을 묻지 않고 실패다", async () => {
    const { client, sent } = fakeServer(() => passport("yes"));

    expect(await createSimulationAssumptionApi(client).canExecute(ctx())).toMatchObject({ ok: false, status: null });
    expect(sent).toHaveLength(1);
  });
});

describe("요청부 고르기", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("로컬 더미 모드가 아니면 넘긴 클라이언트로 서버에 묻는다", async () => {
    vi.stubEnv("VITE_AOS_PREVIEW", "");
    const { client, sent } = fakeServer(() => ok({ scenarioId: "s1", variableRevision: 1, variables: [] }));

    const result = await simulationAssumptionAdapter(client).getVariables("s1", ctx());

    expect(result).toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
  });

  it("로컬 더미 모드면 클라이언트로 묻지 않고 목이 답한다", async () => {
    vi.stubEnv("VITE_AOS_PREVIEW", "mock");
    const { client, sent } = fakeServer();

    const result = await simulationAssumptionAdapter(client).canExecute(ctx());

    expect(result).toEqual({ ok: true, data: { allowed: true, scope: "ALL" } });
    expect(sent).toEqual([]);
  });
});
