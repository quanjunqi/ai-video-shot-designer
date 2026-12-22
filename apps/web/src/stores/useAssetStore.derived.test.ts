import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api/client';
import { videoAsset } from '@/lib/__fixtures__/video';
import { useAssetStore } from './useAssetStore';

describe('草案资产登记', () => {
  beforeEach(() => { useAssetStore.setState({ assets: [], auditLog: [] }); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('服务端确认前不显示成功资产，并发派生同一身份只登记一次', async () => {
    let finish!: () => void;
    const create = vi.spyOn(api, 'createEpisodeAsset').mockImplementation(() => new Promise(resolve => {
      finish = () => resolve({} as Awaited<ReturnType<typeof api.createEpisodeAsset>>);
    }));
    const first = useAssetStore.getState().registerDerivedAssets([videoAsset('场景', 'scene')]);
    const second = useAssetStore.getState().registerDerivedAssets([{ ...videoAsset('场景', 'scene'), id: 'same-name-new-id' }]);
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(useAssetStore.getState().assets).toHaveLength(0);
    finish();
    await Promise.all([first, second]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(useAssetStore.getState().assets).toHaveLength(1);
  });

  it('服务端拒绝不留下假成功资产，后续可以重新登记', async () => {
    const create = vi.spyOn(api, 'createEpisodeAsset').mockRejectedValueOnce(new Error('denied'));
    await expect(useAssetStore.getState().registerDerivedAssets([videoAsset('手机', 'prop')])).rejects.toThrow('denied');
    expect(useAssetStore.getState().assets).toHaveLength(0);
    create.mockResolvedValue({} as Awaited<ReturnType<typeof api.createEpisodeAsset>>);
    await useAssetStore.getState().registerDerivedAssets([videoAsset('手机', 'prop')]);
    expect(useAssetStore.getState().assets).toHaveLength(1);
  });
});
