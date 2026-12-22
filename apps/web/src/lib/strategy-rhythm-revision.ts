import { z } from 'zod';
import type { ShotPlan } from '@/types/shot-planning';

const patchSchema = z.object({
  version: z.literal('strategy-rhythm-patch-v1'),
  sceneId: z.string().min(1),
  performanceRhythm: z.string().trim().min(1).max(2400),
}).strict();

/** A standalone scope freezes numeric schedules and all other creative fields. */
export function strategyRhythmScope(previous: ShotPlan, feedback: string) {
  const clauses = feedback.split(/[。；\n]/).map(c => c.trim()).filter(c => /^仅修订第.*场/.test(c));
  if (!clauses.length) return undefined;
  const match = clauses.length === 1 && /^仅修订第([1-9]\d*)场的节奏说明$/.exec(clauses[0]);
  if (!match) throw new Error('节奏说明范围格式无效，请使用“仅修订第1场的节奏说明”独立短句');
  const scene = previous.strategy?.scenes[Number(match[1]) - 1];
  if (!scene) throw new Error('节奏说明场号越界');
  return scene.sceneId;
}

export function strategyRhythmPrompt(previous: ShotPlan, sceneId: string, feedback: string, source: string) {
  return `你是策略节奏说明修订员。仅修改场次${sceneId}的performanceRhythm文字。其他策略、布局、摄影、人物、原文归属及逐拍时间保持不变，不重新生成。依据已存在的时间安排统一文字口径；不得新增停顿、动作或更改数字时间。若不能仅改说明解决，明确报告冲突，不伪造通过。
只输出JSON：{"version":"strategy-rhythm-patch-v1","sceneId":${JSON.stringify(sceneId)},"performanceRhythm":"完整修订后的本场节奏说明"}。不附解释或其他字段。
【人工意见】${feedback}
【原文】${source}
【完整只读方案】${JSON.stringify({ strategy: previous.strategy, shots: previous.shots, spatialProposal: previous.spatialProposal })}`;
}

export function compileStrategyRhythm(content: string, previous: ShotPlan, sceneId: string) {
  const patch = patchSchema.parse(JSON.parse(content));
  const strategy = previous.strategy;
  if (!strategy || patch.sceneId !== sceneId || strategy.scenes.filter(s => s.sceneId === sceneId).length !== 1) {
    throw new Error('节奏说明patch场次不符合本轮唯一范围');
  }
  return { ...strategy, scenes: strategy.scenes.map(scene => scene.sceneId === sceneId
    ? { ...scene, performanceRhythm: patch.performanceRhythm } : scene) };
}
