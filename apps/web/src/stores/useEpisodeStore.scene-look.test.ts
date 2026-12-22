import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type ServerEpisode } from '@/lib/api/client';
import { SceneLookReadbackError } from '@/lib/scene-look-persistence';
import { videoEpisode } from '@/lib/__fixtures__/video';
import type { Episode, SceneLookBinding } from '@/types';
import { useEpisodeStore } from './useEpisodeStore';

vi.mock('@/lib/api/client', () => ({ api: { getEpisode: vi.fn(), updateEpisode: vi.fn() },
  ApiError: class ApiError extends Error { constructor(public status: number, body: { message: string }) { super(body.message); } } }));
const binding: SceneLookBinding = { sceneId: 'bridge', version: 1, enabled: true, name: '测试基准', mediaAssetId: 'ast_test', url: '/api/v1/assets/ast_test/content', sha256: 'b'.repeat(64), confirmedAt: 1, source: { type: 'upload', id: 'ast_test', label: '测试上传' } };
let episode: Episode;
let sequence = 0;
const server = (target = episode.executionTarget) => ({ execution_target: target } as unknown as ServerEpisode);
const saved = () => ({ ...episode.executionTarget!, sceneLooks: { bridge: binding } });
beforeEach(() => {
  vi.clearAllMocks(); episode = videoEpisode(); episode.id = `look-test-${++sequence}`;
  useEpisodeStore.setState({ episodes: [episode] });
  vi.mocked(api.getEpisode).mockResolvedValueOnce(server()).mockResolvedValue(server(saved()));
  vi.mocked(api.updateEpisode).mockResolvedValue(server(saved()));
});

describe('场次基准真实写入与回读', () => {
  it('回读成功后才更新本地；PATCH不发送production，源图变化不改冻结图', async () => {
    await useEpisodeStore.getState().saveSceneLook(episode.id, 'bridge', binding);
    expect(api.getEpisode).toHaveBeenCalledTimes(2);
    expect(api.updateEpisode).toHaveBeenCalledWith('p', episode.id, { execution_target: saved() });
    const current = useEpisodeStore.getState().getEpisode(episode.id)!;
    expect(current.executionTarget!.sceneLooks!.bridge).toEqual(binding);
    current.production![0].keyframeUrl = '/new.png';
    expect(current.executionTarget!.sceneLooks!.bridge.url).toBe(binding.url);
  });
  it('明确400失败保留本地旧基准，不报告已保存', async () => {
    vi.mocked(api.updateEpisode).mockRejectedValue(new ApiError(400, { code: 'INVALID_INPUT', message: '请求被拒绝' }));
    await expect(useEpisodeStore.getState().saveSceneLook(episode.id, 'bridge', binding)).rejects.toThrow('请求被拒绝');
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.executionTarget!.sceneLooks).toBeUndefined();
    expect(api.getEpisode).toHaveBeenCalledTimes(1);
  });
  it('回读失败结果未知，禁止自动保存旧副本；重新读取后解除', async () => {
    vi.mocked(api.getEpisode).mockReset().mockResolvedValueOnce(server()).mockRejectedValueOnce(new Error('回读断线'));
    await expect(useEpisodeStore.getState().saveSceneLook(episode.id, 'bridge', binding)).rejects.toBeInstanceOf(SceneLookReadbackError);
    await expect(useEpisodeStore.getState().saveToServer(episode.id)).rejects.toThrow('暂不覆盖');
    expect(api.updateEpisode).toHaveBeenCalledTimes(1);
    vi.mocked(api.getEpisode).mockResolvedValue(server(saved()));
    await useEpisodeStore.getState().refreshSceneLookSettings(episode.id);
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.executionTarget!.sceneLooks!.bridge).toEqual(binding);
  });
  it('网络提交失败也按未知处理，不能当作肯定未保存', async () => {
    vi.mocked(api.updateEpisode).mockRejectedValue(new TypeError('连接关闭'));
    await expect(useEpisodeStore.getState().saveSceneLook(episode.id, 'bridge', binding)).rejects.toBeInstanceOf(SceneLookReadbackError);
    expect(useEpisodeStore.getState().getEpisode(episode.id)!.executionTarget!.sceneLooks).toBeUndefined();
  });
  it('服务端版本变化时不覆盖，JSON键顺序不同不构成冲突', async () => {
    vi.mocked(api.getEpisode).mockReset().mockResolvedValueOnce(server({ ...episode.executionTarget!, confirmed: false }));
    await expect(useEpisodeStore.getState().saveSceneLook(episode.id, 'bridge', binding)).rejects.toThrow('已变化');
    expect(api.updateEpisode).not.toHaveBeenCalled();
    vi.mocked(api.getEpisode).mockResolvedValueOnce(server(Object.fromEntries(Object.entries(episode.executionTarget!).reverse()) as unknown as Episode['executionTarget'])).mockResolvedValue(server(saved()));
    await useEpisodeStore.getState().saveSceneLook(episode.id, 'bridge', binding);
  });
  it('保存过程中的普通防抖写入等待新设置回读，不能回写旧基准', async () => {
    let release: (value: ServerEpisode) => void = () => {};
    vi.mocked(api.updateEpisode).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const saving = useEpisodeStore.getState().saveSceneLook(episode.id, 'bridge', binding);
    await vi.waitFor(() => expect(api.updateEpisode).toHaveBeenCalledTimes(1));
    const ordinarySave = useEpisodeStore.getState().saveToServer(episode.id);
    await Promise.resolve(); expect(api.updateEpisode).toHaveBeenCalledTimes(1);
    release(server(saved())); await saving; await ordinarySave;
    expect(vi.mocked(api.updateEpisode).mock.calls[1][2].execution_target).toEqual(saved());
  });
});
