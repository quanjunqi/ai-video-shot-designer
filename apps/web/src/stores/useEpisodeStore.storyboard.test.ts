import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type ServerEpisode } from '@/lib/api/client';
import { StoryboardReadbackError } from '@/lib/storyboard-persistence';
import { videoEpisode } from '@/lib/__fixtures__/video';
import type { Episode } from '@/types';
import type { StoryboardReview } from '@/types/storyboard-review';
import { useEpisodeStore } from './useEpisodeStore';

vi.mock('@/lib/api/client', () => ({ api: { getEpisode: vi.fn(), updateEpisode: vi.fn() },
  ApiError: class ApiError extends Error { constructor(public status: number, body: { message: string }) { super(body.message); } } }));
const review: StoryboardReview = { revisions: [], facts: { token: 'facts', approvedAt: 1 } };
let episode: Episode;
let sequence = 0;
const next = () => episode.directing!.map(card => card.id === 'c1' ? { ...card, storyboardReview: review } : card);
const server = (directing = episode.directing) => ({ directing } as unknown as ServerEpisode);
beforeEach(() => {
  vi.clearAllMocks(); episode = videoEpisode(); episode.id = `storyboard-test-${++sequence}`;
  useEpisodeStore.setState({ episodes: [episode] });
  vi.mocked(api.getEpisode).mockResolvedValueOnce(server()).mockResolvedValue(server(next()));
  vi.mocked(api.updateEpisode).mockResolvedValue(server(next()));
});
describe('正式分镜审核保存', () => {
  it('只写directing，回读成功才改变本地，旧Take保持一致', async () => {
    await useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review);
    expect(api.updateEpisode).toHaveBeenCalledWith('p', episode.id, { directing: next() });
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.directing).toEqual(next());
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.production).toEqual(episode.production);
    expect(api.getEpisode).toHaveBeenCalledTimes(2);
  });
  it('明确4xx失败保留旧数据，可重试', async () => {
    vi.mocked(api.updateEpisode).mockRejectedValue(new ApiError(400, { code: 'INVALID_INPUT', message: '请求被拒绝' }));
    await expect(useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review)).rejects.toThrow('请求被拒绝');
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.directing).toEqual(episode.directing);
  });
  it('回读断线后阻止重复写与自动覆盖，显式回读可恢复', async () => {
    vi.mocked(api.getEpisode).mockReset().mockResolvedValueOnce(server()).mockRejectedValueOnce(new Error('断线'));
    await expect(useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review)).rejects.toBeInstanceOf(StoryboardReadbackError);
    await expect(useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review)).rejects.toThrow('未知');
    await expect(useEpisodeStore.getState().saveToServer(episode.id)).rejects.toThrow('暂不覆盖');
    expect(api.updateEpisode).toHaveBeenCalledTimes(1);
    vi.mocked(api.getEpisode).mockResolvedValue(server(next()));
    await useEpisodeStore.getState().refreshStoryboard(episode.id);
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.directing).toEqual(next());
  });
  it('冲突预检不写入；网络提交不确定也不能自动重试', async () => {
    vi.mocked(api.getEpisode).mockReset().mockResolvedValueOnce(server([]));
    await expect(useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review)).rejects.toThrow('已变化');
    expect(api.updateEpisode).not.toHaveBeenCalled();
    vi.mocked(api.getEpisode).mockResolvedValue(server());
    vi.mocked(api.updateEpisode).mockRejectedValue(new TypeError('连接关闭'));
    await expect(useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review)).rejects.toBeInstanceOf(StoryboardReadbackError);
  });
  it('重复点击仅提交一次；普通保存等待审核写入，随后使用新数据', async () => {
    let release: (value: ServerEpisode) => void = () => {};
    vi.mocked(api.updateEpisode).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const saving = useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review);
    await vi.waitFor(() => expect(api.updateEpisode).toHaveBeenCalledTimes(1));
    await expect(useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review)).rejects.toThrow('正在保存');
    const ordinary = useEpisodeStore.getState().saveToServer(episode.id);
    expect(api.updateEpisode).toHaveBeenCalledTimes(1);
    release(server(next())); await saving; await ordinary;
    expect(vi.mocked(api.updateEpisode).mock.calls[1][2].directing).toEqual(next());
  });
  it('先启动的普通保存必须完成，随后才能预检和保存审核', async () => {
    let release: (value: ServerEpisode) => void = () => {};
    vi.mocked(api.updateEpisode).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const ordinary = useEpisodeStore.getState().saveToServer(episode.id);
    const saving = useEpisodeStore.getState().saveStoryboardReview(episode.id, 'c1', review);
    await Promise.resolve();
    expect(api.getEpisode).not.toHaveBeenCalled();
    expect(api.updateEpisode).toHaveBeenCalledTimes(1);
    release(server()); await ordinary; await saving;
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.directing).toEqual(next());
  });
  it('改时长撤销旧镜头确认，同值不撤销，邻镜确认保留', () => {
    vi.useFakeTimers();
    try {
      useEpisodeStore.getState().updateEpisode(episode.id, { directing: episode.directing!.map(card => ({ ...card })) });
      expect(useEpisodeStore.getState().getEpisode(episode.id)!.directing![0].status).toBe('USER_APPROVED');
      useEpisodeStore.getState().updateEpisode(episode.id, { directing: episode.directing!.map(card => card.id === 'c1' ? { ...card, base: { ...card.base, estSeconds: 9 } } : card) });
      expect(useEpisodeStore.getState().getEpisode(episode.id)!.directing!.map(card => card.status)).toEqual(['AWAITING_USER', 'USER_APPROVED', 'USER_APPROVED']);
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });
});
