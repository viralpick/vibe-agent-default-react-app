import { describe, expect, it } from "vitest";
import {
  applyStateOf,
  changeFingerprint,
  hasAssumptionChanges,
  hasUncomputedAssumptions,
  toAssumptionRequests,
  verdictOfBinding,
  verdictOfRun,
  verdictOfSaveRun,
  verdictOfWrite,
  toSimulationAssumptions,
  toSimulationAssumptionCandidates,
  type ScenarioVariableDeclaration,
  type VariableCandidateCatalog,
} from "./simulationAssumption";
import type { SimulationAssumptionList } from "../hooks/useSimulationAssumptions";
import type { SimulationSavedStateSummary } from "../hooks/useSimulationResult";

const CATALOG: VariableCandidateCatalog = {
  objects: [
    {
      objectType: "product",
      displayName: "제품",
      properties: [
        { name: "cost", displayName: "원가", valueKind: "DECIMAL", editable: true },
        { name: "category", displayName: "카테고리", valueKind: "STRING", editable: true },
        { name: "margin", displayName: "마진", valueKind: "DECIMAL", editable: false },
      ],
    },
  ],
};

function variable(overrides: Partial<ScenarioVariableDeclaration>): ScenarioVariableDeclaration {
  return {
    id: "v1",
    label: "원가 5% 인상",
    objectType: "product",
    property: "cost",
    operation: "PERCENT_CHANGE",
    valueKind: "DECIMAL",
    value: 5,
    selector: [{ property: "category", operator: "EQ", values: ["A"] }],
    minValue: null,
    maxValue: null,
    stepValue: null,
    kind: "INPUT",
    ...overrides,
  };
}

describe("toSimulationAssumptions — 서버 변수를 카드 글로", () => {
  it("숫자 % 조정 가정은 대상 · 조건 글과 두 방법을 가진다", () => {
    const [assumption] = toSimulationAssumptions([variable({})], CATALOG);

    expect(assumption).toMatchObject({
      id: "v1",
      target: "제품 · 원가",
      condition: "카테고리 같음 A",
      method: "percent",
      value: "5",
      methods: ["percent", "set"],
    });
  });

  it("글자 값을 고정하는 가정은 값으로 고정만 고를 수 있다", () => {
    const [assumption] = toSimulationAssumptions(
      [variable({ property: "category", operation: "SET", valueKind: "STRING", value: "A", selector: [] })],
      CATALOG,
    );

    expect(assumption).toMatchObject({ target: "제품 · 카테고리", condition: "전체", method: "set", value: "A", methods: ["set"] });
  });

  it("더하기(DELTA) 가정은 읽기 전용이다", () => {
    const [assumption] = toSimulationAssumptions([variable({ operation: "DELTA", value: -3 })], CATALOG);

    expect(assumption).toMatchObject({ method: "delta", value: "-3", methods: [] });
  });

  it("파생 값을 고정하는 가정(BOUNDARY_OVERRIDE)은 숫자여도 값으로 고정만 고를 수 있다", () => {
    const [assumption] = toSimulationAssumptions([variable({ operation: "SET", kind: "BOUNDARY_OVERRIDE" })], CATALOG);

    expect(assumption.methods).toEqual(["set"]);
  });

  it("표시 이름이 없으면 API 이름을 쓴다", () => {
    const [assumption] = toSimulationAssumptions([variable({ objectType: "order", property: "qty", selector: [{ property: "region", operator: "IN", values: ["서울", "부산"] }] })], CATALOG);

    expect(assumption).toMatchObject({ target: "order · qty", condition: "region 중 하나 서울, 부산" });
  });
});

describe("toSimulationAssumptionCandidates — 더할 수 있는 칸", () => {
  it("편집할 수 있는 속성만 대상 글 · 방법과 함께 내보낸다", () => {
    expect(toSimulationAssumptionCandidates(CATALOG)).toEqual([
      { id: "product/cost", label: "제품 · 원가", objectType: "product", property: "cost", valueKind: "DECIMAL", methods: ["percent", "set"] },
      { id: "product/category", label: "제품 · 카테고리", objectType: "product", property: "category", valueKind: "STRING", methods: ["set"] },
    ]);
  });
});

describe("toAssumptionRequests — 편집 값을 요청 본문으로", () => {
  const assumptions = toSimulationAssumptions(
    [variable({ minValue: 0, maxValue: 50, stepValue: 1 }), variable({ id: "v2", property: "category", operation: "SET", valueKind: "STRING", value: "A", selector: [] })],
    CATALOG,
  );
  const candidates = toSimulationAssumptionCandidates(CATALOG);

  it("고친 가정은 방법 · 값만 바꾸고 나머지는 서버 값 그대로 PATCH 본문에 싣는다", () => {
    const requests = toAssumptionRequests(
      { updated: [{ variableId: "v1", method: "percent", value: " 10 " }], created: [] },
      { assumptions, candidates, expectedVariableRevision: 3 },
    );

    expect(requests).toEqual({
      ok: true,
      update: {
        expectedVariableRevision: 3,
        variables: [
          {
            variableId: "v1",
            label: "원가 5% 인상",
            objectType: "product",
            property: "cost",
            operation: "PERCENT_CHANGE",
            value: 10,
            selector: [{ property: "category", operator: "EQ", values: ["A"] }],
            minValue: 0,
            maxValue: 50,
            stepValue: 1,
            kind: "INPUT",
          },
        ],
      },
      declarations: [],
    });
  });

  it("더한 가정은 대상 글을 이름으로, 조건 없이(그 오브젝트 전체) POST 본문에 싣는다", () => {
    const requests = toAssumptionRequests(
      {
        updated: [],
        created: [
          { candidateId: "product/cost", method: "set", value: "1200" },
          { candidateId: "product/category", method: "set", value: "B" },
        ],
      },
      { assumptions, candidates, expectedVariableRevision: 3 },
    );

    expect(requests).toEqual({
      ok: true,
      update: null,
      declarations: [
        { label: "제품 · 원가", objectType: "product", property: "cost", operation: "SET", value: 1200, selector: [] },
        { label: "제품 · 카테고리", objectType: "product", property: "category", operation: "SET", value: "B", selector: [] },
      ],
    });
  });

  it("% 조정 칸에 % 까지 적어도 숫자로 읽는다", () => {
    const requests = toAssumptionRequests(
      { updated: [{ variableId: "v1", method: "percent", value: "-2.5%" }], created: [] },
      { assumptions, candidates, expectedVariableRevision: 3 },
    );

    expect(requests.ok && requests.update?.variables[0].value).toBe(-2.5);
  });

  it.each(["abc", "", "1.2.3", "1,200"])("숫자 대상에 숫자가 아닌 값(%j)이면 본문을 만들지 않고 값 오류다", (value) => {
    const requests = toAssumptionRequests(
      { updated: [], created: [{ candidateId: "product/cost", method: "set", value }] },
      { assumptions, candidates, expectedVariableRevision: 3 },
    );

    expect(requests).toEqual({ ok: false, message: "값을 숫자로 적어 주세요." });
  });

  describe("참 · 거짓 대상", () => {
    const catalog: VariableCandidateCatalog = {
      objects: [{ objectType: "product", displayName: "제품", properties: [{ name: "on_sale", displayName: "할인", valueKind: "BOOLEAN", editable: true }] }],
    };
    const context = {
      assumptions: toSimulationAssumptions([variable({ id: "b1", property: "on_sale", operation: "SET", valueKind: "BOOLEAN", value: true, selector: [] })], catalog),
      candidates: toSimulationAssumptionCandidates(catalog),
      expectedVariableRevision: 3,
    };

    it("고친 값 false 를 글자가 아니라 참 · 거짓으로 싣는다 — 서버는 글자를 BOOLEAN 으로 바꾸지 않는다", () => {
      const requests = toAssumptionRequests({ updated: [{ variableId: "b1", method: "set", value: " false " }], created: [] }, context);

      expect(requests.ok && requests.update?.variables[0].value).toBe(false);
    });

    it("더한 가정의 값도 대소문자 없이 참 · 거짓으로 읽는다", () => {
      const requests = toAssumptionRequests({ updated: [], created: [{ candidateId: "product/on_sale", method: "set", value: "TRUE" }] }, context);

      expect(requests.ok && requests.declarations[0].value).toBe(true);
    });

    it.each(["yes", "", "0"])("참 · 거짓이 아닌 값(%j)이면 본문을 만들지 않고 값 오류다", (value) => {
      const requests = toAssumptionRequests({ updated: [{ variableId: "b1", method: "set", value }], created: [] }, context);

      expect(requests).toEqual({ ok: false, message: "값을 true 또는 false 로 적어 주세요." });
    });
  });

  it("고칠 수 없는 방법이나 모르는 가정이면 본문을 만들지 않는다", () => {
    const context = { assumptions, candidates, expectedVariableRevision: 3 };

    expect(toAssumptionRequests({ updated: [{ variableId: "v2", method: "percent", value: "1" }], created: [] }, context)).toEqual({ ok: false, message: null });
    expect(toAssumptionRequests({ updated: [{ variableId: "nope", method: "set", value: "1" }], created: [] }, context)).toEqual({ ok: false, message: null });
    expect(toAssumptionRequests({ updated: [], created: [{ candidateId: "nope", method: "set", value: "1" }] }, context)).toEqual({ ok: false, message: null });
  });
});

describe("hasAssumptionChanges — 서버 값과 다른 편집이 있는가", () => {
  const assumptions = toSimulationAssumptions([variable({ id: "v1", operation: "PERCENT_CHANGE", value: 10 })], CATALOG);

  it.each([
    ["같은 방법 · 같은 값", { updated: [{ variableId: "v1", method: "percent" as const, value: "10%" }], created: [] }, false],
    ["편집이 없음", { updated: [], created: [] }, false],
    ["값이 다름", { updated: [{ variableId: "v1", method: "percent" as const, value: "20" }], created: [] }, true],
    ["방법이 다름", { updated: [{ variableId: "v1", method: "set" as const, value: "10" }], created: [] }, true],
    ["모르는 가정", { updated: [{ variableId: "v9", method: "percent" as const, value: "10" }], created: [] }, true],
    ["더한 가정", { updated: [], created: [{ candidateId: "product/cost", method: "set" as const, value: "1" }] }, true],
  ])("%s → %s", (_name, change, expected) => {
    expect(hasAssumptionChanges(change, assumptions)).toBe(expected);
  });

  it.each([
    ["참/거짓 값을 서버가 참/거짓으로 돌려줌", variable({ id: "b1", property: "active", operation: "SET", valueKind: "BOOLEAN", value: true }), "set" as const, "true", false],
    ["참/거짓 값이 다름", variable({ id: "b1", property: "active", operation: "SET", valueKind: "BOOLEAN", value: true }), "set" as const, "false", true],
    ["숫자 값을 서버가 글자로 돌려줌", variable({ id: "d1", operation: "SET", value: "10.50" }), "set" as const, "10.5", false],
  ])("값 종류가 달라도 같은 값이면 같다고 본다: %s → %s", (_name, declaration, method, value, expected) => {
    const declared = [{ id: declaration.id, declaration }] as unknown as Parameters<typeof hasAssumptionChanges>[1];
    expect(hasAssumptionChanges({ updated: [{ variableId: declaration.id, method, value }], created: [] }, declared)).toBe(expected);
  });
});

describe("changeFingerprint — 보낸 편집을 견줄 글자", () => {
  it("같은 뜻의 입력은 같은 글자, 값이 다르면 다른 글자다", () => {
    const of = (value: string) => changeFingerprint({ updated: [{ variableId: "v1", method: "percent", value }], created: [] });
    expect(of(" 10% ")).toBe(of("10"));
    expect(of("20")).not.toBe(of("10"));
  });
});

describe("hasAssumptionChanges — 다시 계산할 편집이 있는가", () => {
  const assumptions = toSimulationAssumptions(
    [variable({ value: 5 }), variable({ id: "v2", property: "category", operation: "SET", valueKind: "STRING", value: "A", selector: [] })],
    CATALOG,
  );

  it("서버 값과 같은 방법 · 값으로만 편집했으면 바뀐 것이 없다", () => {
    const change = {
      updated: [
        { variableId: "v1", method: "percent" as const, value: " 5% " },
        { variableId: "v2", method: "set" as const, value: "A" },
      ],
      created: [],
    };

    expect(hasAssumptionChanges(change, assumptions)).toBe(false);
  });

  it("값이 서버 값과 다르면 바뀐 것이 있다", () => {
    const change = { updated: [{ variableId: "v1", method: "percent" as const, value: "6" }], created: [] };

    expect(hasAssumptionChanges(change, assumptions)).toBe(true);
  });

  it("가정을 더했으면 바뀐 것이 있다", () => {
    const change = { updated: [], created: [{ candidateId: "product/cost", method: "set" as const, value: "1200" }] };

    expect(hasAssumptionChanges(change, assumptions)).toBe(true);
  });

  it("방법만 바꿔도 바뀐 것이 있다", () => {
    const change = { updated: [{ variableId: "v1", method: "set" as const, value: "5" }], created: [] };

    expect(hasAssumptionChanges(change, assumptions)).toBe(true);
  });

  it("숫자로 읽히지 않는 값은 바뀐 것으로 본다 — 눌러서 값 오류 문구를 받게 한다", () => {
    const change = { updated: [{ variableId: "v1", method: "percent" as const, value: "abc" }], created: [] };

    expect(hasAssumptionChanges(change, assumptions)).toBe(true);
  });

  describe("참 · 거짓 가정은 대소문자 없이 true · false 로 읽어 견준다", () => {
    const booleanAssumptions = toSimulationAssumptions(
      [variable({ id: "v3", property: "active", operation: "SET", valueKind: "BOOLEAN", value: true, selector: [] })],
      CATALOG,
    );

    it.each([
      ["True", false],
      [" true ", false],
      ["false", true],
      ["yes", true],
    ])("서버 값 true 에 %j 를 적으면 바뀐 것: %s", (value, changed) => {
      const change = { updated: [{ variableId: "v3", method: "set" as const, value }], created: [] };

      expect(hasAssumptionChanges(change, booleanAssumptions)).toBe(changed);
    });
  });
});

describe("응답 → 결과 대응표", () => {
  const failure = (status: number | null, code: string | null = null) => ({ ok: false as const, status, code, message: "Request failed" });

  it.each([
    ["PATCH 409", verdictOfWrite(failure(409), { conflictOn409: true }), { kind: "conflict" }],
    ["POST 409 는 충돌이 아니다", verdictOfWrite(failure(409), { conflictOn409: false }), { kind: "failed", step: "apply", message: null }],
    ["쓰기 403", verdictOfWrite(failure(403), { conflictOn409: true }), { kind: "forbidden" }],
    ["쓰기 500", verdictOfWrite(failure(500), { conflictOn409: true }), { kind: "failed", step: "apply", message: null }],
    ["쓰기 네트워크 오류", verdictOfWrite(failure(null), { conflictOn409: true }), { kind: "failed", step: "apply", message: null }],
  ])("가정 저장 · 반영 접수: %s", (_name, verdict, expected) => {
    expect(verdict).toEqual(expected);
  });

  it.each([
    ["PENDING", { status: "PENDING" }, { kind: "pending" }],
    ["RUNNING", { status: "RUNNING" }, { kind: "pending" }],
    ["SUCCEEDED", { status: "SUCCEEDED", planHash: "h1" }, { kind: "planned", planHash: "h1" }],
    [
      "FAILED + 실행 권한 없음",
      { status: "FAILED", errorCode: "SIMULATION_EXECUTION_NOT_PERMITTED", errorMessage: "권한이 없어요" },
      { kind: "forbidden" },
    ],
    [
      "FAILED + 반영 불가",
      { status: "FAILED", errorCode: "VARIABLE_BINDING_UNRESOLVABLE", errorMessage: "가정을 반영할 수 없어요", errorDetail: "stack" },
      { kind: "failed", step: "apply", message: "가정을 반영할 수 없어요" },
    ],
    [
      "FAILED + 로그인 만료",
      { status: "FAILED", errorCode: "REQUESTER_PASSPORT_EXPIRED", errorMessage: "다시 로그인해 주세요" },
      { kind: "failed", step: "apply", message: "다시 로그인해 주세요" },
    ],
    ["FAILED + 안내 없음", { status: "FAILED", errorCode: "X", errorMessage: "  ", errorDetail: "internal" }, { kind: "failed", step: "apply", message: null }],
  ] as const)("반영 폴링: %s", (_name, binding, expected) => {
    expect(verdictOfBinding({ bindingId: "b1", planHash: null, ...binding })).toEqual(expected);
  });

  it.each([
    ["200 NO_CHANGES", { ok: true, data: { status: "NO_CHANGES" } }, { kind: "no_changes" }],
    ["200 BLOCKED", { ok: true, data: { status: "BLOCKED" } }, { kind: "blocked" }],
    [
      "200 EXECUTED + 저장본",
      { ok: true, data: { status: "EXECUTED", runId: "r1", outcome: "SUCCEEDED", savedState: { savedStateId: "s9" } } },
      { kind: "computed", savedStateId: "s9" },
    ],
    [
      "200 EXECUTED + 계산 실패",
      { ok: true, data: { status: "EXECUTED", runId: "r1", outcome: "FAILED", failureCode: "C", failureMessage: "계산하지 못했어요", failureDetail: "sql" } },
      { kind: "failed", step: "compute", message: "계산하지 못했어요" },
    ],
    [
      "200 EXECUTED + 저장본 없음",
      { ok: true, data: { status: "EXECUTED", runId: "r1", outcome: "SUCCEEDED" } },
      { kind: "failed", step: "compute", message: null },
    ],
    ["202 ACCEPTED", { ok: true, data: { status: "ACCEPTED", runId: "r1" } }, { kind: "accepted", runId: "r1" }],
    ["403", failure(403), { kind: "forbidden" }],
    ["409(같은 key 에 다른 본문)", failure(409), { kind: "failed", step: "compute", message: null }],
    ["500", failure(500), { kind: "failed", step: "compute", message: null }],
  ] as const)("저장 실행: %s", (_name, result, expected) => {
    expect(verdictOfSaveRun(result)).toEqual(expected);
  });

  it.each([
    ["QUEUED", { status: "QUEUED" }, { kind: "pending" }],
    ["RUNNING", { status: "RUNNING" }, { kind: "pending" }],
    ["SUCCESS + 저장본", { status: "SUCCESS", savedStateId: "s9" }, { kind: "computed", savedStateId: "s9" }],
    ["SUCCESS 인데 저장본 없음", { status: "SUCCESS", savedStateId: null }, { kind: "failed", step: "compute", message: null }],
    [
      "FAILED + 공개 충돌",
      { status: "FAILED", failureCode: "PUBLISH_CONFLICT", failureMessage: "다른 계산이 먼저 끝났어요", failureDetail: "x" },
      { kind: "failed", step: "compute", message: "다른 계산이 먼저 끝났어요" },
    ],
    ["FAILED + 안내 없음", { status: "FAILED", failureCode: "C" }, { kind: "failed", step: "compute", message: null }],
  ] as const)("Run 폴링: %s", (_name, run, expected) => {
    expect(verdictOfRun({ runId: "r1", ...run })).toEqual(expected);
  });
});

describe("applyStateOf — 결과를 적용 상태로", () => {
  const timing = { applyMs: 2000, computeMs: 60_000, refreshMs: 1000 };

  it("충돌 · 권한 없음은 단계 목록이 없다", () => {
    expect(applyStateOf({ kind: "conflict" }, timing)).toEqual({ stage: "conflict" });
    expect(applyStateOf({ kind: "forbidden" }, timing)).toEqual({ stage: "forbidden" });
  });

  it("무변경 · 차단은 반영까지 끝난 단계 목록을 함께 든다", () => {
    const steps = [
      { key: "apply", status: "done", elapsedMs: 2000 },
      { key: "compute", status: "pending" },
      { key: "refresh", status: "pending" },
    ];
    expect(applyStateOf({ kind: "no_changes" }, timing)).toEqual({ stage: "no_changes", steps });
    expect(applyStateOf({ kind: "blocked" }, timing)).toEqual({ stage: "blocked", steps });
  });

  it("실패는 실패한 단계까지 표시하고 서버 안내만 message 로 넘긴다", () => {
    expect(applyStateOf({ kind: "failed", step: "compute", message: "계산하지 못했어요" }, timing)).toEqual({
      stage: "failed",
      steps: [
        { key: "apply", status: "done", elapsedMs: 2000 },
        { key: "compute", status: "failed" },
        { key: "refresh", status: "pending" },
      ],
      message: "계산하지 못했어요",
    });
  });

  it("새로 고침 실패는 계산까지 끝난 단계를 든다", () => {
    expect(applyStateOf({ kind: "failed", step: "refresh", message: null }, timing)).toMatchObject({
      steps: [
        { key: "apply", status: "done", elapsedMs: 2000 },
        { key: "compute", status: "done", elapsedMs: 60_000 },
        { key: "refresh", status: "failed" },
      ],
    });
  });

  it("끝나면 세 단계 모두 끝남이고 전체 걸린 시간을 든다", () => {
    expect(applyStateOf({ kind: "done" }, timing)).toEqual({
      stage: "done",
      steps: [
        { key: "apply", status: "done", elapsedMs: 2000 },
        { key: "compute", status: "done", elapsedMs: 60_000 },
        { key: "refresh", status: "done", elapsedMs: 1000 },
      ],
      elapsedMs: 63_000,
    });
  });
});

describe("hasUncomputedAssumptions — 반영됐지만 계산되지 않은 가정이 있는가 (AOS-9979)", () => {
  const current = (scenarioId: string, variablePlanHash: string | null) => ({ scenarioId, isCurrent: true, variablePlanHash });
  const older = (scenarioId: string, variablePlanHash: string | null) => ({ scenarioId, isCurrent: false, variablePlanHash });

  it.each([
    ["현재 저장본이 다른 계획으로 계산됐으면 true", { scenarioId: "s1", variablePlanHash: "h2" }, [current("s1", "h1")], true],
    ["현재 저장본이 지금 계획으로 계산됐으면 false", { scenarioId: "s1", variablePlanHash: "h1" }, [current("s1", "h1")], false],
    ["시나리오 계획이 없으면(구버전 서버 · 계획 없음) false", { scenarioId: "s1", variablePlanHash: null }, [current("s1", "h1")], false],
    ["현재 저장본의 계획이 없으면(계획 이전 저장본) false", { scenarioId: "s1", variablePlanHash: "h2" }, [current("s1", null)], false],
    ["현재 저장본이 목록에 없으면 false", { scenarioId: "s1", variablePlanHash: "h2" }, [older("s1", "h1")], false],
    ["다른 시나리오의 현재 저장본만 있으면 false", { scenarioId: "s1", variablePlanHash: "h2" }, [current("s2", "h1")], false],
    ["시나리오를 고르지 않았으면 false", { scenarioId: null, variablePlanHash: "h2" }, [current("s1", "h1")], false],
  ])("%s", (_name, scenario, savedStates, expected) => {
    expect(hasUncomputedAssumptions(scenario, savedStates)).toBe(expected);
  });

  it("옛 저장본을 복원한 직후(현재 저장본이 최신이 아님)에는 그 저장본의 계획과 견줘 false", () => {
    const savedStates = [older("s1", "h-latest"), current("s1", "h-restored")];
    expect(hasUncomputedAssumptions({ scenarioId: "s1", variablePlanHash: "h-restored" }, savedStates)).toBe(false);
  });

  it("앱이 두 필드 없이 직접 만든 가정 목록 · 저장본(AOS-9979 이전 모양)도 그대로 받고 판정하지 않는다", () => {
    // 생성 앱이 데모 · 픽스처로 이 공개 타입을 직접 만들어도 템플릿을 다시 받았을 때 타입 검사가 깨지지 않아야 한다
    const list: SimulationAssumptionList = {
      status: "success",
      variables: [],
      revision: 1,
      candidates: [],
      isForbidden: false,
      error: null,
      refetch: () => undefined,
    };
    const saved: SimulationSavedStateSummary = {
      id: "saved-1",
      name: null,
      sequenceNo: 1,
      scenarioId: "s1",
      scenarioName: "시나리오",
      savedAt: "2026-12-16T00:00:00Z",
      ruleSetVersion: 1,
    };
    expect(hasUncomputedAssumptions({ scenarioId: "s1", variablePlanHash: list.variablePlanHash }, [saved])).toBe(false);
  });
});
