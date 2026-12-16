import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSimulationAggregate, useSimulationOverlay, useSimulationSavedStates, useSimulationScenarios } from "./useSimulationResult";
import { PostMessageType, type SimulationScenarioSelectedPayload } from "@/platform/types/auth.types";

const post = vi.fn();
const get = vi.fn();
// 실제 useApiClient 처럼 렌더마다 같은 client 를 돌려준다
const client = { post, get };
vi.mock("@/platform/api/api.client", () => ({ useApiClient: () => client }));

const MARGIN = { id: "saved-1" };
const BASE = { id: "saved-0" };
const ROWS = "/simulation/saved-states/saved-1/overlay/rows";
const AGGREGATE = "/simulation/saved-states/overlay/aggregate";

function ok(data: unknown) {
  return { data: { data: data } };
}

function httpError(status: number) {
  return Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  post.mockReset();
  get.mockReset();
});

describe("useSimulationOverlay", () => {
  it("조건을 그대로 실어 저장본 overlay 를 조회한다", async () => {
    const page = { items: [{ objectKey: "1", values: { margin: { valueState: "ABSENT" } } }], nextCursor: "c2" };
    post.mockResolvedValue(ok(page));
    const sort = { property: "margin", part: "DELTA" as const, direction: "DESC" as const };
    const filters = [{ property: "category", operator: "EQ", values: ["A"] }];

    const hook = renderHook(() =>
      useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product", properties: ["margin"], filters, sort, limit: 50, cursor: "c1" }),
    );

    expect(hook.result.current.status).toBe("running");
    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    expect(post).toHaveBeenCalledWith(
      ROWS,
      { objectType: "product", properties: ["margin"], filters, sort, limit: 50, cursor: "c1" },
      expect.objectContaining({ headers: { "X-Tenant-Id": "7" } }),
    );
    expect(hook.result.current).toMatchObject({ data: page, isLoading: false, isForbidden: false, error: null });
  });

  it("403 은 오류가 아니라 forbidden 이다", async () => {
    post.mockRejectedValue(httpError(403));
    const hook = renderHook(() => useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product" }));

    await waitFor(() => expect(hook.result.current.status).toBe("forbidden"));
    expect(hook.result.current).toMatchObject({ isForbidden: true, data: null, error: null });
  });

  it("그 밖의 실패는 error 다", async () => {
    post.mockRejectedValue(httpError(500));
    const hook = renderHook(() => useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product" }));

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.isForbidden).toBe(false);
    expect(hook.result.current.error?.message).toContain("500");
  });

  it("enabled 를 끄면 진행 중인 요청을 끊고 idle 로 돌아간다", async () => {
    post.mockReturnValue(new Promise(() => {}));
    const hook = renderHook(({ enabled }) => useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product", enabled }), {
      initialProps: { enabled: true },
    });
    const { signal } = post.mock.calls[0][2] as { signal: AbortSignal };

    hook.rerender({ enabled: false });

    expect(signal.aborted).toBe(true);
    expect(hook.result.current.status).toBe("idle");
  });

  it("enabled=false 면 조회하지 않고 idle 이다", () => {
    const hook = renderHook(() => useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product", enabled: false }));

    expect(post).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe("idle");
  });

  it("조건이 바뀌면 늦게 온 이전 응답을 버린다", async () => {
    const first = deferred<unknown>();
    post.mockReturnValueOnce(first.promise).mockResolvedValueOnce(ok({ items: [], nextCursor: null, page: 2 }));
    const hook = renderHook(({ cursor }) => useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product", cursor }), {
      initialProps: { cursor: null as string | null },
    });

    hook.rerender({ cursor: "c2" });
    await waitFor(() => expect(hook.result.current.data).toMatchObject({ page: 2 }));
    await act(async () => first.resolve(ok({ items: [], nextCursor: "c2", page: 1 })));

    expect(hook.result.current.data).toMatchObject({ page: 2 });
  });

  it("저장본을 바꾸면 응답이 오기 전까지 이전 저장본의 행을 보여 주지 않는다", async () => {
    post.mockResolvedValueOnce(ok({ items: [], page: "a" })).mockReturnValueOnce(new Promise(() => {}));
    const hook = renderHook(({ saved }) => useSimulationOverlay(saved, { tenantId: "7", objectType: "product" }), {
      initialProps: { saved: MARGIN },
    });
    await waitFor(() => expect(hook.result.current.data).toMatchObject({ page: "a" }));

    hook.rerender({ saved: BASE });

    expect(hook.result.current).toMatchObject({ status: "running", data: null });
  });

  it("상수에 없는 key 로 불러도 렌더에서 던지지 않는다", async () => {
    post.mockRejectedValue(httpError(400));
    const missing = undefined as unknown as typeof MARGIN;
    const hook = renderHook(() => useSimulationOverlay(missing, { tenantId: "7", objectType: "product" }));

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
  });

  it("refetch 는 같은 조건으로 다시 조회한다", async () => {
    post.mockResolvedValue(ok({ items: [] }));
    const hook = renderHook(() => useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product" }));
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    act(() => hook.result.current.refetch());

    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  });

  it("렌더마다 새로 만든 같은 조건으로는 다시 조회하지 않는다", async () => {
    post.mockResolvedValue(ok({ items: [] }));
    const hook = renderHook(() => useSimulationOverlay(MARGIN, { tenantId: "7", objectType: "product", properties: ["margin"] }));
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    hook.rerender();

    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe("useSimulationAggregate", () => {
  it("저장본 배열을 순서대로 savedStateIds 로 싣는다", async () => {
    post.mockResolvedValue(ok({ groups: [] }));
    const hook = renderHook(() =>
      useSimulationAggregate([BASE, MARGIN], { tenantId: "7", objectType: "product", properties: ["margin"], groupBy: ["category"], filters: [] }),
    );

    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    expect(post).toHaveBeenCalledWith(
      AGGREGATE,
      { savedStateIds: ["saved-0", "saved-1"], objectType: "product", properties: ["margin"], groupBy: ["category"], filters: [] },
      expect.objectContaining({ headers: { "X-Tenant-Id": "7" } }),
    );
  });

  it("저장본 하나도 받는다", async () => {
    post.mockResolvedValue(ok({ groups: [] }));
    renderHook(() => useSimulationAggregate(MARGIN, { tenantId: "7", objectType: "product" }));

    await waitFor(() => expect(post).toHaveBeenCalledWith(AGGREGATE, expect.objectContaining({ savedStateIds: ["saved-1"] }), expect.anything()));
  });

  it("403 은 forbidden 이다", async () => {
    post.mockRejectedValue(httpError(403));
    const hook = renderHook(() => useSimulationAggregate(MARGIN, { tenantId: "7", objectType: "product" }));

    await waitFor(() => expect(hook.result.current.status).toBe("forbidden"));
  });
});

describe("결과 hook 에 고른 저장본이 아직 없을 때 (AOS-9031)", () => {
  it("overlay 는 null 저장본이면 조회하지 않고 idle 이다", () => {
    const hook = renderHook(() => useSimulationOverlay(null, { tenantId: "7", objectType: "product" }));

    expect(post).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe("idle");
  });

  it("aggregate 는 하나라도 null 이면 조회하지 않는다", () => {
    const hook = renderHook(() => useSimulationAggregate([BASE, null], { tenantId: "7", objectType: "product" }));

    expect(post).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe("idle");
  });
});

describe("useSimulationSavedStates (AOS-9031)", () => {
  const COST = { id: "rule-set-cost" };

  function item(id: string, createdAt: string) {
    return { savedStateId: id, savedStateName: `저장 ${id}`, scenarioId: "sc-1", scenarioName: "원가 인상", createdAt, ruleSetVersion: 3, runId: "r" };
  }

  function page(...items: ReturnType<typeof item>[]) {
    return ok({ savedStates: items, nextCursor: null });
  }

  it("그 Rule Set 의 최근 저장본을 받아 가장 최근 것을 고른다", async () => {
    get.mockResolvedValue(page(item("s2", "2026-11-26T02:00:00Z"), item("s1", "2026-11-26T01:00:00Z")));

    const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", size: 10, refreshIntervalMs: 0 }));

    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    expect(get).toHaveBeenCalledWith(
      "/simulation/saved-states",
      expect.objectContaining({ params: { ruleSetId: "rule-set-cost", size: 10 }, headers: { "X-Tenant-Id": "7" } }),
    );
    expect(hook.result.current.savedStates.map((s) => s.id)).toEqual(["s2", "s1"]);
    expect(hook.result.current.selected).toEqual({
      id: "s2",
      name: "저장 s2",
      scenarioId: "sc-1",
      scenarioName: "원가 인상",
      savedAt: "2026-11-26T02:00:00Z",
      ruleSetVersion: 3,
      isCurrent: false,
      variablePlanHash: null,
    });
    expect(hook.result.current.followsLatest).toBe(true);
  });

  it("서버가 보낸 현재 저장본 표시와 계산에 쓴 계획 hash 를 싣고, 보내지 않으면 모름으로 둔다 (AOS-9979)", async () => {
    get.mockResolvedValue(
      page(
        { ...item("s2", "2026-11-26T02:00:00Z"), isCurrent: true, variablePlanHash: "h2" } as ReturnType<typeof item>,
        { ...item("s1", "2026-11-26T01:00:00Z"), isCurrent: false, variablePlanHash: null } as ReturnType<typeof item>,
        item("s0", "2026-11-26T00:00:00Z"),
      ),
    );

    const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", size: 10, refreshIntervalMs: 0 }));

    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    expect(hook.result.current.savedStates.map(({ id, isCurrent, variablePlanHash }) => ({ id, isCurrent, variablePlanHash }))).toEqual([
      { id: "s2", isCurrent: true, variablePlanHash: "h2" },
      { id: "s1", isCurrent: false, variablePlanHash: null },
      // 구버전 서버는 계획 hash 를 보내지 않는다 — 모름(null)이고, 현재 표시가 없으면 현재가 아니다
      { id: "s0", isCurrent: false, variablePlanHash: null },
    ]);
  });

  it("다시 읽어 새 저장본이 생기면 고르지 않은 화면은 그것을 따라가고, 그동안 목록을 지우지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const next = deferred<unknown>();
      get.mockResolvedValueOnce(page(item("s1", "2026-11-26T01:00:00Z"))).mockReturnValueOnce(next.promise);
      const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 10_000 }));
      await waitFor(() => expect(hook.result.current.selected?.id).toBe("s1"));

      await act(async () => vi.advanceTimersByTime(10_000));

      expect(get).toHaveBeenCalledTimes(2);
      expect(hook.result.current).toMatchObject({ status: "success", savedStates: [expect.objectContaining({ id: "s1" })] });
      await act(async () => next.resolve(page(item("s2", "2026-11-26T02:00:00Z"), item("s1", "2026-11-26T01:00:00Z"))));
      expect(hook.result.current.selected?.id).toBe("s2");
    } finally {
      vi.useRealTimers();
    }
  });

  it("직접 고른 저장본은 새 저장본이 생겨도 유지하고, null 로 고르면 다시 최신을 따라간다", async () => {
    get
      .mockResolvedValueOnce(page(item("s2", "2026-11-26T02:00:00Z"), item("s1", "2026-11-26T01:00:00Z")))
      .mockResolvedValue(page(item("s3", "2026-11-26T03:00:00Z"), item("s2", "2026-11-26T02:00:00Z"), item("s1", "2026-11-26T01:00:00Z")));
    const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 0 }));
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    act(() => hook.result.current.select("s1"));
    act(() => hook.result.current.refetch());
    await waitFor(() => expect(hook.result.current.savedStates).toHaveLength(3));

    expect(hook.result.current).toMatchObject({ selected: expect.objectContaining({ id: "s1" }), followsLatest: false });
    act(() => hook.result.current.select(null));
    expect(hook.result.current).toMatchObject({ selected: expect.objectContaining({ id: "s3" }), followsLatest: true });
  });

  it("고른 저장본이 목록에서 빠지면 가장 최근 저장본으로 돌아간다", async () => {
    get
      .mockResolvedValueOnce(page(item("s2", "2026-11-26T02:00:00Z"), item("s1", "2026-11-26T01:00:00Z")))
      .mockResolvedValue(page(item("s2", "2026-11-26T02:00:00Z")));
    const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 0 }));
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    act(() => hook.result.current.select("s1"));
    act(() => hook.result.current.refetch());
    await waitFor(() => expect(hook.result.current.savedStates).toHaveLength(1));

    expect(hook.result.current).toMatchObject({ selected: expect.objectContaining({ id: "s2" }), followsLatest: true });
  });

  it("저장본이 없으면 selected 는 null 이고, 403 은 forbidden 이다", async () => {
    get.mockResolvedValueOnce(page());
    const empty = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 0 }));
    await waitFor(() => expect(empty.result.current.status).toBe("success"));
    expect(empty.result.current.selected).toBeNull();

    get.mockRejectedValueOnce(httpError(403));
    const denied = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 0 }));
    await waitFor(() => expect(denied.result.current.status).toBe("forbidden"));
    expect(denied.result.current).toMatchObject({ isForbidden: true, error: null, savedStates: [], selected: null });
  });

  it("403 을 받으면 주기 다시 읽기를 멈추고, 직접 다시 읽어도 로딩으로 바뀌지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      get.mockRejectedValue(httpError(403));
      const seen: string[] = [];
      const hook = renderHook(() => {
        const picker = useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 5_000 });
        seen.push(picker.status);
        return picker;
      });
      await waitFor(() => expect(hook.result.current.status).toBe("forbidden"));
      const firstForbidden = seen.indexOf("forbidden");

      await act(async () => vi.advanceTimersByTime(30_000));
      expect(get).toHaveBeenCalledTimes(1);

      act(() => hook.result.current.refetch());
      await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
      await act(async () => vi.advanceTimersByTime(0));

      expect(seen.slice(firstForbidden)).not.toContain("running");
      expect(hook.result.current.status).toBe("forbidden");
    } finally {
      vi.useRealTimers();
    }
  });

  it("화면이 가려져 있으면 다시 읽지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      get.mockResolvedValue(page(item("s1", "2026-11-26T01:00:00Z")));
      const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 10_000 }));
      await waitFor(() => expect(hook.result.current.status).toBe("success"));

      await act(async () => vi.advanceTimersByTime(30_000));

      expect(get).toHaveBeenCalledTimes(1);
    } finally {
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });

  it("고른 저장본을 overlay 에 넘기면 그 저장본의 결과를 읽고, 바뀔 때만 다시 읽는다", async () => {
    get.mockResolvedValue(page(item("s2", "2026-11-26T02:00:00Z"), item("s1", "2026-11-26T01:00:00Z")));
    post.mockResolvedValue(ok({ items: [] }));
    const hook = renderHook(() => {
      const picker = useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 0 });
      const rows = useSimulationOverlay(picker.selected, { tenantId: "7", objectType: "product" });
      return { picker, rows };
    });
    await waitFor(() => expect(hook.result.current.rows.status).toBe("success"));
    expect(post).toHaveBeenLastCalledWith("/simulation/saved-states/s2/overlay/rows", expect.anything(), expect.anything());

    act(() => hook.result.current.picker.refetch());
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenCalledTimes(1);

    act(() => hook.result.current.picker.select("s1"));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith("/simulation/saved-states/s1/overlay/rows", expect.anything(), expect.anything()));
  });

  it("다시 읽다 실패해도 이미 받은 목록과 고른 저장본을 지우지 않는다 — 결과를 다시 조회하지 않는다", async () => {
    get.mockResolvedValueOnce(page(item("s1", "2026-11-26T01:00:00Z"))).mockRejectedValueOnce(httpError(502));
    post.mockResolvedValue(ok({ items: [] }));
    const hook = renderHook(() => {
      const picker = useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 0 });
      const rows = useSimulationOverlay(picker.selected, { tenantId: "7", objectType: "product" });
      return { picker, rows };
    });
    await waitFor(() => expect(hook.result.current.rows.status).toBe("success"));

    act(() => hook.result.current.picker.refetch());
    await waitFor(() => expect(hook.result.current.picker.status).toBe("error"));

    expect(hook.result.current.picker.selected?.id).toBe("s1");
    expect(hook.result.current.rows.status).toBe("success");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("Rule Set 을 바꾸면 이전 Rule Set 의 저장본으로 결과를 조회하지 않는다", async () => {
    get.mockImplementation((_path: string, config: { params: { ruleSetId: string } }) =>
      Promise.resolve(page(item(config.params.ruleSetId === "a" ? "sa" : "sb", "2026-11-26T01:00:00Z"))),
    );
    post.mockResolvedValue(ok({ items: [] }));
    const hook = renderHook(
      ({ ruleSet }) => {
        const picker = useSimulationSavedStates(ruleSet, { tenantId: "7", refreshIntervalMs: 0 });
        return useSimulationOverlay(picker.selected, { tenantId: "7", objectType: "product" });
      },
      { initialProps: { ruleSet: { id: "a" } } },
    );
    await waitFor(() => expect(hook.result.current.status).toBe("success"));

    hook.rerender({ ruleSet: { id: "b" } });
    await waitFor(() => expect(post).toHaveBeenLastCalledWith("/simulation/saved-states/sb/overlay/rows", expect.anything(), expect.anything()));

    expect(post.mock.calls.map((c) => c[0])).toEqual([
      "/simulation/saved-states/sa/overlay/rows",
      "/simulation/saved-states/sb/overlay/rows",
    ]);
  });

  it("enabled=false 면 목록을 읽지 않고 다시 읽지도 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 5_000, enabled: false }));
      await act(async () => vi.advanceTimersByTime(20_000));

      expect(get).not.toHaveBeenCalled();
      expect(hook.result.current).toMatchObject({ status: "idle", selected: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("Rule Set 을 바꾼 첫 렌더는 이전 조회의 상태가 아니라 running 이다", async () => {
    get.mockImplementation((_p: string, config: { params: { ruleSetId: string } }) =>
      config.params.ruleSetId === "a" ? Promise.resolve(page(item("sa", "2026-11-26T01:00:00Z"))) : new Promise(() => {}),
    );
    const hook = renderHook(({ ruleSet }) => useSimulationSavedStates(ruleSet, { tenantId: "7", refreshIntervalMs: 0 }), {
      initialProps: { ruleSet: { id: "a" } },
    });
    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    hook.rerender({ ruleSet: { id: "b" } });

    expect(hook.result.current.status).toBe("running");
    expect(hook.result.current.savedStates).toEqual([]);
  });

  it("응답이 다시 읽는 간격보다 느려도 진행 중인 요청을 끊지 않고 그 응답을 받는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const slow = deferred<unknown>();
      get.mockReturnValueOnce(slow.promise).mockResolvedValue(page(item("s2", "2026-11-26T02:00:00Z")));
      const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", refreshIntervalMs: 5_000 }));

      await act(async () => vi.advanceTimersByTime(12_000));
      const { signal } = get.mock.calls[0][1] as { signal: AbortSignal };
      expect(signal.aborted).toBe(false);
      expect(get).toHaveBeenCalledTimes(1);
      await act(async () => slow.resolve(page(item("s1", "2026-11-26T01:00:00Z"))));

      expect(hook.result.current.selected?.id).toBe("s1");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Scenario 단위로 고르기 (AOS-9131)", () => {
  const COST = { id: "rule-set-cost" };

  function item(id: string, scenarioId: string, createdAt: string) {
    return { savedStateId: id, savedStateName: null, sequenceNo: Number(id.slice(1)), scenarioId, scenarioName: `시나리오 ${scenarioId}`, createdAt, ruleSetVersion: 3 };
  }

  function page(...items: ReturnType<typeof item>[]) {
    return ok({ savedStates: items, nextCursor: null });
  }

  it("Rule Set 의 Scenario 목록을 받는다", async () => {
    get.mockResolvedValue(
      ok({
        scenarios: [
          { scenarioId: "sc-2", scenarioName: "물류비 인하", scenarioStatus: "ACTIVE", savedStateCount: 1, latestSavedAt: "2026-11-26T02:00:00Z" },
          { scenarioId: "sc-1", scenarioName: "원가 인상", scenarioStatus: "DISCARDED", savedStateCount: 3, latestSavedAt: "2026-11-25T02:00:00Z" },
        ],
        truncated: true,
      }),
    );

    const hook = renderHook(() => useSimulationScenarios(COST, { tenantId: "7", refreshIntervalMs: 0 }));

    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    expect(get).toHaveBeenCalledWith(
      "/simulation/saved-states/scenarios",
      expect.objectContaining({ params: { ruleSetId: "rule-set-cost" }, headers: { "X-Tenant-Id": "7" } }),
    );
    expect(hook.result.current.scenarios).toEqual([
      { id: "sc-2", name: "물류비 인하", status: "ACTIVE", savedStateCount: 1, latestSavedAt: "2026-11-26T02:00:00Z" },
      { id: "sc-1", name: "원가 인상", status: "DISCARDED", savedStateCount: 3, latestSavedAt: "2026-11-25T02:00:00Z" },
    ]);
    expect(hook.result.current.truncated).toBe(true);
  });

  it("Scenario 목록도 403 은 forbidden 이다", async () => {
    get.mockRejectedValue(httpError(403));
    const hook = renderHook(() => useSimulationScenarios(COST, { tenantId: "7", refreshIntervalMs: 0 }));
    await waitFor(() => expect(hook.result.current.isForbidden).toBe(true));
    expect(hook.result.current.scenarios).toEqual([]);
  });

  it("scenarioId 를 주면 서버에 그 Scenario 로 좁혀 달라고 한다", async () => {
    get.mockResolvedValue(page(item("s1", "sc-1", "2026-11-26T01:00:00Z")));

    const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", scenarioId: "sc-1", refreshIntervalMs: 0 }));

    await waitFor(() => expect(hook.result.current.selected?.id).toBe("s1"));
    expect(get).toHaveBeenCalledWith(
      "/simulation/saved-states",
      expect.objectContaining({ params: { ruleSetId: "rule-set-cost", scenarioId: "sc-1", size: 20 } }),
    );
    // 이름 없는 저장본을 구별하는 Scenario 안 순번을 그대로 싣는다
    expect(hook.result.current.selected).toMatchObject({ name: null, sequenceNo: 1, scenarioName: "시나리오 sc-1" });
  });

  it.each([null, ""])("scenarioId 가 %j 이면 아직 고르지 않은 것이라 조회하지 않고 selected 가 null 이다", (scenarioId) => {
    const hook = renderHook(() => useSimulationSavedStates(COST, { tenantId: "7", scenarioId, refreshIntervalMs: 0 }));

    expect(get).not.toHaveBeenCalled();
    expect(hook.result.current).toMatchObject({ status: "idle", selected: null, savedStates: [] });
  });

  it("두 열이 같은 저장본을 고르면 aggregate 를 조회하지 않고 그 이유를 error 로 준다", () => {
    const hook = renderHook(() => useSimulationAggregate([MARGIN, { id: MARGIN.id }], { tenantId: "7", objectType: "product" }));

    expect(post).not.toHaveBeenCalled();
    // idle 이면 "아직 저장된 결과가 없습니다" 로 그려진다 — 이유가 있는 실패라 error 로 낸다
    expect(hook.result.current).toMatchObject({ status: "error", data: null, error: expect.objectContaining({ message: expect.stringContaining("같은 저장본") }) });
  });

  it("Scenario 를 바꾸면 고른 저장본을 풀고 새 Scenario 의 최신을 따라가며, 돌아와도 예전 선택을 되살리지 않는다", async () => {
    get.mockImplementation((_path: string, { params }: { params: { scenarioId?: string } }) =>
      Promise.resolve(
        params.scenarioId === "sc-1"
          ? page(item("a2", "sc-1", "2026-11-26T02:00:00Z"), item("a1", "sc-1", "2026-11-26T01:00:00Z"))
          : page(item("b1", "sc-2", "2026-11-26T03:00:00Z")),
      ),
    );
    const hook = renderHook(({ scenarioId }) => useSimulationSavedStates(COST, { tenantId: "7", scenarioId, refreshIntervalMs: 0 }), {
      initialProps: { scenarioId: "sc-1" },
    });
    await waitFor(() => expect(hook.result.current.selected?.id).toBe("a2"));
    act(() => hook.result.current.select("a1"));
    expect(hook.result.current).toMatchObject({ selected: expect.objectContaining({ id: "a1" }), followsLatest: false });

    hook.rerender({ scenarioId: "sc-2" });
    // 바꾼 첫 렌더에도 이전 Scenario 의 저장본을 내지 않는다
    expect(hook.result.current.selected).toBeNull();
    await waitFor(() => expect(hook.result.current.selected?.id).toBe("b1"));
    expect(hook.result.current.followsLatest).toBe(true);

    hook.rerender({ scenarioId: "sc-1" });
    await waitFor(() => expect(hook.result.current.selected?.id).toBe("a2"));
    expect(hook.result.current.followsLatest).toBe(true);
  });

  it("열마다 고른 저장본을 aggregate 에 나란히 넘기고, 한 열이라도 고르지 않았으면 조회하지 않는다", async () => {
    get.mockImplementation((_path: string, { params }: { params: { scenarioId?: string } }) =>
      Promise.resolve(params.scenarioId === "sc-1" ? page(item("a1", "sc-1", "2026-11-26T01:00:00Z")) : page(item("b1", "sc-2", "2026-11-26T03:00:00Z"))),
    );
    post.mockResolvedValue(ok({ groups: [] }));
    const hook = renderHook(
      ({ second }) => {
        const left = useSimulationSavedStates(COST, { tenantId: "7", scenarioId: "sc-1", refreshIntervalMs: 0 });
        const right = useSimulationSavedStates(COST, { tenantId: "7", scenarioId: second, refreshIntervalMs: 0 });
        return useSimulationAggregate([left.selected, right.selected], { tenantId: "7", objectType: "product" });
      },
      { initialProps: { second: null as string | null } },
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(post).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe("idle");

    hook.rerender({ second: "sc-2" });

    await waitFor(() => expect(hook.result.current.status).toBe("success"));
    expect(post).toHaveBeenCalledWith(AGGREGATE, expect.objectContaining({ savedStateIds: ["a1", "b1"] }), expect.anything());
  });
});

describe("고른 시나리오를 콘솔에 알린다 (AOS-9764)", () => {
  const fakeParent = { postMessage: vi.fn() };
  const RULE_SET = { id: "rule-set-1" };

  beforeEach(() => {
    fakeParent.postMessage.mockReset();
    get.mockResolvedValue(ok({ savedStates: [] }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function embedded() {
    vi.spyOn(window, "parent", "get").mockReturnValue(fakeParent as unknown as Window);
  }

  function sent() {
    return fakeParent.postMessage.mock.calls;
  }

  it("iframe 안에서 시나리오를 고르면 부모에 시나리오 · Rule Set 을 한 번 알린다", async () => {
    embedded();

    renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    expect(sent()[0]).toEqual([{ type: "simulation.scenarioSelected", scenarioId: "s1", ruleSetId: "rule-set-1" }, "*"]);
  });

  it("본문에는 type · scenarioId · ruleSetId 셋만 싣는다", async () => {
    embedded();

    renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    expect(Object.keys(sent()[0][0] as object).sort()).toEqual(["ruleSetId", "scenarioId", "type"]);
  });

  it("같은 시나리오는 다시 렌더 · StrictMode 에도 한 번이고, 바꾸면 한 번 더 알린다", async () => {
    embedded();
    const hook = renderHook(({ scenarioId }) => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId, refreshIntervalMs: 0 }), {
      initialProps: { scenarioId: "s1" },
      wrapper: StrictMode,
    });
    await waitFor(() => expect(sent()).toHaveLength(1));

    hook.rerender({ scenarioId: "s1" });
    hook.rerender({ scenarioId: "s2" });
    await waitFor(() => expect(sent()).toHaveLength(2));

    expect(sent()[1][0]).toMatchObject({ scenarioId: "s2" });
  });

  it.each([null, "", undefined])("시나리오가 비었으면(%j) 알리지 않는다", async (scenarioId) => {
    embedded();

    renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId, refreshIntervalMs: 0 }));
    await act(async () => {});

    expect(sent()).toHaveLength(0);
  });

  const NO_SELECTION = { type: "simulation.scenarioSelected", scenarioId: null, ruleSetId: null };

  it("알림 본문은 선택(식별자 둘)이거나 선택 없음(둘 다 null)이다 — 한쪽만 null 인 본문은 타입 검사에서 막힌다", () => {
    const selected: SimulationScenarioSelectedPayload = { type: PostMessageType.SIMULATION_SCENARIO_SELECTED, scenarioId: "s1", ruleSetId: "rule-set-1" };
    const none: SimulationScenarioSelectedPayload = { type: PostMessageType.SIMULATION_SCENARIO_SELECTED, scenarioId: null, ruleSetId: null };
    // @ts-expect-error 시나리오만 있고 Rule Set 이 없는 본문은 콘솔이 받지 않는다
    const half: SimulationScenarioSelectedPayload = { type: PostMessageType.SIMULATION_SCENARIO_SELECTED, scenarioId: "s1", ruleSetId: null };

    expect([selected, none, half]).toHaveLength(3);
  });

  it("시나리오를 비우면 선택 없음을 한 번 알린다", async () => {
    embedded();
    const hook = renderHook(({ scenarioId }: { scenarioId: string | null }) => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId, refreshIntervalMs: 0 }), {
      initialProps: { scenarioId: "s1" as string | null },
    });
    await waitFor(() => expect(sent()).toHaveLength(1));

    hook.rerender({ scenarioId: null });
    await waitFor(() => expect(sent()).toHaveLength(2));

    expect(sent()[1]).toEqual([NO_SELECTION, "*"]);
  });

  it("저장본 hook 이 사라지면(시나리오를 고르지 않는 화면으로 이동) 선택 없음을 알린다", async () => {
    embedded();
    const hook = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    hook.unmount();
    await waitFor(() => expect(sent()).toHaveLength(2));

    expect(sent()[1][0]).toEqual(NO_SELECTION);
  });

  it("비교 열이 둘이면 마지막으로 알린 열이 사라질 때만 선택 없음을 알린다", async () => {
    embedded();
    const first = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    const second = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s2", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(2));

    first.unmount();
    await act(async () => {});
    expect(sent()).toHaveLength(2);

    second.unmount();
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()[2][0]).toEqual(NO_SELECTION);
  });

  it("마지막으로 알린 열이 사라지면 남은 열의 시나리오를 대신 알린다", async () => {
    embedded();
    const first = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    const second = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s2", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(2));

    second.unmount();
    await waitFor(() => expect(sent()).toHaveLength(3));

    expect(sent()[2][0]).toEqual({ type: "simulation.scenarioSelected", scenarioId: "s1", ruleSetId: RULE_SET.id });
    first.unmount();
  });

  it("마지막으로 알린 열이 선택을 비우면 남은 열 중 가장 최근에 고른 열을 알린다", async () => {
    embedded();
    const columns = ["s1", "s2", "s3"].map((scenarioId) =>
      renderHook(({ id }: { id: string | null }) => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: id, refreshIntervalMs: 0 }), {
        initialProps: { id: scenarioId as string | null },
      }),
    );
    await waitFor(() => expect(sent()).toHaveLength(3));

    columns[2].rerender({ id: null });
    await waitFor(() => expect(sent()).toHaveLength(4));

    expect(sent()[3][0]).toMatchObject({ scenarioId: "s2" });
    columns.forEach((column) => column.unmount());
  });

  it("페이지를 내리면(iframe 을 다시 불러오기 직전) 선택 없음을 알린다", async () => {
    embedded();
    renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    window.dispatchEvent(new Event("pagehide"));

    expect(sent()).toHaveLength(2);
    expect(sent()[1][0]).toEqual(NO_SELECTION);
  });

  it("뒤로 가기 캐시(bfcache)로 되살아나면 남은 선택을 다시 알린다", async () => {
    embedded();
    const hook = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));

    expect(sent()).toHaveLength(3);
    expect(sent()[2]).toEqual([{ type: "simulation.scenarioSelected", scenarioId: "s1", ruleSetId: "rule-set-1" }, "*"]);
    hook.unmount();
  });

  it("비교 열이 둘이면 되살아날 때 가장 최근에 고른 열 하나만 다시 알린다", async () => {
    embedded();
    const first = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    const second = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s2", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(2));

    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));

    expect(sent()).toHaveLength(4);
    expect(sent()[3][0]).toMatchObject({ scenarioId: "s2" });
    first.unmount();
    second.unmount();
  });

  it("처음 불러온 페이지(persisted 아님)에서는 다시 알리지 않는다", async () => {
    embedded();
    const hook = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));

    expect(sent()).toHaveLength(1);
    hook.unmount();
  });

  it("되살아날 때 시나리오를 고른 hook 이 없으면 아무것도 보내지 않는다", async () => {
    embedded();
    const hook = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    hook.unmount();
    await waitFor(() => expect(sent()).toHaveLength(2));

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));

    expect(sent()).toHaveLength(2);
  });

  it("iframe 밖에서는 되살아나도 알리지 않는다", async () => {
    const postMessage = vi.spyOn(window, "postMessage");
    const hook = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await act(async () => {});

    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));

    expect(postMessage).not.toHaveBeenCalled();
    hook.unmount();
  });

  it("숨긴 목록(enabled: false)은 알리지 않고, 보이던 목록을 숨기면 선택 없음을 알린다", async () => {
    embedded();
    const hook = renderHook(({ enabled }) => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", enabled, refreshIntervalMs: 0 }), {
      initialProps: { enabled: false },
    });
    await act(async () => {});
    expect(sent()).toHaveLength(0);

    hook.rerender({ enabled: true });
    await waitFor(() => expect(sent()).toHaveLength(1));
    hook.rerender({ enabled: false });
    await waitFor(() => expect(sent()).toHaveLength(2));

    expect(sent()[1][0]).toEqual(NO_SELECTION);
  });

  it("알린 적이 없으면 사라져도 아무것도 보내지 않는다", async () => {
    embedded();
    const hook = renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: null, refreshIntervalMs: 0 }));
    await act(async () => {});

    hook.unmount();
    await act(async () => {});

    expect(sent()).toHaveLength(0);
  });

  it("iframe 밖에서는 알리지 않는다", async () => {
    const postMessage = vi.spyOn(window, "postMessage");

    renderHook(() => useSimulationSavedStates(RULE_SET, { tenantId: "7", scenarioId: "s1", refreshIntervalMs: 0 }));
    await act(async () => {});

    expect(postMessage).not.toHaveBeenCalled();
  });
});
