import type { Interpretation, ShotCard, UnitItem } from '@/types';

/** Coverage is a summary of the current plan, never an additional timing plan. */
export function productionCoverage(cards: ShotCard[], units: UnitItem[]): Interpretation['coverage'] {
  const ordered = [...cards].sort((a, b) => a.index - b.index);
  return {
    beats: ordered.map(card => ({
      id: card.id,
      label: `镜头 ${card.index}`,
      span: card.planning?.sourceIds.join('、') || `S${card.index}`,
      beatSeconds: card.base.estSeconds,
      boundaryReason: card.planning?.cutReason || '',
    })),
    units: units.map(unit => ({
      id: unit.id,
      label: unit.label,
      beats: unit.coverage,
      duration: unit.durationSeconds,
      boundaryReason: unit.shotIds.map(id => ordered.find(card => card.id === id)?.planning?.cutReason)
        .filter(Boolean).join('；'),
      exitState: unit.continuity.out,
    })),
    totalSeconds: units.reduce((sum, unit) => sum + unit.durationSeconds, 0),
    faithfulMinSeconds: ordered.reduce((sum, card) => sum + card.base.estSeconds, 0),
  };
}
