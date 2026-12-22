import { projectLookPrompt } from '@/lib/project-look';
import { useRef, useState } from 'react';
import { prepareStoryboardGeneration, runStoryboardGeneration } from '@/lib/storyboard-generation-runner';
import { useStageModel } from './useGatewayModels';
import { api } from '@/lib/api/client';
import { useProjectStore } from '@/stores/useProjectStore';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { useStyleStore } from '@/stores/useStyleStore';
import { formalStoryboardCurrent } from '@/lib/creation-workflow';
import { StoryboardReadbackError } from '@/lib/storyboard-persistence';
import { latestStoryboard, shotReviewToken } from '@/lib/storyboard-review';
import { assertFrameReferencePlan, assertFrameReferenceMedia, frameReferenceScene } from '@/lib/storyboard-frame-references';
import { sameJson } from '@/lib/scene-look-persistence';
import type { Episode, ShotCard } from '@/types';
import type { StoryboardFrame, StoryboardReview } from '@/types/storyboard-review';
import { runStoryboardEdit, type StoryboardEditInput } from '@/lib/storyboard-edit-runner';
import { selectStoryboardCandidate, storyboardEditPending } from '@/lib/storyboard-edit';
import { activeStoryboardTasks, storyboardGenerationContext } from '@/lib/storyboard-generation-runner';
import { storyboardRevisionCurrent } from '@/lib/storyboard-generation';

type SaveState = { status: 'idle' | 'saving' } | { status: 'error' | 'unknown'; message: string };

export function useStoryboardCurrency(episode: Episode, source: string) {
  const assets = useAssetStore(s => s.assets);
  const project = useProjectStore(s => s.projects.find(item => item.id === episode.projectId));
  const styleEntry = useStyleStore(s => s.styles.find(item => item.id === project?.styleId));
  const style = projectLookPrompt(project, styleEntry);
  return (card: ShotCard) => formalStoryboardCurrent(episode, card, assets.filter(item => item.episodeId === episode.id), { source, style, aspectRatio: project?.aspectRatio ?? '' }, window.location.origin);
}

export function useStoryboardReview(episode: Episode, card: ShotCard, source: string) {
  const imageModel = useStageModel('directing', 'image', episode.id);
  const assets = useAssetStore(s => s.assets);
  const project = useProjectStore(s => s.projects.find(item => item.id === episode.projectId));
  const styleEntry = useStyleStore(s => s.styles.find(item => item.id === project?.styleId));
  const [state, setState] = useState<SaveState>({ status: 'idle' });
  const [reason, setReason] = useState('');
  const [start, setStart] = useState<File>();
  const [end, setEnd] = useState<File>();
  const [generating, setGenerating] = useState(false);
  const lock = useRef(false);
  const cache = useRef(new Map<File, StoryboardFrame>());
  const token = shotReviewToken(card, source);
  const preview = (() => {
    try {
      if (!project) throw new Error('项目尚未加载，无法预览实际输入');
      return { status: 'ready' as const, value: prepareStoryboardGeneration({ episode, card, project, source, assets: assets.filter(item => item.episodeId === episode.id), style: projectLookPrompt(project, styleEntry), token }, window.location.origin) };
    } catch (cause) {
      return { status: 'error' as const, message: cause instanceof Error ? cause.message : '参考预览编译失败' };
    }
  })();

  const upload = async (file: File, purpose = '分镜审核'): Promise<StoryboardFrame> => {
    const existing = cache.current.get(file);
    if (existing) return existing;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) throw new Error('请选择不超过20MB的PNG、JPEG或WebP图片');
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    const session = await api.createAssetUpload({ project_id: episode.projectId, episode_id: episode.id, kind: 'other', scope: 'project', name: `${purpose}·${file.name}`, prompt: `镜头${card.index}·${purpose}，用户上传；不自动替换生产静帧，不代表画面已审核`, sha256 });
    await api.uploadAssetContent(session.id, file);
    const asset = await api.commitAssetUpload(session.id);
    if (asset.sha256 !== sha256 || !asset.content_type.startsWith('image/')) throw new Error('图片摘要或类型核验失败');
    const frame = { assetId: asset.id, url: `/api/v1/assets/${asset.id}/content`, sha256, name: file.name };
    cache.current.set(file, frame);
    return frame;
  };

  const run = async (action: () => Promise<void>) => {
    if (lock.current || state.status === 'unknown') return false;
    lock.current = true;
    setState({ status: 'saving' });
    try { await action(); setState({ status: 'idle' }); return true; }
    catch (cause) { setState({ status: cause instanceof StoryboardReadbackError ? 'unknown' : 'error', message: cause instanceof Error ? cause.message : '保存失败' }); return false; }
    finally { lock.current = false; }
  };

  const currentSource = () => {
    const ep = useEpisodeStore.getState().getEpisode(episode.id);
    const project = useProjectStore.getState().getProject(episode.projectId);
    const full = project?.sourceVersions.find(item => item.version === project.currentSourceVersion)?.text ?? '';
    return ep?.scriptDraft ?? full.slice(ep?.sourceSpan.start ?? 0, ep?.sourceSpan.end ?? 0);
  };

  const save = (review: StoryboardReview) => run(async () => {
    const latest = useEpisodeStore.getState().getEpisode(episode.id)?.directing?.find(item => item.id === card.id);
    if (!latest || shotReviewToken(latest, currentSource()) !== token) throw new Error('镜头已变化，请核对后再保存');
    await useEpisodeStore.getState().saveStoryboardReview(episode.id, card.id, review);
  });

  // 编辑与统一审核均使用专用 PATCH + 回读；整个导演数组变化时拒绝覆盖。
  const saveShot = (changed: ShotCard, validate?: () => void) => run(async () => {
    if (currentSource() !== source) throw new Error('原文已变化，请重新打开并核对');
    validate?.();
    await useEpisodeStore.getState().saveDirectingShot(episode.id, changed, episode.directing ?? []);
  });

  const saveFrameReferences = (pose: 'start' | 'end', files?: { layout?: File; material?: File }, options?: { confirmed: boolean; instruction: string }) => run(async () => {
    if (storyboardEditPending(card.storyboardReview)) throw new Error('局部修订任务未解决，请先查询原任务');
    if (currentSource() !== source) throw new Error('原文已变化，请重新读取参考');
    if (card.storyboardReview?.generation && [card.storyboardReview.generation.start, card.storyboardReview.generation.end].some(frame => ['submitting', 'running', 'unknown'].includes(frame.status))) throw new Error('原任务进行中或未知，只能查询原任务，暂不修改参考');
    const before = card.storyboardReview?.frameReferences;
    const previous = before?.[pose];
    if (options && !options.confirmed) throw new Error('请先确认构图参考与当前镜头一致');
    if (options && options.instruction.length > 1600) throw new Error('补充说明最多1600字');
    const set = files ? {
      shotToken: token, sceneName: frameReferenceScene(card, pose),
      layout: files.layout ? await upload(files.layout, `${pose === 'start' ? '起始' : '结束'}构图参考`) : previous?.layout,
      material: files.material ? await upload(files.material, `${pose === 'start' ? '起始' : '结束'}材质采样`) : previous?.material,
      ...(options ? { mode: 'composition' as const, confirmed: options.confirmed, instruction: options.instruction.trim() } : previous?.mode ? { mode: previous.mode, confirmed: previous.confirmed, instruction: previous.instruction } : {}),
    } : undefined;
    if (set && (!set.layout || (!set.mode && !set.material))) throw new Error('请选择构图参考；旧版设置还须成对选择材质采样');
    const plan = { ...before, [pose]: set?.layout ? { ...set, layout: set.layout } : undefined };
    const normalized = plan.start || plan.end ? plan : undefined;
    // 允许逐时点重新核对或清除失效设置；另一时点仍失效时，生成入口继续拒绝。
    const changedPlan = { [pose]: plan[pose] };
    assertFrameReferencePlan(card, source, changedPlan);
    if (plan[pose]) assertFrameReferenceMedia(changedPlan, (await api.listAssets(episode.projectId)).items);
    const latestEpisode = useEpisodeStore.getState().getEpisode(episode.id);
    const latest = latestEpisode?.directing?.find(item => item.id === card.id);
    if (!latest || currentSource() !== source || shotReviewToken(latest, currentSource()) !== token || !sameJson(latest.storyboardReview?.frameReferences, before)) throw new Error('上传期间镜头或参考已变化，请重新读取后核对');
    if (latest.storyboardReview?.generation && [latest.storyboardReview.generation.start, latest.storyboardReview.generation.end].some(frame => ['submitting', 'running', 'unknown'].includes(frame.status))) throw new Error('原任务进行中或未知，只能查询原任务，暂不修改参考');
    await useEpisodeStore.getState().saveDirectingShot(episode.id, { ...latest, storyboardReview: { ...latest.storyboardReview, revisions: latest.storyboardReview?.revisions ?? [], frameReferences: normalized } }, latestEpisode!.directing!);
  });

  const saveFrames = () => run(async () => {
    if (!start || !reason.trim()) throw new Error('请选择起始图并填写版本原因');
    const opening = await upload(start);
    const ending = end ? await upload(end) : undefined;
    const latest = useEpisodeStore.getState().getEpisode(episode.id)?.directing?.find(item => item.id === card.id);
    if (!latest || shotReviewToken(latest, currentSource()) !== token) throw new Error('上传期间镜头已变化，请重新核对');
    const previous = latest.storyboardReview ?? { revisions: [] };
    if (storyboardEditPending(previous)) throw new Error('局部修订任务未解决，请先查询原任务');
    const last = latestStoryboard(latest);
    if (last?.start.sha256 === opening.sha256 && last?.end?.sha256 === ending?.sha256 && last.shotToken === token) return;
    const id = crypto.randomUUID();
    await useEpisodeStore.getState().saveStoryboardReview(episode.id, card.id, { ...previous, selectedRevisionId: id, composition: undefined, outgoingCut: undefined, revisions: [...previous.revisions, { id, createdAt: Date.now(), reason: reason.trim(), shotToken: token, start: opening, end: ending }] });
    setStart(undefined); setEnd(undefined); setReason('');
  });

  const refresh = async () => {
    if (lock.current) return;
    lock.current = true; setState({ status: 'saving' });
    try { await useEpisodeStore.getState().refreshStoryboard(episode.id); setState({ status: 'idle' }); }
    catch (cause) { setState({ status: 'unknown', message: cause instanceof Error ? cause.message : '重新读取失败' }); }
    finally { lock.current = false; }
  };
  const generate = (mode: 'new' | 'end' | 'replace-end' | 'continue' | 'query') => run(async () => {
    setGenerating(true);
    try { await runStoryboardGeneration(episode.id, card.id, mode, imageModel.code, window.location.origin, reason.trim() || '按本镜调度生成动作起止图'); }
    finally { setGenerating(false); }
  });
  const reviseFrame = (input?: Omit<StoryboardEditInput, 'annotated'> & { annotatedFile: File }) => run(async () => {
    if (currentSource() !== source) throw new Error('原文已变化，请重新核对');
    const annotated = input && await upload(input.annotatedFile, '局部修订区域定位');
    await runStoryboardEdit(episode.id, card.id, input ? 'new' : 'query', imageModel.code, window.location.origin,
      input && annotated ? { ...input, annotated } : undefined);
  });
  const selectRevision = (id: string) => run(async () => {
    if (!await useAssetStore.getState().loadAssetsFromServer(episode.projectId, episode.id)) throw new Error('参考资产读取失败');
    const c = storyboardGenerationContext(episode.id, card.id);
    const review = selectStoryboardCandidate(c.card, c.source, id);
    if (c.source !== source || c.token !== token || !storyboardRevisionCurrent(c.episode, { ...c.card, storyboardReview: review }, c.source, c.assets, c.style, c.project.aspectRatio)) throw new Error('该候选原文或参考依据已过期，不能选作当前版本');
    await useEpisodeStore.getState().saveDirectingShot(episode.id, { ...c.card, status: 'AWAITING_USER', storyboardReview: review }, c.episode.directing!);
  });
  const continueFrameEdit = () => run(() => runStoryboardEdit(episode.id, card.id, 'continue', imageModel.code, window.location.origin));
  const discardPreparedFrameEdit = () => run(async () => {
    const c = storyboardGenerationContext(episode.id, card.id);
    const review = c.card.storyboardReview;
    const intent = review?.editIntent;
    if (activeStoryboardTasks.has(`${episode.id}:${card.id}`) || !intent || intent.frame.status !== 'ready' || intent.frame.taskId) throw new Error('只可取消尚未提交的修订；已提交或未知任务请查询');
    await useEpisodeStore.getState().saveStoryboardReview(episode.id, card.id, { ...review!, editIntent: { ...intent, frame: { ...intent.frame, status: 'failed', error: '未提交的修订已取消，未调用模型' } } });
  });
  return { preview, generate, generating, imageModel, state, busy: state.status === 'saving' || state.status === 'unknown', reason, setReason, start, setStart, end, setEnd, saveFrames, saveFrameReferences, save, saveShot, refresh, reviseFrame, selectRevision, continueFrameEdit, discardPreparedFrameEdit };
}
