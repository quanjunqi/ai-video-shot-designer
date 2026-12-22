import type { Asset, Episode, Shot, ShotCard } from '@/types';
import { latestStoryboard, shotReviewToken } from './storyboard-review';
import { storyboardReferences, storyboardRevisionCurrent } from './storyboard-generation';
import { adjacentShot, workspaceReview } from './storyboard-workspace';
import { buildKeyframePrompt } from './keyframe-prompt';
import { buildProductionReferences, referenceSource } from './production-references';
import { executionCards, executionSliceKey } from './execution-split';
import { previousExecutionPart } from './execution-continuation';
import { frameCastReviewKey } from './frame-cast';
import { nativeFrameModel } from './production-native-frames';

export interface StoryboardContext {
  source: string;
  style: string;
  aspectRatio: string;
}

export function canInitializeProduction(episode: Pick<Episode, 'interpretationConfirmed' | 'directing' | 'production'>): boolean {
  return episode.interpretationConfirmed === true && Boolean(episode.directing?.length) && !episode.production?.length;
}

export function canProduceShot(
  episode: Pick<Episode, 'interpretationConfirmed' | 'directing' | 'executableUnits'>,
  shotId: string,
): boolean {
  const ids = episode.executableUnits?.find(unit => unit.id === shotId)?.shotIds;
  return episode.interpretationConfirmed === true && !!ids?.length &&
    ids.every(id => episode.directing?.some(card => card.id === id));
}

/** 身份/外形归资产，逐镜持物与朝向归镜头。引用ID优先，缺ID时精确匹配类型和名称。 */
export function assetUsedBy(card: ShotCard, asset: Asset): boolean {
  if (latestStoryboard(card)?.generated?.context?.references.some((ref) => ref.assetId === asset.id)) return true;
  if (asset.kind === 'character')
    return (
      card.world.characters.some((person) => person.name === asset.name) || card.refs.characters?.includes(asset.name)
    );
  if (asset.kind === 'prop')
    return card.world.props.some((prop) => prop.name === asset.name) || card.refs.props?.includes(asset.name);
  return asset.kind === 'scene' && [card.refs.scene, card.refs.endScene, card.base.location].includes(asset.name);
}

export function shotAssetReadiness(card: ShotCard, assets: Asset[], origin: string) {
  try {
    const refs = storyboardReferences(card, assets, origin);
    return { ...refs, error: undefined };
  } catch (cause) {
    return { references: [], missingReferences: [], error: cause instanceof Error ? cause.message : '参考无法核对' };
  }
}

export function formalStoryboardCurrent(
  episode: Episode,
  card: ShotCard,
  assets: Asset[],
  context: StoryboardContext,
  origin: string,
) {
  const readiness = shotAssetReadiness(card, assets, origin);
  return (
    !readiness.error &&
    readiness.missingReferences.length === 0 &&
    !latestStoryboard(card)?.generated?.missingReferences.length &&
    storyboardRevisionCurrent(episode, card, context.source, assets, context.style, context.aspectRatio)
  );
}

export function productionCards(episode: Pick<Episode, 'directing' | 'executableUnits'>, shotId: string) {
  const ids = episode.executableUnits?.find((unit) => unit.id === shotId)?.shotIds ?? [];
  return (episode.directing ?? []).filter((card) => ids.includes(card.id)).sort((a, b) => a.index - b.index);
}

/** 只选用片段第一镜已审起始图；组合片段不能借中途镜头冒充开拍。 */
export function selectStoryboardFrame(
  episode: Episode,
  shot: Shot,
  assets: Asset[],
  context: StoryboardContext,
  origin: string,
): Partial<Shot> {
  const cards = productionCards(episode, shot.id),
    first = cards[0];
  if (!first) throw new Error('片段缺少关联镜头');
  const isCurrent = (card: ShotCard) => formalStoryboardCurrent(episode, card, assets, context, origin);
  if (!workspaceReview(first, adjacentShot(episode.directing ?? [], first), context.source, isCurrent).approved)
    throw new Error('请先完成片段第一镜的正式分镜核对');
  const revision = latestStoryboard(first)!;
  const generatedCards = executionCards(episode, shot.id, context.source);
  const predecessor = previousExecutionPart(episode, shot.id);
  if (predecessor && !executionPredecessorCurrent(episode, predecessor, assets, origin, context)) throw new Error('请先核对前生成段视频并取得当前真实尾帧；不能用原镜起始图代替');
  const continuationSource = predecessor ? { previousShotId: predecessor.id, videoUrl: predecessor.takeVideoUrl!, tailFrameUrl: predecessor.tailFrameUrl!, sourcePrompt: predecessor.takeKeyframeSourcePrompt!, referenceSource: predecessor.takeReferenceSource! } : null;
  const refs = buildProductionReferences({
    unit: episode.executableUnits?.find((unit) => unit.id === shot.id),
    cards: generatedCards,
    assets,
    origin,
    sceneLooks: episode.executionTarget?.sceneLooks,
  });
  return {
    keyframeUrl: predecessor?.tailFrameUrl ?? revision.start.url,
    keyframeStatus: 'confirmed',
    keyframeSourcePrompt: buildKeyframePrompt(generatedCards, shot.shotType),
    keyframeReferenceSource: referenceSource(refs, episode.executionTarget?.sceneLooks, generatedCards),
    continuationSource,
    executionSource: executionSliceKey(episode, shot.id),
    storyboardSource: {
      shotId: first.id,
      revisionId: revision.id,
      assetId: revision.start.assetId,
      sha256: revision.start.sha256,
      context,
    },
    keyframeHistory:
      shot.keyframeUrl && shot.keyframeUrl !== revision.start.url
        ? [
            ...(shot.keyframeHistory ?? []),
            {
              url: shot.keyframeUrl,
              referenceSource: shot.keyframeReferenceSource,
              sourcePrompt: shot.keyframeSourcePrompt,
            },
          ]
        : shot.keyframeHistory,
  };
}

export function storyboardBindingCurrent(
  episode: Pick<Episode, 'directing' | 'executableUnits' | 'executionTarget' | 'scriptDraft' | 'production'>,
  shot: Shot,
  assets: Asset[],
  origin: string,
  take = false,
  context?: StoryboardContext,
): boolean {
  const slice = episode.executableUnits?.find(u => u.id === shot.id)?.executionSlice;
  try { if (slice) {
    if (!context || (take ? shot.takeExecutionSource : shot.executionSource) !== executionSliceKey(episode, shot.id)) return false;
    executionCards(episode, shot.id, context.source);
    const predecessor = previousExecutionPart(episode, shot.id);
    if (predecessor) {
      const bound = take ? shot.takeContinuationSource : shot.continuationSource;
      if (!bound || bound.previousShotId !== predecessor.id || bound.videoUrl !== predecessor.takeVideoUrl || bound.tailFrameUrl !== predecessor.tailFrameUrl
        || bound.sourcePrompt !== predecessor.takeKeyframeSourcePrompt || bound.referenceSource !== predecessor.takeReferenceSource
        || !take && shot.keyframeUrl !== bound.tailFrameUrl || !executionPredecessorCurrent(episode, predecessor, assets, origin, context)) return false;
    }
  } } catch { return false; }
  const binding = take ? shot.takeStoryboardSource : shot.storyboardSource;
  if (!binding) return !slice;
  const card = productionCards(episode, shot.id)[0],
    revision = card && latestStoryboard(card);
  if (
    !card ||
    card.id !== binding.shotId ||
    revision?.id !== binding.revisionId ||
    revision.start.assetId !== binding.assetId ||
    revision.start.sha256 !== binding.sha256
  )
    return false;
  const currentContext = context ?? { ...binding.context, source: episode.scriptDraft ?? binding.context.source };
  if (
    currentContext.source !== binding.context.source ||
    currentContext.style !== binding.context.style ||
    currentContext.aspectRatio !== binding.context.aspectRatio
  )
    return false;
  if (revision.shotToken !== shotReviewToken(card, currentContext.source)) return false;
  const isCurrent = (item: ShotCard) =>
    formalStoryboardCurrent(episode as Episode, item, assets, currentContext, origin);
  return workspaceReview(card, adjacentShot(episode.directing ?? [], card), currentContext.source, isCurrent).approved;
}

/** A downstream segment depends on the exact accepted take, not just a URL
 * left on the previous row. Recursion follows strictly decreasing part order. */
function executionPredecessorCurrent(episode: Pick<Episode, 'directing' | 'executableUnits' | 'executionTarget' | 'scriptDraft' | 'production'>, previous: Shot, assets: Asset[], origin: string, context: StoryboardContext) {
  if ((nativeFrameModel(episode.executionTarget?.modelCode ?? '') || previous.takeFrameCastReview)
    && (!previous.takeFrameCastReview || frameCastReviewKey(previous.takeFrameCastReview) !== frameCastReviewKey(previous.frameCastReview))) return false;
  if (previous.takeStatus !== 'accepted' || !previous.takeVideoUrl || !previous.tailFrameUrl || previous.reviewIssues?.some(i => !i.resolved)) return false;
  if (previous.tailFrameSource?.videoUrl !== previous.takeVideoUrl || previous.tailFrameSource.sourcePrompt !== previous.takeKeyframeSourcePrompt || previous.tailFrameSource.referenceSource !== previous.takeReferenceSource) return false;
  const cards = executionCards(episode, previous.id, context.source);
  const references = buildProductionReferences({ unit: episode.executableUnits?.find(u => u.id === previous.id), cards, assets, origin, sceneLooks: episode.executionTarget?.sceneLooks });
  return previous.takeKeyframeSourcePrompt === buildKeyframePrompt(cards, previous.shotType)
    && previous.takeReferenceSource === referenceSource(references, episode.executionTarget?.sceneLooks, cards)
    && storyboardBindingCurrent(episode, previous, assets, origin, true, context);
}
