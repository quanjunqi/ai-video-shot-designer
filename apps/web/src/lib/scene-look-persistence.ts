import { api, ApiError } from '@/lib/api/client';
import type { Episode, ExecutionTarget, SceneLookBinding } from '@/types';

export function sameJson(left: unknown, right: unknown): boolean {
  const stringify = (value: unknown) => JSON.stringify(value, (_, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  return stringify(left) === stringify(right);
}

export class SceneLookReadbackError extends Error {}

/** 只写执行视觉契约；生产片段/旧Take不参与本次PATCH，不做乐观假成功。 */
export async function persistSceneLook(episode: Episode, sceneId: string, binding: SceneLookBinding): Promise<ExecutionTarget> {
  if (sceneId !== binding.sceneId) throw new Error('请核对场次');
  const current = await api.getEpisode(episode.projectId, episode.id);
  const remote = current.execution_target as unknown as ExecutionTarget | undefined;
  if (!sameJson(remote, episode.executionTarget)) throw new Error('服务端执行设置已变化，请先重新读取设置后再保存');
  const target: ExecutionTarget = remote ?? { model: '', maxUnitSeconds: 15, deliveryMethod: 'model', transitionMode: 'none', confirmed: false };
  if (binding.version !== (target.sceneLooks?.[sceneId]?.version ?? 0) + 1) throw new Error('质感基准版本已变化，请重新选择');
  const expected = { ...target, sceneLooks: { ...target.sceneLooks, [sceneId]: binding } };
  try {
    await api.updateEpisode(episode.projectId, episode.id, { execution_target: expected as unknown as Record<string, unknown> });
  } catch (cause) {
    if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) throw cause;
    throw new SceneLookReadbackError(`提交结果尚未确认：${cause instanceof Error ? cause.message : '连接失败'}。请重新读取后核对，暂勿重复保存`);
  }
  try {
    const saved = await api.getEpisode(episode.projectId, episode.id);
    const actual = saved.execution_target as unknown as ExecutionTarget | undefined;
    if (!actual || !sameJson(actual, expected)) throw new Error('回读内容与本次保存不一致');
    return actual;
  } catch (cause) {
    throw new SceneLookReadbackError(`已提交设置，但未能确认保存结果：${cause instanceof Error ? cause.message : '回读失败'}。请重新读取后核对，暂勿重复保存`);
  }
}
