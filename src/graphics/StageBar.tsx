import { memo } from 'react';
import { Check } from 'lucide-react';
import { creationStages, type CreationStage } from '../../shared/graphics-creation';
import type { JourneyGate, JourneyStage } from '../../shared/graphics-journey';

/**
 * 번호가 매겨진 7단계 (workbench style: number or ✓ + name, current = white card, nothing else).
 * Every step is always clickable (free order). The state word from the shared requirement table
 * (사용 중 · 건너뜀 · 선택 사항 · 모델 필요 …) is only in the accessible description and tooltip;
 * the reason and its fix buttons appear inside the panel once the step is opened.
 */
export const StageBar = memo(function StageBar({ stages, current, onPick }: {
  stages: JourneyStage[] | undefined;
  current: CreationStage;
  onPick: (stage: CreationStage) => void;
}) {
  const rows: JourneyStage[] = stages ?? creationStages.map(item => ({ ...item, status: 'missing' as const, optional: false, reason: '', badge: '', gate: { open: true, fixes: [] } as JourneyGate }));
  return <nav className="gs-creation-stages" aria-label="제작 단계">
    {rows.map(item => {
      const number = creationStages.findIndex(row => row.id === item.id) + 1;
      const closed = !item.gate.open && item.status !== 'complete';
      const description = [item.badge, closed ? item.gate.reason : item.reason].filter(Boolean).join(' · ');
      return <button
        type="button"
        key={item.id}
        data-status={item.status}
        data-gate={closed ? 'blocked' : undefined}
        data-optional={item.optional || undefined}
        aria-current={current === item.id ? 'step' : undefined}
        aria-label={`${number} ${item.label}`}
        aria-description={description || undefined}
        title={description || undefined}
        onClick={() => onPick(item.id)}
      >
        <span aria-hidden="true">{item.status === 'complete' ? <Check size={12} strokeWidth={3} /> : number}</span>
        <b>{item.label}</b>
      </button>;
    })}
  </nav>;
});
