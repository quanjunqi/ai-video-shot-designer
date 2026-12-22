import { retargetProduction } from '@/lib/production-retarget';
import { nativeFrameModel, canConfirmStaticEnd, staticEndKey } from '@/lib/production-native-frames';
import { ProductionFrameDialog } from './ProductionFrameDialog';
import { assertFrameCastReview, frameCastReviewKey, type FrameCastReview } from '@/lib/frame-cast';
import { projectLookPrompt } from '@/lib/project-look';
// EXPORTS: default ProductionStage
// 视频生产：静帧故事板（先出关键帧确认）→ 逐片段生成 → Take 候选（用户评审，系统不判断质量）
// 评审上下文：剧本引用 / 方案要求 / 连续性 in/out / 上一片段尾帧；全部采纳后制片总检 → 完成本集
// 真实生成：按片段取参考图 → 提交模型中心任务（静帧 modality=image / 视频 modality=video）→ 轮询任务 → 地址回填。
// 任务标 external：完成与否由服务端任务决定，本地 tickAll 不再伪造进度。
// 2026-12-02：单元规划阶段取消，镜头→片段装箱在本页静默完成（buildExecutableUnits），用户只看到「片段 N（时长）」。
import { useEffect, useState } from 'react';
import { Clapperboard, Film, Loader2, Check, X, PartyPopper, ClipboardCheck, FileText, GitBranch, ShieldCheck, Target, Image as ImageIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Link, useSearchParams } from 'react-router-dom';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ProductionReview } from './ProductionReview';
import { canInitializeProduction, canProduceShot, selectStoryboardFrame, productionCards, storyboardBindingCurrent } from '@/lib/creation-workflow';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { useStyleStore } from '@/stores/useStyleStore';
import { submitProductionRequest, unresolvedProductionRequest, patchProductionRequest, recoverProductionRequest } from '@/lib/production-task-runner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ZoomImage } from '@/components/ui/image-lightbox';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useTaskStore } from '@/stores/useTaskStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { maxUnitSecondsForModel } from '@/config/models/model-catalog';
import { TRANSITION_MODES, resolveTransitionDefault, type TransitionMode } from '@/config/rules/transition-policy';
import { buildCoverageRemap } from '@/mocks/assets';
import { buildExecutableUnits } from '@/mocks/directing';
import { cn } from '@/lib/utils';
import StageModelPicker from '@/features/comic/StageModelPicker';
import { useStageModel } from '@/features/comic/useGatewayModels';
import RefChip from '@/features/comic/asset/RefChip';
import { useShallow } from 'zustand/react/shallow';
import { buildShots } from '@/mocks/shots';
import { api, type ServerTask } from '@/lib/api/client';
import { resolveTaskResult } from '@/features/genworkbench/result-utils';
import { buildVideoReferencePlan, checkVideoPromptDirection } from '@/lib/shot-video';
import { buildProductionReferences, referenceSource, type ProductionReference } from '@/lib/production-references';
import { buildProductionVideoRequest, resolveShotBoundaryFrames, productionFrameCastContext } from '@/lib/production-video';
import { prepareProductionVideoPrompt } from '@/lib/production-prompt-preparation';
import { buildKeyframePrompt } from '@/lib/keyframe-prompt';
import { assertShotBlocking } from '@/lib/shot-blocking';
import { captureProductionTail } from '@/lib/production-tail';
import { useExecutionSplit } from '@/hooks/useExecutionSplit';
import { planningJsonKey } from '@/lib/planning-json-key';
import { resolvePromptContract } from '@/lib/prompt-contract';
import SceneLookPanel from './SceneLookPanel';
import { shotSourceCurrent } from '@/lib/scene-look';
import type { Episode, ExecutionTarget, Shot, ShotCard } from '@/types';

const KIND_LABEL = { character: '角色', prop: '道具', scene: '场景', other: '其他' } as const;

const TAKE_LABEL: Record<Shot['takeStatus'], string> = {
  none: '未生成',
  running: '拍摄中',
  candidate: 'Take 候选',
  accepted: '已采纳',
  rejected: '已退回',
};

// 视频上游排一次队、跑一次工作流是分钟级；这里只做客户端等待，服务端仍在跑。
const VIDEO_POLL_INTERVAL_MS = 10_000;
const VIDEO_POLL_TIMEOUT_MS = 40 * 60_000;
// 同一任务只允许一条轮询链（刷新恢复与点击提交可能撞在一起）。
const polling = new Set<string>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function patchShot(episodeId: string, shotId: string, patch: Partial<Shot>) {
  const episode = useEpisodeStore.getState().getEpisode(episodeId);
  const production = episode?.production;
  if (!production) return;
  useEpisodeStore.getState().updateEpisode(episodeId, {
    production: production.map((s) => (s.id === shotId ? { ...s, ...patch } : s)),
  });
}

/** 视频任务结果里的视频地址（交付可能比 succeeded 晚一步，多试几次）。 */
async function videoUrlOf(taskId: string, first: ServerTask): Promise<string | undefined> {
  let task = first;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = resolveTaskResult(task);
    const url = (result['output.video_urls.0'] ||
      result['output.video_url'] ||
      result['video_url'] ||
      result['output.data.0.url'] ||
      result['url']) as string | undefined;
    if (url) return url;
    if (attempt === 9) return undefined;
    await sleep(2_000);
    task = await api.getTask(taskId);
  }
  return undefined;
}

/**
 * 轮询服务端视频任务直到终态。
 * 成功 → Take 候选（带真实视频地址）；失败 → 任务失败并保留可重拍；超时 → 明确说明还在跑，不冒充失败。
 */
async function pollVideoTask(taskId: string, jobId: string, episodeId: string, shotId: string) {
  if (polling.has(taskId)) return;
  polling.add(taskId);
  const startedAt = Date.now();
  const jobs = useTaskStore.getState();
  const terminal=(status:'succeeded'|'failed')=>{const request=useEpisodeStore.getState().getEpisode(episodeId)?.production?.find(s=>s.id===shotId)?.productionRequests?.find(r=>r.taskId===taskId);if(request)patchProductionRequest(episodeId,shotId,request.id,{status});};
  try {
    jobs.updateJob(jobId, { status: 'running', taskId, external: true });
    while (Date.now() - startedAt < VIDEO_POLL_TIMEOUT_MS) {
      await sleep(VIDEO_POLL_INTERVAL_MS);
      let task: ServerTask;
      try {
        task = await api.getTask(taskId);
      } catch {
        continue; // 网络抖动不算任务失败，下一轮再问
      }
      if (task.status === 'succeeded') {
        const url = await videoUrlOf(taskId, task);
        if (!url) {
          useTaskStore.getState().updateJob(jobId, { status: 'failed', error: '任务成功但未取到视频地址' });
          toast.warning('原任务已成功但视频尚未交付，请查询原任务');
          return;
        }
        const result = resolveTaskResult(task);
        const expected = useEpisodeStore.getState().getEpisode(episodeId)?.production?.find(s=>s.id===shotId)?.takeAudioPolicy;
        if (expected === 'silent' && result['output.audio_policy'] !== 'silent') {
          toast.warning('原视频已生成，但静默音轨尚未确认，请查询原任务交付，不要重拍'); return;
        }
        terminal('succeeded');
        const sourceVideo = result['output.source_video_urls.0'];
        patchShot(episodeId, shotId, { takeStatus: 'candidate', takeVideoUrl: url, takeImageUrl: undefined, takeSourceVideoUrl: typeof sourceVideo === 'string' ? sourceVideo : undefined });
        useTaskStore.getState().updateJob(jobId, { status: 'succeeded', progress: 100 });
        toast.success('Take 已生成，请评审');
        return;
      }
      if (task.status === 'failed' || task.status === 'cancelled') {
        if(/未知|unknown|恢复交付/i.test(task.error??'')){toast.warning(task.error||'结果仍未知，请查询原任务');return;}
        terminal('failed');
        const message = task.error || (task.status === 'cancelled' ? '任务已取消' : '视频生成失败');
        patchShot(episodeId, shotId, { takeStatus: 'none' });
        useTaskStore.getState().updateJob(jobId, { status: task.status === 'cancelled' ? 'cancelled' : 'failed', error: message });
        toast.error(`拍摄失败：${message}`);
        return;
      }
    }
    // 超时不等于失败：服务端可能仍在跑，别把在跑的任务写成失败。
    useTaskStore.getState().updateJob(jobId, { error: '等待超过 40 分钟，任务可能仍在服务端运行' });
    toast.info('还没等到结果：任务可能仍在服务端运行，可稍后到任务详情查看');
  } finally {
    polling.delete(taskId);
  }
}

/**
 * 静帧（关键帧）提示词：按摄影指导的写法取镜头卡的视觉域（景别/机位/主体/光线/构图），
 * 不套视频模型的六段式契约——视频提示词里的时间码、运镜、声音对图片模型没有意义，
 * 反而会让它自己编机位。实现见 lib/keyframe-prompt.ts（纯函数，有单测）。
 */

/**
 * 静帧轮询：复用视频轮询的节奏，成功后把图片地址写进 shot.keyframeUrl。
 */
async function pollKeyframeTask(taskId: string, jobId: string, episodeId: string, shotId: string) {
  const key = `kf:${taskId}`;
  if (polling.has(key)) return;
  polling.add(key);
  const startedAt = Date.now();
  const terminal=(status:'succeeded'|'failed')=>{const request=useEpisodeStore.getState().getEpisode(episodeId)?.production?.find(s=>s.id===shotId)?.productionRequests?.find(r=>r.taskId===taskId);if(request)patchProductionRequest(episodeId,shotId,request.id,{status});};
  try {
    useTaskStore.getState().updateJob(jobId, { status: 'running', taskId, external: true });
    while (Date.now() - startedAt < 10 * 60_000) {
      await sleep(5_000);
      let task: ServerTask;
      try {
        task = await api.getTask(taskId);
      } catch {
        continue;
      }
      if (task.status === 'succeeded') {
        let url: string | undefined;
        for (let retry = 0; retry < 10; retry += 1) {
          if (retry > 0) {
            await sleep(2_000);
            task = await api.getTask(taskId);
          }
          const result = resolveTaskResult(task);
          url = (result['output.image_urls.0'] || result['output.data.0.url'] || result['data.0.url'] || result['url']) as string | undefined;
          if (url) break;
        }
        if (!url) {
          useTaskStore.getState().updateJob(jobId, { status: 'failed', error: '静帧任务成功但未取到图片地址' });
          toast.warning('原任务已成功但图片尚未交付，请查询原任务');
          return;
        }
        terminal('succeeded');
        patchShot(episodeId, shotId, { keyframeUrl: url, keyframeStatus: 'ready' });
        useTaskStore.getState().updateJob(jobId, { status: 'succeeded', progress: 100 });
        toast.success('静帧已生成，请确认后再拍摄视频');
        return;
      }
      if (task.status === 'failed' || task.status === 'cancelled') {
        if(/未知|unknown|恢复交付/i.test(task.error??'')){toast.warning(task.error||'结果未知，请查询原任务');return;}
        terminal('failed');
        const message = task.error || (task.status === 'cancelled' ? '任务已取消' : '静帧生成失败');
        patchShot(episodeId, shotId, { keyframeStatus: 'none' });
        useTaskStore.getState().updateJob(jobId, { status: task.status === 'cancelled' ? 'cancelled' : 'failed', error: message });
        toast.error(`静帧生成失败：${message}`);
        return;
      }
    }
    useTaskStore.getState().updateJob(jobId, { error: '等待静帧超过 10 分钟，任务可能仍在服务端运行' });
    toast.info('静帧还没出结果，可稍后到任务详情查看');
  } finally {
    polling.delete(key);
  }
}

export default function ProductionStage({ episode, projectId, reviewOnly=false }: { episode: Episode; projectId: string; reviewOnly?: boolean }) {
  const [params]=useSearchParams();
  const [selectedId,setSelectedId]=useState(params.get('segment')??'');
  const [settingsOpen,setSettingsOpen]=useState(false),[bindOpen,setBindOpen]=useState(false),[binding,setBinding]=useState(false),[bindingUnknown,setBindingUnknown]=useState(false);
  const jobs=useTaskStore(s=>s.jobs);
  const styles=useStyleStore(s=>s.styles);
  const [targetBusy, setTargetBusy] = useState(false);
  const [visualSettingsBusy, setVisualSettingsBusy] = useState(false);
  const [finishing,setFinishing]=useState(false);
  const updateEpisode = useEpisodeStore((s) => s.updateEpisode);
  const enqueue = useTaskStore((s) => s.enqueue);
  const updateJob = useTaskStore((s) => s.updateJob);
  const staleCount = useAssetStore((s) => s.assets.filter((a) => a.episodeId === episode.id && a.stale).length);
  // 本集资产：用于把单元里声明的资产引用解析成「哪一版」（未绑定的走琥珀警告）
  const episodeAssets = useAssetStore(useShallow((s) => s.assets.filter((a) => a.episodeId === episode.id)));

  // 自动装箱：镜头→片段（UnitItem）在进入生产页时静默重算，用户不需要理解「单元」这个概念。
  // 分镜/资产变过之后 units 里可能挂着旧镜头；已有生产进度的（拍过/采纳过）不覆盖，避免丢 Take。
  useEffect(() => {
    if (canInitializeProduction(episode)) {
      const units = buildExecutableUnits(episode, episode.executionTarget);
      const production = buildShots({ ...episode, executableUnits: units });
      updateEpisode(episode.id, { executableUnits: units, production });
    }
  }, [episode, updateEpisode]);

  const shots = episode.production ?? [];
  // 生效视频模型：阶段覆盖 → 项目默认 → 网关视频能力首项（code 用于提交，name 只用于展示）
  const { name: videoModelName, code: videoModelCode } = useStageModel('production', 'video', episode.id);
  const { code: promptTextModelCode } = useStageModel('production', 'text', episode.id);
  const split = useExecutionSplit(episode, promptTextModelCode, setSelectedId);
  // 静帧用的图片模型：与资产阶段同一套网关清单（gpt-image-2 等），阶段覆盖键沿用 production
  const { code: keyframeModelCode } = useStageModel('production', 'image', episode.id);
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const styleEntry=styles.find(item=>item.id===project?.styleId);
  const storyboardContext={source:getEpisodeScriptText(episode,project?.sourceVersions??[],project?.currentSourceVersion??1),style:projectLookPrompt(project, styleEntry),aspectRatio:project?.aspectRatio??''};
  const allAccepted = shots.length > 0 && shots.every((s) => s.takeStatus === 'accepted' && !!s.takeVideoUrl && !s.reviewIssues?.some(i=>!i.resolved));
  const acceptedBefore = shots.filter((s) => s.takeStatus === 'accepted');

  // 制片总检只核对本地状态；真实视频尾帧、剧本覆盖与资产哈希仍需服务端验收。
  // 单元 Prompt 不再要求逐个批准（单元阶段已取消，Prompt 在拍摄时按当前模型自动组装）。
  const checks = [
    { label: `生产片段：${shots.length} 个（由镜头自动装箱）`, ok: shots.length > 0 },
    { label: `Take 采纳：${acceptedBefore.length}/${shots.length} 个已由用户确认`, ok: allAccepted },
    { label: `无 STALE 资产（当前 ${staleCount} 项）`, ok: staleCount === 0 },
    { label: '已采纳 Take 的镜头及参考来源与当前设置一致', ok: acceptedBefore.every(shot => shotSourceCurrent(episode, shot, episodeAssets, typeof window === 'undefined' ? '' : window.location.origin, true, storyboardContext)) },
  ];
  const allChecksOk = !visualSettingsBusy && checks.every((c) => c.ok);

  /**
   * 拍摄一个片段：组装提示词与参考图 → 提交模型中心视频任务 → 轮询回填 Take。
   * 不进本地假进度：任务标 external，进度与完成都跟着服务端任务走。
   * 前置：静帧必须已确认（keyframeStatus === 'confirmed'）——静帧是出视频前最便宜的纠错点。
   */
  const runShot = async (shot: Shot) => {
    if (visualSettingsBusy || split.busy || targetBusy) return;
    if(!canProduceShot(episode, shot.id)){toast.error('请先确认真实分镜，并核对片段关联镜头');return;}
    if(unresolvedProductionRequest(shot)){toast.error('原任务尚未结束，请查询原任务');return;}
    const target = episode.executionTarget;
    if (!target?.confirmed) {
      toast.error('请先确认执行目标（视频模型 + 衔接 + 片段时长），再开始拍摄');
      return;
    }
    if (shot.keyframeStatus !== 'confirmed' || !shot.keyframeUrl) {
      toast.error('请先在上方确认这个片段的静帧，再拍摄视频（静帧确认是出视频前的质量闸门）');
      return;
    }
    const current = useEpisodeStore.getState().getEpisode(episode.id)?.production ?? shots;
    if (
      shot.takeStatus === 'running' ||
      current.some((s) => s.index < shot.index && (s.takeStatus !== 'accepted' || !shotSourceCurrent(episode, s, episodeAssets, window.location.origin, true, storyboardContext))) ||
      useTaskStore.getState().jobs.some((j) => j.shotId === shot.id && ['queued', 'running'].includes(j.status))
    ) {
      return;
    }

    // 模型码必须是网关认的 code（执行目标里存的展示名不能直接提交）。
    const modelCode = target.modelCode ?? videoModelCode;
    if (!modelCode) {
      toast.error('没有可提交的视频模型码，请重新确认执行目标');
      return;
    }
    const project = useProjectStore.getState().projects.find((p) => p.id === projectId);
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    let payload: ReturnType<typeof buildProductionVideoRequest>;
    try {
      payload = buildProductionVideoRequest({
        episode: useEpisodeStore.getState().getEpisode(episode.id) ?? episode,
        shotId: shot.id,
        modelCode,
        aspectRatio: project?.aspectRatio,
        assets: episodeAssets,
        origin,
        defaultTransitionMode: resolveTransitionDefault(project?.defaultTransitionMode), storyboardContext,
      });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : '片段请求编译失败');
      return;
    }

    const lint = checkVideoPromptDirection(payload.input.prompt);
    // 只缺「运动方向」这类单项不打扰（很多静态对话镜头本来就没有位移），两项以上才提醒
    if (lint.missing.length >= 2) {
      toast.warning(`提示词缺 ${lint.missing.join('、')}，上游可能自己选机位（本次仍会提交）`);
    }

    const jobId = enqueue({
      kind: 'video',
      label: `拍摄片段 ${shot.index}（${shot.shotType}）`,
      projectId,
      episodeId: episode.id,
      shotId: shot.id,
      external: true,
      contextPath: `/comic/projects/${projectId}/episodes/${episode.id}/production`,
    });
    updateJob(jobId, { status: 'running' });
    const actualShot = useEpisodeStore.getState().getEpisode(episode.id)?.production?.find((item) => item.id === shot.id) ?? shot;
    let prepared = false;
    try {
      const sourcePayload = planningJsonKey(payload);
      const sourceTarget = planningJsonKey(useEpisodeStore.getState().getEpisode(episode.id)?.executionTarget);
      if (resolvePromptContract(modelCode).id === 'minimax-h3') toast.info('正在整理英文拍摄指令，将调用当前文本模型');
      payload = await prepareProductionVideoPrompt(episode.id, shot.id, payload, promptTextModelCode);
      const latest = useEpisodeStore.getState().getEpisode(episode.id);
      const currentAssets = useAssetStore.getState().assets.filter(a => a.episodeId === episode.id);
      const currentProject = useProjectStore.getState().projects.find(p => p.id === projectId);
      if (!latest || !latest.executionTarget?.confirmed || planningJsonKey(latest.executionTarget) !== sourceTarget
        || planningJsonKey(buildProductionVideoRequest({ episode: latest, shotId: shot.id, modelCode,
        aspectRatio: currentProject?.aspectRatio, assets: currentAssets, origin,
        defaultTransitionMode: resolveTransitionDefault(currentProject?.defaultTransitionMode), storyboardContext: currentStoryboardContext(latest),
      })) !== sourcePayload) throw new Error('整理期间镜头或素材已修改，视频尚未提交，请按当前方案重新拍摄');
      prepared = true;
      const history = actualShot.takeHistory ?? [];
      const previousTake = actualShot.takeVideoUrl && !history.some(item => item.url === actualShot.takeVideoUrl)
        ? [...history, { url: actualShot.takeVideoUrl, referenceSource: actualShot.takeReferenceSource, sourcePrompt: actualShot.takeKeyframeSourcePrompt, audioPolicy: actualShot.takeAudioPolicy, sourceVideoUrl: actualShot.takeSourceVideoUrl, frameCastReview: actualShot.takeFrameCastReview }] : history;
      patchShot(episode.id, shot.id, { takeHistory: previousTake, tailFrameUrl: null, takeStatus: 'running', takeFrameCastReview: actualShot.frameCastReview ? structuredClone(actualShot.frameCastReview) : null, takeAudioPolicy: payload.input.audio_policy ?? 'preserve', takeSourceVideoUrl: undefined, takeKeyframeSourcePrompt: actualShot.keyframeSourcePrompt, takeReferenceSource: actualShot.keyframeReferenceSource, takeStoryboardSource: actualShot.storyboardSource??null, takeContinuationSource: actualShot.continuationSource??null, takeExecutionSource: actualShot.executionSource });
      const taskId = await submitProductionRequest(episode.id,shot.id,'video',payload);
      if (!taskId) {
        const error = '未拿到任务 id';
        updateJob(jobId, { status: 'failed', error });
        patchShot(episode.id, shot.id, { takeStatus: 'none' });
        toast.error(`拍摄失败：${error}`);
        return;
      }
      updateJob(jobId, { taskId });
      void pollVideoTask(taskId, jobId, episode.id, shot.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '提交失败';
      const unresolved=unresolvedProductionRequest(useEpisodeStore.getState().getEpisode(episode.id)?.production?.find(s=>s.id===shot.id)??shot,'video');
      updateJob(jobId, { status: unresolved?'running':'failed', error: message });
      if (prepared&&!unresolved) patchShot(episode.id, shot.id, { takeStatus: 'none' });
      toast.error(`拍摄失败：${message}`);
    }
  };

  // 刷新/重新进入：把仍在跑的真实任务（视频与静帧）接回来，不重新提交（那会二次计费）。
  useEffect(() => {
    for (const job of useTaskStore.getState().jobs) {
      if (!job.external || !job.taskId || !job.shotId) continue;
      if (job.episodeId !== episode.id) continue;
      if (job.status !== 'running' && job.status !== 'queued') continue;
      if (job.kind === 'video') void pollVideoTask(job.taskId, job.id, episode.id, job.shotId);
      if (job.kind === 'image') void pollKeyframeTask(job.taskId, job.id, episode.id, job.shotId);
    }
  }, [episode.id]);

  /**
   * 生成静帧（关键帧）：镜头卡视觉域 + 本片段资产参考图 → 模型中心生图（image-to-image）。
   * 静帧是最便宜的纠错点：改一张图几毛钱，直接出视频再改就是几分钟和真金白银。
   */
  const genKeyframe = async (shot: Shot) => {
    if (visualSettingsBusy) return;
    if(!canProduceShot(episode, shot.id)){toast.error('请先确认真实分镜，并核对片段关联镜头');return;}
    if (shot.keyframeStatus === 'running'||unresolvedProductionRequest(shot)) return;
    if (useTaskStore.getState().jobs.some((j) => j.shotId === shot.id && j.kind === 'image' && ['queued', 'running'].includes(j.status))) return;

    const unit = episode.executableUnits?.find((u) => u.id === shot.id);
    if (unit?.executionSlice) { toast.error('连续生成段请通过选帧入口使用已审起始图或前段真实尾帧，不重新绘制中间状态'); return; }
    const unitCards = ((episode.directing ?? []) as ShotCard[]).filter((c) => (unit?.shotIds ?? []).includes(c.id)).sort((a, b) => a.index - b.index);
    if (unitCards.length === 0) {
      toast.error('该片段没有关联镜头卡，请回到分镜阶段检查');
      return;
    }
    try {
      assertShotBlocking(unitCards);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : '请先完成镜头调度设计');
      return;
    }
    const imageModelCode = keyframeModelCode;
    if (!imageModelCode) {
      toast.error('没有可用的图片模型，请先在模型配置启用');
      return;
    }
    const project = useProjectStore.getState().projects.find((p) => p.id === projectId);
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    // 参考图带身份：网关契约只有 URL 数组（没有 role），所以「第几张是谁」只能写进提示词
    let refAssets: ProductionReference[];
    try {
      refAssets = buildProductionReferences({ unit, cards: unitCards, assets: episodeAssets, origin, sceneLooks: episode.executionTarget?.sceneLooks });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : '参考图预检失败');
      return;
    }
    const plan = buildVideoReferencePlan({ assets: refAssets, origin });
    const refs = plan.map(ref => ref.url);
    if (refs.length === 0) {
      toast.error('没有可用参考图：请先在资产阶段生成角色/场景图（静帧靠参考图保持一致性）');
      return;
    }
    const captions = plan.map((ref, index) => ({ index: index + 1, kind: ref.kind, name: ref.name, styleReferenceName: ref.styleReferenceName }));

    const prompt = [buildKeyframePrompt(unitCards, shot.shotType, captions), projectLookPrompt(project, styleEntry)].filter(Boolean).join('\n');
    const jobId = enqueue({
      kind: 'image',
      label: `静帧 片段 ${shot.index}`,
      projectId,
      episodeId: episode.id,
      shotId: shot.id,
      external: true,
      contextPath: `/comic/projects/${projectId}/episodes/${episode.id}/production`,
    });
    updateJob(jobId, { status: 'running' });
    const history = shot.keyframeHistory ?? [];
    const previousFrames = shot.keyframeUrl && !history.some(item => item.url === shot.keyframeUrl)
      ? [...history, { url: shot.keyframeUrl, referenceSource: shot.keyframeReferenceSource, sourcePrompt: shot.keyframeSourcePrompt }] : history;
    patchShot(episode.id, shot.id, { keyframeHistory: previousFrames, keyframeStatus: 'running', keyframeSourcePrompt: buildKeyframePrompt(unitCards, shot.shotType), keyframeReferenceSource: referenceSource(refAssets, episode.executionTarget?.sceneLooks, unitCards), storyboardSource:null });
    try {
      const taskId = await submitProductionRequest(episode.id,shot.id,'image',{
        modelId: imageModelCode,
        modality: 'image',
        mode: 'image-to-image',
        input: {
          prompt,
          reference_images: refs.map((url) => ({ url, role: 'style' })),
        },
        parameters: {
          aspect_ratio: project?.aspectRatio || '16:9',
          n: 1,
        },
        metadata: {
          product: 'comic',
          project_id: projectId,
          episode_id: episode.id,
          shot_id: shot.id,
        },
      });
      if (!taskId) {
        const error = '未拿到任务 id';
        updateJob(jobId, { status: 'failed', error });
        patchShot(episode.id, shot.id, { keyframeStatus: 'none' });
        toast.error(`静帧提交失败：${error}`);
        return;
      }
      updateJob(jobId, { taskId });
      void pollKeyframeTask(taskId, jobId, episode.id, shot.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '提交失败';
      const unresolved=unresolvedProductionRequest(useEpisodeStore.getState().getEpisode(episode.id)?.production?.find(s=>s.id===shot.id)??shot,'image');
      updateJob(jobId, { status: unresolved?'running':'failed', error: message });
      if(!unresolved)patchShot(episode.id, shot.id, { keyframeStatus: 'none' });
      toast.error(`静帧提交失败：${message}`);
    }
  };

  /** 静帧确认/退回：确认后才解锁视频拍摄；退回后可重新生成静帧。 */
  const decideKeyframe = (shotId: string, confirmed: boolean) => {
    if (visualSettingsBusy) return;
    const currentEpisode = useEpisodeStore.getState().getEpisode(episode.id) ?? episode;
    const currentShot = currentEpisode.production?.find(item => item.id === shotId);
    if (confirmed && (!currentShot || !shotSourceCurrent(currentEpisode, currentShot, episodeAssets, window.location.origin, false, storyboardContext))) {
      toast.error('静帧的镜头或参考来源已变化，请重新生成后再确认'); return;
    }
    const base = useEpisodeStore.getState().getEpisode(episode.id)?.production ?? shots;
    updateEpisode(episode.id, {
      production: base.map((s) =>
        // 退回时用显式 null 清除图片：服务端按单元合并，undefined 会被当成「没带这个字段」而保留旧图
        s.id === shotId ? { ...s, keyframeStatus: confirmed ? 'confirmed' : 'none', keyframeUrl: confirmed ? s.keyframeUrl : null } : s,
      ),
    });
    toast[confirmed ? 'success' : 'info'](confirmed ? '静帧已确认，可以拍摄视频了' : '静帧已退回，可重新生成');
  };

  const decide = async (shotId: string, accept: boolean) => {
    if (visualSettingsBusy) return;
    const base = useEpisodeStore.getState().getEpisode(episode.id)?.production ?? shots;
    const target = base.find((s) => s.id === shotId);
    if(accept&&(!target?.takeVideoUrl||target.reviewIssues?.some(i=>!i.resolved))){toast.error('请先取得真实视频并处理返修问题');return;}
    if (accept && (!target || !shotSourceCurrent(useEpisodeStore.getState().getEpisode(episode.id) ?? episode, target, episodeAssets, window.location.origin, true, storyboardContext))) {
      toast.error('此 Take 的镜头或参考来源已过期，请重新生成静帧并拍摄'); return;
    }
    updateEpisode(episode.id, {
      production: base.map((s) => (s.id === shotId ? { ...s, takeStatus: accept ? 'accepted' : 'rejected' } : s)),
    });
    try { await useEpisodeStore.getState().saveToServer(episode.id); } catch(cause) {
      const latest=useEpisodeStore.getState().getEpisode(episode.id);
      updateEpisode(episode.id,{production:latest?.production?.map(s=>s.id===shotId?{...s,takeStatus:target?.takeStatus??'candidate'}:s)});
      throw cause;
    }
    if (!accept || !target?.takeVideoUrl) {
      toast.info('已退回，可重新拍摄');
      return;
    }
    toast.success(`已采纳 Take ${shotId}`);
    try { await captureProductionTail(episode.id, shotId); toast.success('真实尾帧已保存，后续连续段可从选帧入口使用'); }
    catch (cause) { toast.warning(cause instanceof Error ? cause.message : '真实尾帧尚未取得；连续后段暂不可拍'); }
  };

  const finish = async () => {
    if (!allChecksOk || finishing || episode.status==='done') return;
    setFinishing(true);
    updateEpisode(episode.id, { stage: 'done', status: 'done' });
    try {
      await useEpisodeStore.getState().saveToServer(episode.id);
      useProjectStore.getState().recomputeProgress(projectId);
      toast.success('本集流程已保存完成，项目进度已更新');
    } catch(cause) {
      updateEpisode(episode.id,{stage:episode.stage,status:episode.status});
      toast.error(cause instanceof Error?cause.message:'完成状态未能保存');
    } finally {setFinishing(false);}
  };

  // 生效视频模型：阶段覆盖 → 项目默认 → 网关视频能力首项（A：选项只来自网关清单）

  // 提示词格式：按当前视频模型的官方格式（MiniMax H3 六段式 / Seedance 中文结构 / 通用自然语言）
  const currentStoryboardContext=(current:Episode)=>{const p=useProjectStore.getState().getProject(projectId);const style=useStyleStore.getState().styles.find(item=>item.id===p?.styleId);return {source:getEpisodeScriptText(current,p?.sourceVersions??[],p?.currentSourceVersion??1),style:projectLookPrompt(p, style),aspectRatio:p?.aspectRatio??''}};
  const requested=shots.find(shot=>productionCards(episode,shot.id).some(c=>c.id===params.get('shot')));
  const activeShot=shots.find(shot=>shot.id===selectedId)??requested??shots[0];
  const activeUnit=episode.executableUnits?.find(u=>u.id===activeShot?.id);
  const needsSplit=!!activeUnit&&!activeUnit.executionSlice&&activeUnit.durationSeconds>Math.min(15,episode.executionTarget?.maxUnitSeconds??15);
  const frameChoice=(()=>{if(!activeShot)return {error:'当前没有生产片段',patch:undefined};try{return {patch:selectStoryboardFrame(episode,activeShot,episodeAssets,storyboardContext,window.location.origin),error:undefined}}catch(cause){return {error:cause instanceof Error?cause.message:'分镜尚未就绪',patch:undefined}}})();
  const castChoice=(()=>{
    if (!activeShot || !nativeFrameModel(episode.executionTarget?.modelCode ?? '') || !frameChoice.patch) return { context: undefined, error: undefined };
    try {
      const selected = { ...activeShot, ...frameChoice.patch };
      if (canConfirmStaticEnd(episode, selected)) selected.nativeStaticEndSource = staticEndKey(episode, selected);
      return { context: productionFrameCastContext({ episode, shot: selected, assets: episodeAssets, origin: window.location.origin, defaultTransitionMode: resolveTransitionDefault(project?.defaultTransitionMode), storyboardContext }), error: undefined };
    } catch (cause) { return { context: undefined, error: cause instanceof Error ? cause.message : '首尾人物核对尚未就绪' }; }
  })();
  const bindFrame=async(castReview?:FrameCastReview,confirmStatic=false)=>{
    if(!activeShot||binding||bindingUnknown)return;setBinding(true);
    try {
      const store=useEpisodeStore.getState();await store.loadFromServer(projectId,true);
      const current=store.getEpisode(episode.id)!;const shot=current.production?.find(s=>s.id===activeShot.id);
      if(!shot)throw new Error('片段已变化，请重新选择');
      if(!canProduceShot(current,shot.id))throw new Error('请先确认真实分镜，并核对片段关联镜头');
      if(unresolvedProductionRequest(shot)||jobs.some(j=>j.shotId===shot.id&&['queued','running'].includes(j.status)))throw new Error('原任务尚未结束，不能替换输入');
      const patch=selectStoryboardFrame(current,shot,useAssetStore.getState().assets.filter(a=>a.episodeId===episode.id),currentStoryboardContext(current),window.location.origin);
      if (nativeFrameModel(current.executionTarget?.modelCode ?? '')) patch.nativeStaticEndSource = confirmStatic && canConfirmStaticEnd(current, { ...shot, ...patch }) ? staticEndKey(current, { ...shot, ...patch }) : null;
      if (nativeFrameModel(current.executionTarget?.modelCode ?? '')) {
        const context = productionFrameCastContext({ episode: current, shot: { ...shot, ...patch }, assets: useAssetStore.getState().assets.filter(a=>a.episodeId===episode.id), origin: window.location.origin, defaultTransitionMode: resolveTransitionDefault(project?.defaultTransitionMode), storyboardContext: currentStoryboardContext(current) });
        assertFrameCastReview(context, castReview); patch.frameCastReview = castReview;
      }
      patchShot(episode.id,shot.id,patch);setBindingUnknown(true);
      await store.saveToServer(episode.id);await store.loadFromServer(projectId,true);
      const saved=store.getEpisode(episode.id)?.production?.find(s=>s.id===shot.id);
      if(saved?.keyframeUrl!==patch.keyframeUrl||saved?.storyboardSource?.revisionId!==patch.storyboardSource?.revisionId||planningJsonKey(saved?.continuationSource??null)!==planningJsonKey(patch.continuationSource??null)||saved?.executionSource!==patch.executionSource||planningJsonKey(saved?.nativeStaticEndSource??null)!==planningJsonKey(patch.nativeStaticEndSource??null)||frameCastReviewKey(saved?.frameCastReview)!==frameCastReviewKey(patch.frameCastReview))throw new Error('选帧回读未确认，请重新读取生产页，勿重复保存');
      setBindingUnknown(false);setBindOpen(false);toast.success(patch.continuationSource?'已选用前段真实尾帧，没有生成新图片':'已复用已审分镜起始图，没有生成新图片');
    }catch(cause){toast.error(cause instanceof Error?cause.message:'选帧失败');}finally{setBinding(false)}
  };
  const queryOriginal=async(shot:Shot)=>{
    const request=unresolvedProductionRequest(shot);if(!request)return;
    try{const taskId=await recoverProductionRequest(episode.id,shot.id,request);const job=useTaskStore.getState().jobs.find(j=>j.taskId===taskId);const jobId=job?.id??enqueue({kind:request.kind,label:'恢复原生产任务',projectId,episodeId:episode.id,shotId:shot.id,external:true});updateJob(jobId,{taskId,status:'running'});if(request.kind==='video')void pollVideoTask(taskId,jobId,episode.id,shot.id);else void pollKeyframeTask(taskId,jobId,episode.id,shot.id);toast.info('正在查询原任务，没有新增提交');}catch(cause){toast.error(cause instanceof Error?cause.message:'原任务查询失败')}
  };
  const videoPromptContract = resolvePromptContract(videoModelCode || videoModelName);
  const [transitionMode, setTransitionMode] = useState<TransitionMode>(() =>
    episode.executionTarget?.transitionMode ?? resolveTransitionDefault(project?.defaultTransitionMode),
  );
  // 真正生效的衔接模式：执行目标锁定后以锁定值为准（拍摄时的参考图组合按它算）

  const lockTarget = async () => {
    if (!episode.interpretationConfirmed || !episode.directing?.length) {
      toast.error('请先确认真实分镜方案，再锁定执行目标');
      return;
    }
    if (targetBusy) return;
    if(episode.executableUnits?.some(u=>u.executionSlice)||shots.some(s=>s.keyframeUrl||s.takeVideoUrl||s.productionRequests?.length)){
      const current=episode.executionTarget;
      if(current&&(current.modelCode?current.modelCode===videoModelCode:current.model===videoModelName)&&current.transitionMode===transitionMode){updateEpisode(episode.id,{executionTarget:{...current,confirmed:true}});toast.success('已确认当前目标，保留原片段与所有制作结果');}
      else if (current && current.transitionMode === transitionMode && current.maxUnitSeconds === maxUnitSecondsForModel(videoModelName)) {
        setTargetBusy(true);
        try {
          const store = useEpisodeStore.getState(); await store.loadFromServer(projectId, true);
          const latest = store.getEpisode(episode.id)!;
          const target = retargetProduction(latest, videoModelName, videoModelCode, maxUnitSecondsForModel(videoModelName));
          store.updateEpisode(episode.id, { executionTarget: target }); await store.saveToServer(episode.id);
          const saved = await api.getEpisode(projectId, episode.id);
          if (planningJsonKey(saved.execution_target) !== planningJsonKey(target)) throw new Error('执行目标保存未确认，请重新读取，勿重复提交');
          toast.success('已更换执行模型，保留分段、镜头与旧Take；新拍摄使用新模型'); setSettingsOpen(false);
        } catch (cause) {
          const store = useEpisodeStore.getState(), currentTarget = store.getEpisode(episode.id)?.executionTarget;
          if (currentTarget) store.updateEpisode(episode.id, { executionTarget: { ...currentTarget, confirmed: false } });
          toast.error(cause instanceof Error ? cause.message : '更换模型失败');
        }
        finally { setTargetBusy(false); }
      } else toast.error('已有生产素材时仅支持相同容量和衔接方式更换模型，保留原片段与旧Take。');
      return;
    }
    if (!videoModelName) {
      toast.error('未找到可用的视频生成模型，请先在模型配置启用视频模型');
      return;
    }
    const target: ExecutionTarget = {
      sceneLooks: episode.executionTarget?.sceneLooks,
      model: videoModelName,
      modelCode: videoModelCode,
      maxUnitSeconds: maxUnitSecondsForModel(videoModelName),
      deliveryMethod: 'model',
      transitionMode,
      confirmed: true,
    };
    const interp = episode.interpretation;
    // 换模型只重装箱；已有导演调度、增删镜头与对白仍是事实源。
    const nextDirecting = episode.directing;
    const nextUnits = buildExecutableUnits({ ...episode, directing: nextDirecting }, target);
    const remap = buildCoverageRemap(episode, target, { units: nextUnits });
    updateEpisode(episode.id, {
      executionTarget: target,
      interpretation: interp ? { ...interp, coverage: remap.coverage, capacityNote: remap.capacityNote } : undefined,
      executableUnits: nextUnits,
      directing: nextDirecting,
      production: buildShots({ ...episode, directing: nextDirecting, executableUnits: nextUnits }),
    });
    toast.success(`执行目标已锁定：${videoModelName}（单元上限 ${target.maxUnitSeconds}s）`);
    toast.info('已按新容量重映射单元与镜头数；创作层（基调/场次/剪辑）保留，容量相关项待复核');
  };

  const resetTarget = () => {
    updateEpisode(episode.id, { executionTarget: episode.executionTarget ? { ...episode.executionTarget, confirmed: false } : undefined });
    setTransitionMode(resolveTransitionDefault(project?.defaultTransitionMode));
    toast.info('执行目标已重置，请重新确认');
  };

  if(reviewOnly)return <ProductionReview key={episode.production?.map(s=>`${s.id}:${s.takeVideoUrl}:${s.takeReferenceSource}:${s.takeStatus}`).join('|')} context={storyboardContext} episode={episode} assets={episodeAssets} onDecide={decide} onFinish={finish} canFinish={allChecksOk&&!finishing&&episode.status!=='done'}/>;
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="creation-eyebrow">PRODUCTION / 镜头到视频</p><h1 className="text-2xl font-semibold">视频生产</h1><p className="mt-2 text-sm text-muted-foreground">从已审分镜选帧，核对片段范围后再提交。</p></div><div className="flex gap-2"><Button variant="outline" disabled={split.busy} onClick={()=>setSettingsOpen(true)}>视频模型与生成设置</Button><Button asChild><Link to={`/comic/projects/${projectId}/episodes/${episode.id}/review`}>成片评审</Link></Button></div></header>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl"><DialogHeader><DialogTitle>视频模型与生成设置</DialogTitle><DialogDescription>显式首尾帧模型使用成对命名字段；多图参考按用途提供素材，顺序不等于硬首尾帧。</DialogDescription></DialogHeader>
      {/* 执行目标（视频生产阶段锁定：视频模型 + 衔接模式 + 容量确认；确认后单元/镜头按容量重映射） */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-2 text-xs font-medium">
          <Target className="h-3.5 w-3.5 text-primary" />
          执行目标
          <Badge variant="outline" className="ml-auto font-mono text-2xs">
            {episode.executionTarget?.confirmed ? episode.executionTarget.model : '待确认'}
          </Badge>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <StageModelPicker
            stage="production"
            type="video"
            label="成片视频模型"
            episodeId={episode.id}
            hint="决定片段时长上限；已有制作结果时，重新确认保留当前片段"
          />
        </div>
        <div className="mt-3">
          <div className="mb-1.5 text-2xs font-medium text-muted-foreground">视频衔接（生成单元参考图组合方式）</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {TRANSITION_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setTransitionMode(m.id)}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors',
                  transitionMode === m.id ? 'border-primary/50 bg-accent/40' : 'border-border hover:border-primary/30',
                )}
              >
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <span
                    className={cn(
                      'h-3 w-3 rounded-full border',
                      transitionMode === m.id ? 'border-primary bg-primary' : 'border-border',
                    )}
                  />
                  {m.label}
                </div>
                <div className="mt-1 text-2xs leading-relaxed text-muted-foreground">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>
        {episode.executionTarget?.confirmed && (
          <p className="mt-2 text-2xs text-muted-foreground">
            已锁定：{episode.executionTarget.model} · 单元上限 {episode.executionTarget.maxUnitSeconds}s · 衔接{' '}
            {TRANSITION_MODES.find((m) => m.id === episode.executionTarget?.transitionMode)?.label ?? '—'}
          </p>
        )}

        {/* 提示词契约（根据模型自动匹配） */}
        <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-3.5 w-3.5 text-primary" />
            <span className="text-2xs font-medium text-primary">提示词格式</span>
            <Badge variant="secondary" className="ml-auto font-mono text-2xs">
              {videoPromptContract.name}
            </Badge>
          </div>
          <p className="mt-1.5 text-2xs leading-relaxed text-muted-foreground">{videoPromptContract.basis}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {videoPromptContract.fields.map((f) => (
              <span key={f} className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
                {f}
              </span>
            ))}
          </div>
          <p className="mt-1.5 text-2xs text-muted-foreground">
            改模型就改格式：拍摄时按当前视频模型的官方格式重新组装提示词，不用手工改写。细则见{' '}
            <span className="text-primary">规则中心 → 环节提示词规则 → 视频提示词</span>
          </p>
        </div>

        <div className="mt-3 flex items-center justify-end gap-2">
          <Button type="button" size="sm" variant="outline" disabled={visualSettingsBusy || split.busy} onClick={resetTarget}>
            重置
          </Button>
          <Button type="button" size="sm" disabled={visualSettingsBusy || split.busy || targetBusy} onClick={()=>void lockTarget()}>
            <Target className="h-3.5 w-3.5" />
            {episode.executionTarget?.confirmed ? '重新确认执行目标' : '确认执行目标'}
          </Button>
        </div>
      </div>

      <SceneLookPanel key={episode.id} episode={episode} assets={episodeAssets} onPendingChange={setVisualSettingsBusy} />
      </DialogContent></Dialog>

      <div className="flex flex-wrap items-center gap-2">
        <Clapperboard className="h-4 w-4 text-primary" />
        <span className="text-sm font-medium">视频生产</span>
        <span className="text-2xs text-muted-foreground">
          每个片段先确认静帧再拍视频（静帧是便宜的纠错点）。拍摄会真实提交给模型中心并产生费用。
        </span>
      </div>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[200px_minmax(0,1fr)]"><aside className="creation-panel min-w-0 space-y-3 self-start"><h2 className="text-base font-semibold">片段计划</h2><NativeSelect aria-label="选择生产片段" value={activeShot?.id??''} onChange={e=>setSelectedId(e.target.value)}>{shots.map(s=><NativeSelectOption key={s.id} value={s.id}>P{String(s.index).padStart(2,'0')} · {TAKE_LABEL[s.takeStatus]}</NativeSelectOption>)}</NativeSelect><nav className="hidden space-y-2 xl:block" aria-label="片段列表">{shots.map(s=><Button key={s.id} className="h-auto w-full justify-start whitespace-normal px-3 py-4 text-left" variant={s.id===activeShot?.id?'secondary':'ghost'} onClick={()=>setSelectedId(s.id)}>P{String(s.index).padStart(2,'0')} · {s.shotType}</Button>)}</nav><p className="text-xs leading-6 text-muted-foreground">镜头承载叙事，片段按模型容量打包。画面来源与任务记录随片段保留。</p></aside><div className="min-w-0 space-y-4">
        {activeShot&&<div className="creation-panel min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2">{productionCards(episode,activeShot.id).map(c=><Badge key={c.id} variant="outline">S{String(c.index).padStart(2,'0')} · {c.base.estSeconds}秒</Badge>)}<span className="text-xs text-muted-foreground">→ P{String(activeShot.index).padStart(2,'0')}</span></div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!canProduceShot(episode,activeShot.id)||binding||bindingUnknown||split.busy||!!unresolvedProductionRequest(activeShot)} onClick={()=>setBindOpen(true)}>{activeUnit?.executionSlice?.partIndex?'从前段真实尾帧选帧':'从已审分镜选帧'}</Button>
            {needsSplit&&<Button variant="outline" disabled={!canProduceShot(episode,activeShot.id)||split.busy||!episode.executionTarget?.confirmed||!!unresolvedProductionRequest(activeShot)} onClick={()=>void split.begin(activeShot.id)}>{split.busy?'正在规划并复核…':'规划长镜连续分段'}</Button>}
            {activeUnit?.executionSlice&&<Button variant="outline" disabled={split.busy} onClick={()=>void split.withdraw(activeShot.id)}>撤回未拍分段</Button>}
            {!!activeUnit?.executionSlice?.partIndex&&<Button variant="outline" disabled={split.busy} onClick={()=>void split.recoverTail(activeShot.id)}>重取前段真实尾帧</Button>}
            <Button variant="ghost" onClick={()=>setSettingsOpen(true)}>查看生成设置</Button>
          </div>
          {activeUnit?.executionSlice&&<p className="text-xs text-muted-foreground">同一物理镜头 · 连续生成 {activeUnit.executionSlice.partIndex+1}/{activeUnit.executionSlice.plan.parts.length}。后段参考前段已核视频的真实尾帧，动作和台词不重演；实际接缝仍需成片评审。</p>}
          {(split.error||activeUnit?.splitTextRequests?.some(r=>r.status!=='returned'))&&<p role="alert" className="text-sm text-warning">{split.error||'分段原调用未确认，请核对调用记录；不会重复提交。'}</p>}
          {activeShot.storyboardSource&&<p className="text-xs text-muted-foreground">首帧来源：{activeShot.continuationSource?'前段真实尾帧':'已审分镜'} · {activeShot.storyboardSource.revisionId}</p>}
          {bindingUnknown&&<p role="alert" className="text-xs text-warning">选帧保存结果未确认，请重新读取生产页，暂勿重复保存。</p>}
          {unresolvedProductionRequest(activeShot)&&<div className="space-y-2 rounded-xl bg-muted p-4"><p className="text-sm">原任务尚未结束或提交结果未知</p><Button variant="outline" onClick={()=>void queryOriginal(activeShot)}>查询原任务</Button><p className="text-xs text-muted-foreground">不会重新提交生成。原请求标识：{unresolvedProductionRequest(activeShot)?.id}</p></div>}
        </div>}
        {shots.filter(s=>s.id===activeShot?.id).map((shot) => {
          const meta = TAKE_LABEL[shot.takeStatus];
          const prevAccepted = acceptedBefore.find((s) => s.index === shot.index - 1);
          const takeCurrent = shotSourceCurrent(episode, shot, episodeAssets, window.location.origin, true, storyboardContext);
          const frameCurrent = shotSourceCurrent(episode, shot, episodeAssets, window.location.origin, false, storyboardContext)&&storyboardBindingCurrent(episode,shot,episodeAssets,window.location.origin,false,storyboardContext);
          const waitingForPrevious = shots.some((s) => s.index < shot.index && (s.takeStatus !== 'accepted' || !shotSourceCurrent(episode, s, episodeAssets, window.location.origin, true, storyboardContext)));
          // 单元里声明的资产引用 → 解析成本集资产的「哪一版」；解析不到版本就如实显示未选版本
          const refChips = (episode.executableUnits?.find((u) => u.id === shot.id)?.assets ?? []).map((a) => {
            const bound = episodeAssets.find((x) => a.label.includes(x.name) || x.name.includes(a.label));
            return {
              id: a.id,
              kind: bound ? KIND_LABEL[bound.kind] : '资产',
              name: bound?.name ?? a.label,
              version: bound?.currentVersion,
            };
          });
          const frames = resolveShotBoundaryFrames(episode, shot.id, resolveTransitionDefault(project?.defaultTransitionMode), episodeAssets, typeof window === 'undefined' ? '' : window.location.origin, storyboardContext);
          const nextShot = frames.nextShot;
          const prevTail = frames.previousTail;
          const tailReady = Boolean(frames.lastFrameUrl);
          const tailBlocking = !nativeFrameModel(episode.executionTarget?.modelCode??'') && frames.needsLastFrame && !tailReady;
          return (
            <div key={shot.id} className="creation-production-result flex flex-col gap-6 rounded-2xl border border-border bg-card p-5">
              <div className="relative h-20 w-32 shrink-0 overflow-hidden rounded-lg border border-border bg-muted">
                {shot.takeVideoUrl ? (
                  <video
                    src={shot.takeVideoUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-cover"
                  />
                ) : shot.takeImageUrl ? (
                  <ZoomImage
                    src={shot.takeImageUrl}
                    alt={`片段 ${shot.index} take`}
                    label={`片段 ${shot.index} · Take 预览`}
                    downloadName={`shot-${shot.index}-take.png`}
                    loading="lazy"
                    decoding="async"
                    className="object-cover"
                  />
                ) : shot.keyframeUrl ? (
                  <ZoomImage
                    src={shot.keyframeUrl}
                    alt={`片段 ${shot.index} 静帧`}
                    label={`片段 ${shot.index} · 静帧${shot.keyframeStatus === 'confirmed' ? '（已确认）' : '（待确认）'}`}
                    downloadName={`shot-${shot.index}-keyframe.png`}
                    loading="lazy"
                    decoding="async"
                    className="object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-2xs text-muted-foreground">
                    {shot.keyframeStatus === 'running' ? (
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                    ) : shot.takeStatus === 'running' ? (
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                    ) : (
                      '未出静帧'
                    )}
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="font-mono text-2xs">片段 {shot.index}</Badge>
                  <span className="rounded bg-accent px-1.5 py-0.5 text-2xs font-medium text-accent-foreground">
                    {shot.shotType}
                  </span>
                  <span className="text-2xs text-muted-foreground">{shot.sceneLabel}</span>
                  <Badge
                    variant={
                      shot.takeStatus === 'accepted' ? 'default' : shot.takeStatus === 'candidate' ? 'outline' : 'secondary'
                    }
                    className="ml-auto font-mono text-2xs"
                  >
                    {meta}
                  </Badge>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">{productionCards(episode,shot.id).map(card=>card.base.location).filter((v,i,a)=>a.indexOf(v)===i).join(' → ')}</p><details className="mt-3 rounded-lg border border-border p-3 text-xs"><summary className="cursor-pointer font-medium">制作指令与技术详情</summary><p className="mt-3 max-h-64 overflow-y-auto whitespace-pre-wrap break-words leading-6 text-muted-foreground">{shot.content}</p></details>

                {/* 评审上下文（系统组织材料，判断权在用户） */}
                <div className="mt-2 grid grid-cols-1 gap-1 rounded-lg border border-border bg-muted/30 p-2 md:grid-cols-3">
                  <div className="flex items-start gap-1.5 text-2xs text-muted-foreground">
                    <FileText className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">剧本引用：</span>
                      <span className="break-words">{productionCards(episode,shot.id).map(card=>card.event.main).filter(Boolean).join(' / ').slice(0,80)||'请查看镜头卡原文'}</span>
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 text-2xs text-muted-foreground">
                    <GitBranch className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">连续性：</span>
                      {prevTail
                        ? `参考片段 ${shot.index - 1} 的真实末帧（同场衔接）`
                        : frames.mode === 'none'
                          ? '独立构图：使用本片段静帧'
                        : frames.sceneCut
                          ? '换场：使用本片段静帧，不继承上一场人物与背景'
                        : prevAccepted
                          ? `承接片段 ${prevAccepted.index} 的计划尾态；真实尾帧未校验`
                          : shot.index === 1
                            ? '首片段：计划首态进入'
                            : '等待上一片段 Take 采纳'}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 text-2xs text-muted-foreground">
                    <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">方案：</span>
                      <span className="truncate">{shot.unitPrompt.slice(0, 40)}…</span>
                    </span>
                  </div>
                </div>

                {refChips.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-2xs text-muted-foreground">引用资产</span>
                    {refChips.map((c) => (
                      <RefChip key={c.id} kind={c.kind} name={c.name} version={c.version} />
                    ))}
                  </div>
                )}
                {shot.keyframeUrl && !frameCurrent && <p className="mt-2 text-xs text-warning">镜头或参考来源已变化，需重新生成静帧；重新确认不能更新旧图来源。</p>}
                {shot.takeVideoUrl && !takeCurrent && <p className="mt-2 text-xs text-warning">此 Take 的参考已过期，仅保留供历史查看，不能作为当前方案的衔接或完成依据。</p>}
                {Boolean(shot.keyframeHistory?.length || shot.takeHistory?.length) && <details className="mt-2 rounded border border-border p-2 text-xs text-muted-foreground"><summary className="cursor-pointer hover:text-foreground">历史结果（静帧 {shot.keyframeHistory?.length ?? 0} / Take {shot.takeHistory?.length ?? 0}）</summary><div className="mt-2 flex flex-wrap gap-2">{shot.keyframeHistory?.map((item, index) => <ZoomImage key={item.url} src={item.url} alt={`历史静帧 ${index + 1}`} label="历史结果，不代表当前参考版本" className="h-20 w-32 rounded object-cover" />)}{shot.takeHistory?.map((item, index) => <a key={item.url} href={item.url} target="_blank" rel="noreferrer" className="rounded border border-border px-3 py-2 text-primary hover:bg-accent">查看历史 Take {index + 1}</a>)}</div></details>}

                {/* 静帧故事板：出视频前的质量闸门——先出一张关键帧，确认后再拍视频 */}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground">
                    <ImageIcon className="h-3 w-3 text-primary" />
                    静帧
                  </span>
                  {/* 静帧只是出片前的闸门：Take 已采纳后就不该再让人确认一次静帧 */}
                  {shot.takeStatus === 'accepted' && takeCurrent ? (
                    <span className="text-2xs text-success">已采纳 Take，静帧闸门已结清</span>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canProduceShot(episode,shot.id) || !!episode.executableUnits?.find(u => u.id === shot.id)?.executionSlice || split.busy || !!unresolvedProductionRequest(shot) || visualSettingsBusy || shot.keyframeStatus === 'running' || episode.status === 'done'}
                        onClick={() => void genKeyframe(shot)}
                      >
                        {shot.keyframeStatus === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        {episode.executableUnits?.find(u => u.id === shot.id)?.executionSlice ? '请从上方选帧' : shot.keyframeStatus === 'running' ? '生成中…' : shot.keyframeUrl ? '重新生成静帧' : '生成静帧'}
                      </Button>
                      {shot.keyframeStatus === 'ready' && (
                        <>
                          <Button type="button" size="sm" disabled={visualSettingsBusy || !frameCurrent} onClick={() => decideKeyframe(shot.id, true)}>
                            <Check className="h-3.5 w-3.5" />
                            确认静帧
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => decideKeyframe(shot.id, false)}>
                            <X className="h-3.5 w-3.5" />
                            退回
                          </Button>
                        </>
                      )}
                      {shot.keyframeStatus === 'confirmed' && (
                        <span className={cn('text-2xs', frameCurrent ? 'text-success' : 'text-warning')}>{frameCurrent ? '静帧已确认（缩略图可点开放大）' : '静帧来源已过期，需重新生成'}</span>
                      )}
                      {!shot.keyframeUrl && shot.keyframeStatus !== 'running' && (
                        <span className="text-2xs text-muted-foreground">先看一眼画面再花钱拍视频</span>
                      )}
                    </>
                  )}
                </div>

                {/* 首尾帧：执行目标里选的衔接方式在这里落成可见的两张图，缺哪张就缺哪张 */}
                {frames.mode === 'first_last_frame' && shot.takeStatus !== 'accepted' && (
                  <div
                    className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5 ${
                      tailBlocking ? 'border-warning/40 bg-warning/5' : 'border-border bg-muted/30'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground">
                      <Film className="h-3 w-3 text-primary" />
                      首尾帧
                    </span>
                    <span className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-2xs">
                      首帧
                      <b className="font-medium text-foreground">
                        {prevTail ? `片段 ${shot.index - 1} 末帧` : `片段 ${shot.index} 静帧`}
                      </b>
                      {prevTail ? (
                        <span className="text-success" title="参考同场景上一片段的真实末帧；实际接缝需评审">✓同场</span>
                      ) : shot.keyframeUrl ? (
                        <span className="text-success">✓</span>
                      ) : (
                        <span className="text-warning">待生成</span>
                      )}
                    </span>
                    {frames.needsLastFrame && nextShot ? (
                      <span className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-2xs">
                        尾帧
                        <b className="font-medium text-foreground">片段 {nextShot.index} 静帧</b>
                        {tailReady ? <span className="text-success">✓</span> : <span className="text-warning">待生成</span>}
                      </span>
                    ) : (
                      <span className="rounded border border-border bg-card px-1.5 py-0.5 text-2xs">
                        {nextShot ? '下一片段换场或人物变化：不混入其静帧' : '末片段：按本片段动作收尾'}
                      </span>
                    )}
                    <span className="text-2xs text-muted-foreground">
                      {tailBlocking ? '需先确认同场景下一片段静帧' : '按标注用途提供画面参考，实际起止构图需评审'}
                    </span>
                  </div>
                )}

                {shot.promptPreparations?.some(r => r.status !== 'returned') ? <p role="alert" className="mt-2 text-sm text-warning">英文整理原调用未确认，请核对调用记录；不会重复提交。</p> : shot.promptPreparations?.at(-1)?.error && <p role="alert" className="mt-2 text-sm text-warning">{shot.promptPreparations.at(-1)!.error}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!canProduceShot(episode,shot.id) || targetBusy || split.busy || !!unresolvedProductionRequest(shot) || visualSettingsBusy || shot.takeStatus === 'running' || (shot.takeStatus === 'accepted' && takeCurrent) || waitingForPrevious || episode.status === 'done' || shot.keyframeStatus !== 'confirmed' || !frameCurrent || tailBlocking}
                    onClick={() => void runShot(shot)}
                    title={
                      shot.keyframeStatus !== 'confirmed'
                        ? '需要先确认静帧'
                        : tailBlocking
                          ? `开启首尾帧：需先给片段 ${nextShot?.index} 出静帧作为尾帧`
                          : undefined
                    }
                  >
                    {shot.takeStatus === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    {shot.takeStatus === 'running' ? '拍摄中…' : waitingForPrevious ? '等待上一片段' : shot.takeStatus === 'candidate' || shot.takeStatus === 'rejected' ? '重新拍摄' : '拍摄视频'}
                  </Button>
                  {shot.takeStatus === 'candidate' && (
                    <>
                      <Button asChild size="sm"><Link to={`/comic/projects/${projectId}/episodes/${episode.id}/review`}>进入成片评审</Link></Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => decide(shot.id, false)}>
                        <X className="h-3.5 w-3.5" />
                        退回
                      </Button>
                      <span className="text-2xs text-muted-foreground">由你评审：表演/情绪/落点/视线/声音，系统不代替判断</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {shots.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">暂无生产片段：确认分镜后会按模型容量自动装箱生成片段清单。</div>
        )}
      </div>

      </div>
      {bindOpen && <ProductionFrameDialog key={activeShot?.id} continuation={!!activeUnit?.executionSlice?.partIndex} firstUrl={frameChoice.patch?.keyframeUrl ?? undefined} context={castChoice.context} previous={activeShot?.frameCastReview} staticEligible={!!activeShot && nativeFrameModel(episode.executionTarget?.modelCode ?? '') && canConfirmStaticEnd(episode, activeShot)} error={frameChoice.error ?? castChoice.error} busy={binding || bindingUnknown} onClose={()=>setBindOpen(false)} onConfirm={(review,staticEnd)=>void bindFrame(review,staticEnd)} />}
      {allAccepted && (
        <div className="rounded-xl border border-success/30 bg-success/5 p-3">
          <div className="flex items-center gap-2">
            <PartyPopper className="h-4 w-4 text-success" />
            <span className="text-xs text-success">全部 Take 已采纳</span>
            <ClipboardCheck className="ml-auto h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-2 rounded-lg border border-border bg-card p-3">
            <div className="mb-1.5 text-xs font-medium">本地状态检查</div>
            <ul className="space-y-1">
              {checks.map((c) => (
                <li key={c.label} className="flex items-start gap-2 text-2xs text-muted-foreground">
                  <span className={c.ok ? 'text-success' : 'text-destructive'}>{c.ok ? '✓' : '✗'}</span>
                  {c.label}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-2xs text-muted-foreground">
              未校验真实视频尾帧衔接、原文 EV/DLG 覆盖与资产文件哈希。此处完成只表示本集本地流程结束。
            </p>
          </div>
          <Button type="button" size="sm" className="mt-2" disabled={!allChecksOk||finishing||episode.status==='done'} onClick={()=>void finish()}>
            完成本集
          </Button>
        </div>
      )}
    </div>
  );
}
