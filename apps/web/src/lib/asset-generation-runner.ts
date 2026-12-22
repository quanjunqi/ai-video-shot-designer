import { api, ApiError, type ServerTask } from '@/lib/api/client';
import { useAssetStore } from '@/stores/useAssetStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useStyleStore } from '@/stores/useStyleStore';
import { taskImageUrl } from '@/hooks/task-results';
import { projectLookPrompt, projectLookReference } from './project-look';
import { assetGenerationOf, assetGenerationPending, assetRequestId, type AssetGeneration } from './asset-generation';
import type { Asset } from '@/types';
import { RELATED_SCENE_KEY, relatedSceneCurrent, relatedSceneServerCurrent, selectRelatedScene } from './asset-scene-reference';

const locks = new Set<string>();
export interface AssetGenerateOptions { modelId?: string; modelName?: string; prompt?: string; negativePrompt?: string; profileSnapshot?: Record<string, string>; referenceImageUrl?: string; relatedSceneAssetId?: string }

async function saveRequest(assetId: string, generation: AssetGeneration) {
  const store = useAssetStore.getState();
  const asset = store.assets.find(a => a.id === assetId);
  if (!asset) throw new Error('资产不存在');
  store.updateAsset(assetId, { versions: asset.versions.map(v => v.version === asset.currentVersion || v.generation?.request_id === generation.request_id ? { ...v, generation } : v) });
  await store.saveAssetToServer(assetId);
}

/** Persist intent before a paid request. An ambiguous submit is never retried automatically. */
export async function submitAssetGeneration(assetId: string, opts: AssetGenerateOptions, activeTasks: ServerTask[]) {
  if (locks.has(assetId)) throw new Error('本资产任务正在处理');
  locks.add(assetId);
  let submitted = false;
  let request: AssetGeneration | undefined;
  try {
    const asset = useAssetStore.getState().assets.find(a => a.id === assetId);
    if (!asset || !opts.modelId) throw new Error('资产或图片模型尚未就绪');
    if (assetGenerationPending(asset) || activeTasks.some(t => t.asset_id === assetId && ['queued', 'running'].includes(t.status))) throw new Error('原任务仍在进行或提交未知，请先查询');
    const project = useProjectStore.getState().getProject(asset.projectId);
    const style = useStyleStore.getState().styles.find(s => s.id === project?.styleId);
    const reference = projectLookReference(project);
    const related = selectRelatedScene(asset, useAssetStore.getState().assets, opts.relatedSceneAssetId);
    const refs = [...(reference ? [{ url: reference, role: 'style' }] : []), ...(opts.referenceImageUrl ? [{ url: opts.referenceImageUrl, role: 'style' }] : []), ...(related ? [{ url: related.url, role: 'style' }] : [])];
    const currentIndex = (reference ? 1 : 0) + (opts.referenceImageUrl ? 1 : 0);
    const profileSnapshot = { ...opts.profileSnapshot };
    delete profileSnapshot[RELATED_SCENE_KEY];
    if (related) profileSnapshot[RELATED_SCENE_KEY] = JSON.stringify(related);
    const base = opts.prompt?.trim() || asset.prompt;
    const prompt = [base, projectLookPrompt(project, style), reference ? '图1仅参考画风、上色与材质，不复制人物身份、道具外形或空间构图。' : '', opts.referenceImageUrl ? `图${currentIndex}为当前资产外形，除明确要求修改之处，其余身份、服装、材质与外形保持一致。` : '', related ? `图${refs.length}为关联场景「${related.name}」v${related.version}，只核对同一空间的门窗、布帘、墙体、通道连接与固定陈设；视角不同须按透视对应，不能照抄画面左右。按照本次修改要求统一结构，保留当前场景的内外属性与本场光源，不拼图，不把关联图光色涂满当前场景。` : '', '单张资产基准图，不画字幕、水印或说明文字。'].filter(Boolean).join('\n');
    request = { request_id: crypto.randomUUID(), status: 'submitting', model_code: opts.modelId, prompt, negative_prompt: opts.negativePrompt ?? asset.negativePrompt, input_version: asset.currentVersion, look_revision: project?.projectLook?.revision ?? 0, created_at: Date.now(), profile_snapshot: Object.keys(profileSnapshot).length ? profileSnapshot : undefined };
    await saveRequest(assetId, request);
    // Read back the exact intent before allowing the upstream request.
    const { items } = await api.listEpisodeAssets(asset.projectId, asset.episodeId);
    const saved = items.find(a => a.id === assetId)?.versions?.find(v => v.version === asset.currentVersion)?.generation;
    if (saved?.request_id !== request.request_id || saved.status !== 'submitting') throw new Error('提交记录未能回读，尚未请求模型');
    if (related) {
      if (!relatedSceneServerCurrent(profileSnapshot[RELATED_SCENE_KEY], items)) throw new Error('关联场景版本已变化，尚未请求模型，请重新选择');
    }
    submitted = true;
    const response = await api.generate({ modelId: opts.modelId, modality: 'image', mode: refs.length ? 'image-to-image' : 'text-to-image', input: { prompt, ...(request.negative_prompt ? { negative_prompt: request.negative_prompt } : {}), ...(refs.length ? { reference_images: refs } : {}) }, parameters: { aspect_ratio: project?.aspectRatio ?? '16:9', n: 1 }, metadata: { product: 'comic', project_id: asset.projectId, episode_id: asset.episodeId, asset_id: assetId, asset_request_id: request.request_id, project_look_revision: request.look_revision } });
    if (!('task_id' in response) || !response.task_id) throw new Error('生成响应未包含任务编号，请查询原记录');
    await saveRequest(assetId, { ...request, task_id: String(response.task_id), status: 'running' });
    return true;
  } catch (cause) {
    if (request) {
      const rejected = !submitted || (cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && ![408, 429].includes(cause.status));
      await saveRequest(assetId, { ...request, status: rejected ? 'failed' : 'unknown', error: cause instanceof Error ? cause.message : '提交结果未知' });
    }
    throw cause;
  } finally { locks.delete(assetId); }
}

export async function reconcileAssetGeneration(asset: Asset, tasks: ServerTask[]) {
  const request = assetGenerationOf(asset);
  if (!request || !assetGenerationPending(asset) || locks.has(asset.id)) return;
  locks.add(asset.id);
  try {
    let task: ServerTask | undefined;
    if (request.task_id) task = tasks.find(t => t.id === request.task_id) ?? await api.getTask(request.task_id);
    else {
      const matches = tasks.filter(t => t.project_id === asset.projectId && t.episode_id === asset.episodeId && t.asset_id === asset.id && assetRequestId(t) === request.request_id);
      if (matches.length !== 1) {
        if (request.status !== 'unknown') await saveRequest(asset.id, { ...request, status: 'unknown', error: '未找到唯一原任务，仅查询，未重发' });
        return;
      }
      task = matches[0];
    }
    if (['failed', 'cancelled'].includes(task.status)) { await saveRequest(asset.id, { ...request, task_id: task.id, status: 'failed', error: task.error || '任务未完成' }); return; }
    if (task.status !== 'succeeded') {
      if (!request.task_id || request.status !== 'running') await saveRequest(asset.id, { ...request, task_id: task.id, status: 'running', error: undefined });
      return;
    }
    const url = taskImageUrl(task);
    if (!url) return; // Delivery may lag terminal state; query the same task again.
    const latest = useAssetStore.getState().assets.find(a => a.id === asset.id);
    if (!latest || assetGenerationOf(latest)?.request_id !== request.request_id) return;
    const project = useProjectStore.getState().getProject(asset.projectId);
    const linkedSource = request.profile_snapshot?.[RELATED_SCENE_KEY];
    const linkedCurrent = !linkedSource || relatedSceneServerCurrent(linkedSource, (await api.listEpisodeAssets(asset.projectId, asset.episodeId)).items);
    const changed = latest.currentVersion !== request.input_version || (project?.projectLook?.revision ?? 0) !== request.look_revision
      || !linkedCurrent || !relatedSceneCurrent(linkedSource, latest, useAssetStore.getState().assets);
    if (!latest.versions.some(v => v.imageUrl === url)) useAssetStore.getState().addAssetVersion(asset.id, { prompt: latest.prompt, negativePrompt: request.negative_prompt, imageUrl: url, profileSnapshot: request.profile_snapshot, userStatement: '真实生成候选，尚未采纳' });
    await saveRequest(asset.id, { ...request, task_id: task.id, status: 'succeeded', error: undefined });
    useAssetStore.getState().updateAsset(asset.id, { model: request.model_code, stale: changed });
    await useAssetStore.getState().saveAssetToServer(asset.id);
  } finally { locks.delete(asset.id); }
}
