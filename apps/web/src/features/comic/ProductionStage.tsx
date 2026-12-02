// EXPORTS: default ProductionStage
// 视频生产：静帧故事板（先出关键帧确认）→ 逐片段生成 → Take 候选（用户评审，系统不判断质量）
// 评审上下文：剧本引用 / 方案要求 / 连续性 in/out / 上一片段尾帧；全部采纳后制片总检 → 完成本集
// 真实生成：按片段取参考图 → 提交模型中心任务（静帧 modality=image / 视频 modality=video）→ 轮询任务 → 地址回填。
// 任务标 external：完成与否由服务端任务决定，本地 tickAll 不再伪造进度。
// 2026-12-02：单元规划阶段取消，镜头→片段装箱在本页静默完成（buildExecutableUnits），用户只看到「片段 N（时长）」。
import { useEffect, useState } from 'react';
import { Clapperboard, Film, Loader2, Check, X, PartyPopper, ClipboardCheck, FileText, GitBranch, ShieldCheck, Target, Image as ImageIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ZoomImage } from '@/components/ui/image-lightbox';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useTaskStore } from '@/stores/useTaskStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { useRuleTemplateStore } from '@/stores/useRuleTemplateStore';
import { maxUnitSecondsForModel } from '@/config/models/model-catalog';
import { TRANSITION_MODES, resolveTransitionDefault, type TransitionMode } from '@/config/rules/transition-policy';
import { resolveCapacitySeconds } from '@/lib/ruleResolver';
import { buildCoverageRemap } from '@/mocks/assets';
import { buildDirecting, buildExecutableUnits } from '@/mocks/directing';
import { cn } from '@/lib/utils';
import StageModelPicker from '@/features/comic/StageModelPicker';
import { useStageModel } from '@/features/comic/useGatewayModels';
import RefChip from '@/features/comic/asset/RefChip';
import { useShallow } from 'zustand/react/shallow';
import { buildShots } from '@/mocks/shots';
import { api, type ServerTask } from '@/lib/api/client';
import { resolveTaskResult } from '@/features/genworkbench/result-utils';
import { absoluteMediaUrl, buildShotFrameReferences, buildVideoGeneratePayload, checkVideoPromptDirection, referenceAssetsForUnit } from '@/lib/shot-video';
import { buildKeyframePrompt } from '@/lib/keyframe-prompt';
import { extractLastFrameBlob, uploadBoundaryFrame } from '@/lib/tail-frame';
import { buildContractPrompt, resolvePromptContract } from '@/lib/prompt-contract';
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
          patchShot(episodeId, shotId, { takeStatus: 'none' });
          toast.error('生成成功但结果里没有视频地址，请到任务详情查看');
          return;
        }
        patchShot(episodeId, shotId, { takeStatus: 'candidate', takeVideoUrl: url, takeImageUrl: undefined });
        useTaskStore.getState().updateJob(jobId, { status: 'succeeded', progress: 100 });
        toast.success('Take 已生成，请评审');
        return;
      }
      if (task.status === 'failed' || task.status === 'cancelled') {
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
          patchShot(episodeId, shotId, { keyframeStatus: 'none' });
          toast.error('静帧生成成功但结果里没有图片地址，请到任务详情查看');
          return;
        }
        patchShot(episodeId, shotId, { keyframeUrl: url, keyframeStatus: 'ready' });
        useTaskStore.getState().updateJob(jobId, { status: 'succeeded', progress: 100 });
        toast.success('静帧已生成，请确认后再拍摄视频');
        return;
      }
      if (task.status === 'failed' || task.status === 'cancelled') {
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

export default function ProductionStage({ episode, projectId }: { episode: Episode; projectId: string }) {
  const updateEpisode = useEpisodeStore((s) => s.updateEpisode);
  const enqueue = useTaskStore((s) => s.enqueue);
  const updateJob = useTaskStore((s) => s.updateJob);
  const staleCount = useAssetStore((s) => s.assets.filter((a) => a.episodeId === episode.id && a.stale).length);
  // 本集资产：用于把单元里声明的资产引用解析成「哪一版」（未绑定的走琥珀警告）
  const episodeAssets = useAssetStore(useShallow((s) => s.assets.filter((a) => a.episodeId === episode.id)));

  // 自动装箱：镜头→片段（UnitItem）在进入生产页时静默重算，用户不需要理解「单元」这个概念。
  // 分镜/资产变过之后 units 里可能挂着旧镜头；已有生产进度的（拍过/采纳过）不覆盖，避免丢 Take。
  useEffect(() => {
    const hasProgress = (episode.production ?? []).some((s) => s.takeStatus !== 'none' || Boolean(s.keyframeUrl));
    if (!hasProgress) {
      const units = buildExecutableUnits(episode, episode.executionTarget);
      const production = buildShots({ ...episode, executableUnits: units });
      updateEpisode(episode.id, { executableUnits: units, production });
    } else if (!episode.production || episode.production.length === 0) {
      updateEpisode(episode.id, { production: buildShots(episode) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.id]);

  const shots = episode.production ?? [];
  // 生效视频模型：阶段覆盖 → 项目默认 → 网关视频能力首项（code 用于提交，name 只用于展示）
  const { name: videoModelName, code: videoModelCode } = useStageModel('production', 'video', episode.id);
  // 静帧用的图片模型：与资产阶段同一套网关清单（gpt-image-2 等），阶段覆盖键沿用 production
  const { code: keyframeModelCode } = useStageModel('production', 'image', episode.id);
  const allAccepted = shots.length > 0 && shots.every((s) => s.takeStatus === 'accepted');
  const acceptedBefore = shots.filter((s) => s.takeStatus === 'accepted');

  // 制片总检只核对本地状态；真实视频尾帧、剧本覆盖与资产哈希仍需服务端验收。
  // 单元 Prompt 不再要求逐个批准（单元阶段已取消，Prompt 在拍摄时按当前模型自动组装）。
  const checks = [
    { label: `生产片段：${shots.length} 个（由镜头自动装箱）`, ok: shots.length > 0 },
    { label: `Take 采纳：${acceptedBefore.length}/${shots.length} 个已由用户确认`, ok: allAccepted },
    { label: `无 STALE 资产（当前 ${staleCount} 项）`, ok: staleCount === 0 },
  ];
  const allChecksOk = checks.every((c) => c.ok);

  /**
   * 拍摄一个片段：组装提示词与参考图 → 提交模型中心视频任务 → 轮询回填 Take。
   * 不进本地假进度：任务标 external，进度与完成都跟着服务端任务走。
   * 前置：静帧必须已确认（keyframeStatus === 'confirmed'）——静帧是出视频前最便宜的纠错点。
   */
  const runShot = async (shot: Shot) => {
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
      current.some((s) => s.index < shot.index && s.takeStatus !== 'accepted') ||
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
    const unit = episode.executableUnits?.find((u) => u.id === shot.id);
    const project = useProjectStore.getState().projects.find((p) => p.id === projectId);
    // 提示词按「这次真正要投的模型」重新组装，而不是照抄单元里存的那份：
    // 单元可能是按别的模型生成/存下的，格式不同（MiniMax 六段式 vs Seedance 中文结构 vs 通用）。
    const unitCards = (episode.directing ?? []).filter((c) => (unit?.shotIds ?? []).includes(c.id));
    const unitPrompt =
      unitCards.length > 0
        ? buildContractPrompt(resolvePromptContract(modelCode), unitCards, {
            durationSeconds: unit?.durationSeconds ?? target.maxUnitSeconds,
            aspectRatio: project?.aspectRatio,
            hasReferenceImages: unitCards.some((c) => c.refs.characters.length > 0),
            enteringState: unit?.continuity?.in,
          })
        : '';
    const prompt = (unitPrompt || unit?.prompt.text || shot.unitPrompt)?.trim();
    if (!prompt) {
      toast.error('该片段还没有可用提示词，请回到分镜阶段确认镜头卡');
      return;
    }
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    // 衔接模式决定参考图组合。首帧优先级：上一片段已采纳视频的真实末帧（物理连续，零成本）
    // → 本片段静帧（从文字重画，可能有漂移）。尾帧仍是下一片段的静帧。
    // 网关视频契约只认 reference_image_urls（没有 first/last_frame 字段），顺序就是语义：
    // 第 1 张首帧、第 2 张尾帧。尾帧没出就别拍——否则上游会自己编结尾，白花一次钱。
    const mode =
      episode.executionTarget?.transitionMode ??
      resolveTransitionDefault(useProjectStore.getState().projects.find((p) => p.id === projectId)?.defaultTransitionMode);
    const shotIdx = shots.findIndex((s) => s.id === shot.id);
    const nextShot = shots[shotIdx + 1];
    const prevShot = shots[shotIdx - 1];
    const prevTail = prevShot?.takeStatus === 'accepted' ? (prevShot.tailFrameUrl ?? undefined) : undefined;
    if (mode === 'first_last_frame' && nextShot && !nextShot.keyframeUrl) {
      toast.error(
        `已开启首尾帧：尾帧要用片段 ${nextShot.index} 的静帧，请先给它出静帧并确认（否则结尾会被上游自己编）`,
      );
      return;
    }
    const firstFrameUrl = prevTail ?? shot.keyframeUrl ?? undefined;
    const refs = buildShotFrameReferences({
      firstFrameUrl,
      lastFrameUrl: mode === 'first_last_frame' ? (nextShot?.keyframeUrl ?? undefined) : undefined,
      assetUrls: referenceAssetsForUnit(unit, episodeAssets).map((a) => a.url),
      origin,
    });
    if (refs.length === 0) {
      toast.error('该片段没有可用参考图：请先在资产阶段生成本集素材（占位图不能当参考图）');
      return;
    }

    const lint = checkVideoPromptDirection(prompt);
    // 只缺「运动方向」这类单项不打扰（很多静态对话镜头本来就没有位移），两项以上才提醒
    if (lint.missing.length >= 2) {
      toast.warning(`提示词缺 ${lint.missing.join('、')}，上游可能自己选机位（本次仍会提交）`);
    }

    const payload = buildVideoGeneratePayload({
      modelCode,
      prompt,
      durationSeconds: unit?.durationSeconds ?? target.maxUnitSeconds,
      aspect: project?.aspectRatio,
      referenceImageUrls: refs,
      metadata: {
        product: 'comic',
        project_id: projectId,
        episode_id: episode.id,
        shot_id: shot.id,
      },
    });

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
    patchShot(episode.id, shot.id, { takeStatus: 'running' });

    try {
      const res = await api.generate(payload);
      const taskId = (res as { task_id?: string }).task_id;
      if (!taskId) {
        const error = (res as { error?: string }).error ?? '未拿到任务 id';
        updateJob(jobId, { status: 'failed', error });
        patchShot(episode.id, shot.id, { takeStatus: 'none' });
        toast.error(`拍摄失败：${error}`);
        return;
      }
      updateJob(jobId, { taskId });
      void pollVideoTask(taskId, jobId, episode.id, shot.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '提交失败';
      updateJob(jobId, { status: 'failed', error: message });
      patchShot(episode.id, shot.id, { takeStatus: 'none' });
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
    if (shot.keyframeStatus === 'running') return;
    if (useTaskStore.getState().jobs.some((j) => j.shotId === shot.id && j.kind === 'image' && ['queued', 'running'].includes(j.status))) return;

    const unit = episode.executableUnits?.find((u) => u.id === shot.id);
    const unitCards = ((episode.directing ?? []) as ShotCard[]).filter((c) => (unit?.shotIds ?? []).includes(c.id));
    if (unitCards.length === 0) {
      toast.error('该片段没有关联镜头卡，请回到分镜阶段检查');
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
    const refAssets = referenceAssetsForUnit(unit, episodeAssets);
    const refs = buildShotFrameReferences({ assetUrls: refAssets.map((a) => a.url), origin });
    if (refs.length === 0) {
      toast.error('没有可用参考图：请先在资产阶段生成角色/场景图（静帧靠参考图保持一致性）');
      return;
    }
    const captions = refs
      .map((abs, i) => {
        const hit = refAssets.find((a) => absoluteMediaUrl(a.url, origin) === abs);
        return hit ? { index: i + 1, kind: hit.kind, name: hit.name } : null;
      })
      .filter((c): c is { index: number; kind: string; name: string } => Boolean(c));

    const prompt = buildKeyframePrompt(unitCards, shot.shotType, captions);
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
    patchShot(episode.id, shot.id, { keyframeStatus: 'running' });
    try {
      const genRes = await api.generate({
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
      const taskId = (genRes as { task_id?: string }).task_id;
      if (!taskId) {
        const error = (genRes as { error?: string }).error ?? '未拿到任务 id';
        updateJob(jobId, { status: 'failed', error });
        patchShot(episode.id, shot.id, { keyframeStatus: 'none' });
        toast.error(`静帧提交失败：${error}`);
        return;
      }
      updateJob(jobId, { taskId });
      void pollKeyframeTask(taskId, jobId, episode.id, shot.id);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '提交失败';
      updateJob(jobId, { status: 'failed', error: message });
      patchShot(episode.id, shot.id, { keyframeStatus: 'none' });
      toast.error(`静帧提交失败：${message}`);
    }
  };

  /** 静帧确认/退回：确认后才解锁视频拍摄；退回后可重新生成静帧。 */
  const decideKeyframe = (shotId: string, confirmed: boolean) => {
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
    const base = useEpisodeStore.getState().getEpisode(episode.id)?.production ?? shots;
    const target = base.find((s) => s.id === shotId);
    updateEpisode(episode.id, {
      production: base.map((s) => (s.id === shotId ? { ...s, takeStatus: accept ? 'accepted' : 'rejected' } : s)),
    });
    if (!accept || !target?.takeVideoUrl) {
      toast.info('已退回，可重新拍摄');
      return;
    }
    toast.success(`已采纳 Take ${shotId}`);
    // 边界帧流水线：采纳即抽本片段视频末帧并上传为资产，供下一片段当首帧。
    // 抽帧/上传任一步失败都不影响采纳本身——下一片段退回「静帧首帧」模式即可。
    if (!target.tailFrameUrl) {
      const origin = typeof window === 'undefined' ? '' : window.location.origin;
      const blob = await extractLastFrameBlob(target.takeVideoUrl, origin);
      if (!blob) return;
      const url = await uploadBoundaryFrame({ projectId, episodeId: episode.id, shotIndex: target.index, blob });
      if (url) {
        // 只写当前片段自己的 tailFrameUrl（键级合并持久化），避免旧副本整段回写丢帧
        const latest = useEpisodeStore.getState().getEpisode(episode.id)?.production ?? [];
        updateEpisode(episode.id, {
          production: latest.map((s) => (s.id === shotId ? { ...s, tailFrameUrl: url } : s)),
        });
        toast.success(`片段 ${target.index} 末帧已抽取，下一片段首帧将使用它保持接缝连续`);
      }
    }
  };

  const finish = () => {
    if (!allChecksOk) return;
    updateEpisode(episode.id, { stage: 'done', status: 'done' });
    useProjectStore.getState().recomputeProgress(projectId);
    toast.success('本集已完成，项目进度已更新');
  };

  // 生效视频模型：阶段覆盖 → 项目默认 → 网关视频能力首项（A：选项只来自网关清单）
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));

  // 提示词格式：按当前视频模型的官方格式（MiniMax H3 六段式 / Seedance 中文结构 / 通用自然语言）
  const videoPromptContract = resolvePromptContract(videoModelCode || videoModelName);
  const [transitionMode, setTransitionMode] = useState<TransitionMode>(() =>
    episode.executionTarget?.transitionMode ?? resolveTransitionDefault(project?.defaultTransitionMode),
  );
  // 真正生效的衔接模式：执行目标锁定后以锁定值为准（拍摄时的参考图组合按它算）
  const frameMode: TransitionMode =
    episode.executionTarget?.transitionMode ?? resolveTransitionDefault(project?.defaultTransitionMode);

  const lockTarget = () => {
    if (!videoModelName) {
      toast.error('未找到可用的视频生成模型，请先在模型配置启用视频模型');
      return;
    }
    const target: ExecutionTarget = {
      model: videoModelName,
      modelCode: videoModelCode,
      maxUnitSeconds: maxUnitSecondsForModel(videoModelName),
      deliveryMethod: 'model',
      transitionMode,
      confirmed: true,
    };
    const remap = buildCoverageRemap(
      episode,
      target,
      { maxUnitSeconds: resolveCapacitySeconds(project ?? { ruleOverrides: undefined }, useRuleTemplateStore.getState().templates) },
    );
    const interp = episode.interpretation;
    // 换模型/容量：重新拆镜（镜头卡数随模型容量：15s→12 镜、30s→8 镜；创作层基调保留，导演可再编辑）
    const nextDirecting = buildDirecting(episode, target);
    updateEpisode(episode.id, {
      executionTarget: target,
      interpretation: interp ? { ...interp, coverage: remap.coverage, capacityNote: remap.capacityNote } : undefined,
      executableUnits: buildExecutableUnits(episode, target),
      directing: nextDirecting,
      production: buildShots({ ...episode, executableUnits: buildExecutableUnits(episode, target) }),
    });
    toast.success(`执行目标已锁定：${videoModelName}（单元上限 ${target.maxUnitSeconds}s）`);
    toast.info('已按新容量重映射单元与镜头数；创作层（基调/场次/剪辑）保留，容量相关项待复核');
  };

  const resetTarget = () => {
    updateEpisode(episode.id, { executionTarget: undefined });
    setTransitionMode(resolveTransitionDefault(project?.defaultTransitionMode));
    toast.info('执行目标已重置，请重新确认');
  };

  return (
    <div className="space-y-3">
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
            hint="决定单元时长上限，可随时更换并重新确认"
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
          <Button type="button" size="sm" variant="outline" onClick={resetTarget}>
            重置
          </Button>
          <Button type="button" size="sm" onClick={lockTarget}>
            <Target className="h-3.5 w-3.5" />
            {episode.executionTarget?.confirmed ? '重新确认执行目标' : '确认执行目标'}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Clapperboard className="h-4 w-4 text-primary" />
        <span className="text-sm font-medium">视频生产</span>
        <span className="text-2xs text-muted-foreground">
          每个片段先确认静帧再拍视频（静帧是便宜的纠错点）。拍摄会真实提交给模型中心并产生费用。
        </span>
      </div>

      <div className="space-y-3">
        {shots.map((shot) => {
          const meta = TAKE_LABEL[shot.takeStatus];
          const prevAccepted = acceptedBefore.find((s) => s.index === shot.index - 1);
          const waitingForPrevious = shots.some((s) => s.index < shot.index && s.takeStatus !== 'accepted');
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
          // 首尾帧状态（执行目标里选的衔接模式）：首帧优先用上一片段已采纳视频的真实末帧
          // （边界帧，物理连续），没有才退回本片段静帧；尾帧=下一片段静帧。
          // 这是这次真正会传给上游的参考图组合，所以必须在卡片上看得见，而不是藏在执行目标里。
          const shotIdx = shots.findIndex((s) => s.id === shot.id);
          const nextShot = shots[shotIdx + 1];
          const prevShot = shots[shotIdx - 1];
          const prevTail = prevShot?.takeStatus === 'accepted' ? prevShot.tailFrameUrl : undefined;
          const tailReady = Boolean(nextShot?.keyframeUrl);
          const tailBlocking = frameMode === 'first_last_frame' && Boolean(nextShot) && !tailReady;
          return (
            <div key={shot.id} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:flex-row">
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
                <div className="mt-1 text-xs">{shot.content}</div>

                {/* 评审上下文（系统组织材料，判断权在用户） */}
                <div className="mt-2 grid grid-cols-1 gap-1 rounded-lg border border-border bg-muted/30 p-2 md:grid-cols-3">
                  <div className="flex items-start gap-1.5 text-2xs text-muted-foreground">
                    <FileText className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">剧本引用：</span>
                      <span className="break-words">{shot.content.slice(0, 40)}…（演示草稿，非原文引用）</span>
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 text-2xs text-muted-foreground">
                    <GitBranch className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">连续性：</span>
                      {prevTail
                        ? `承接片段 ${shot.index - 1} 的真实末帧（物理连续）`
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

                {/* 静帧故事板：出视频前的质量闸门——先出一张关键帧，确认后再拍视频 */}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground">
                    <ImageIcon className="h-3 w-3 text-primary" />
                    静帧
                  </span>
                  {/* 静帧只是出片前的闸门：Take 已采纳后就不该再让人确认一次静帧 */}
                  {shot.takeStatus === 'accepted' ? (
                    <span className="text-2xs text-success">已采纳 Take，静帧闸门已结清</span>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={shot.keyframeStatus === 'running' || episode.status === 'done'}
                        onClick={() => void genKeyframe(shot)}
                      >
                        {shot.keyframeStatus === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        {shot.keyframeStatus === 'running' ? '生成中…' : shot.keyframeUrl ? '重新生成静帧' : '生成静帧'}
                      </Button>
                      {shot.keyframeStatus === 'ready' && (
                        <>
                          <Button type="button" size="sm" onClick={() => decideKeyframe(shot.id, true)}>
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
                        <span className="text-2xs text-success">静帧已确认（缩略图可点开放大）</span>
                      )}
                      {!shot.keyframeUrl && shot.keyframeStatus !== 'running' && (
                        <span className="text-2xs text-muted-foreground">先看一眼画面再花钱拍视频</span>
                      )}
                    </>
                  )}
                </div>

                {/* 首尾帧：执行目标里选的衔接方式在这里落成可见的两张图，缺哪张就缺哪张 */}
                {frameMode === 'first_last_frame' && shot.takeStatus !== 'accepted' && (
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
                        <span className="text-success" title="上一片段已采纳视频的真实末帧，接缝物理连续">✓连续</span>
                      ) : shot.keyframeUrl ? (
                        <span className="text-success">✓</span>
                      ) : (
                        <span className="text-warning">待生成</span>
                      )}
                    </span>
                    {nextShot ? (
                      <span className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-2xs">
                        尾帧
                        <b className="font-medium text-foreground">片段 {nextShot.index} 静帧</b>
                        {tailReady ? <span className="text-success">✓</span> : <span className="text-warning">待生成</span>}
                      </span>
                    ) : (
                      <span className="rounded border border-border bg-card px-1.5 py-0.5 text-2xs">
                        末片段：无尾帧，只按首帧收尾
                      </span>
                    )}
                    <span className="text-2xs text-muted-foreground">
                      {tailBlocking ? '尾帧没出就别拍：否则结尾会被上游自己编' : '上游按「首帧→尾帧」顺序收到这两张图'}
                    </span>
                  </div>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={shot.takeStatus === 'running' || shot.takeStatus === 'accepted' || waitingForPrevious || episode.status === 'done' || shot.keyframeStatus !== 'confirmed' || tailBlocking}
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
                      <Button type="button" size="sm" onClick={() => decide(shot.id, true)}>
                        <Check className="h-3.5 w-3.5" />
                        采纳 Take
                      </Button>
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
          <Button type="button" size="sm" className="mt-2" disabled={!allChecksOk} onClick={finish}>
            完成本集
          </Button>
        </div>
      )}
    </div>
  );
}
