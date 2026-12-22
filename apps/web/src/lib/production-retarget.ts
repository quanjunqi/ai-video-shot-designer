import type { Episode } from '@/types';
import { unresolvedProductionRequest } from './production-task-runner';

/** A model change never repacks physical shots or erases their takes. */
export function retargetProduction(episode: Episode, model: string, modelCode: string, capacity: number) {
  if (!modelCode || !episode.executionTarget || capacity !== episode.executionTarget.maxUnitSeconds) throw new Error('已有片段只能更换相同容量的执行模型');
  if (episode.production?.some(s => unresolvedProductionRequest(s) || s.promptPreparations?.some(r => r.status !== 'returned'))) throw new Error('原调用未结束，不能更换执行模型');
  return { ...episode.executionTarget, model, modelCode, confirmed: true };
}
