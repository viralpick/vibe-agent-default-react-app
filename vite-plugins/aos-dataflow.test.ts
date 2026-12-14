import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import type { Node } from "./aos-ast";
import { analyzeDataflow } from "./aos-dataflow";

const FILE = "src/App.tsx";

const HEADER = `
const FUNCTIONS = {
  monthly_registration: { id: "uuid-monthly", description: "월별 등록" },
  brand_list: { id: "uuid-brand", description: "브랜드 목록" },
};
const TENANT_ID = "1";
`;

function analyze(body: string) {
  const ast = parse(HEADER + body, { sourceType: "module", plugins: ["typescript", "jsx"] }) as unknown as Node;
  return analyzeDataflow(ast, FILE);
}

function keysOf(result: ReturnType<typeof analyze>, name: string) {
  return result.components.find((c) => c.name === name)?.functionKeys;
}

describe("analyzeDataflow — 추적", () => {
  // 실제 생성 앱(2026-09-30 로컬 E2E)의 구조를 hook 패턴으로 옮긴 것
  const DASHBOARD = `
    function KpiGrid({ metrics, isLoading }: { metrics: Metrics; isLoading: boolean }) {
      return <section data-aos-id="kpi-grid">{metrics.total}</section>;
    }
    function TrendChart({ rows }) {
      const chartData = useMemo(() => rows.map((r) => ({ x: r.month, y: r.count })), [rows]);
      return <section data-aos-id="trend"><LineChart data={chartData} /></section>;
    }
    function BrandTable(props) {
      return (
        <section data-aos-id="brand-table">
          {props.rows.map((row) => <BrandRow key={row.id} row={row} />)}
        </section>
      );
    }
    function BrandRow({ row }) { return <tr><td>{row.name}</td></tr>; }
    function Header({ title }) { return <header data-aos-id="header">{title}</header>; }

    export default function App() {
      const monthly = useOntologyFunction(FUNCTIONS.monthly_registration, { tenantId: TENANT_ID });
      const { data: brandRows, isLoading } = useOntologyFunction(FUNCTIONS.brand_list, { tenantId: TENANT_ID });
      const filtered = useMemo(() => brandRows.filter((b) => b.active), [brandRows]);
      const metrics = useMemo(() => ({ total: filtered.length, months: monthly.data.length }), [filtered, monthly.data]);
      const loading = isLoading || monthly.isLoading;
      return (
        <div>
          <Header title="브랜드" />
          <KpiGrid metrics={metrics} isLoading={loading} />
          <TrendChart rows={monthly.data} />
          <BrandTable rows={filtered} />
        </div>
      );
    }
  `;

  it("hook → useMemo → props 를 따라 컴포넌트별 함수를 계산한다", () => {
    const result = analyze(DASHBOARD);

    expect(keysOf(result, "KpiGrid")).toEqual(["brand_list", "monthly_registration"]);
    expect(keysOf(result, "TrendChart")).toEqual(["monthly_registration"]);
    expect(keysOf(result, "BrandTable")).toEqual(["brand_list"]);
    expect(result.functionIds.get("brand_list")).toBe("uuid-brand");
    expect(result.usesHook).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("공유 로딩 플래그는 함수를 운반하지 않는다", () => {
    const result = analyze(DASHBOARD);

    expect(keysOf(result, "Header")).toEqual([]);
    const kpi = result.components.find((c) => c.name === "KpiGrid")!;
    expect(kpi.bindings.map((b) => b.prop)).not.toContain("isLoading");
  });

  it("map 콜백 파라미터와 2단계 prop 전달을 따라간다", () => {
    expect(keysOf(analyze(DASHBOARD), "BrandRow")).toEqual(["brand_list"]);
  });

  it("차트 data 가 hook 결과 그대로인지(direct) 변환을 거쳤는지 구분한다", () => {
    const result = analyze(DASHBOARD);
    const app = result.components.find((c) => c.name === "App")!;
    const trend = result.components.find((c) => c.name === "TrendChart")!;

    expect(app.bindings.find((b) => b.element === "TrendChart")).toMatchObject({ prop: "rows", direct: true });
    expect(app.bindings.find((b) => b.element === "BrandTable")).toMatchObject({ direct: false });
    expect(trend.bindings.find((b) => b.element === "LineChart")).toMatchObject({
      prop: "data",
      functionKeys: ["monthly_registration"],
      direct: false,
    });
  });

  it("컴포넌트 안에서 직접 hook 을 부르면 그 컴포넌트에 붙는다", () => {
    const result = analyze(`
      const BrandCard = memo(function BrandCard() {
        const brands = useOntologyFunction(FUNCTIONS.brand_list, { tenantId: TENANT_ID });
        return <div data-aos-id="brand-card">{brands.data.length}</div>;
      });
    `);

    expect(keysOf(result, "BrandCard")).toEqual(["brand_list"]);
  });

  it("선언 순서와 무관하게 수렴한다", () => {
    const result = analyze(`
      function Child({ v }) { return <div>{v}</div>; }
      function App() {
        const late = useMemo(() => early, [early]);
        const early = brands.data;
        const brands = useOntologyFunction(FUNCTIONS.brand_list, { tenantId: TENANT_ID });
        return <Child v={late} />;
      }
    `);

    expect(keysOf(result, "Child")).toEqual(["brand_list"]);
  });
});

describe("analyzeDataflow — 위반", () => {
  it("기존 Promise.all + 직접 호출 패턴을 위반으로 보고한다", () => {
    const result = analyze(`
      export default function App() {
        const fetchData = useCallback(async () => {
          const [a, b] = await Promise.all([
            apiClient.post(\`/ontology-functions/\${FUNCTIONS.monthly_registration.id}/run\`, {}),
            apiClient.post(\`/ontology-functions/\${FUNCTIONS.brand_list.id}/run\`, {}),
          ]);
        }, []);
        return <div />;
      }
    `);

    const rules = result.violations.map((v) => v.rule);
    expect(rules.filter((r) => r === "functions-outside-hook")).toHaveLength(2);
    expect(rules.filter((r) => r === "direct-run-call")).toHaveLength(2);
    expect(result.usesHook).toBe(false);
  });

  it("hook 첫 인자가 FUNCTIONS.<key> 가 아니거나 없는 key 면 보고한다", () => {
    const result = analyze(`
      function App() {
        const a = useOntologyFunction({ id: "forged-uuid" }, { tenantId: TENANT_ID });
        const b = useOntologyFunction(FUNCTIONS.missing, { tenantId: TENANT_ID });
        const c = useOntologyFunction(FUNCTIONS[name], { tenantId: TENANT_ID });
        doSomething(FUNCTIONS);
        return <div />;
      }
    `);

    const rules = result.violations.map((v) => v.rule).sort();
    expect(rules).toEqual(["functions-dynamic-key", "functions-escape", "hook-arg-not-functions", "hook-arg-not-functions", "unknown-function-key"]);
    expect(result.violations.every((v) => /^src\/App\.tsx:\d+:\d+$/.test(v.loc))).toBe(true);
  });
});

describe("analyzeDataflow — bindings", () => {
  it("host 엘리먼트 속성과 key 는 바인딩으로 기록하지 않는다", () => {
    const result = analyze(`
      function Table({ rows }) {
        return (
          <section data-aos-id="t">
            {rows.map((r) => <tr key={r.id} className={r.cls}><Cell value={r.v} /></tr>)}
            <button disabled={rows.length === 0} />
          </section>
        );
      }
      function App() {
        const brands = useOntologyFunction(FUNCTIONS.brand_list, { tenantId: TENANT_ID });
        return <Table rows={brands.data} />;
      }
    `);
    const table = result.components.find((c) => c.name === "Table")!;

    expect(table.bindings.map((b) => `${b.element}.${b.prop}`)).toEqual(["Cell.value"]);
  });
});

describe("analyzeDataflow — 값을 바꾸지 않는 감싸기 (AOS-4929)", () => {
  function chartDirect(transform: string) {
    const result = analyze(`
      function Chart({ rows }) { return <section data-aos-id="c"><BarChart data={rows} /></section>; }
      function App() {
        const brands = useOntologyFunction(FUNCTIONS.brand_list, { tenantId: TENANT_ID });
        const rows = ${transform};
        return <Chart rows={rows} />;
      }
    `);
    return result.components.find((c) => c.name === "Chart")!.bindings.find((b) => b.element === "BarChart")!.direct;
  }

  it.each([
    "useMemo(() => brands.data, [brands.data])",
    'useMemo(() => brands.data.filter((row) => row && typeof row === "object"), [brands.data])',
    "brands.data.filter(Boolean)",
    "brands.data.filter((r) => r != null)",
    "useMemo(() => { return brands.data.filter((r) => Boolean(r)); }, [brands.data])",
  ])("null 방어·useMemo 감싸기는 direct 로 본다: %s", (transform) => {
    expect(chartDirect(transform)).toBe(true);
  });

  it.each([
    "brands.data.slice(-50)",
    "brands.data.filter((r) => r.active)",
    "brands.data.map((r) => ({ x: r.country }))",
    'useMemo(() => brands.data.filter((row) => row && typeof row === "object").slice(-50), [brands.data])',
  ])("행을 바꾸는 가공은 derived 로 본다: %s", (transform) => {
    expect(chartDirect(transform)).toBe(false);
  });
});

describe("analyzeDataflow — 액션 추적 (AOS-7001)", () => {
  const ACTION_HEADER = `
const FUNCTIONS = { save: { id: "uuid-fn-save" }, orders: { id: "uuid-orders" } };
const ACTIONS = {
  approve: { id: "uuid-approve", description: "승인" },
  save: { id: "uuid-act-save" },
};
const TENANT_ID = "1";
`;

  function analyzeActions(body: string, file = FILE) {
    const ast = parse(ACTION_HEADER + body, { sourceType: "module", plugins: ["typescript", "jsx"] }) as unknown as Node;
    return analyzeDataflow(ast, file);
  }

  const componentOf = (result: ReturnType<typeof analyze>, name: string) => result.components.find((c) => c.name === name)!;

  it("컴포넌트 안에서 직접 execute 를 부르면 그 컴포넌트가 액션을 쓴다", () => {
    const result = analyzeActions(`
      function App() {
        const approve = useOntologyAction(ACTIONS.approve, { tenantId: TENANT_ID });
        return <button onClick={() => approve.execute()}>승인</button>;
      }
    `);

    expect(componentOf(result, "App")).toMatchObject({ actionKeys: ["approve"], actionIds: ["uuid-approve"], functionKeys: [] });
    expect(result.actionIds.get("approve")).toBe("uuid-approve");
    expect(result.usesActionHook).toBe(true);
    expect(result.usesHook).toBe(false);
    expect(result.actionViolations).toEqual([]);
    expect(result.violations).toEqual([]);
  });

  it("execute 를 prop 으로 받은 자식은 액션을 쓰고, 실행 중 표시만 받은 자식은 쓰지 않는다", () => {
    const result = analyzeActions(`
      function Row({ onApprove }) { return <button onClick={() => onApprove()} />; }
      function SaveBar({ onSave }) { return <button onClick={onSave} />; }
      function Spinner({ busy, state, last }) { return <span>{busy ? "..." : state}{String(last)}</span>; }
      function App() {
        const approve = useOntologyAction(ACTIONS.approve, { tenantId: TENANT_ID });
        const { execute: runSave, isRunning, data } = useOntologyAction(ACTIONS.save, { tenantId: TENANT_ID });
        const save = useCallback(() => runSave({ x: 1 }), [runSave]);
        return (
          <main>
            <Row onApprove={approve.execute} />
            <SaveBar onSave={save} />
            <Spinner busy={approve.isRunning || isRunning} state={approve.status} last={data ?? approve.error} />
          </main>
        );
      }
    `);

    expect(componentOf(result, "Row").actionKeys).toEqual(["approve"]);
    expect(componentOf(result, "SaveBar").actionIds).toEqual(["uuid-act-save"]);
    expect(componentOf(result, "Spinner").actionKeys).toEqual([]);
    expect(componentOf(result, "App").actionKeys).toEqual(["approve", "save"]);
    expect(componentOf(result, "App").bindings).toEqual([]);
  });

  it("결과를 별칭·구조 분해·prop 으로 넘겨도 실행 중 표시는 액션을 운반하지 않는다", () => {
    const result = analyzeActions(`
      function Spinner({ busy }) { return <span>{busy ? "..." : ""}</span>; }
      function Label({ text }) { return <span>{text}</span>; }
      function Status({ action }) { return <span>{action.status}{String(action.isRunning)}</span>; }
      function Runner({ action }) {
        useEffect(() => { action.execute(); }, [action]);
        return <span>{action.status}</span>;
      }
      function Forward(props) { return <button onClick={() => props.action.execute()} />; }
      function Picked({ action }) {
        const { execute, isRunning } = action;
        return <button disabled={isRunning} onClick={() => execute()} />;
      }
      function SaveBar({ onSave }) { return <button onClick={onSave} />; }
      function App() {
        const approve = useOntologyAction(ACTIONS.approve, { tenantId: TENANT_ID });
        const alias = approve;
        const { isRunning, execute, ...rest } = alias;
        return (
          <main>
            <Spinner busy={isRunning} />
            <Label text={alias.status} />
            <Status action={approve} />
            <Runner action={alias} />
            <Forward action={approve} />
            <Picked action={rest} />
            <SaveBar onSave={execute} />
          </main>
        );
      }
    `);

    for (const name of ["Spinner", "Label", "Status"]) expect(componentOf(result, name).actionKeys).toEqual([]);
    for (const name of ["Runner", "Forward", "Picked", "SaveBar", "App"]) expect(componentOf(result, name).actionKeys).toEqual(["approve"]);
  });

  it("props.action.execute 는 실행을, props.action.isRunning 은 표시만 넘긴다", () => {
    const result = analyzeActions(`
      function SaveBar({ onSave }) { return <button onClick={() => onSave()} />; }
      function Spinner({ busy }) { return <span>{busy ? "..." : ""}</span>; }
      function Panel(props) {
        return <div><SaveBar onSave={props.action.execute} /><Spinner busy={!!props.action.isRunning} /></div>;
      }
      function App() {
        const approve = useOntologyAction(ACTIONS.approve, { tenantId: TENANT_ID });
        return <Panel action={approve} />;
      }
    `);

    expect(componentOf(result, "SaveBar").actionKeys).toEqual(["approve"]);
    expect(componentOf(result, "Spinner").actionKeys).toEqual([]);
    expect(componentOf(result, "Panel").actionKeys).toEqual(["approve"]);
  });

  it("결과를 spread 로 넘기면 execute 를 꺼낸 자식만 액션을 쓴다", () => {
    const result = analyzeActions(`
      function Row({ execute, isRunning }) { return <button disabled={isRunning} onClick={execute} />; }
      function Badge({ status }) { return <span>{status}</span>; }
      function Via(props) { return <button onClick={() => props.execute()} />; }
      function Inner({ onRun }) { return <button onClick={onRun} />; }
      function Relay({ execute }) { return <Inner onRun={execute} />; }
      function App() {
        const approve = useOntologyAction(ACTIONS.approve, { tenantId: TENANT_ID });
        return <main><Row {...approve} /><Badge {...approve} /><Via {...approve} /><Relay {...approve} /></main>;
      }
    `);

    for (const name of ["Row", "Via", "Relay", "Inner"]) expect(componentOf(result, name).actionKeys).toEqual(["approve"]);
    expect(componentOf(result, "Badge").actionKeys).toEqual([]);
  });

  it("결과를 spread 로 받아도 children 같은 다른 prop 만 쓰는 컴포넌트는 액션을 쓰지 않는다", () => {
    const result = analyzeActions(`
      function Badge({ status, children, title }) { return <span title={title}>{status}{children}</span>; }
      function Label(props) { return <span>{props.children}{props.title}</span>; }
      function Plain({ children }) { return <p>{children}</p>; }
      function Mixed(props) { return <button onClick={props.save.execute}>{props.children}</button>; }
      function App() {
        const approve = useOntologyAction(ACTIONS.approve, { tenantId: TENANT_ID });
        const save = useOntologyAction(ACTIONS.save, { tenantId: TENANT_ID });
        return (
          <main>
            <Badge {...approve} title="t">승인</Badge>
            <Label {...approve} title="t">승인</Label>
            <Badge {...approve}><Plain>승인</Plain></Badge>
            <Mixed {...approve} save={save}>저장</Mixed>
          </main>
        );
      }
    `);

    for (const name of ["Badge", "Label", "Plain"]) expect(componentOf(result, name).actionKeys).toEqual([]);
    expect(componentOf(result, "Mixed").actionKeys).toEqual(["save"]);
  });

  it("FUNCTIONS 와 ACTIONS 의 같은 key 는 섞이지 않는다", () => {
    const result = analyzeActions(`
      function Panel({ rows, onSave }) { return <div>{rows.length}<button onClick={() => onSave()} /></div>; }
      function App() {
        const saved = useOntologyFunction(FUNCTIONS.save, { tenantId: TENANT_ID });
        const save = useOntologyAction(ACTIONS.save, { tenantId: TENANT_ID });
        return <Panel rows={saved.data} onSave={save.execute} />;
      }
    `);

    for (const name of ["Panel", "App"]) {
      expect(componentOf(result, name)).toMatchObject({ functionIds: ["uuid-fn-save"], actionIds: ["uuid-act-save"] });
    }
    expect(componentOf(result, "App").bindings.map((b) => [b.prop, b.functionIds])).toEqual([["rows", ["uuid-fn-save"]]]);
  });

  it("액션 계약을 벗어난 모양을 actionViolations 로 보고한다", () => {
    const result = analyzeActions(`
      function useOntologyAction() { return null; }
      function App() {
        const a = useOntologyAction({ id: "forged-uuid" }, { tenantId: TENANT_ID });
        const b = useOntologyAction(ACTIONS.missing, { tenantId: TENANT_ID });
        const c = useOntologyAction(ACTIONS[name], { tenantId: TENANT_ID });
        register(ACTIONS);
        const run = () => apiClient.post(\`/ontology-actions/\${ACTIONS.approve.id}/execute\`, {});
        return <div />;
      }
    `);

    expect(result.actionViolations.map((v) => v.rule).sort()).toEqual([
      "action-hook-redefined",
      "actions-dynamic-key",
      "actions-escape",
      "actions-outside-hook",
      "direct-action-call",
      "hook-arg-not-actions",
      "hook-arg-not-actions",
      "unknown-action-key",
    ]);
    expect(result.actionViolations.every((v) => /^src\/App\.tsx:\d+:\d+$/.test(v.loc))).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("함수 hook 을 쓰며 /execute 를 직접 부르는 기존 앱은 actionViolations 에만 들어간다", () => {
    const result = analyzeActions(`
      export default function App() {
        const orders = useOntologyFunction(FUNCTIONS.orders, { tenantId: TENANT_ID });
        const approve = (id) =>
          apiClient.post(\`/ontology-actions/\${ACTIONS.approve.id}/execute\`, { input: { id } }, { headers: { "X-Tenant-Id": TENANT_ID } });
        return <button onClick={() => approve(orders.data[0].id)} />;
      }
    `);

    expect(result.violations).toEqual([]);
    expect(result.usesHook).toBe(true);
    expect(result.actionViolations.map((v) => v.rule).sort()).toEqual(["actions-outside-hook", "direct-action-call"]);
    expect(result.usesActionHook).toBe(false);
  });

  it("템플릿 액션 hook 파일은 /ontology-actions/ 를 직접 불러도 위반이 아니다", () => {
    const result = analyzeActions(
      "export function useOntologyAction(action, o) { return apiClient.post(`/ontology-actions/${action.id}/runs`, {}); }",
      "src/hooks/useOntologyAction.ts",
    );

    expect(result.actionViolations).toEqual([]);
    expect(result.violations).toEqual([]);
  });
});

describe("analyzeDataflow — 시뮬레이션 (AOS-8037)", () => {
  const SIM_HEADER = `
const FUNCTIONS = { orders: { id: "uuid-orders" } };
const SIMULATION = {
  margin: { id: "saved-margin", description: "원가 +10%" },
  base: { id: "saved-base" },
};
const TENANT_ID = "1";
`;

  function analyzeSimulation(body: string, file = FILE) {
    const ast = parse(SIM_HEADER + body, { sourceType: "module", plugins: ["typescript", "jsx"] }) as unknown as Node;
    return analyzeDataflow(ast, file);
  }

  it("hook 첫 인자의 SIMULATION.k · [SIMULATION.a, SIMULATION.b] 는 위반이 아니다", () => {
    const result = analyzeSimulation(`
      export default function App() {
        const rows = useSimulationOverlay(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "product" });
        const sum = useSimulationAggregate([SIMULATION.base, SIMULATION.margin], { tenantId: TENANT_ID, objectType: "product" });
        const one = useSimulationAggregate(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "product" });
        const list = () => apiClient.get("/simulation/saved-states");
        return <div onClick={list}>{rows.data?.items.length}{sum.data?.groups.length}{one.status}</div>;
      }
    `);

    expect(result.simulationViolations).toEqual([]);
    expect(result.usesSimulationHook).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.actionViolations).toEqual([]);
  });

  it("시뮬레이션 계약을 벗어난 모양을 simulationViolations 로 보고한다", () => {
    const result = analyzeSimulation(`
      function useSimulationOverlay() { return null; }
      const useSimulationAggregate = () => null;
      function App() {
        const a = useSimulationOverlay({ id: "forged" }, { tenantId: TENANT_ID, objectType: "product" });
        const b = useSimulationOverlay(SIMULATION.missing, { tenantId: TENANT_ID, objectType: "product" });
        const c = useSimulationAggregate(SIMULATION[name], { tenantId: TENANT_ID, objectType: "product" });
        const d = useSimulationAggregate([SIMULATION.margin, other], { tenantId: TENANT_ID, objectType: "product" });
        const e = useSimulationAggregate([SIMULATION.base, SIMULATION.base, SIMULATION.base, SIMULATION.base, SIMULATION.base], { tenantId: TENANT_ID, objectType: "product" });
        register(SIMULATION);
        const rows = () => apiClient.post(\`/simulation/saved-states/\${SIMULATION.margin.id}/overlay/rows\`, {});
        const sum = () => apiClient.post("/simulation/saved-states/overlay/aggregate", {});
        return <div />;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule).sort()).toEqual([
      "direct-simulation-call",
      "direct-simulation-call",
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
      "simulation-dynamic-key",
      "simulation-escape",
      "simulation-hook-redefined",
      "simulation-hook-redefined",
      "simulation-outside-hook",
      "simulation-outside-hook",
      "simulation-outside-hook",
      "simulation-outside-hook",
      "simulation-outside-hook",
      "simulation-outside-hook",
      "simulation-outside-hook",
      "unknown-simulation-key",
    ]);
    expect(result.usesSimulationHook).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.actionViolations).toEqual([]);
  });

  it("hook 없이 overlay 를 직접 부르는 파일은 usesSimulationHook 이 false 이고 위반만 남는다", () => {
    const result = analyzeSimulation(`
      export default function App() {
        const orders = useOntologyFunction(FUNCTIONS.orders, { tenantId: TENANT_ID });
        const load = () => apiClient.post("/simulation/saved-states/saved-margin/overlay/rows", {});
        return <button onClick={load}>{orders.data.length}</button>;
      }
    `);

    expect(result.usesSimulationHook).toBe(false);
    expect(result.simulationViolations.map((v) => v.rule)).toEqual(["direct-simulation-call"]);
    expect(result.violations).toEqual([]);
  });

  it("구조 분해로 상수를 다른 이름으로 꺼내면 escape 다", () => {
    const result = analyzeSimulation(`
      const { SIMULATION: S } = mod;
      export default function App() { return <div>{S.margin.id}</div>; }
    `);

    expect(result.simulationViolations.map((v) => v.rule)).toEqual(["simulation-escape"]);
  });

  it("함수 hook 은 배열 첫 인자를 받지 않는다", () => {
    const result = analyzeSimulation(`
      export default function App() {
        const orders = useOntologyFunction([FUNCTIONS.orders], { tenantId: TENANT_ID });
        return <div>{orders.data.length}</div>;
      }
    `);

    expect(result.violations.map((v) => v.rule).sort()).toEqual(["functions-outside-hook", "hook-arg-not-functions"]);
  });

  it("SIMULATION 이라는 이름의 속성 · 객체 key · enum 멤버는 상수 사용이 아니다", () => {
    const result = analyzeSimulation(`
      enum Tab { SIMULATION = "sim" }
      const LABELS = { SIMULATION: "시뮬레이션" };
      export default function App() {
        return <div>{LABELS.SIMULATION}{Tab.SIMULATION}{LABELS?.SIMULATION}</div>;
      }
    `);

    expect(result.simulationViolations).toEqual([]);
    expect(result.usesSimulationHook).toBe(false);
  });

  it("템플릿 시뮬레이션 hook 파일은 overlay 를 직접 불러도 위반이 아니다", () => {
    const result = analyzeSimulation(
      "export function useSimulationOverlay(s, o) { return apiClient.post(`/simulation/saved-states/${s.id}/overlay/rows`, {}); }",
      "src/hooks/useSimulationResult.ts",
    );

    expect(result.simulationViolations).toEqual([]);
  });

  it("overlay items 를 forEach · += 로 다시 더하면 simulation-overlay-resum 이다", () => {
    const result = analyzeSimulation(`
      export default function App({ pick }) {
        const a = useSimulationOverlay(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "cost" });
        const b = useSimulationOverlay(SIMULATION.base, { tenantId: TENANT_ID, objectType: "cost" });
        const rows = pick ? a : b;
        const total = useMemo(() => {
          const items = rows.data?.items;
          let sum = 0;
          items?.forEach((item) => { sum += item.values.cost.simulated; });
          return sum;
        }, [rows]);
        return <div>{total}</div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule)).toEqual(["simulation-overlay-resum"]);
  });

  it("구조 분해 · 이어진 호출 · for-of 로 다시 더해도 simulation-overlay-resum 이다", () => {
    const result = analyzeSimulation(`
      export default function App() {
        const { data } = useSimulationOverlay(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "cost" });
        const { items = [] } = data ?? {};
        const sum = items.filter((r) => r.source.ok).reduce((acc, r) => acc + r.values.cost.simulated, 0);
        let base = 0;
        for (const r of data?.items ?? []) base += r.values.cost.base;
        return <div>{sum}{base}</div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule)).toEqual([
      "simulation-overlay-resum",
      "simulation-overlay-resum",
    ]);
  });

  it("행 하나 안에서 더하기 · 라벨 잇기 · key 로 찾는 맵 만들기는 다시 더하기가 아니다", () => {
    const result = analyzeSimulation(`
      export default function App({ props }) {
        const rows = useSimulationOverlay(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "cost" });
        const items = rows.data?.items ?? [];
        const rowTotals = items.map((row) => { let t = 0; for (const p of props) t += row.values[p]?.value ?? 0; return t; });
        const labels = items.map((row) => { let s = row.objectKey; s += " *"; return s; });
        const byKey = items.reduce((acc, row) => ({ ...acc, [row.objectKey]: row }), {});
        for (const row of items) { let line = row.objectKey; line += "!"; }
        return <div>{rowTotals.length}{labels.length}{Object.keys(byKey).length}</div>;
      }
    `);

    expect(result.simulationViolations).toEqual([]);
  });

  it("바깥에 둔 묶음별 합계에 쌓거나 음수 초기값 reduce 로 더하면 simulation-overlay-resum 이다", () => {
    const result = analyzeSimulation(`
      export default function App() {
        const rows = useSimulationOverlay(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "cost" });
        const totals = {};
        rows.data?.items.forEach((row) => { totals[row.source.category] += row.values.cost.value; });
        const net = rows.data?.items.reduce((acc, row) => acc - row.values.cost.delta, -0);
        return <div>{net}</div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule)).toEqual([
      "simulation-overlay-resum",
      "simulation-overlay-resum",
    ]);
  });

  it("초기값 없는 reduce 로 더하면 simulation-overlay-resum 이고, 라벨을 이으면 위반이 아니다", () => {
    const result = analyzeSimulation(`
      export default function App() {
        const rows = useSimulationOverlay(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "cost" });
        const total = rows.data?.items.map((r) => r.values.cost.simulated).reduce((a, b) => a + b);
        const keys = rows.data?.items.map((r) => r.objectKey).reduce((a, b) => a + ", " + b);
        return <div>{total}{keys}</div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule)).toEqual(["simulation-overlay-resum"]);
  });

  it("overlay items 를 행으로 그리거나 행마다 변화량을 계산하는 것은 위반이 아니다", () => {
    const result = analyzeSimulation(`
      export default function App() {
        const rows = useSimulationOverlay(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "cost" });
        const totals = useSimulationAggregate(SIMULATION.margin, { tenantId: TENANT_ID, objectType: "cost" });
        const groupSum = (totals.data?.groups ?? []).reduce((acc, g) => acc + g.simulated, 0);
        return (
          <ul>
            {groupSum}
            {rows.data?.items.map((r) => <li key={r.key}>{r.values.cost.simulated - r.values.cost.base}</li>)}
          </ul>
        );
      }
    `);

    expect(result.simulationViolations).toEqual([]);
  });
});

describe("analyzeDataflow — 시뮬레이션 저장본 고르기 (AOS-9031)", () => {
  const PICK_HEADER = `
const SIMULATION = { base: { id: "saved-base" } };
const SIMULATION_RULE_SETS = { cost: { id: "rule-set-cost", description: "원가 계산" } };
const TENANT_ID = "1";
`;

  function analyzePick(body: string, file = FILE) {
    const ast = parse(PICK_HEADER + body, { sourceType: "module", plugins: ["typescript", "jsx"] }) as unknown as Node;
    return analyzeDataflow(ast, file);
  }

  it("고르기 hook 결과의 selected 는 결과 hook 의 첫 인자로 받는다", () => {
    const result = analyzePick(`
      export default function App() {
        const picker = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const { selected } = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const { selected: chosen } = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const rows = useSimulationOverlay(picker.selected, { tenantId: TENANT_ID, objectType: "product" });
        const one = useSimulationAggregate(selected, { tenantId: TENANT_ID, objectType: "product" });
        const pair = useSimulationAggregate([SIMULATION.base, chosen], { tenantId: TENANT_ID, objectType: "product" });
        return (
          <select value={picker.selected?.id ?? ""} onChange={(e) => picker.select(e.target.value)}>
            {picker.savedStates.map((s) => <option key={s.id} value={s.id}>{s.name ?? s.scenarioName}</option>)}
            {rows.status}{one.status}{pair.status}
          </select>
        );
      }
    `);

    expect(result.simulationViolations).toEqual([]);
    expect(result.usesSimulationHook).toBe(true);
  });

  it("고르기 hook 만 쓰는 파일도 시뮬레이션 hook 을 쓰는 파일이다", () => {
    const result = analyzePick(`
      export default function App() {
        const picker = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        return <div>{picker.savedStates.length}</div>;
      }
    `);

    expect(result.simulationViolations).toEqual([]);
    expect(result.usesSimulationHook).toBe(true);
  });

  it("열마다 Scenario 를 고른 저장본을 나란히 넘기는 모양을 받는다 (AOS-9131)", () => {
    const result = analyzePick(`
      export default function App() {
        const scenarios = useSimulationScenarios(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const [leftId, setLeftId] = useState(null);
        const [rightId, setRightId] = useState(null);
        const left = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID, scenarioId: leftId });
        const right = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID, scenarioId: rightId });
        const sums = useSimulationAggregate([left.selected, right.selected], { tenantId: TENANT_ID, objectType: "product" });
        return <div>{scenarios.scenarios.length}{sums.status}</div>;
      }
    `);

    expect(result.simulationViolations).toEqual([]);
    expect(result.usesSimulationHook).toBe(true);
  });

  it("Scenario 목록 hook 도 Rule Set 상수로만 부르고, 새로 만들면 위반이다 (AOS-9131)", () => {
    const result = analyzePick(`
      function useSimulationScenarios() { return null; }
      export default function App() {
        const a = useSimulationScenarios({ id: "forged" }, { tenantId: TENANT_ID });
        const b = useSimulationScenarios(SIMULATION_RULE_SETS.missing, { tenantId: TENANT_ID });
        return <div>{a}{b}</div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule).sort()).toEqual(
      ["hook-arg-not-simulation-rule-set", "simulation-hook-redefined", "unknown-simulation-rule-set-key"].sort(),
    );
  });

  it("Scenario 목록 hook 의 결과는 저장본이 아니다 — 결과 hook 에 넘기면 위반이다 (AOS-9131)", () => {
    const result = analyzePick(`
      export default function App() {
        const scenarios = useSimulationScenarios(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const rows = useSimulationOverlay(scenarios.selected, { tenantId: TENANT_ID, objectType: "product" });
        return <div>{rows.status}</div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule)).toEqual(["hook-arg-not-simulation"]);
  });

  it("Scenario 목록 hook 만 쓰는 파일도 시뮬레이션 hook 을 쓰는 파일이다 (AOS-9131)", () => {
    const result = analyzePick(`
      export default function App() {
        const scenarios = useSimulationScenarios(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        return <div>{scenarios.scenarios.length}</div>;
      }
    `);

    expect(result.simulationViolations).toEqual([]);
    expect(result.usesSimulationHook).toBe(true);
  });

  it("Rule Set 계약을 벗어난 모양과 고르기 결과가 아닌 저장본을 위반으로 보고한다", () => {
    const result = analyzePick(`
      function useSimulationSavedStates() { return null; }
      function Child({ savedState }) {
        const rows = useSimulationOverlay(savedState, { tenantId: TENANT_ID, objectType: "product" });
        return <div>{rows.status}</div>;
      }
      export default function App() {
        const a = useSimulationSavedStates({ id: "forged" }, { tenantId: TENANT_ID });
        const b = useSimulationSavedStates(SIMULATION_RULE_SETS.missing, { tenantId: TENANT_ID });
        const c = useSimulationSavedStates(SIMULATION_RULE_SETS[name], { tenantId: TENANT_ID });
        const picker = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const other = { selected: { id: "forged" } };
        const d = useSimulationOverlay(picker.savedStates[0], { tenantId: TENANT_ID, objectType: "product" });
        const e = useSimulationOverlay(other.selected, { tenantId: TENANT_ID, objectType: "product" });
        const f = useSimulationOverlay(picker.selected.id, { tenantId: TENANT_ID, objectType: "product" });
        register(SIMULATION_RULE_SETS);
        return <div title={SIMULATION_RULE_SETS.cost.description}>{a}{b}{c}{d.status}{e.status}{f.status}<Child savedState={picker.selected} /></div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule).sort()).toEqual([
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
      "hook-arg-not-simulation-rule-set",
      "hook-arg-not-simulation-rule-set",
      "simulation-hook-redefined",
      "simulation-rule-set-dynamic-key",
      "simulation-rule-set-escape",
      "simulation-rule-set-outside-hook",
      "unknown-simulation-rule-set-key",
    ]);
    expect(result.usesSimulationHook).toBe(true);
  });

  it("고르기 결과는 그 hook 을 부른 함수 안의 const 이름으로만 받는다", () => {
    const result = analyzePick(`
      function Child({ picker }) {
        const rows = useSimulationOverlay(picker.selected, { tenantId: TENANT_ID, objectType: "product" });
        return <div>{rows.status}</div>;
      }
      function Other({ selected }) {
        const rows = useSimulationOverlay(selected, { tenantId: TENANT_ID, objectType: "product" });
        return <div>{rows.status}</div>;
      }
      export default function App() {
        const picker = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const { selected } = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        let moved = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        moved = { selected: { id: "forged" } };
        const rows = useSimulationOverlay(moved.selected, { tenantId: TENANT_ID, objectType: "product" });
        return <div>{rows.status}{selected?.id}<Child picker={{ selected: { id: "forged" } }} /><Other selected={{ id: "forged" }} /></div>;
      }
    `);

    expect(result.simulationViolations.map((v) => v.rule).sort()).toEqual([
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
      "hook-arg-not-simulation",
    ]);
  });

  it("non-null 단언 · 기본값을 붙인 고르기 결과도 받고, 고르기 결과에 대입한 것은 받지 않는다", () => {
    const result = analyzePick(`
      export default function App() {
        const picker = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const { selected = null } = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const a = useSimulationOverlay(picker.selected!, { tenantId: TENANT_ID, objectType: "product" });
        const b = useSimulationOverlay(selected, { tenantId: TENANT_ID, objectType: "product" });
        const forged = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        forged.selected = { id: "forged" };
        const c = useSimulationOverlay(forged.selected, { tenantId: TENANT_ID, objectType: "product" });
        const deep = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        deep.selected.id = "forged";
        const d = useSimulationOverlay(deep.selected, { tenantId: TENANT_ID, objectType: "product" });
        return <div>{a.status}{b.status}{c.status}{d.status}</div>;
      }
    `);

    // 대입한 forged · deep 으로 부른 c · d 만 잡힌다 — PICK_HEADER 4줄 + 본문 9 · 12번째 줄
    expect(result.simulationViolations.map((v) => v.rule)).toEqual(["hook-arg-not-simulation", "hook-arg-not-simulation"]);
    expect(result.simulationViolations.map((v) => v.loc.split(":")[1])).toEqual(["13", "16"]);
  });

  it("템플릿 hook 파일은 Rule Set 공간도 면제다", () => {
    const result = analyzePick(
      "export function useSimulationSavedStates(ruleSet, o) { return apiClient.get('/simulation/saved-states', { params: { ruleSetId: ruleSet.id } }); }",
      "src/hooks/useSimulationResult.ts",
    );

    expect(result.simulationViolations).toEqual([]);
  });
});

describe("템플릿 hook 모듈의 옛 자리 (APP-59)", () => {
  function analyzeAt(file: string, body: string) {
    const ast = parse(body, { sourceType: "module", plugins: ["typescript", "jsx"] }) as unknown as Node;
    return analyzeDataflow(ast, file);
  }
  const HOOK_SOURCE = `
    export function useOntologyFunction(id: string) {
      return apiClient.post(\`/ontology-functions/\${id}/run\`);
    }
  `;

  it.each(["src/platform/hooks/useOntologyFunction.ts", "src/hooks/useOntologyFunction.ts"])(
    "%s 는 hook 을 선언해도 위반이 아니다",
    (file) => {
      const result = analyzeAt(file, HOOK_SOURCE);
      expect(result.violations).toEqual([]);
    },
  );

  it("앱 파일이 같은 hook 을 새로 만들면 위반이다", () => {
    const result = analyzeAt("src/modules/useOntologyFunction.ts", HOOK_SOURCE);
    expect(result.violations.map((v) => v.rule)).toContain("hook-redefined");
  });
});

describe("analyzeDataflow — 가정을 고쳐 다시 계산하는 hook (AOS-9764)", () => {
  const ASSUME_HEADER = `
const SIMULATION_RULE_SETS = { cost: { id: "rule-set-cost", description: "원가 계산" } };
const TENANT_ID = "1";
`;

  function analyzeAssume(body: string, file = FILE) {
    const ast = parse(ASSUME_HEADER + body, { sourceType: "module", plugins: ["typescript", "jsx"] }) as unknown as Node;
    return analyzeDataflow(ast, file);
  }

  it("가정 hook 과 다시 계산 hook 을 Rule Set 상수로 부르면 위반이 없고 시뮬레이션 hook 을 쓰는 파일이다", () => {
    const result = analyzeAssume(`
      export default function App() {
        const scenarios = useSimulationScenarios(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID });
        const picker = useSimulationSavedStates(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID, scenarioId: "s1" });
        const assumptions = useSimulationAssumptions(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID, scenarioId: "s1" });
        const apply = useApplyAssumptions(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID, scenarioId: "s1", picker, assumptions });
        return <div>{scenarios.scenarios.length}{assumptions.variables.length}{apply.state.stage}</div>;
      }
    `);

    expect(result.simulationViolations).toEqual([]);
    expect(result.usesSimulationHook).toBe(true);
  });

  it("가정 hook 만 쓰는 파일도 시뮬레이션 hook 을 쓰는 파일이다", () => {
    const result = analyzeAssume(`
      export default function App() {
        const assumptions = useSimulationAssumptions(SIMULATION_RULE_SETS.cost, { tenantId: TENANT_ID, scenarioId: "s1" });
        return <div>{assumptions.variables.length}</div>;
      }
    `);

    expect(result.usesSimulationHook).toBe(true);
  });

  it("첫 인자가 Rule Set 상수가 아니거나 동적 key 면 위반이다", () => {
    const result = analyzeAssume(`
      export default function App({ name }) {
        const ruleSet = { id: "forged" };
        const assumptions = useSimulationAssumptions(ruleSet, { tenantId: TENANT_ID, scenarioId: "s1" });
        const apply = useApplyAssumptions(SIMULATION_RULE_SETS[name], { tenantId: TENANT_ID, scenarioId: "s1" });
        return <div>{assumptions.status}{apply.state.stage}</div>;
      }
    `);

    // 동적 key 는 저장본 고르기 hook 과 같이 첫 인자 위반 · 동적 key 위반 둘로 잡힌다
    expect(result.simulationViolations.map((v) => v.rule).sort()).toEqual([
      "hook-arg-not-simulation-rule-set",
      "hook-arg-not-simulation-rule-set",
      "simulation-rule-set-dynamic-key",
    ]);
  });

  it("앱 파일이 같은 이름의 hook 을 새로 만들면 위반이고, 메시지는 그 hook 을 제공하는 템플릿 파일을 가리킨다", () => {
    const result = analyzeAssume(`
      function useApplyAssumptions() { return null; }
      export default function App() {
        return <div>{useApplyAssumptions(SIMULATION_RULE_SETS.cost, {})}</div>;
      }
    `);

    const redefined = result.simulationViolations.filter((v) => v.rule === "simulation-hook-redefined");
    expect(redefined).toHaveLength(1);
    expect(redefined[0].message).toContain("src/platform/hooks/useSimulationAssumptions.ts");
  });

  it("템플릿의 가정 hook 파일은 hook 을 선언해도 위반이 아니다", () => {
    const result = analyzeAssume(
      `
      export function useSimulationAssumptions(ruleSet, options) { return ruleSet; }
      export function useApplyAssumptions(ruleSet, options) { return ruleSet; }
    `,
      "src/platform/hooks/useSimulationAssumptions.ts",
    );

    expect(result.simulationViolations).toEqual([]);
  });
});
