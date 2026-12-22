import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';

type LoadState = { status: 'loading' | 'ready' } | { status: 'error'; message: string };

/** 深链不依赖项目列表页预热localStorage，失败时不将旧缓存当成已回读。 */
export function useWorkbenchLoad(projectId: string) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    let active = true;
    const load = async () => {
      setState({ status: 'loading' });
      try {
        const project = await api.getProject(projectId);
        if (!active) return;
        useProjectStore.getState().upsertServerProject(project, project.source_text ?? '');
        await useEpisodeStore.getState().loadFromServer(projectId, true);
        if (active) setState({ status: 'ready' });
      } catch (cause) {
        if (active) setState({ status: 'error', message: cause instanceof Error ? cause.message : '读取工作台失败' });
      }
    };
    void load();
    return () => { active = false; };
  }, [projectId, attempt]);
  return { state, retry };
}
