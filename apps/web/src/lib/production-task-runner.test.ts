import { beforeEach, describe, expect, it, vi } from 'vitest';
import { videoEpisode } from './__fixtures__/video';
import type { Episode } from '@/types';
const env = vi.hoisted(() => ({
  episode: undefined as Episode | undefined,
  generate: vi.fn(),
  save: vi.fn(),
  list: vi.fn(),
  events: [] as string[],
}));
vi.mock('@/lib/api/client', () => ({
  ApiError: class extends Error {
    status: number;
    constructor(status: number, body: { message?: string } | undefined) {
      super(body?.message);
      this.status = status;
    }
  },
  api: {
    generate: (...args: unknown[]) => {
      env.events.push('generate');
      return env.generate(...args);
    },
    listTasks: () => env.list(),
  },
}));
vi.mock('@/stores/useEpisodeStore', () => ({
  useEpisodeStore: {
    getState: () => ({
      getEpisode: () => env.episode,
      updateEpisode: (_id: string, patch: Partial<Episode>) => {
        env.episode = { ...env.episode!, ...patch };
      },
      saveToServer: async () => {
        env.events.push('persist');
        return env.save();
      },
    }),
  },
}));
import {
  recoverProductionRequest,
  submitProductionRequest,
  unresolvedProductionRequest,
} from './production-task-runner';
import { ApiError } from '@/lib/api/client';
const payload = { modelId: 'model', modality: 'video' as const, mode: 'image-to-video', input: { prompt: 'test' } };
describe('生产提交未知恢复', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.episode = videoEpisode();
    env.events = [];
    env.save.mockResolvedValue(undefined);
  });
  it('先保存意图再提交，失去响应后拒绝新增提交，恢复只查原标识', async () => {
    env.generate.mockRejectedValue(new Error('network lost'));
    await expect(submitProductionRequest('e', 'u1', 'video', payload)).rejects.toThrow('network lost');
    const request = unresolvedProductionRequest(env.episode!.production![0])!;
    expect(request.status).toBe('unknown');
    expect(env.events.slice(0, 2)).toEqual(['persist', 'generate']);
    await expect(submitProductionRequest('e', 'u1', 'video', payload)).rejects.toThrow('先查询');
    expect(env.generate).toHaveBeenCalledTimes(1);
    env.list.mockResolvedValue({
      items: [{ id: 'task-original', intent_payload: { metadata: { production_request_id: request.id } } }],
    });
    expect(await recoverProductionRequest('e', 'u1', request)).toBe('task-original');
    expect(env.generate).toHaveBeenCalledTimes(1);
  });
  it('无法保存意图时不调用生成，未知保留原请求', async () => {
    env.save.mockRejectedValue(new Error('save lost'));
    await expect(submitProductionRequest('e', 'u1', 'image', payload)).rejects.toThrow();
    expect(env.generate).not.toHaveBeenCalled();
    expect(unresolvedProductionRequest(env.episode!.production![0])?.status).toBe('unknown');
  });
  it('明确4xx失败可恢复操作；列表未找到不视为未计费', async () => {
    env.generate.mockRejectedValue(new ApiError(422, { code: 'INVALID_ARGUMENT', message: 'bad input' }));
    await expect(submitProductionRequest('e', 'u1', 'video', payload)).rejects.toThrow('bad input');
    expect(unresolvedProductionRequest(env.episode!.production![0])).toBeUndefined();
    env.list.mockResolvedValue({ items: [] });
    await expect(
      recoverProductionRequest('e', 'u1', { id: 'missing', kind: 'video', status: 'unknown' }),
    ).rejects.toThrow('仍未知');
  });
});

it('已受理后保存4xx仍保留任务ID并阻止重发', async () => {
  env.episode = videoEpisode();
  env.events = [];
  env.save
    .mockReset()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new ApiError(422, { code: 'INVALID_ARGUMENT', message: 'save rejected' }));
  env.generate.mockReset().mockResolvedValue({ task_id: 'accepted-task' });
  await expect(submitProductionRequest('e', 'u1', 'video', payload)).rejects.toThrow('save rejected');
  const request = unresolvedProductionRequest(env.episode.production![0])!;
  expect(request.status).toBe('unknown');
  expect(request.taskId).toBe('accepted-task');
  await expect(submitProductionRequest('e', 'u1', 'image', payload)).rejects.toThrow('先查询');
  expect(await recoverProductionRequest('e', 'u1', request)).toBe('accepted-task');
  expect(env.generate).toHaveBeenCalledTimes(1);
});
