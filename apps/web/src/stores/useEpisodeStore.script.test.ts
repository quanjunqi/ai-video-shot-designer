import { expect, it, vi } from 'vitest';
import { api, type ServerEpisode } from '@/lib/api/client';
import { useEpisodeStore } from './useEpisodeStore';
import { useProjectStore } from './useProjectStore';
import { videoEpisode } from '@/lib/__fixtures__/video';
import type { Project } from '@/types';

vi.mock('@/lib/api/client', () => ({ api: { listEpisodes: vi.fn(), editEpisodeScript: vi.fn() }, ApiError: class ApiError extends Error {} }));

it('未确认的本地范围不得被拿去覆盖服务端另一段正文', async () => {
  const episode = { ...videoEpisode(), sourceSpan: { start: 0, end: 4 }, sourceVersion: 1 };
  useEpisodeStore.setState({ episodes: [episode] });
  useProjectStore.setState({ projects: [{ id: episode.projectId, currentSourceVersion: 1, sourceVersions: [{ version: 1, text: '本集正文下一集', hash: 'h', uploadedAt: 0 }] } as Project] });
  vi.mocked(api.listEpisodes).mockResolvedValue({ items: [{ id: episode.id, source_span_start: 0, source_span_end: 6, source_version: 1 } as ServerEpisode] });
  await expect(useEpisodeStore.getState().reviseEpisodeScript(episode.id, '修改正文')).rejects.toThrow('分集范围与服务端不一致');
  expect(api.editEpisodeScript).not.toHaveBeenCalled();
  expect(useProjectStore.getState().getProject(episode.projectId)?.sourceVersions[0].text).toBe('本集正文下一集');
});
