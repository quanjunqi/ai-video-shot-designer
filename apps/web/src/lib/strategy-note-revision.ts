import { z } from 'zod';
import type { ShotPlan } from '@/types/shot-planning';

const patchSchema = z.object({ version: z.literal('strategy-occlusion-patch-v1'), groupIndex: z.number().int().positive(), occlusion: z.string().trim().min(1).max(1200) }).strict();
const cutInPatchSchema = z.object({ version: z.literal('strategy-cut-in-patch-v1'), groupIndex: z.number().int().positive(), cutInReason: z.string().trim().min(1).max(1800) }).strict();

export function strategyCutInScope(previous: ShotPlan, feedback: string) {
  const clauses = feedback.split(/[。；\n]/).map(c => c.trim()).filter(c => c.startsWith('仅修订第') && c.includes('切入说明'));
  if (!clauses.length) return undefined;
  const match = clauses.length === 1 && /^仅修订第([1-9]\d*)镜的切入说明$/.exec(clauses[0]);
  if (!match || !previous.strategy.coveragePlan?.[Number(match[1]) - 1]) throw new Error('切入说明须明确唯一有效镜号');
  return Number(match[1]);
}

export function strategyCutInPrompt(previous: ShotPlan, groupIndex: number, feedback: string, source: string) {
  return `你是策略切入说明修订员。只修改第${groupIndex}组cutInReason，其他字段全部冻结。只修正文中与现有逐拍时间矛盾的估时表述，保留切镜理由、摄影与事实，不新增动作或停顿；不能仅改说明解决时报告冲突。
只输出JSON：{"version":"strategy-cut-in-patch-v1","groupIndex":${groupIndex},"cutInReason":"完整修订后的切入说明"}。
【人工意见】${feedback}
【原文】${source}
【完整只读方案】${JSON.stringify({ strategy: previous.strategy, shots: previous.shots, spatialProposal: previous.spatialProposal })}`;
}

export function compileStrategyCutIn(content: string, previous: ShotPlan, groupIndex: number) {
  const patch = cutInPatchSchema.parse(JSON.parse(content));
  if (patch.groupIndex !== groupIndex || !previous.strategy.coveragePlan?.[groupIndex - 1]) throw new Error('切入说明patch镜号不符合本轮范围');
  return { ...previous.strategy, coveragePlan: previous.strategy.coveragePlan.map((group, i) => i === groupIndex - 1 ? { ...group, cutInReason: patch.cutInReason } : group) };
}

/** Only an explicit standalone request freezes all other creative fields. */
export function strategyNoteScope(previous: ShotPlan, feedback: string) {
  const clauses = feedback.split(/[。；\n]/).map(c => c.trim()).filter(c => c.startsWith('仅修订第') && !/^仅修订第.*场/.test(c) && !c.includes('人物说明') && !c.includes('切入说明'));
  if (!clauses.length) return undefined;
  const match = clauses.length === 1 && /^仅修订第([1-9]\d*)镜的策略遮挡说明$/.exec(clauses[0]);
  if (!match) throw new Error('策略说明范围格式无效，请使用“仅修订第2镜的策略遮挡说明”独立短句');
  const groupIndex = Number(match[1]);
  if (!previous.strategy.coveragePlan?.[groupIndex - 1] || groupIndex > previous.shots.length) throw new Error('策略说明镜号越界');
  return groupIndex;
}

export function strategyNotePrompt(previous: ShotPlan, groupIndex: number, feedback: string, source: string) {
  return `你是策略遮挡说明修订员。仅修改第${groupIndex}组occlusion文字。其他策略、布局、人物、摄影与动作时间均由当前方案保持，不重新生成。修正说明不能新增动作、改几何或声称动态遮挡/FOV已验证。若原拍法无法成立，明确报告冲突，不伪造通过。
只输出JSON：{"version":"strategy-occlusion-patch-v1","groupIndex":${groupIndex},"occlusion":"完整修订后的本组说明"}。不附解释或其他字段。
【人工意见】${feedback}
【原文】${source}
【完整只读方案】${JSON.stringify({ strategy: previous.strategy, shots: previous.shots, spatialProposal: previous.spatialProposal })}`;
}

export function compileStrategyNote(content: string, previous: ShotPlan, groupIndex: number) {
  const patch = patchSchema.parse(JSON.parse(content));
  if (patch.groupIndex !== groupIndex) throw new Error('策略说明patch镜号不符合本轮范围');
  return { ...previous.strategy, coveragePlan: previous.strategy.coveragePlan!.map((group, i) => i === groupIndex - 1 ? { ...group, occlusion: patch.occlusion } : group) };
}
