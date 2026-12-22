import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import type { Asset } from '@/types';
import { videoCard, videoEpisode } from '@/lib/__fixtures__/video';

const state = vi.hoisted(() => ({
  assets: [] as Asset[], registerDerivedAssets: vi.fn(), loadAssetsFromServer: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/stores/useAssetStore', () => ({
  useAssetStore: Object.assign((selector: (s: typeof state) => unknown) => selector(state), { getState: () => state }),
}));
import { useStoryboardAssetDerivation } from './useStoryboardAssetDerivation';

function episodeWithPhone() {
  const card = videoCard();
  card.status = 'AWAITING_USER';
  card.refs.props = ['手机'];
  return { ...videoEpisode(), directing: [card] };
}

describe('资产派生的服务端加载顺序', () => {
  beforeEach(() => { vi.clearAllMocks(); state.assets = [];state.registerDerivedAssets.mockResolvedValue(undefined); });
  it('尚无分镜也加载手工准备的服务端资产，不派生虚构草案', async () => {
    state.loadAssetsFromServer.mockResolvedValue(true);
    const episode = { ...videoEpisode(), directing: [] };
    await act(async () => { renderHook(() => useStoryboardAssetDerivation(episode)); });
    expect(state.loadAssetsFromServer).toHaveBeenCalledWith(episode.projectId, episode.id);
    expect(state.registerDerivedAssets).not.toHaveBeenCalled();
  });

  it('加载完成前不写入，服务端已有道具不重复派生', async () => {
    const episode = episodeWithPhone();
    let finish!: (ok: boolean) => void;
    state.loadAssetsFromServer.mockImplementation(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    renderHook(() => useStoryboardAssetDerivation(episode));
    expect(state.registerDerivedAssets).not.toHaveBeenCalled();
    state.assets = [{ id: 'server-phone', episodeId: episode.id, kind: 'prop', name: '手机' } as Asset];
    await act(async () => { finish(true); });
    await waitFor(() => expect(state.registerDerivedAssets).toHaveBeenCalled());
    expect(state.registerDerivedAssets.mock.calls[0][0].some((a: Asset) => a.kind === 'prop')).toBe(false);
  });

  it('服务端清单读取失败时不按空库派生', async () => {
    state.loadAssetsFromServer.mockResolvedValue(false);
    await act(async () => { renderHook(() => useStoryboardAssetDerivation(episodeWithPhone())); });
    expect(state.registerDerivedAssets).not.toHaveBeenCalled();
  });

  it('登记失败不能报告补齐成功',async()=>{state.loadAssetsFromServer.mockResolvedValue(true);state.registerDerivedAssets.mockRejectedValueOnce(new Error('登记失败'));renderHook(()=>useStoryboardAssetDerivation(episodeWithPhone()));await waitFor(()=>expect(toast.error).toHaveBeenCalledWith('登记失败'));expect(toast.success).not.toHaveBeenCalled();});

  it('卸载后返回的读取结果不再触发写入', async () => {
    let finish!: (ok: boolean) => void;
    state.loadAssetsFromServer.mockImplementation(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    const hook = renderHook(() => useStoryboardAssetDerivation(episodeWithPhone()));
    hook.unmount();
    await act(async () => { finish(true); });
    expect(state.registerDerivedAssets).not.toHaveBeenCalled();
  });
});
