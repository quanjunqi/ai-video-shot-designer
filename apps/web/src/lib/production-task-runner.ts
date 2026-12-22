import { api, ApiError, type GenerateRequest } from '@/lib/api/client';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import type { Shot } from '@/types';

export type ProductionRequest = NonNullable<Shot['productionRequests']>[number];

export function unresolvedProductionRequest(shot: Shot, kind?: 'image' | 'video') {
  return shot.productionRequests?.findLast(
    (request) => (!kind || request.kind === kind) && ['submitting', 'unknown', 'running'].includes(request.status),
  );
}

export function patchProductionRequest(
  episodeId: string,
  shotId: string,
  id: string,
  patch: Partial<ProductionRequest>,
) {
  const store = useEpisodeStore.getState(),
    episode = store.getEpisode(episodeId);
  if (!episode) return;
  store.updateEpisode(episodeId, {
    production: episode.production?.map((shot) =>
      shot.id === shotId
        ? {
            ...shot,
            productionRequests: shot.productionRequests?.map((request) =>
              request.id === id ? { ...request, ...patch } : request,
            ),
          }
        : shot,
    ),
  });
}

/** 意图先落库；失去提交响应或回写失败时保留未知，只查原任务。 */
export async function submitProductionRequest(
  episodeId: string,
  shotId: string,
  kind: 'image' | 'video',
  payload: GenerateRequest,
): Promise<string> {
  const store = useEpisodeStore.getState(),
    episode = store.getEpisode(episodeId);
  const shot = episode?.production?.find((item) => item.id === shotId);
  if (!episode || !shot) throw new Error('片段不存在');
  if (unresolvedProductionRequest(shot)) throw new Error('原请求尚未结束，请先查询原任务');
  const request: ProductionRequest = { id: crypto.randomUUID(), kind, status: 'submitting' };
  store.updateEpisode(episodeId, {
    production: episode.production?.map((item) =>
      item.id === shotId ? { ...item, productionRequests: [...(item.productionRequests ?? []), request] } : item,
    ),
  });
  try {
    await store.saveToServer(episodeId);
  } catch (cause) {
    patchProductionRequest(episodeId, shotId, request.id, {
      status: 'unknown',
      error: '请求登记结果未知；尚未调用生成接口，请回读后处理',
    });
    throw cause;
  }

  let taskId: string;
  try {
    const result = await api.generate({
      ...payload,
      metadata: { ...payload.metadata, production_request_id: request.id },
    });
    const received = 'task_id' in result ? result.task_id : undefined;
    if (typeof received !== 'string' || !received) throw new Error('提交结果未返回任务ID');
    taskId = received;
  } catch (cause) {
    const rejected = cause instanceof ApiError && cause.status >= 400 && cause.status < 500;
    patchProductionRequest(episodeId, shotId, request.id, {
      status: rejected ? 'failed' : 'unknown',
      error: cause instanceof Error ? cause.message : '提交结果未知',
    });
    await store.saveToServer(episodeId).catch(() => {});
    throw cause;
  }
  patchProductionRequest(episodeId, shotId, request.id, { status: 'running', taskId });
  try {
    await store.saveToServer(episodeId);
  } catch (cause) {
    // 此处4xx来自剧集保存，不能把已经受理的模型任务误判为未提交。
    patchProductionRequest(episodeId, shotId, request.id, {
      status: 'unknown',
      taskId,
      error: '模型已受理，任务记录未确认保存；请查询原任务',
    });
    throw cause;
  }
  return taskId;
}

export async function recoverProductionRequest(
  episodeId: string,
  shotId: string,
  request: ProductionRequest,
): Promise<string> {
  if (request.taskId) return request.taskId;
  const tasks = await api.listTasks();
  const found = tasks.items.filter((task) => {
    try {
      const payload = typeof task.intent_payload === 'string' ? JSON.parse(task.intent_payload) : task.intent_payload;
      return payload?.metadata?.production_request_id === request.id;
    } catch {
      return false;
    }
  });
  if (found.length !== 1)
    throw new Error(
      found.length ? '同一请求匹配多个任务，请在任务中心核对' : '暂未找到原任务，受理结果仍未知；请勿重复生成',
    );
  patchProductionRequest(episodeId, shotId, request.id, { taskId: found[0].id, status: 'running' });
  await useEpisodeStore.getState().saveToServer(episodeId);
  return found[0].id;
}
