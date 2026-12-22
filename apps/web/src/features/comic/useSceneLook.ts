import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Asset, Episode, SceneLookBinding } from '@/types';
import { api, type ServerAsset } from '@/lib/api/client';
import { sceneLookCandidates, type SceneLookCandidate } from '@/lib/scene-look';
import { sameJson, SceneLookReadbackError } from '@/lib/scene-look-persistence';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useAssetStore } from '@/stores/useAssetStore';

type LoadState = { status: 'idle' | 'loading' } | { status: 'ready'; media: ServerAsset[] } | { status: 'error'; message: string };
type SaveState = { status: 'idle' | 'saving' } | { status: 'error' | 'unknown'; message: string };

export function useSceneLook(episode: Episode, assets: Asset[], sceneId: string) {
  const [load, setLoad] = useState<LoadState>({ status: 'idle' });
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' });
  const [upload, setUpload] = useState<{ file: File; url: string }>();
  const [selection, setSelection] = useState('');
  const [picker, setPicker] = useState(false);
  const [removing, setRemoving] = useState(false);
  const frozen = useRef<{ file: File; candidate: SceneLookCandidate } | undefined>(undefined);
  const loadSequence = useRef(0);
  const saving = useRef(false);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const candidates = load.status === 'ready' ? sceneLookCandidates(episode, assets, load.media, sceneId, origin) : [];
  const binding = episode.executionTarget?.sceneLooks?.[sceneId];

  useEffect(() => () => { if (upload) URL.revokeObjectURL(upload.url); }, [upload]);
  useEffect(() => () => { loadSequence.current += 1; }, []);
  const resetCandidates = () => { loadSequence.current += 1; setLoad({ status: 'idle' }); setSelection(''); setUpload(undefined); setSaveState({ status: 'idle' }); };

  const loadCandidates = async () => {
    const sequence = ++loadSequence.current;
    setLoad({ status: 'loading' });
    try {
      const { items } = await api.listAssets(episode.projectId);
      if (sequence !== loadSequence.current) return;
      setLoad({ status: 'ready', media: items });
      const fresh = useEpisodeStore.getState().getEpisode(episode.id) ?? episode;
      const list = sceneLookCandidates(fresh, assets, items, sceneId, origin);
      setSelection(list[0]?.id ?? '');
    } catch (cause) {
      if (sequence === loadSequence.current) setLoad({ status: 'error', message: cause instanceof Error ? cause.message : '读取候选失败' });
    }
  };

  const chooseFile = (file?: File) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setSaveState({ status: 'error', message: '请选择 PNG、JPEG 或 WebP 图片' }); return; }
    setUpload({ file, url: URL.createObjectURL(file) });
    setSelection('upload');
    setSaveState({ status: 'idle' });
  };

  const freezeUpload = async (): Promise<SceneLookCandidate> => {
    if (!upload) throw new Error('请选择质感图');
    if (frozen.current?.file === upload.file) return frozen.current.candidate;
    const bytes = await upload.file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const session = await api.createAssetUpload({ project_id: episode.projectId, episode_id: episode.id, kind: 'other', scope: 'project',
      name: `场次质感·${upload.file.name}`, prompt: '用户选择并确认为本场质感参考；只用于曝光、对比、饱和度与纹理，不替代镜头调度', sha256 });
    await api.uploadAssetContent(session.id, upload.file);
    const media = await api.commitAssetUpload(session.id);
    if (media.sha256 !== sha256 || !media.content_type.startsWith('image/')) throw new Error('上传图片摘要或类型核验失败，原基准未替换');
    const candidate: SceneLookCandidate = { id: media.id, label: upload.file.name, mediaAssetId: media.id, url: `/api/v1/assets/${media.id}/content`, sha256,
      source: { type: 'upload', id: media.id, label: upload.file.name } };
    frozen.current = { file: upload.file, candidate };
    return candidate;
  };

  const save = async (remove = false) => {
    if (saving.current || saveState.status === 'unknown') return;
    saving.current = true;
    setSaveState({ status: 'saving' });
    try {
      const before = useEpisodeStore.getState().getEpisode(episode.id);
      if (!before) throw new Error('剧集尚未加载');
      const old = before.executionTarget?.sceneLooks?.[sceneId];
      let next: SceneLookBinding;
      if (remove) {
        if (!old?.enabled) throw new Error('本场没有启用的质感基准');
        next = { ...old, enabled: false, version: old.version + 1, confirmedAt: Date.now() };
      } else {
        const candidate = selection === 'upload' ? await freezeUpload() : candidates.find(item => item.id === selection);
        if (!candidate) throw new Error('请选择一张可用质感图');
        if (old?.enabled && old.mediaAssetId === candidate.mediaAssetId && old.sha256 === candidate.sha256) {
          setSaveState({ status: 'idle' }); setPicker(false); toast.info('基准未改变，保留当前版本'); return;
        }
        const latest = useEpisodeStore.getState().getEpisode(episode.id);
        if (!latest || !sameJson(latest.executionTarget, before.executionTarget)) throw new Error('保存期间执行设置已变化，请重新选择');
        if (candidate.source.type === 'keyframe') {
          const latestAssets = useAssetStore.getState().assets.filter(asset => asset.episodeId === episode.id);
          if (load.status !== 'ready' || !sceneLookCandidates(latest, latestAssets, load.media, sceneId, origin).some(item => sameJson(item, candidate))) throw new Error('所选静帧或参考来源已变化，请重新读取候选');
        }
        next = { sceneId, enabled: true, version: (old?.version ?? 0) + 1, name: candidate.label, mediaAssetId: candidate.mediaAssetId,
          url: candidate.url, sha256: candidate.sha256, source: candidate.source, confirmedAt: Date.now() };
      }
      await useEpisodeStore.getState().saveSceneLook(episode.id, sceneId, next);
      setSaveState({ status: 'idle' }); setPicker(false); setRemoving(false);
      toast.success(remove ? '已移除本场质感基准；没有提交生成任务' : '已保存并回读本场质感基准；相关静帧需重新生成');
    } catch (cause) {
      setSaveState({ status: cause instanceof SceneLookReadbackError ? 'unknown' : 'error', message: cause instanceof Error ? cause.message : '保存失败' });
    } finally { saving.current = false; }
  };

  const refresh = async () => {
    if (saving.current) return;
    saving.current = true;
    setSaveState({ status: 'saving' });
    try {
      await useEpisodeStore.getState().refreshSceneLookSettings(episode.id);
      setSaveState({ status: 'idle' }); setPicker(false); setRemoving(false);
      toast.info('已重新读取服务器设置，请核对当前基准');
    } catch (cause) { setSaveState({ status: 'unknown', message: cause instanceof Error ? cause.message : '重新读取失败' }); }
    finally { saving.current = false; }
  };

  return { binding, candidates, load, saveState, upload, selection, setSelection, picker, setPicker, removing, setRemoving, chooseFile,
    resetCandidates, loadCandidates, save, refresh, busy: saveState.status === 'saving' || saveState.status === 'unknown' };
}
