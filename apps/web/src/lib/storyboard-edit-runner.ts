import { api, ApiError, type ServerTask } from './api/client';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { taskImageUrl } from '@/hooks/task-results';
import { activeStoryboardTasks, storyboardGenerationContext } from './storyboard-generation-runner';
import { generatedFrameFromAsset, storyboardReferences, storyboardRevisionCurrent, storyboardTransportUrl } from './storyboard-generation';
import { latestStoryboard } from './storyboard-review';
import { addStoryboardEditCandidate, storyboardEditPending, storyboardEditPrompt, storyboardTaskFailureUnknown } from './storyboard-edit';
import { sameJson } from './scene-look-persistence';
import { planningJsonKey, samePlanningJsonKey } from './planning-json-key';
import type { StoryboardEditIntent, StoryboardFrame, StoryboardRegion } from '@/types/storyboard-review';

export interface StoryboardEditInput {
  baseRevisionId: string; pose: 'start' | 'end'; annotated: StoryboardFrame;
  region: StoryboardRegion; instruction: string; preserve: string;
}
type Context = ReturnType<typeof storyboardGenerationContext>;
function basis(c: Context, origin: string) {
  return planningJsonKey([c.token, latestStoryboard(c.card), c.style, c.project.aspectRatio,
    c.card.storyboardReview?.endPlan, c.card.storyboardReview?.frameReferences,
    c.episode.executionTarget?.sceneLooks?.[c.card.sceneId], storyboardReferences(c.card, c.assets, origin)]);
}
function requestId(task: ServerTask): unknown {
  try {
    const payload = typeof task.intent_payload === 'string' ? JSON.parse(task.intent_payload) : task.intent_payload;
    return payload?.metadata?.storyboard_edit_request_id;
  } catch { return undefined; }
}
function assertMedia(frames: StoryboardFrame[], assets: Awaited<ReturnType<typeof api.listAssets>>['items']) {
  for (const frame of frames) {
    const media = assets.find(item => item.id === frame.assetId);
    if (!media || media.sha256 !== frame.sha256 || !media.content_type.startsWith('image/')
      || frame.url !== `/api/v1/assets/${frame.assetId}/content`) throw new Error('修订图片资产或摘要已变化，请重新读取');
  }
}

/** 单帧新意图先持久化；query从不发generate，也不自动替换审核版本。 */
export async function runStoryboardEdit(episodeId: string, shotId: string, mode: 'new' | 'query' | 'continue', modelCode: string, origin: string, input?: StoryboardEditInput) {
  const key = `${episodeId}:${shotId}`;
  if (activeStoryboardTasks.has(key)) throw new Error('本镜图片任务正在处理，请等待原任务');
  activeStoryboardTasks.add(key);
  try {
    const context = () => storyboardGenerationContext(episodeId, shotId);
    let current = context();
    let intent = current.card.storyboardReview?.editIntent;
    const save = async (value: StoryboardEditIntent, archive = false) => {
      const latest = context();
      const review = latest.card.storyboardReview ?? { revisions: [] };
      if (review.editIntent && review.editIntent.id !== value.id && review.editIntent.id !== intent?.id) throw new Error('本镜修订任务已变化，请重新读取');
      await useEpisodeStore.getState().saveStoryboardReview(episodeId, shotId, { ...review, editIntent: value,
        ...(archive && review.editIntent ? { editHistory: [...(review.editHistory ?? []), review.editIntent] } : {}) });
      intent = value;
    };
    if (mode === 'new') {
      if (!input || !modelCode) throw new Error('缺少修订内容或图片模型');
      const prompt = storyboardEditPrompt(input.pose, input.region, input.instruction, input.preserve);
      if (storyboardEditPending(current.card.storyboardReview)) throw new Error('旧修订未解决，请先查询原任务');
      const g = current.card.storyboardReview?.generation;
      if (g && !g.published && [g.start, g.end].some(f => ['ready', 'submitting', 'running', 'unknown'].includes(f.status))) throw new Error('原起止图任务未完成，请先处理原任务');
      if (!await useAssetStore.getState().loadAssetsFromServer(current.episode.projectId, episodeId)) throw new Error('参考资产读取失败');
      current = context();
      const base = latestStoryboard(current.card);
      const original = base?.[input.pose];
      if (!base || base.id !== input.baseRevisionId || !original
        || !storyboardRevisionCurrent(current.episode, current.card, current.source, current.assets, current.style, current.project.aspectRatio)) throw new Error('修订基底已变化或过期，请重新打开修订');
      const token = basis(current, origin);
      const refs = storyboardReferences(current.card, current.assets, origin);
      assertMedia([original, input.annotated], (await api.listAssets(current.episode.projectId)).items);
      if (!samePlanningJsonKey(basis(context(), origin), token)) throw new Error('上传期间修订依据已变化，请重新核对');
      await save({ id: crypto.randomUUID(), createdAt: Date.now(), baseRevisionId: base.id, shotToken: current.token,
        basisToken: token, pose: input.pose, original, annotated: input.annotated, region: input.region,
        instruction: input.instruction.trim(), preserve: input.preserve.trim(), modelCode, aspectRatio: current.project.aspectRatio,
        context: base.generated?.context ?? { style: current.style, aspectRatio: current.project.aspectRatio,
          references: refs.references, endPlan: current.card.storyboardReview?.endPlan, frameReferences: current.card.storyboardReview?.frameReferences,
          sceneLook: current.episode.executionTarget?.sceneLooks?.[current.card.sceneId] },
        missingReferences: [...new Set([...(base.generated?.missingReferences ?? []), ...refs.missingReferences])],
        frame: { requestId: crypto.randomUUID(), prompt, status: 'ready' } }, true);
    }
    if (!intent) throw new Error('没有可查询的局部修订任务');
    if (intent.candidateRevisionId) return;
    const assertCurrent = async () => {
      if (!samePlanningJsonKey(intent!.basisToken, basis(context(), origin))) throw new Error('原文、参考或基底已变化；原任务保留，不能绑定为当前候选');
      assertMedia([intent!.original, intent!.annotated], (await api.listAssets(current.episode.projectId)).items);
      if (!samePlanningJsonKey(intent!.basisToken, basis(context(), origin))) throw new Error('回读期间修订依据已变化');
    };
    let frame = intent.frame;
    if (frame.status === 'failed') throw new Error(frame.error || '原修订任务明确失败；重新修订将是新调用');
    if (['submitting', 'unknown'].includes(frame.status) && !frame.taskId) {
      const tasks = await api.listTasks(undefined, 'image');
      const matches = tasks.items.filter(t => t.project_id === current.episode.projectId && t.episode_id === episodeId && requestId(t) === frame.requestId);
      if (matches.length !== 1) throw new Error('尚未找到唯一原修订任务，保留原请求，不自动重发');
      frame = { ...frame, taskId: matches[0].id, status: 'running', error: undefined };
      await save({ ...intent, frame });
    }
    if (frame.status === 'ready') {
      if (mode === 'query') return;
      await assertCurrent();
      await save({ ...intent, frame: { ...frame, status: 'submitting' } });
      try { await assertCurrent(); }
      catch (cause) { await save({ ...intent, frame }); throw cause; }
      try {
        const response = await api.generate({ modelId: intent.modelCode, modality: 'image', mode: 'image-to-image',
          input: { prompt: frame.prompt, reference_images: [intent.original, intent.annotated].map(ref => ({ url: storyboardTransportUrl(ref.url, origin), role: 'style' })) },
          parameters: { aspect_ratio: intent.aspectRatio, n: 1 }, metadata: { product: 'comic', feature: 'storyboard-local-edit',
            project_id: current.episode.projectId, episode_id: episodeId, shot_id: shotId, storyboard_edit_request_id: frame.requestId, storyboard_edit_intent_id: intent.id, storyboard_pose: intent.pose } });
        if (!('task_id' in response) || typeof response.task_id !== 'string') throw new Error('未取得原修订任务ID');
        frame = { ...frame, status: 'running', taskId: response.task_id };
        await save({ ...intent, frame });
      } catch (cause) {
        if (!frame.taskId) await save({ ...intent, frame: { ...frame, status: cause instanceof ApiError && cause.status >= 400 && cause.status < 500 ? 'failed' : 'unknown', error: cause instanceof Error ? cause.message : '提交结果未知' } });
        throw cause;
      }
    }
    if (!frame.frame) {
      const task = await api.getTask(frame.taskId!);
      if (task.status === 'failed' || task.status === 'cancelled') {
        const error = task.error || '原修订任务失败或取消';
        await save({ ...intent, frame: { ...frame, status: storyboardTaskFailureUnknown(error) ? 'unknown' : 'failed', error } });
        throw new Error(error);
      }
      if (task.status !== 'succeeded') return;
      const url = taskImageUrl(task);
      const id = url && /\/api\/v1\/assets\/(ast_[\w-]+)\/content$/.exec(new URL(url, origin).pathname)?.[1];
      const assets = await api.listAssets(current.episode.projectId);
      const media = assets.items.find(a => a.id === id);
      if (!id || !media) throw new Error('任务图片尚未交付固定资产，请查询原任务');
      frame = { ...frame, status: 'succeeded', frame: generatedFrameFromAsset(media, id), error: undefined };
      await save({ ...intent, frame });
    }
    await assertCurrent();
    const latest = context();
    if (!sameJson(latest.card.storyboardReview?.editIntent, intent)) throw new Error('修订任务已变化，请重新读取');
    await useEpisodeStore.getState().saveStoryboardReview(episodeId, shotId, addStoryboardEditCandidate(latest.card, latest.source, intent));
  } finally { activeStoryboardTasks.delete(key); }
}
