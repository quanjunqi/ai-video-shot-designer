import { assertStoryboardEndPlan, endPlanUsesSceneLayout } from './storyboard-end-plan';
import { projectLookPrompt, projectLookReference } from '@/lib/project-look';
import { api, ApiError, type ServerTask } from '@/lib/api/client';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { useStyleStore } from '@/stores/useStyleStore';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { taskImageUrl } from '@/hooks/task-results';
import { latestStoryboard, shotReviewToken } from './storyboard-review';
import { sameJson } from './scene-look-persistence';
import { buildStoryboardFramePrompt, generatedFrameFromAsset, storyboardReferences, storyboardReferencesCurrent, storyboardTransportUrl, storyboardRevisionCurrent, uniqueStoryboardReferences, storyboardFrameReferences } from './storyboard-generation';
import { assertFrameReferencePlan, assertFrameReferenceMedia } from './storyboard-frame-references';
import { buildVideoReferencePlan } from './shot-video';
import type { StoryboardGeneration, StoryboardGenerationFrame } from '@/types/storyboard-review';
import { storyboardEditPending, storyboardTaskFailureUnknown } from './storyboard-edit';

export const activeStoryboardTasks = new Set<string>();
const pause = () => new Promise(resolve => setTimeout(resolve, 5000));

export function storyboardGenerationContext(episodeId: string, shotId: string) {
  const episode = useEpisodeStore.getState().getEpisode(episodeId);
  const card = episode?.directing?.find(item => item.id === shotId);
  const project = episode && useProjectStore.getState().getProject(episode.projectId);
  if (!episode || !card || !project) throw new Error('项目或镜头尚未加载');
  const source = getEpisodeScriptText(episode, project.sourceVersions, project.currentSourceVersion);
  const assets = useAssetStore.getState().assets.filter(item => item.episodeId === episodeId);
  const styleEntry = useStyleStore.getState().styles.find(item => item.id === project.styleId);
  const style = projectLookPrompt(project, styleEntry);
  return { episode, card, project, source, assets, style, token: shotReviewToken(card, source) };
}
const context = storyboardGenerationContext;


function referenceInstruction(set: import('@/types/storyboard-review').StoryboardFrameReferenceSet | undefined): string {
  return set?.instruction?.trim() ? `\n【用户补充说明】${set.instruction.trim()}\n补充说明不得覆盖本时点镜头事实、人物身份或道具数量。` : '';
}

/** 预览与新任务共用同一参考筛选及提示词编译，不发起模型调用。 */
export function prepareStoryboardGeneration(current: ReturnType<typeof storyboardGenerationContext>, origin: string) {
  const endPlan = current.card.storyboardReview?.endPlan;
  const frameReferences = current.card.storyboardReview?.frameReferences;
  assertFrameReferencePlan(current.card, current.source, frameReferences);
  assertStoryboardEndPlan(current.card, endPlan);
  const { references: rawReferences, missingReferences } = storyboardReferences(current.card, current.assets, origin);
  let references = rawReferences;
  let sceneAnchor: StoryboardGeneration['sceneAnchor'];
  if (!references.some(ref => ref.kind === 'scene') && (frameReferences?.start?.mode === 'composition' || frameReferences?.end?.mode === 'composition' || !frameReferences?.start || !frameReferences?.end)) {
    const prior = current.episode.directing!.filter(card => card.sceneId === current.card.sceneId && card.index < current.card.index).reverse()
      .find(card => storyboardRevisionCurrent(current.episode, card, current.source, current.assets, current.style, current.project.aspectRatio));
    const priorFrame = prior && latestStoryboard(prior);
    if (priorFrame) {
      references.push({ url: new URL(priorFrame.start.url, origin).href, kind: 'scene', name: '本场已生成的空间与材质基准（不复制人物和姿态）' });
      sceneAnchor = { shotId: prior!.id, revisionId: priorFrame.id };
    }
  }
  const lookReference = projectLookReference(current.project);
  if (lookReference) references.push({ url: new URL(lookReference, origin).href, kind: 'style', name: '项目画风（仅成像与上色，不复制构图）' });
  const sceneLook = current.episode.executionTarget?.sceneLooks?.[current.card.sceneId];
  if (sceneLook?.enabled && current.card.refs.endScene && current.card.refs.endScene !== current.card.refs.scene) throw new Error('跨空间镜头不能共用单场质感基准，请先关闭该基准或进一步拆镜');
  if (sceneLook?.enabled) references.push({ url: new URL(sceneLook.url, origin).href, kind: 'style', name: sceneLook.name });
  references = uniqueStoryboardReferences(references, origin);
  if (references.length > 8) throw new Error('参考图超过8张，无法为结束图保留起始画面，请先精简镜头');
  if (endPlanUsesSceneLayout(current.card, endPlan) && !frameReferences?.end && !references.some(ref => ref.kind === 'scene' && ref.name.split('；兼作')[0] === current.card.refs.endScene)) throw new Error('跨空间结束图计划缺少已确认的终点场景基准');
  const frameContext = { references, endPlan, frameReferences };
  const startRefs = storyboardFrameReferences(current.card, frameContext, 'start', origin).map((ref, index) => ({ ...ref, index: index + 1 }));
  const endRefs = storyboardFrameReferences(current.card, frameContext, 'end', origin).map((ref, index) => ({ ...ref, index: index + 1 }));
  if (startRefs.length > 8 || endRefs.length > 8) throw new Error('本时点参考图超过8张，请精简参考后再生成');
  const startPrompt = buildStoryboardFramePrompt(current.card, 'start', startRefs, current.style, current.source) + referenceInstruction(frameReferences?.start);
  // 在任何收费请求前检查结束状态是否可编译。
  const endPrompt = buildStoryboardFramePrompt(current.card, 'end', [...endRefs, ...(!frameReferences?.end && !endPlanUsesSceneLayout(current.card, endPlan) ? [{ index: endRefs.length + 1, kind: 'composition', name: '本镜起始画面' }] : [])], current.style, current.source, endPlan) + referenceInstruction(frameReferences?.end);
  return { references, missingReferences, sceneAnchor, sceneLook, startRefs, endRefs, startPrompt, endPrompt, endUsesStart: !frameReferences?.end && !endPlanUsesSceneLayout(current.card, endPlan) };
}

function taskRequestId(task: ServerTask): unknown {
  try {
    const payload = typeof task.intent_payload === 'string' ? JSON.parse(task.intent_payload) : task.intent_payload;
    return payload?.metadata?.storyboard_request_id;
  } catch { return undefined; }
}

/** 先保存提交意图；/generate当前无客户端幂等保障，提交未知只查原请求标识，不重发。 */
export async function runStoryboardGeneration(episodeId: string, shotId: string, mode: 'new' | 'end' | 'replace-end' | 'continue' | 'query', modelCode: string, origin: string, reason: string) {
  const key = `${episodeId}:${shotId}`;
  if (activeStoryboardTasks.has(key)) throw new Error('本镜生成正在进行，请等待原任务');
  activeStoryboardTasks.add(key);
  try {
    let current = context(episodeId, shotId);
    let generation = current.card.storyboardReview?.generation;
    const save = async (value: StoryboardGeneration, archived?: StoryboardGeneration) => {
      const latest = context(episodeId, shotId);
      const review = latest.card.storyboardReview ?? { revisions: [] };
      if (review.generation && review.generation.id !== value.id && review.generation.id !== generation?.id) throw new Error('本镜已存在另一组生成任务，请重新读取');
      await useEpisodeStore.getState().saveStoryboardReview(episodeId, shotId, { ...review, generation: value, ...(archived ? { generationHistory: [...(review.generationHistory ?? []).filter(g => g.id !== archived.id), archived] } : {}) });
      generation = value;
    };
    const replacingEnd = mode === 'replace-end';
    if (mode === 'new' || mode === 'end' || replacingEnd) {
      if (storyboardEditPending(current.card.storyboardReview)) throw new Error('局部修订任务尚未解决，请先查询原任务');
      if (!replacingEnd && generation && [generation.start, generation.end].some(frame => ['submitting', 'running', 'unknown'].includes(frame.status))) throw new Error('旧任务仍在运行或结果未知，请先查询原任务');
      if (!modelCode) throw new Error('没有可用图片模型');
      if (!reason.trim()) throw new Error('请填写本次生成原因');
      const loaded = await useAssetStore.getState().loadAssetsFromServer(current.episode.projectId, episodeId);
      if (!loaded) throw new Error('参考资产读取失败，请先重新读取，不能把失败当成没有参考图');
      current = context(episodeId, shotId);
      let reusedStart: StoryboardGenerationFrame | undefined;
      if (mode === 'end') {
        const selected = latestStoryboard(current.card);
        if (!selected?.start || !storyboardRevisionCurrent(current.episode, current.card, current.source, current.assets, current.style, current.project.aspectRatio, new Set(), true)) throw new Error('没有当前有效的起始图，请先核对原文、调度与参考版本');
        const media = (await api.listAssets(current.episode.projectId)).items.find(item => item.id === selected.start.assetId);
        if (!media || media.sha256 !== selected.start.sha256 || !media.content_type.startsWith('image/') || selected.start.url !== `/api/v1/assets/${media.id}/content`) throw new Error('起始图固定资产无效，无法保留有效起始图');
        reusedStart = generation?.published && sameJson(generation.start.frame, selected.start) ? generation.start
          : { requestId: `reused-${selected.id}`, prompt: '复用当前已选择起始图，不新增起始图调用', status: 'succeeded', frame: selected.start };
      }
      if (replacingEnd && (!generation || generation.published || generation.start.status !== 'succeeded' || !generation.start.frame
        || !['unknown', 'failed'].includes(generation.end.status) || generation.shotToken !== current.token
        || generation.style !== current.style || generation.aspectRatio !== current.project.aspectRatio
        || !storyboardReferencesCurrent(generation, current.assets) || generation.sceneAnchor
        || !sameJson(generation.sceneLook, current.episode.executionTarget?.sceneLooks?.[current.card.sceneId])
        || !sameJson(generation.frameReferences, current.card.storyboardReview?.frameReferences)
        || !sameJson(generation.endPlan, current.card.storyboardReview?.endPlan))) throw new Error('无法保留原起始图：原任务未明确中断，或镜头/参考依据已变化，请先查询并核对');
      const archived = replacingEnd ? structuredClone(generation!) : undefined;
      const endPlan = current.card.storyboardReview?.endPlan;
      const frameReferences = current.card.storyboardReview?.frameReferences;
      assertFrameReferencePlan(current.card, current.source, frameReferences);
      if (frameReferences) assertFrameReferenceMedia(frameReferences, (await api.listAssets(current.episode.projectId)).items);
      assertStoryboardEndPlan(current.card, endPlan);
      const { references, missingReferences, sceneAnchor, sceneLook, startPrompt, endPrompt } = prepareStoryboardGeneration(current, origin);
      await save({ id: crypto.randomUUID(), createdAt: Date.now(), shotToken: current.token, modelCode, aspectRatio: current.project.aspectRatio, style: current.style, sceneLook, sceneAnchor, endPlan, frameReferences, reason: reason.trim(), references, missingReferences,
        start: mode === 'end' ? reusedStart! : replacingEnd ? generation!.start : { requestId: crypto.randomUUID(), prompt: startPrompt, status: 'ready' },
        end: { requestId: crypto.randomUUID(), prompt: endPrompt, status: 'ready' } }, archived);
    }
    if (!generation) throw new Error('本镜没有可恢复的生成任务');
    const assertCurrentSnapshot = () => {
      const latest = context(episodeId, shotId);
      const anchor = generation!.sceneAnchor;
      const anchorCard = anchor && latest.episode.directing?.find(card => card.id === anchor.shotId && card.sceneId === latest.card.sceneId);
      const anchorCurrent = !anchor || (anchorCard && latestStoryboard(anchorCard)?.id === anchor.revisionId && storyboardRevisionCurrent(latest.episode, anchorCard, latest.source, latest.assets, latest.style, latest.project.aspectRatio));
      assertFrameReferencePlan(latest.card, latest.source, generation!.frameReferences);
      if (!sameJson(latest.card.storyboardReview?.frameReferences, generation!.frameReferences) || !sameJson(latest.card.storyboardReview?.endPlan, generation!.endPlan) || latest.token !== generation!.shotToken || latest.style !== generation!.style || !storyboardReferencesCurrent(generation!, latest.assets)
        || latest.project.aspectRatio !== generation!.aspectRatio || !sameJson(generation!.sceneLook, latest.episode.executionTarget?.sceneLooks?.[latest.card.sceneId]) || !anchorCurrent) throw new Error('镜头、原文或参考基准已变化；旧任务保留，不将旧结果绑定为当前画面');
    };
    const assertCurrent = async () => {
      assertCurrentSnapshot();
      if (generation!.frameReferences) assertFrameReferenceMedia(generation!.frameReferences, (await api.listAssets(current.episode.projectId)).items);
      // 媒体回读期间原文/参考仍可能变化，不能只检查 await 前的快照。
      assertCurrentSnapshot();
    };
    for (const pose of ['start', 'end'] as const) {
      let frame = generation[pose];
      if (frame.frame && frame.status === 'succeeded') continue;
      if (frame.status === 'failed') throw new Error(frame.error || '原任务明确失败；如需重拍，请明确生成新一组');
      if (['submitting', 'unknown'].includes(frame.status) && !frame.taskId) {
        const tasks = await api.listTasks(undefined, 'image');
        const matches = tasks.items.filter(task => task.project_id === current.episode.projectId && task.episode_id === episodeId && taskRequestId(task) === frame.requestId);
        if (matches.length !== 1) throw new Error('提交结果尚未确认，未找到唯一原任务；禁止自动重发，请核对任务记录');
        frame = { ...frame, taskId: matches[0].id, status: 'running', error: undefined };
        await save({ ...generation, [pose]: frame });
      }
      if (frame.status === 'ready') {
        if (mode === 'query') return;
        await assertCurrent();
        const prepared = prepareStoryboardGeneration(current, origin);
        if (frame.prompt !== prepared[pose === 'start' ? 'startPrompt' : 'endPrompt']) throw new Error('生图编译依据已更新，旧待提交提示词保留；请明确新建一组，不以新参考发送旧提示词');
        const refs = buildVideoReferencePlan({ assets: [...storyboardFrameReferences(current.card, generation, pose, origin), ...(pose === 'end' && !generation.frameReferences?.end && !endPlanUsesSceneLayout(current.card, generation.endPlan) ? [{ url: generation.start.frame!.url, kind: 'composition', name: '本镜起始画面' }] : [])], origin });
        const submitting: StoryboardGenerationFrame = { ...frame, status: 'submitting' };
        await save({ ...generation, [pose]: submitting });
        try { await assertCurrent(); }
        catch (cause) {
          // 尚未调用 generate；恢复待提交，不制造“已发送未知”状态。
          await save({ ...generation, [pose]: frame });
          throw cause;
        }
        try {
          const response = await api.generate({ modelId: generation.modelCode, modality: 'image', mode: refs.length ? 'image-to-image' : 'text-to-image', input: { prompt: frame.prompt, ...(refs.length ? { reference_images: refs.map(ref => ({ url: storyboardTransportUrl(ref.url, origin), role: 'style' })) } : {}) }, parameters: { aspect_ratio: generation.aspectRatio, n: 1 },
            metadata: { product: 'comic', feature: 'storyboard-review', project_id: current.episode.projectId, episode_id: episodeId, shot_id: shotId, storyboard_request_id: frame.requestId, storyboard_generation_id: generation.id, storyboard_pose: pose } });
          const taskId = 'task_id' in response && typeof response.task_id === 'string' ? response.task_id : undefined;
          if (!taskId) throw new Error('没有取得可查询任务ID');
          frame = { ...frame, status: 'running', taskId };
          await save({ ...generation, [pose]: frame });
        } catch (cause) {
          // 仅明确4xx能确认受理被拒绝；其余一律保留原请求标识，供恢复查询。
          const status = cause instanceof ApiError && cause.status >= 400 && cause.status < 500 ? 'failed' : 'unknown';
          if (!frame.taskId) await save({ ...generation, [pose]: { ...submitting, status, error: cause instanceof Error ? cause.message : '提交结果未知' } });
          throw cause;
        }
      }
      const deadline = Date.now() + (mode === 'query' ? 0 : 10 * 60_000);
      do {
        const task = await api.getTask(frame.taskId!);
        if (task.status === 'failed' || task.status === 'cancelled') {
          const message = task.error || '原任务失败或取消';
          await save({ ...generation, [pose]: { ...frame, status: storyboardTaskFailureUnknown(message) ? 'unknown' : 'failed', error: message } });
          throw new Error(message);
        }
        if (task.status === 'succeeded') {
          const url = taskImageUrl(task);
          const id = url && /\/api\/v1\/assets\/(ast_[\w-]+)\/content$/.exec(new URL(url, origin).pathname)?.[1];
          if (!id) throw new Error('任务成功但固定图片资产尚未交付；请查询原任务，不要重生成');
          const assets = await api.listAssets(current.episode.projectId);
          const asset = assets.items.find(item => item.id === id);
          if (!asset) throw new Error('任务图片尚未出现在资产清单，请继续查询原任务');
          frame = { ...frame, status: 'succeeded', frame: generatedFrameFromAsset(asset, id), error: undefined };
          await save({ ...generation, [pose]: frame });
          break;
        }
        if (mode === 'query') return;
        await pause();
      } while (Date.now() < deadline);
      if (!frame.frame) throw new Error('原任务仍在运行，稍后查询；不会自动重发');
    }
    await assertCurrent();
    if (!generation.published) {
      const latest = context(episodeId, shotId);
      const review = latest.card.storyboardReview ?? { revisions: [] };
      const updated = { ...generation, published: true };
      await useEpisodeStore.getState().saveStoryboardReview(episodeId, shotId, { ...review, generation: updated, selectedRevisionId: updated.id, composition: undefined, outgoingCut: undefined, revisions: [...review.revisions, { id: generation.id, createdAt: generation.createdAt, reason: generation.reason, shotToken: generation.shotToken, start: generation.start.frame!, end: generation.end.frame!, generated: { modelCode: generation.modelCode, taskIds: [generation.start.taskId, generation.end.taskId].filter((id): id is string => Boolean(id)), missingReferences: generation.missingReferences, context: { style: generation.style, aspectRatio: generation.aspectRatio, references: generation.references, sceneLook: generation.sceneLook, sceneAnchor: generation.sceneAnchor, endPlan: generation.endPlan, frameReferences: generation.frameReferences } } }] });
    }
  } finally { activeStoryboardTasks.delete(key); }
}
