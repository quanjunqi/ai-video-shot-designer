import type { Episode, Shot, UnitItem } from '@/types';
import type { ExecutionSplitPlan } from '@/types/execution-split';
import { compileExecutionParts, splitReviewKey, validateExecutionSplit } from './execution-split';
import { buildContractPrompt, resolvePromptContract } from './prompt-contract';
import { buildShots } from '@/mocks/shots';

/** Explicit withdrawal is only safe before any segment video or unresolved
 * submission. Retain the rejected plan on the restored original unit. */
export function withdrawExecutionSplit(episode: Episode, unitId: string): Pick<Episode, 'executableUnits' | 'production'> {
  const plan = episode.executableUnits?.find(u => u.id === unitId)?.executionSlice?.plan;
  if (!plan?.previousUnit || !plan.previousProduction) throw new Error('缺少原单元历史，不能撤回分段');
  const members = episode.executableUnits!.filter(u => u.executionSlice?.plan.id === plan.id);
  if (members.length !== plan.parts.length || members.some((u, i) => u.executionSlice?.partIndex !== i)) throw new Error('分段映射不完整，不能撤回');
  const ids = new Set(members.map(u => u.id));
  const shots = episode.production?.filter(s => ids.has(s.id)) ?? [];
  if (shots.length !== members.length || shots.some(s => s.takeVideoUrl || s.takeImageUrl || s.productionRequests?.some(r => r.kind === 'video' || ['submitting', 'running', 'unknown'].includes(r.status)))) throw new Error('已有视频或未结束任务，不能撤回分段，请先查询原任务');
  const requests = plan.previousUnit.splitTextRequests;
  const lastPlanning = requests?.findLast(r => r.stage === 'planning' && r.status === 'returned');
  const original = { ...plan.previousUnit,
    splitTextRequests: requests?.map(r => r === lastPlanning ? { ...r, error: '该分段已被显式撤回；请重新核对段落边界、执行节奏和时间安排，保留正确原文事实，不增加停顿或表演。' } : r),
    executionSplitHistory: [...(plan.previousUnit.executionSplitHistory ?? []), plan] };
  const executableUnits = episode.executableUnits!.flatMap(u => ids.has(u.id) ? u.id === members[0].id ? [original] : [] : [u]);
  const production = episode.production!.flatMap(s => ids.has(s.id) ? s.id === members[0].id ? [plan.previousProduction!] : [] : [s]).map((s, i) => ({ ...s, index: i + 1 }));
  return { executableUnits, production };
}

/** Preserve the physical cards and other production results. Original image
 * tasks and settings are archived with the plan, never deleted or resubmitted. */
export function applyExecutionSplit(episode: Episode, unitId: string, plan: ExecutionSplitPlan): Pick<Episode, 'executableUnits' | 'production'> {
  const unit = episode.executableUnits?.find(u => u.id === unitId);
  const original = episode.production?.find(s => s.id === unitId);
  const card = episode.directing?.find(c => c.id === plan.cardId);
  if (!unit || !card || unit.shotIds.length !== 1 || unit.shotIds[0] !== card.id || unit.executionSlice) throw new Error('只能为单个尚未分段的物理长镜建立执行分段');
  if (original?.takeVideoUrl || original?.takeImageUrl || original?.productionRequests?.some(r => r.kind === 'video' || ['submitting', 'running', 'unknown'].includes(r.status))) throw new Error('已有视频或未结束任务，不能替换生产计划；请先查询并保留原任务');
  validateExecutionSplit(plan, card, plan.source);
  if (plan.reviewKey !== splitReviewKey(plan)) throw new Error('分段尚未独立复核');
  if (unit.durationSeconds !== card.base.estSeconds) throw new Error('原单元时长与物理镜头不符，不能覆盖旧裁时数据');
  const savedPlan = { ...plan, previousProduction: original, previousUnit: unit };
  const cards = compileExecutionParts(card, plan);
  let offset = 0;
  const units: UnitItem[] = cards.map((slice, i) => {
    const start = offset; offset += slice.base.estSeconds;
    return { ...unit, id: `${unit.id}-split-${plan.id}-${i + 1}`, splitTextRequests: undefined,
      executionSlice: { plan: savedPlan, partIndex: i }, label: `${unit.label} · 连续段${i + 1}/${cards.length}`,
      durationSeconds: slice.base.estSeconds, coverage: `S${card.index} 连续生成 ${i + 1}/${cards.length} · ${start}–${offset}秒（同一物理镜头）`,
      continuity: { in: i ? cards[i - 1].event.endPose : unit.continuity.in, out: slice.event.endPose }, exitState: slice.event.endPose,
      prompt: { text: buildContractPrompt(resolvePromptContract(episode.executionTarget?.modelCode ?? episode.executionTarget?.model), [slice], { durationSeconds: slice.base.estSeconds }), status: 'AWAITING_USER' } };
  });
  const executableUnits = episode.executableUnits!.flatMap(u => u.id === unitId ? units : [u]);
  const fresh = buildShots({ ...episode, executableUnits });
  const production: Shot[] = fresh.map(s => {
    const old = episode.production?.find(item => item.id === s.id);
    return old ? { ...old, index: s.index } : s;
  });
  return { executableUnits, production };
}
