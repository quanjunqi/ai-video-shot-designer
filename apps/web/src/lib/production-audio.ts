import type { ShotCard, UnitItem } from '@/types';
import { planningSources } from './shot-planning';
import { cleanVideoSound } from './video-prompt-rules';

/** Narrow source-driven policy: never infer silence from a missing dialogue cache alone. */
export function productionAudioPolicy(unit: UnitItem | undefined, cards: ShotCard[], source?: string): 'silent' | 'preserve' {
  const slice = unit?.executionSlice;
  if (!slice || source !== slice.plan.source || !cards.length) return 'preserve';
  let facts: ReturnType<typeof planningSources>;
  try { facts = planningSources(source); } catch { return 'preserve'; }
  const part = slice.plan.parts[slice.partIndex], ids = part?.sourceIds;
  if (!ids?.length || ids.some(id => facts.find(f => f.id === id)?.kind !== 'action')) return 'preserve';
  // Embedded sound descriptions in action lines are still source facts. Be conservative.
  if (facts.some(f => ids.includes(f.id) && /声|响|说|喊|唱|笑|哭|咳|喘|敲|拍|砸|铃|音乐|音效|掌|爆|风|雨|雷/i.test(f.raw))) return 'preserve';
  if (cards.some(c => c.acting.dialog.some(d => d.line?.trim()) || cleanVideoSound(c.audio.ambient) || cleanVideoSound(c.audio.sfx)
    || c.scriptAnnotations?.technical.length || c.propContinuity?.changes.length
    || c.world.characters.some(character => {
      const end = part.endCharacters.find(e => e.name === character.name);
      return !end || (['facing', 'headFacing', 'gaze', 'bodyState'] as const).some(key => end[key] !== character[key]);
    }))) return 'preserve';
  return 'silent';
}
