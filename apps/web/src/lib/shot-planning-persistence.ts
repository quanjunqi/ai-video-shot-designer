import { api, ApiError } from '@/lib/api/client';
import { sameJson } from './scene-look-persistence';
import { StoryboardReadbackError } from './storyboard-persistence';
import type { Episode } from '@/types';

/** 候选与采纳都先比对服务端，再原子写同一剧集字段并回读；API尚无CAS。 */
export async function persistShotPlanning(episode: Episode, patch: Pick<Episode, 'interpretation'> & Partial<Pick<Episode, 'directing' | 'executableUnits' | 'counts'>>) {
  const before = await api.getEpisode(episode.projectId, episode.id);
  if (!sameJson(before.interpretation, episode.interpretation) || !sameJson(before.directing, episode.directing)
    || (before.script_draft ?? undefined) !== (episode.scriptDraft ?? undefined)) throw new Error('服务端剧本、解读或镜头已变化，请重新读取后核对');
  try {
    const { executableUnits, ...fields } = patch;
    await api.updateEpisode(episode.projectId, episode.id, { ...fields, ...(executableUnits ? { executable_units: executableUnits } : {}) } as unknown as Parameters<typeof api.updateEpisode>[2]);
  } catch (cause) {
    if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) throw cause;
    throw new StoryboardReadbackError('方案提交结果未知，请先重新读取，勿重复提交或重新调用模型');
  }
  try {
    const saved = await api.getEpisode(episode.projectId, episode.id);
    for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
      if (!sameJson(saved[key === 'executableUnits' ? 'executable_units' : key], patch[key])) throw new Error('回读不一致');
    }
  } catch {
    throw new StoryboardReadbackError('方案已提交但回读未确认，请先重新读取，勿重复调用模型');
  }
}
