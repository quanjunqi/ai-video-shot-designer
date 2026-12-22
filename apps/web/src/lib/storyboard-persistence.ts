import { api, ApiError } from '@/lib/api/client';
import { sameJson } from './scene-look-persistence';
import type { Episode, ShotCard } from '@/types';

export class StoryboardReadbackError extends Error {}

/** 预检冲突并只PATCH镜头字段。当前API无CAS，不声称提供跨客户端原子更新。 */
export async function persistStoryboard(episode: Episode, next: ShotCard[]): Promise<ShotCard[]> {
  const before = await api.getEpisode(episode.projectId, episode.id);
  if (!sameJson(before.directing, episode.directing)) throw new Error('服务端镜头已变化，请重新读取镜头后核对');
  try {
    await api.updateEpisode(episode.projectId, episode.id, { directing: next as unknown as Record<string, unknown> });
  } catch (cause) {
    if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) throw cause;
    throw new StoryboardReadbackError('提交结果尚未确认，请重新读取镜头，暂勿重复保存');
  }
  try {
    const saved = await api.getEpisode(episode.projectId, episode.id);
    if (!sameJson(saved.directing, next)) throw new Error('回读不一致');
    return saved.directing as unknown as ShotCard[];
  } catch {
    throw new StoryboardReadbackError('已提交，但回读结果未确认，请重新读取镜头');
  }
}
