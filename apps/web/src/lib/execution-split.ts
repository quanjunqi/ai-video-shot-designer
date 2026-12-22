import { z } from 'zod';
import type { ShotCard } from '@/types';
import type { ExecutionEpisode, ExecutionSplitPlan } from '@/types/execution-split';
import { planningSources } from './shot-planning';
import { shotReviewToken } from './storyboard-review';
import { planningJsonKey } from './planning-json-key';
import { applyPropContinuity, assertPropContinuity, materializePropStates } from './prop-continuity';

const text = z.string().trim().min(1).max(1400);
const schema = z.object({ parts: z.array(z.object({ sourceIds: z.array(text).min(1), durationSeconds: z.number().int().positive(), timingReason: text, endPose: text,
  timing: z.array(z.object({ sourceIds: z.array(text).min(1), seconds: z.number().positive() })).min(1),
  endCharacters: z.array(z.object({ name: text, facing: text, headFacing: text, gaze: text, bodyState: text, emotion: text })) })).min(2).max(12) });

export function splitBasis(card: ShotCard, source: string, capacity: number) {
  return planningJsonKey(['execution-split-v2-timing', shotReviewToken(card, source), capacity]);
}
export function splitReviewKey(plan: ExecutionSplitPlan) {
  return planningJsonKey([plan.basis, plan.parts]);
}

export function executionSliceKey(episode: ExecutionEpisode, unitId: string) {
  const slice = episode.executableUnits?.find(u => u.id === unitId)?.executionSlice;
  return slice ? planningJsonKey([splitReviewKey(slice.plan), slice.partIndex]) : undefined;
}

export function assertSplittable(card: ShotCard, capacity: number) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 15) throw new Error('分段容量必须为1–15秒');
  if (!Number.isInteger(card.base.estSeconds) || card.base.estSeconds <= capacity) throw new Error('当前镜头无需长镜分段');
  if (!card.planning?.sourceIds.length) throw new Error('长镜缺少逐条原文依据，请先完成镜头规划');
  if (card.planning.openingSceneId !== card.planning.endSceneId || card.refs.endScene && card.refs.endScene !== card.refs.scene) throw new Error('当前连续执行仅支持同场固定机位，跨空间长镜须另行规划');
  if (card.planning.spatialRoute?.cameraPath.length !== 1 || !/固定|静止/.test(card.camera.movement)
    || /推|拉|摇|移|跟|切|转/.test(card.camera.movement.replace(/不移动/g, ''))) throw new Error('当前连续执行仅支持同场固定机位，不猜测运镜中间位置');
  if (card.world.characters.some(c => c.visibility === 'enters_later') || card.planning.spatialRoute.actors?.some(a => a.presence !== 'onsite' || a.openingSiteId !== a.endingSiteId)) throw new Error('当前连续执行不支持镜内人物入离场或换站位');
  if (card.scriptAnnotations?.technical.length || card.scriptAnnotations?.subtitles.length) throw new Error('含技术或后期注记的长镜暂不自动分段，请先核对注记时点');
  if (card.world.props.length && !card.propContinuity) throw new Error('长镜含道具但没有有效状态账本，不能猜测中段持物');
  assertPropContinuity([card]);
}

export function parseExecutionSplit(content: string, card: ShotCard, source: string, capacity: number, id: string): ExecutionSplitPlan {
  assertSplittable(card, capacity);
  const parsed = schema.parse(JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')));
  const plan = { ...parsed, id, source, cardId: card.id, capacity, basis: splitBasis(card, source, capacity) };
  validateExecutionSplit(plan, card, source);
  return plan;
}

export function validateExecutionSplit(plan: ExecutionSplitPlan, card: ShotCard, source: string) {
  assertSplittable(card, plan.capacity);
  const { parts } = schema.parse(plan);
  if (plan.cardId !== card.id || plan.source !== source || plan.basis !== splitBasis(card, source, plan.capacity)) throw new Error('长镜分段的剧本、调度或容量依据已变化，请重新核对');
  if (planningJsonKey(parts.flatMap(p => p.sourceIds)) !== planningJsonKey(card.planning!.sourceIds)) throw new Error('分段原文必须按序恰好覆盖物理镜头，不能重复、漏项、重排或拆开对白');
  const facts = planningSources(source);
  const owned = card.planning!.sourceIds.map(id => facts.find(f => f.id === id));
  if (owned.some(f => !f) || owned.some(f => f && !['action', 'dialogue', 'sound'].includes(f.kind))) throw new Error('分段原文包含未知或尚未支持的技术信息');
  const actions = owned.filter(f => f?.kind === 'action').map(f => f!.text).join('').replace(/\s/g, '');
  const dialogue = owned.filter(f => f?.kind === 'dialogue').map(f => [f!.speaker, f!.text]);
  if (actions !== card.event.steps.join('').replace(/\s/g, '') || planningJsonKey(dialogue) !== planningJsonKey(card.acting.dialog.map(d => [d.speaker, d.line]))) throw new Error('物理镜头动作或对白与所引原文不一致，不能用分段掩盖事实变化');
  if (parts.some(p => p.durationSeconds > plan.capacity) || parts.reduce((sum, p) => sum + p.durationSeconds, 0) !== card.base.estSeconds) throw new Error('分段总时长必须等于物理镜头估时，每段不得超过容量；不能裁时');
  const names = card.world.characters.map(c => c.name).sort();
  for (const part of parts) {
    if (planningJsonKey(part.timing.flatMap(t => t.sourceIds)) !== planningJsonKey(part.sourceIds)
      || Math.abs(part.timing.reduce((sum, t) => sum + t.seconds, 0) - part.durationSeconds) > 0.001) throw new Error('分段时间轴必须按序覆盖本段全部原文，时间合计必须等于本段时长');
    if (!/停顿|等待|沉默|对看|停留/.test(owned.map(f => f?.text).join(''))
      && /(?:保留|留出|增加|插入|安排).{0,18}(?:停顿|等待|沉默|对看|停留)|(?:停顿|等待|沉默|对看|停留).{0,12}\d+(?:\.\d+)?秒|(?:结束前|段尾).{0,8}保留.{0,8}\d+(?:\.\d+)?秒/.test(part.timingReason)) throw new Error('分段时间安排含无原文依据的停顿或段尾停留，请重新安排原动作和整句对白');
    if (part.sourceIds.some(id => !facts.some(f => f.id === id))) throw new Error('分段包含未知原文');
    if (planningJsonKey(part.endCharacters.map(c => c.name).sort()) !== planningJsonKey(names)) throw new Error('分段收尾人物必须与物理镜头相同，不能增漏人');
  }
  // Build all parts, not just the selected part: each original prop transition
  // must belong to exactly one part, with its complete source evidence intact.
  compileExecutionParts(card, plan);
}

export function compileExecutionParts(card: ShotCard, plan: ExecutionSplitPlan): ShotCard[] {
  const facts = planningSources(plan.source);
  const owners = (card.propContinuity?.changes ?? []).map(change => plan.parts.flatMap((part, i) =>
    part.sourceIds.map(id => facts.find(f => f.id === id)!).filter(f => f?.kind === 'action').map(f => f.text).join('').includes(change.sourceQuote) ? [i] : []));
  if (owners.some(matches => matches.length !== 1)) throw new Error('道具变化引文跨越分段边界或无法定位，不能猜中间状态；请保留该动作完整');
  const result: ShotCard[] = [];
  plan.parts.forEach((part, i) => {
    const selected = part.sourceIds.map(id => facts.find(f => f.id === id)!);
    if (selected.some(f => !f)) throw new Error('分段包含未知原文');
    const previous = result.at(-1);
    const characters = i ? card.world.characters.map(c => ({ ...c, ...plan.parts[i - 1].endCharacters.find(end => end.name === c.name) })) : card.world.characters;
    const actions = selected.filter(f => f.kind === 'action').map(f => f.text);
    let elapsed = 0;
    const timeline = part.timing.map(t => { const start = elapsed; elapsed += t.seconds;
      return `${start}–${elapsed}秒：${t.sourceIds.map(id => { const f = facts.find(f => f.id === id)!; return f?.speaker ? `${f.speaker}说：${f.text}` : f?.text; }).join('')}`; }).join('；');
    const slice: ShotCard = { ...card, id: `${card.id}:part:${i + 1}`,
      base: { ...card.base, estSeconds: part.durationSeconds }, world: { ...card.world, characters },
      planning: { ...card.planning!, sourceIds: part.sourceIds, sourceLocations: card.planning!.sourceLocations?.filter(s => part.sourceIds.includes(s.sourceId)),
        screenAction: actions.join(''), durationSeconds: part.durationSeconds, timingReason: part.timingReason },
      event: { main: actions.join('') || '按本段原文发声', steps: actions, trigger: `${i ? '承接上一生成段的真实尾帧，已完成动作不重演' : card.event.trigger}。严格依照本段时间轴交错执行动作与对白，不把状态建立拍成入场或移物：${timeline}`, complete: part.endPose, endPose: part.endPose },
      acting: { ...card.acting, dialog: selected.filter(f => f.kind === 'dialogue').map(f => ({ speaker: f.speaker!, line: f.text, tone: f.tone ?? '' })) },
      causal: { priorNeeded: previous?.causal.endState ?? card.causal.priorNeeded, endState: part.endPose, outcome: part.endPose, nextAffect: '', irreversible: [] },
      audio: { ...card.audio, ambient: selected.filter(f => f.kind === 'sound').map(f => f.text).join('；'), sfx: '', sync: '仅本段原文对白发声，不重演前段台词，不提前说后段台词' },
      prompt: undefined, compositionLayers: undefined, storyboardReview: undefined };
    if (card.propContinuity) {
      const changes = card.propContinuity.changes.filter((_, j) => owners[j][0] === i);
      const before = previous?.propContinuity?.after ?? card.propContinuity.before;
      slice.propContinuity = applyPropContinuity(slice, { before, changes }, card.propContinuity.registry, previous);
      // Keep carried evidence for a first slice which inherits from a preceding physical shot.
      if (!previous) slice.propContinuity = { ...slice.propContinuity, carried: card.propContinuity.carried, priorSceneId: card.propContinuity.priorSceneId, priorEndScene: card.propContinuity.priorEndScene };
      slice.world = { ...slice.world, props: materializePropStates(slice.propContinuity.before, card.propContinuity.registry) };
    }
    result.push(slice);
  });
  assertPropContinuity(result);
  return result;
}

/** Original physical cards remain the review/asset authority; slices are only
 * compiled for generation, opening-frame provenance and take validity. */
export function executionCards(episode: ExecutionEpisode, unitId: string, source?: string): ShotCard[] {
  const unit = episode.executableUnits?.find(u => u.id === unitId);
  const cards = (episode.directing ?? []).filter(c => unit?.shotIds.includes(c.id)).sort((a, b) => a.index - b.index);
  const slice = unit?.executionSlice;
  if (!slice) return cards;
  if (episode.executionTarget?.maxUnitSeconds && Math.min(15, episode.executionTarget.maxUnitSeconds) !== slice.plan.capacity) throw new Error('执行容量已变化，原连续分段计划需重新核对');
  if (cards.length !== 1) throw new Error('连续分段必须只关联一个物理镜头');
  validateExecutionSplit(slice.plan, cards[0], source ?? slice.plan.source);
  if (slice.plan.reviewKey !== splitReviewKey(slice.plan)) throw new Error('长镜分段尚未完成当前版本独立复核');
  const compiled = compileExecutionParts(cards[0], slice.plan)[slice.partIndex];
  if (!compiled || unit.durationSeconds !== compiled.base.estSeconds) throw new Error('生成段索引或时长与分段计划不一致');
  return [compiled];
}
