import { useId } from "react";
import { ASSUMPTION_TEXT, formatMethodLine, type AssumptionDisplayMethod, type AssumptionMethod } from "./assumptionText";

/** 방법 · 값 편집 칸. 완전 제어라 칸의 값은 부르는 쪽이 넘긴 값으로만 바뀐다 */
export interface AssumptionEditFields {
  /** methods 밖이면(대상을 바꿔 고를 수 있는 방법이 줄었을 때) 방법 칸을 비워 보이고, 사용자가 다시 고르면 onMethodChange 로 알린다 */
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
  // 목록 밖 방법을 첫 옵션처럼 보이면 화면과 넘길 값이 갈린다. 빈 칸으로 보여 다시 고르게 한다
  const isKnownMethod = methods.includes(method);
  return (
    <div className="flex items-center gap-2 text-body">
      <select
        aria-label={ASSUMPTION_TEXT.fields.method}
        value={isKnownMethod ? method : ""}
        onChange={(event) => onMethodChange(event.target.value as AssumptionMethod)}
        className="rounded-nested border border-border-default bg-bg-page px-2 py-1 text-text-primary"
      >
        {isKnownMethod ? null : (
          <option value="" disabled>
            {ASSUMPTION_TEXT.methodPlaceholder}
          </option>
        )}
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
        // % 조정을 고를 수 있는 대상만 숫자다. 글자 값(["set"])에는 일반 키패드를 띄운다
        inputMode={methods.includes("percent") ? "decimal" : undefined}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        className="w-32 rounded-nested border border-border-default bg-bg-page px-2 py-1 text-text-primary"
      />
    </div>
  );
}

/**
 * 방법 칸 글은 카드가 만든다. 편집할 수 있는 가정은 edit 만, 읽기 전용 가정은 method · value 만 받아
 * 부르는 쪽이 글을 따로 만들어 넘기다 편집 값과 어긋날 일이 없게 한다
 */
export type AssumptionCardProps = {
  /** 사람이 읽는 대상 이름 */
  target: string;
  /** 사람이 읽는 조건 글 */
  condition: string;
  /** 지금 값. 비어 있지 않으면 Ask 패널처럼 방법 옆에 "지금 {value}" 덧말을 붙인다 */
  current?: string;
} & (
  | { edit: AssumptionEditFields; method?: never; value?: never }
  /** 읽기 전용: 서버에 DELTA 로 저장된 가정, 고칠 권한이 없을 때 */
  | { method: AssumptionDisplayMethod; value: string; edit?: never }
);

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

export function AssumptionCard(props: AssumptionCardProps) {
  const { target, condition, current, edit } = props;
  const methodLine = edit ? formatMethodLine(edit.method, edit.value) : formatMethodLine(props.method, props.value);
  return (
    <div className="space-y-3 rounded-card bg-bg-sunken p-4">
      <dl className="space-y-2 text-body-lg">
        <Field label={ASSUMPTION_TEXT.fields.target} value={target} />
        <Field
          label={ASSUMPTION_TEXT.fields.method}
          value={methodLine}
          note={current ? ASSUMPTION_TEXT.fields.current(current) : undefined}
        />
        <Field label={ASSUMPTION_TEXT.fields.condition} value={condition} />
      </dl>
      {edit ? <AssumptionEditInputs {...edit} /> : null}
    </div>
  );
}
