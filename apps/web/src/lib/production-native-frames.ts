import type { Episode, Shot, ShotCard } from '@/types';
import { executionCards, executionSliceKey } from './execution-split';
import { planningJsonKey } from './planning-json-key';
import { latestStoryboard } from './storyboard-review';

/** Explicit aliases configured in our gateway, not inferred from a display name. */
export const nativeFrameModel = (code: string) => code === 'h3-video-frames';
export function staticEndKey(episode: Episode, shot: Shot) {
  return planningJsonKey([executionSliceKey(episode, shot.id), shot.keyframeUrl, shot.keyframeSourcePrompt]);
}
export function canConfirmStaticEnd(episode: Episode, shot: Shot) {
  try {
    const unit = episode.executableUnits?.find(u => u.id === shot.id), slice = unit?.executionSlice;
    if (!slice || slice.partIndex >= slice.plan.parts.length - 1) return false;
    const card = executionCards(episode, shot.id)[0];
    const part = slice.plan.parts[slice.partIndex];
    return !card.acting.dialog.length && !card.propContinuity?.changes.length && card.world.characters.every(c => {
      const end = part.endCharacters.find(e => e.name === c.name);
      return end && (['facing', 'headFacing', 'gaze', 'bodyState'] as const).every(k => end[k] === c[k]);
    });
  } catch { return false; }
}
/** Current formal storyboard approval is checked by the caller before this resolver. */
export function nativeEndingFrame(episode: Episode, shot: Shot, cards: ShotCard[], physical: ShotCard[]) {
  const slice = episode.executableUnits?.find(u => u.id === shot.id)?.executionSlice;
  if (slice && slice.partIndex < slice.plan.parts.length - 1) {
    if (!canConfirmStaticEnd(episode, shot) || shot.nativeStaticEndSource !== staticEndKey(episode, shot)) throw new Error('本段尚无已审结束图；仅无状态变化的静态段可显式确认首尾同图，不能猜中间帧');
    return shot.keyframeUrl!;
  }
  if (!cards.length || !physical.length || !shot.storyboardSource) throw new Error('显式首尾帧须选用已审正式分镜，不能使用无来源结束图');
  const end = latestStoryboard(physical.at(-1)!)?.end;
  if (!end?.url) throw new Error('请先生成并核对物理镜头结束图');
  return end.url;
}
