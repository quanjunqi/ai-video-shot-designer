import { productionAudioPolicy } from './production-audio';
import { assertFrameCastReview, frameCastContext, frameCastReviewKey } from './frame-cast';
import { nativeFrameModel, nativeEndingFrame } from './production-native-frames';
import { storyboardBindingCurrent, formalStoryboardCurrent, type StoryboardContext } from './creation-workflow';
import { adjacentShot, workspaceReview } from './storyboard-workspace';
import type { Asset, Episode, Shot, ShotCard } from '@/types';
import type { TransitionMode } from '@/config/rules/transition-policy';
import { buildContractPrompt, resolvePromptContract } from '@/lib/prompt-contract';
import { absoluteMediaUrl, buildVideoGeneratePayload, buildVideoReferencePlan, buildNativeFrameReferences } from '@/lib/shot-video';
import { assertReferenceCoverage, buildProductionReferences, referenceSource } from '@/lib/production-references';
import { assertShotBlocking } from '@/lib/shot-blocking';
import { assertSpatialReferencesCurrent } from './scene-spatial';
import { buildKeyframePrompt } from '@/lib/keyframe-prompt';
import { visibleAtStart } from '@/lib/character-presence';
import { executionCards } from './execution-split';
import { nextIsExecutionContinuation, previousExecutionPart } from './execution-continuation';

type ProductionContext = Pick<Episode, 'id' | 'projectId' | 'production' | 'directing' | 'executableUnits' | 'executionTarget' | 'scriptDraft'>;

/** Shared by the real selection dialog and submission; never guesses the people in pixels. */
export function productionFrameCastContext(input: { episode: ProductionContext; shot: Shot; assets: Asset[]; origin: string; defaultTransitionMode: TransitionMode; storyboardContext?: StoryboardContext }) {
  const { episode, shot, assets, origin, storyboardContext } = input;
  const cards = executionCards(episode, shot.id, storyboardContext?.source);
  const unit = episode.executableUnits?.find(u => u.id === shot.id);
  const physical = (episode.directing ?? []).filter(c => unit?.shotIds.includes(c.id));
  const frames = resolveShotBoundaryFrames(episode, shot.id, input.defaultTransitionMode, assets, origin, storyboardContext);
  const last = nativeEndingFrame(episode as Episode, shot, cards, physical);
  const references = buildProductionReferences({ unit, cards, assets, origin, sceneLooks: episode.executionTarget?.sceneLooks });
  const intermediate = unit?.executionSlice && unit.executionSlice.partIndex < unit.executionSlice.plan.parts.length - 1;
  const first = previousExecutionPart(episode, shot.id) ? frames.previousTail : frames.previousTail || shot.keyframeUrl;
  return frameCastContext(cards, first!, last,
    JSON.stringify([referenceSource(references, episode.executionTarget?.sceneLooks, cards), storyboardContext ?? shot.storyboardSource?.context]),
    intermediate ? visibleAtStart(cards[0]).map(c => c.name) : physical.at(-1)?.storyboardReview?.endPlan?.visibleCharacters);
}

function cardsFor(episode: ProductionContext, shot?: Shot): ShotCard[] {
  if (!shot) return [];
  try { return executionCards(episode, shot.id); } catch { return []; }
}

/** 缺失场次信息时不猜连续性；人物集合改变也不沿用旧画面中的额外人物。 */
function canContinue(left?: ShotCard, right?: ShotCard): boolean {
  if (!left || !right || !left.sceneId || left.sceneId !== right.sceneId) return false;
  if (!left.base.location.trim() || left.base.location.trim() !== right.base.location.trim()) return false;
  const names = (characters: ShotCard['world']['characters']) => [...new Set(characters.map((character) => character.name.trim()))].sort().join('|');
  return names(left.world.characters) === names(visibleAtStart(right));
}

/** 页面状态提示与最终提交共用同一份边界选择，换场或 none 模式不继承上一段。 */
export function resolveShotBoundaryFrames(episode: ProductionContext, shotId: string, defaultMode: TransitionMode, assets: Asset[] = [], origin = '', context?: StoryboardContext) {
  const shots = episode.production ?? [];
  const index = shots.findIndex((shot) => shot.id === shotId);
  const shot = shots[index];
  const previous = index > 0 ? shots[index - 1] : undefined;
  const next = index >= 0 ? shots[index + 1] : undefined;
  const unit = episode.executableUnits?.find((item) => item.id === shotId);
  const mode = unit?.transitionMode ?? episode.executionTarget?.transitionMode ?? defaultMode;
  const cards = cardsFor(episode, shot);
  const previousCards = cardsFor(episode, previous);
  const nextCards = cardsFor(episode, next);
  let internalPrevious = false, internalNext = false;
  try { internalPrevious = Boolean(previousExecutionPart(episode, shotId)); internalNext = nextIsExecutionContinuation(episode, shotId); } catch { /* Submit compilation rejects invalid mappings. */ }
  const continuePrevious = (internalPrevious || mode === 'first_last_frame') && canContinue(previousCards.at(-1), cards[0]);
  // The next generation part starts from this one's actual tail. Requiring
  // its opening beforehand would create an impossible circular dependency.
  const continueNext = !internalNext && mode === 'first_last_frame' && Boolean(next) && canContinue(cards.at(-1), nextCards[0]);
  const referenceMatches = (candidate: Shot, source?: string) => {
    try {
      const candidateCards = cardsFor(episode, candidate);
      return source === referenceSource(buildProductionReferences({
        unit: episode.executableUnits?.find((item) => item.id === candidate.id),
        cards: candidateCards, assets, origin, sceneLooks: episode.executionTarget?.sceneLooks,
      }), episode.executionTarget?.sceneLooks, candidateCards);
    } catch { return false; }
  };
  const previousCastMatches = !nativeFrameModel(episode.executionTarget?.modelCode ?? '') || Boolean(previous?.takeFrameCastReview && frameCastReviewKey(previous.takeFrameCastReview) === frameCastReviewKey(previous.frameCastReview));
  const previousSourceMatches = previous && previousCastMatches && storyboardBindingCurrent(episode,previous,assets,origin,true,context) && previous.takeKeyframeSourcePrompt === buildKeyframePrompt(previousCards, previous.shotType)
    && referenceMatches(previous, previous.takeReferenceSource);
  const nextSourceMatches = next && storyboardBindingCurrent(episode,next,assets,origin,false,context) && next.keyframeSourcePrompt === buildKeyframePrompt(nextCards, next.shotType)
    && referenceMatches(next, next.keyframeReferenceSource);
  const previousTail = continuePrevious && previous?.takeStatus === 'accepted' && previousSourceMatches ? (previous.tailFrameUrl ?? undefined) : undefined;
  return {
    mode,
    firstFrameUrl: internalPrevious ? previousTail : previousTail || shot?.keyframeUrl || undefined,
    lastFrameUrl: continueNext && next?.keyframeStatus === 'confirmed' && nextSourceMatches ? (next.keyframeUrl ?? undefined) : undefined,
    previousTail,
    nextShot: next,
    needsLastFrame: continueNext,
    sceneCut: Boolean(previous) && !canContinue(previousCards.at(-1), cards[0]),
  };
}

/** 编译生产页面真正发出的请求：结构化镜头是对白事实源，旧缓存提示词不能绕过编译。 */
export function buildProductionVideoRequest(input: {
  episode: ProductionContext;
  shotId: string;
  modelCode: string;
  aspectRatio?: string;
  assets: Asset[];
  origin: string;
  defaultTransitionMode: TransitionMode;
  storyboardContext?: StoryboardContext;
}) {
  const { episode } = input;
  if (input.modelCode === 'h3-video-frames-b99') throw new Error('B99要求736p首尾帧配置，当前生产页尚未接入；视频及英文整理尚未提交');
  const shot = episode.production?.find((item) => item.id === input.shotId);
  if (!shot || shot.keyframeStatus !== 'confirmed' || !shot.keyframeUrl) throw new Error('请先确认该片段的起始静帧');
  const unit = episode.executableUnits?.find((item) => item.id === input.shotId);
  if ((shot.storyboardSource || unit?.executionSlice) && (!input.storyboardContext || !storyboardBindingCurrent(episode, shot, input.assets, input.origin, false, input.storyboardContext))) throw new Error('选用的分镜、连续分段或前段尾帧依据已变化，请重新核对并选帧');
  const cards = executionCards(episode, shot.id, input.storyboardContext?.source);
  const physical = (episode.directing ?? []).filter(c => unit?.shotIds.includes(c.id));
  if (shot.storyboardSource && input.storyboardContext && physical.some(card=>!workspaceReview(card,adjacentShot(episode.directing??[],card),input.storyboardContext!.source,item=>formalStoryboardCurrent(episode as Episode,item,input.assets,input.storyboardContext!,input.origin)).approved)) throw new Error('片段中的镜头尚未全部完成正式分镜核对');
  if (!cards.length) throw new Error('该片段缺少关联镜头卡，无法核对台词与人物，请回到分镜阶段检查');
  // 旧单元可能已被裁时，必须同时核对镜头事实源；网关目前只接受最多15秒。
  const targetLimit = episode.executionTarget?.maxUnitSeconds ?? 15;
  const capacity = Number.isFinite(targetLimit) && targetLimit > 0 ? Math.min(15, targetLimit) : 15;
  const estimate = cards.reduce((sum, card) => sum + Math.max(1, Math.round(card.base.estSeconds) || 1), 0);
  if (Math.max(estimate, unit?.durationSeconds ?? estimate) > capacity) {
    throw new Error(`该片段需约 ${Math.max(estimate, unit?.durationSeconds ?? estimate)} 秒，超过当前上限 ${capacity} 秒；请先规划长镜连续分段并核对支持的执行方式。不能裁时、重复整镜动作或为模型上限强造切镜`);
  }
  assertShotBlocking(cards);
  cards.forEach(card => assertSpatialReferencesCurrent(card.planning?.spatialBinding, input.assets));
  if (shot.keyframeSourcePrompt !== buildKeyframePrompt(cards, shot.shotType)) {
    throw new Error('该静帧缺少镜头卡来源记录，或调度/机位已修改，请按当前镜头卡重新生成并确认静帧');
  }
  const assetReferences = buildProductionReferences({ unit, cards, assets: input.assets, origin: input.origin, sceneLooks: episode.executionTarget?.sceneLooks });
  if (shot.keyframeReferenceSource !== referenceSource(assetReferences, episode.executionTarget?.sceneLooks, cards)) {
    throw new Error('静帧参考版本已变化或缺少来源记录，请按当前资产重新生成并确认静帧');
  }
  const frames = resolveShotBoundaryFrames(episode, shot.id, input.defaultTransitionMode, input.assets, input.origin, input.storyboardContext);
  if (previousExecutionPart(episode, shot.id) && !frames.previousTail) throw new Error('连续后段必须使用已审前段的真实尾帧，不能退回原镜起始图');
  if (!nativeFrameModel(input.modelCode) && frames.needsLastFrame && !frames.lastFrameUrl) throw new Error(`请先生成并确认片段 ${frames.nextShot?.index} 的静帧，作为同场景收尾参考`);
  const native = nativeFrameModel(input.modelCode);
  const nativeEnd = native ? nativeEndingFrame(episode as Episode, shot, cards, physical) : undefined;
  if (native) assertFrameCastReview(productionFrameCastContext({ ...input, shot }), shot.frameCastReview);
  const references = native ? buildNativeFrameReferences(frames.firstFrameUrl!, nativeEnd!, input.origin) : buildVideoReferencePlan({
    firstFrameUrl: frames.firstFrameUrl,
    lastFrameUrl: nativeEnd ?? frames.lastFrameUrl,
    assets: native ? [] : assetReferences,
    origin: input.origin,
  });
  if (!native) assertReferenceCoverage(assetReferences, references);
  if (!references.length || references[0].kind !== 'first_frame') throw new Error('该片段没有可用的起始静帧，无法拍摄');
  const contract = resolvePromptContract(input.modelCode);
  const prompt = buildContractPrompt(contract, cards, {
    frameCast: native ? shot.frameCastReview!.actors : undefined,
    staticHold: native && nativeEnd === frames.firstFrameUrl && productionAudioPolicy(unit, cards, input.storyboardContext?.source) === 'silent',
    h3InputMode: native ? 'FL2VA' : 'Ref2VA',
    projectVisualStyle: input.storyboardContext?.style,
    durationSeconds: unit?.durationSeconds ?? episode.executionTarget?.maxUnitSeconds,
    aspectRatio: input.aspectRatio,
    references,
    identityDescriptions: Object.fromEntries(input.assets.filter((asset) => asset.kind === 'character' && asset.description?.trim())
      .map((asset) => [asset.name, asset.description.trim()])),
    enteringState: frames.previousTail ? unit?.continuity.in : undefined,
  });
  return buildVideoGeneratePayload({
    modelCode: input.modelCode,
    prompt: input.storyboardContext?.style && contract.id !== 'minimax-h3' ? `${prompt}\n【全片画风】${input.storyboardContext.style}。保持首帧与资产的成像质感，不切换画风。` : prompt,
    durationSeconds: unit?.durationSeconds ?? episode.executionTarget?.maxUnitSeconds ?? 15,
    aspect: input.aspectRatio,
    audioPolicy: productionAudioPolicy(unit, cards, input.storyboardContext?.source),
    referenceImageUrls: native ? [] : references.map((ref) => ref.url),
    ...(native ? { firstFrameUrl: references[0].url, lastFrameUrl: absoluteMediaUrl(nativeEnd!, input.origin) } : {}),
    metadata: { product: 'comic', project_id: episode.projectId, episode_id: episode.id, shot_id: shot.id,
      ...(unit?.executionSlice ? { physical_shot_id: unit.executionSlice.plan.cardId, execution_split_id: unit.executionSlice.plan.id, execution_part_index: unit.executionSlice.partIndex } : {}) },
  });
}
