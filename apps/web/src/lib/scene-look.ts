import { storyboardBindingCurrent, type StoryboardContext } from './creation-workflow';
import type { Asset, Episode, SceneLookBinding, Shot, ShotCard } from '@/types';
import { buildKeyframePrompt } from './keyframe-prompt';
import { buildProductionReferences, referenceSource } from './production-references';
import { executionCards } from './execution-split';
import { frameCastReviewKey } from './frame-cast';
import { nativeFrameModel } from './production-native-frames';

export interface SceneLookCandidate {
  id: string;
  label: string;
  mediaAssetId: string;
  url: string;
  sha256: string;
  source: SceneLookBinding['source'];
}

export function shotCards(episode: Episode, shot: Shot): ShotCard[] {
  const ids = episode.executableUnits?.find(unit => unit.id === shot.id)?.shotIds ?? [];
  return (episode.directing ?? []).filter(card => ids.includes(card.id)).sort((a, b) => a.index - b.index);
}

export function shotReferenceSource(episode: Episode, shot: Shot, assets: Asset[], origin: string): string {
  const cards = executionCards(episode, shot.id);
  if (!cards.length) throw new Error('缺少镜头卡');
  const sceneLooks = episode.executionTarget?.sceneLooks;
  const references = buildProductionReferences({ unit: episode.executableUnits?.find(unit => unit.id === shot.id), cards, assets, origin, sceneLooks });
  return referenceSource(references, sceneLooks, cards);
}

export function shotSourceCurrent(episode: Episode, shot: Shot, assets: Asset[], origin: string, take = false, context?: StoryboardContext): boolean {
  try {
    if (take && (nativeFrameModel(episode.executionTarget?.modelCode ?? '') || shot.takeFrameCastReview)
      && (!shot.takeFrameCastReview || frameCastReviewKey(shot.takeFrameCastReview) !== frameCastReviewKey(shot.frameCastReview))) return false;
    return storyboardBindingCurrent(episode, shot, assets, origin, take, context) && (take ? shot.takeReferenceSource : shot.keyframeReferenceSource) === shotReferenceSource(episode, shot, assets, origin)
      && (take ? shot.takeKeyframeSourcePrompt : shot.keyframeSourcePrompt) === buildKeyframePrompt(executionCards(episode, shot.id, context?.source), shot.shotType);
  } catch { return false; }
}

export function sceneLookGroups(episode: Episode): { id: string; label: string; shotIndexes: number[] }[] {
  const groups = new Map<string, { id: string; label: string; shotIndexes: number[] }>();
  for (const card of episode.directing ?? []) {
    if (!card.sceneId) continue;
    if (!groups.has(card.sceneId)) groups.set(card.sceneId, { id: card.sceneId, label: `${card.sceneLabel || card.sceneId} · ${card.base.location}`, shotIndexes: [] });
  }
  for (const shot of episode.production ?? []) for (const sceneId of new Set(shotCards(episode, shot).map(card => card.sceneId))) {
    groups.get(sceneId)?.shotIndexes.push(shot.index);
  }
  return [...groups.values()];
}

export function sceneLookCandidates(episode: Episode, assets: Asset[], media: { id: string; project_id: string; content_type: string; sha256: string }[], sceneId: string, origin: string): SceneLookCandidate[] {
  return (episode.production ?? []).flatMap(shot => {
    const cards = shotCards(episode, shot);
    if (!cards.length || cards.some(card => card.sceneId !== sceneId) || shot.keyframeStatus !== 'confirmed' || !shot.keyframeUrl || !shotSourceCurrent(episode, shot, assets, origin)) return [];
    let mediaId: string | undefined;
    try { mediaId = new URL(shot.keyframeUrl, origin).pathname.match(/^\/api\/v1\/assets\/(ast_[a-zA-Z0-9_-]+)\/content$/)?.[1]; } catch { return []; }
    const asset = media.find(item => item.id === mediaId && item.project_id === episode.projectId && item.content_type.startsWith('image/') && /^[a-f0-9]{64}$/i.test(item.sha256));
    if (!asset) return [];
    return [{ id: shot.id, label: `片段 ${shot.index} · 已确认静帧`, mediaAssetId: asset.id, url: `/api/v1/assets/${asset.id}/content`, sha256: asset.sha256,
      source: { type: 'keyframe' as const, id: shot.id, label: `片段 ${shot.index} · 已确认静帧`, referenceSource: shot.keyframeReferenceSource, sourcePrompt: shot.keyframeSourcePrompt } }];
  });
}
