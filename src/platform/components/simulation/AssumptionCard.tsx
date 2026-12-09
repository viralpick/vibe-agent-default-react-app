import { useId } from "react";
import { ASSUMPTION_TEXT, type AssumptionMethod } from "./assumptionText";

/** 방법 · 값 편집 칸. 완전 제어라 칸의 값은 부르는 쪽이 넘긴 값으로만 바뀐다 */
export interface AssumptionEditFields {
  /** methods 안의 값이어야 한다. 대상을 바꿔 고를 수 있는 방법이 줄면 부르는 쪽이 함께 맞춘다 */
  method: AssumptionMethod;
  /** 고를 수 있는 방법. 숫자가 아닌 대상은 ["set"] */
  methods: readonly AssumptionMethod[];
  /** 입력 중인 글자 그대로. 숫자 해석은 부르는 쪽이 한다 */
  value: string;
  onMethodChange: (method: AssumptionMethod) => void;
  onValueChange: (value: string) => void;
}

/** 가정 카드와 가정 더하기가 함께 쓰는 방법 · 값 칸 */
export function AssumptionEditInputs({ method, methods, value, onMethodChange, onValueChange }: AssumptionEditFields) {
  const valueId = useId();
  return (
    <div className="flex items-center gap-2 text-body">
      <select
        aria-label={ASSUMPTION_TEXT.fields.method}
        value={method}
        onChange={(event) => onMethodChange(event.target.value as AssumptionMethod)}
        className="rounded-nested border border-border-default bg-bg-page px-2 py-1 text-text-primary"
      >
        {methods.map((option) => (
          <option key={option} value={option}>
            {ASSUMPTION_TEXT.methods[option]}
          </option>
        ))}
      </select>
      <label htmlFor={valueId} className="text-text-tertiary">
        {ASSUMPTION_TEXT.fields.value}
      </label>
      <input
        id={valueId}
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className="w-28 rounded-nested border border-border-default bg-bg-page px-2 py-1 text-text-primary"
      />
    </div>
  );
}

export interface AssumptionCardProps {
  /** 사람이 읽는 대상 이름 */
  target: string;
  /** formatMethodLine 으로 만든 방법 글 */
  method: string;
  /** 사람이 읽는 조건 글 */
  condition: string;
  /** 지금 값. 비어 있지 않으면 Ask 패널처럼 방법 옆에 "지금 {value}" 덧말을 붙인다 */
  current?: string;
  /** 없으면 읽기 전용이다(서버에 DELTA 로 저장된 가정, 고칠 권한이 없을 때) */
  edit?: AssumptionEditFields;
}

/** Ask 패널 확인 카드의 칸과 같은 모양: 이름 위에 값을 쌓는다 */
function Field({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-body text-text-tertiary">{label}</dt>
      <dd className="text-text-primary">
        {value}
        {note ? <span className="ml-2 text-body text-text-tertiary">{note}</span> : null}
      </dd>
    </div>
  );
}

export function AssumptionCard({ target, method, condition, current, edit }: AssumptionCardProps) {
  return (
    <div className="space-y-3 rounded-card bg-bg-sunken p-4">
      <dl className="space-y-2 text-body-lg">
        <Field label={ASSUMPTION_TEXT.fields.target} value={target} />
        <Field
          label={ASSUMPTION_TEXT.fields.method}
          value={method}
          note={current ? ASSUMPTION_TEXT.fields.current(current) : undefined}
        />
        <Field label={ASSUMPTION_TEXT.fields.condition} value={condition} />
      </dl>
      {edit ? <AssumptionEditInputs {...edit} /> : null}
    </div>
  );
}
