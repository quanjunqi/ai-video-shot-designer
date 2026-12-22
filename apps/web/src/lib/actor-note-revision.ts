import { z } from 'zod';
import type { ShotPlan } from '@/types/shot-planning';

const schema = z.object({
  version: z.literal('actor-note-patch-v1'),
  groupIndex: z.number().int().positive(),
  actorName: z.string().trim().min(1),
  note: z.string().trim().min(1).max(1800),
}).strict();

export function actorNoteScope(previous: ShotPlan, feedback: string) {
  const clauses = feedback.split(/[。；\n]/).map(c => c.trim()).filter(c => c.startsWith('仅修订第') && c.includes('人物说明'));
  if (!clauses.length) return undefined;
  const match = clauses.length === 1 && /^仅修订第([1-9]\d*)镜的人物说明【([^【】]+)】$/.exec(clauses[0]);
  if (!match) throw new Error('人物说明范围格式无效，请使用“仅修订第3镜的人物说明【周远】”独立短句');
  const groupIndex = Number(match[1]), actorName = match[2];
  const actors = previous.spatialProposal?.blocking.groups[groupIndex - 1]?.actors;
  if (!actors || actors.filter(actor => actor.name === actorName).length !== 1) throw new Error('人物说明范围不存在或不唯一');
  return { groupIndex, actorName };
}

type Scope = NonNullable<ReturnType<typeof actorNoteScope>>;
export function actorNotePrompt(previous: ShotPlan, scope: Scope, feedback: string, source: string) {
  return `你是人物说明修订员。只修订第${scope.groupIndex}镜${scope.actorName}的note。不得改人物名单、起止站位、原文引用、摄影、布局、动作安排或任何时间；不得新增动作。说明仅陈述该人物的既定状态与本镜原文动作，避免混入别人的动作或镜头策略。不能仅改文字解决时明确报告冲突。
只输出JSON：{"version":"actor-note-patch-v1","groupIndex":${scope.groupIndex},"actorName":${JSON.stringify(scope.actorName)},"note":"完整修订说明"}。不附解释或其他字段。
【人工意见】${feedback}
【原文】${source}
【完整只读方案】${JSON.stringify({ strategy: previous.strategy, shots: previous.shots, spatialProposal: previous.spatialProposal })}`;
}

export function compileActorNote(content: string, previous: ShotPlan, scope: Scope) {
  const patch = schema.parse(JSON.parse(content));
  if (patch.groupIndex !== scope.groupIndex || patch.actorName !== scope.actorName) throw new Error('人物说明patch不符合本轮范围');
  const proposal = previous.spatialProposal;
  if (!proposal || proposal.blocking.groups[scope.groupIndex - 1]?.actors.filter(actor => actor.name === scope.actorName).length !== 1) {
    throw new Error('人物说明范围不存在或不唯一');
  }
  return { ...proposal.blocking, groups: proposal.blocking.groups.map((group, i) => i === scope.groupIndex - 1
    ? { ...group, actors: group.actors.map(actor => actor.name === scope.actorName ? { ...actor, note: patch.note } : actor) } : group) };
}
