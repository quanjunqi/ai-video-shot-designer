import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ImageLightboxProvider } from '@/components/ui/image-lightbox';
import { api, ApiError, type ServerAsset, type ServerEpisode } from '@/lib/api/client';
import { videoAsset, videoEpisode } from '@/lib/__fixtures__/video';
import { shotReferenceSource } from '@/lib/scene-look';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useAssetStore } from '@/stores/useAssetStore';
import type { Episode } from '@/types';
import SceneLookPanel from './SceneLookPanel';

vi.mock('@/lib/api/client', () => ({ api: { getEpisode: vi.fn(), updateEpisode: vi.fn(), listAssets: vi.fn(), generate: vi.fn() },
  ApiError: class ApiError extends Error { constructor(public status: number, body: { message: string }) { super(body.message); } } }));
const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
let episode: Episode;
let remoteTarget: Episode['executionTarget'];
let sequence = 0;
function Host() {
  const current = useEpisodeStore(state => state.episodes[0]);
  return <ImageLightboxProvider><SceneLookPanel episode={current} assets={assets} onPendingChange={vi.fn()} /></ImageLightboxProvider>;
}
beforeEach(() => {
  vi.clearAllMocks(); episode = videoEpisode(); episode.id = `look-ui-${++sequence}`;
  assets.forEach(asset => { asset.episodeId = episode.id; });
  episode.production![0].keyframeUrl = '/api/v1/assets/ast_picture/content';
  for (const shot of episode.production!) shot.keyframeReferenceSource = shotReferenceSource(episode, shot, assets, window.location.origin);
  remoteTarget = structuredClone(episode.executionTarget);
  useEpisodeStore.setState({ episodes: [episode] }); useAssetStore.setState({ assets });
  const media = { id: 'ast_picture', project_id: 'p', content_type: 'image/png', sha256: 'a'.repeat(64) } as ServerAsset;
  vi.mocked(api.listAssets).mockResolvedValue({ items: [media] });
  vi.mocked(api.getEpisode).mockImplementation(async () => ({ execution_target: remoteTarget }) as unknown as ServerEpisode);
  vi.mocked(api.updateEpisode).mockImplementation(async (_, __, patch) => { remoteTarget = patch.execution_target as unknown as Episode['executionTarget']; return { execution_target: remoteTarget } as unknown as ServerEpisode; });
});

describe('场次质感生产选择器', () => {
  it('按真实候选保存并回读，不调用生成，也不修改已有静帧或Take', async () => {
    const user = userEvent.setup(); render(<Host />);
    await user.click(screen.getByRole('button', { name: '选择基准图' }));
    await screen.findByRole('button', { name: '片段 1 · 已确认静帧' });
    await user.click(screen.getByRole('button', { name: '确认质感并保存' }));
    await screen.findByText('v1 · 固定媒体快照');
    expect(api.getEpisode).toHaveBeenCalledTimes(2);
    expect(api.generate).not.toHaveBeenCalled();
    expect(useEpisodeStore.getState().episodes[0].production).toEqual(episode.production);
    expect(useEpisodeStore.getState().episodes[0].executionTarget!.sceneLooks!.bridge.sha256).toBe('a'.repeat(64));
  });
  it('保存被明确拒绝时显示原错误，保持未绑定', async () => {
    vi.mocked(api.updateEpisode).mockRejectedValue(new ApiError(400, { code: 'INVALID', message: '测试拒绝保存' }));
    const user = userEvent.setup(); render(<Host />);
    await user.click(screen.getByRole('button', { name: '选择基准图' }));
    await screen.findByRole('button', { name: '片段 1 · 已确认静帧' });
    await user.click(screen.getByRole('button', { name: '确认质感并保存' }));
    await screen.findByText('测试拒绝保存');
    expect(screen.getByText('未绑定')).toBeInTheDocument();
    expect(useEpisodeStore.getState().episodes[0].executionTarget!.sceneLooks).toBeUndefined();
  });
  it('回读断线要求重新读取；未知状态不能重复保存', async () => {
    vi.mocked(api.getEpisode).mockResolvedValueOnce({ execution_target: remoteTarget } as unknown as ServerEpisode).mockRejectedValueOnce(new Error('回读断线'));
    const user = userEvent.setup(); render(<Host />);
    await user.click(screen.getByRole('button', { name: '选择基准图' }));
    await screen.findByRole('button', { name: '片段 1 · 已确认静帧' });
    await user.click(screen.getByRole('button', { name: '确认质感并保存' }));
    await screen.findByText(/已提交设置，但未能确认保存结果/);
    expect(screen.getByRole('button', { name: '确认质感并保存' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '重新读取保存结果' }));
    await screen.findByText('v1 · 固定媒体快照');
    expect(api.updateEpisode).toHaveBeenCalledTimes(1);
  });
  it('移除必须确认，取消保留原基准；确认保留禁用版本而不删除结果', async () => {
    const user = userEvent.setup(); render(<Host />);
    await user.click(screen.getByRole('button', { name: '选择基准图' })); await screen.findByRole('button', { name: '片段 1 · 已确认静帧' });
    await user.click(screen.getByRole('button', { name: '确认质感并保存' })); await screen.findByText('v1 · 固定媒体快照');
    await user.click(screen.getByRole('button', { name: '移除基准' })); await user.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByText('v1 · 固定媒体快照')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '移除基准' })); await user.click(screen.getByRole('button', { name: '确认移除' }));
    await waitFor(() => expect(useEpisodeStore.getState().episodes[0].executionTarget!.sceneLooks!.bridge.enabled).toBe(false));
    expect(useEpisodeStore.getState().episodes[0].executionTarget!.sceneLooks!.bridge.version).toBe(2);
    expect(useEpisodeStore.getState().episodes[0].production).toEqual(episode.production);
  });
  it('加载失败可重试，空候选有上传与静帧指引', async () => {
    vi.mocked(api.listAssets).mockRejectedValueOnce(new Error('候选暂不可用')).mockResolvedValue({ items: [] });
    const user = userEvent.setup(); render(<Host />);
    await user.click(screen.getByRole('button', { name: '选择基准图' })); await screen.findByText('候选暂不可用');
    await user.click(screen.getByRole('button', { name: '重试读取候选' }));
    await screen.findByText(/本场暂无可用已确认静帧/);
    expect(screen.getByLabelText('上传质感图（PNG / JPEG / WebP）')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认质感并保存' })).toBeDisabled();
  });
});
