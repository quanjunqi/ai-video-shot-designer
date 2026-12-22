// Legacy hook name; all paid submissions now use a persisted intent and execution tasks.
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, type ServerTask } from '@/lib/api/client';
import { useAssetStore } from '@/stores/useAssetStore';
import { collectRecoveredResults } from './task-results';
import { reconcileAssetGeneration, submitAssetGeneration, type AssetGenerateOptions } from '@/lib/asset-generation-runner';
import { assetGenerationOf, assetGenerationPending } from '@/lib/asset-generation';

export function useFakeGeneration() {
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const result = await api.listTasks(undefined, 'image');
      setTasks(result.items); setError('');
      for (const asset of useAssetStore.getState().assets.filter(assetGenerationPending)) await reconcileAssetGeneration(asset, result.items);
      // Older tasks without an intent remain recoverable; never match assets by name across projects.
      for (const recovered of collectRecoveredResults(result.items)) {
        const asset = useAssetStore.getState().assets.find(a => a.id === recovered.assetId && a.projectId === recovered.projectId && a.episodeId === recovered.episodeId);
        if (!asset || assetGenerationOf(asset) || asset.versions.some(v => v.imageUrl === recovered.url)) continue;
        useAssetStore.getState().addAssetVersion(asset.id, { prompt: asset.prompt, negativePrompt: asset.negativePrompt, imageUrl: recovered.url, userStatement: '恢复既有任务候选，待审核' });
        await useAssetStore.getState().saveAssetToServer(asset.id);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : '任务读取失败'); }
    finally { refreshing.current = false; }
  }, []);
  useEffect(() => { const initial = window.setTimeout(() => void refresh(), 0); const timer = window.setInterval(() => void refresh(), 3000); return () => { window.clearTimeout(initial); window.clearInterval(timer); }; }, [refresh]);
  const getTaskByAsset = useCallback((id: string) => tasks.find(t => t.asset_id === id && ['queued', 'running'].includes(t.status)), [tasks]);
  const generate = useCallback(async (id: string, opts?: AssetGenerateOptions): Promise<boolean> => {
    setLoading(true);
    try { await submitAssetGeneration(id, opts ?? {}, tasks); void refresh(); return true; }
    catch (cause) { toast.error(cause instanceof Error ? cause.message : '提交失败'); return false; }
    finally { setLoading(false); }
  }, [tasks, refresh]);
  return { generate, tasks, getTaskByAsset, loading, error, refresh };
}
