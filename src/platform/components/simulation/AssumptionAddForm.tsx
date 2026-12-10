import { AssumptionEditInputs, type AssumptionEditFields } from "./AssumptionCard";
import { ASSUMPTION_TEXT } from "./assumptionText";

export interface AssumptionCandidate {
  id: string;
  /** 사람이 읽는 대상 이름 */
  label: string;
}

export interface AssumptionAddFormProps {
  /** 가정으로 더할 수 있는 칸 */
  candidates: AssumptionCandidate[];
  /** 고른 칸. 아직 고르지 않았으면 null */
  candidateId: string | null;
  onCandidateChange: (candidateId: string) => void;
  edit: AssumptionEditFields;
  /** 더하기 자체(저장)는 부르는 쪽이 한다 */
  onAdd: () => void;
}

export function AssumptionAddForm({ candidates, candidateId, onCandidateChange, edit, onAdd }: AssumptionAddFormProps) {
  const hasCandidates = candidates.length > 0;
  // 후보 목록에 없는 id 가 남아 있으면 고르지 않은 것으로 본다. 화면에 보이는 대상과 더할 대상이 갈리지 않게 한다.
  const selectedId = candidates.some((candidate) => candidate.id === candidateId) ? candidateId : null;
  const canAdd = selectedId !== null && edit.methods.includes(edit.method) && edit.value.trim() !== "";
  return (
    <div className="space-y-3 rounded-card bg-bg-sunken p-4">
      {hasCandidates ? null : <p className="text-body text-text-tertiary">{ASSUMPTION_TEXT.noCandidates}</p>}
      <select
        aria-label={ASSUMPTION_TEXT.fields.target}
        value={selectedId ?? ""}
        disabled={!hasCandidates}
        onChange={(event) => onCandidateChange(event.target.value)}
        className="w-full rounded-nested border border-border-default bg-bg-page px-2 py-1 text-body text-text-primary"
      >
        <option value="" disabled>
          {ASSUMPTION_TEXT.candidatePlaceholder}
        </option>
        {candidates.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.label}
          </option>
        ))}
      </select>
      <AssumptionEditInputs {...edit} />
      <button
        type="button"
        onClick={onAdd}
        disabled={!canAdd}
        className="rounded-nested bg-bg-inverse-soft px-3 py-1.5 text-body text-text-on-inverse disabled:opacity-50"
      >
        {ASSUMPTION_TEXT.addAssumption}
      </button>
    </div>
  );
}
