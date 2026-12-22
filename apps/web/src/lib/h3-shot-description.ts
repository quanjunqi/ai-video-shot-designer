import type { ShotCard } from '@/types';
import { describeShotAction, describeShotBlocking } from './shot-blocking';

/** Keep the physical facts; internal scene graphs and reference-sheet directions are not footage. */
export function h3ShotDescription(card: ShotCard, staticHold = false) {
  const clean = (text: string) => text.replace(/site-\d+-\d+/g, '').replace(/，\s*，/g, '，');
  const visual = { ...card, planning: undefined };
  const layout = card.planning?.spatialBinding?.layout;
  const sceneIds = [card.planning?.openingSceneId, card.planning?.endSceneId];
  const anchors = layout?.anchors.filter(a => layout.spaces.some(s => s.id === a.spaceId && s.sceneIds.some(id => sceneIds.includes(id)))).map(a => `${a.name}：${a.note}`).join('；');
  const action = staticHold
    ? `These are simultaneous existing states throughout the shot, not successive actions or entrances: ${card.event.steps.join('；') || card.event.main}. The opening posture, gaze, hand contacts and object states remain unchanged through the ending.`
    : describeShotAction(visual);
  return { blocking: clean(describeShotBlocking(visual)), action: clean(action), layout: clean(anchors ?? '') };
}
