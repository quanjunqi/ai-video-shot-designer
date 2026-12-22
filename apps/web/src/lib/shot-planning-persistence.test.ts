import { beforeEach, expect, it, vi } from 'vitest';
import { videoEpisode } from './__fixtures__/video';
import { persistShotPlanning } from './shot-planning-persistence';
const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { getEpisode: mocks.get, updateEpisode: mocks.update }, ApiError: class extends Error {} }));
beforeEach(() => vi.clearAllMocks());
it('候选只写解读；采纳的镜头/归档/装箱同次提交且回读使用正确API字段', async () => {
  const ep = videoEpisode(), interpretation = { ...ep.interpretation!, shotPlanning: { history: [] } };
  const patch = { interpretation, directing: [], executableUnits: [] };
  mocks.get.mockResolvedValueOnce({ interpretation: ep.interpretation, directing: ep.directing }).mockResolvedValueOnce({ interpretation, directing: [], executable_units: [] });
  await persistShotPlanning(ep, patch);
  expect(mocks.update.mock.calls[0][2]).toEqual({ interpretation, directing: [], executable_units: [] });
  expect(mocks.update.mock.calls[0][2]).not.toHaveProperty('production');
});
it('并发变化禁止覆盖，提交未知/回读不一致不当作成功，不自动再写', async () => {
  const ep = videoEpisode();mocks.get.mockResolvedValue({ directing: ['changed'] });
  await expect(persistShotPlanning(ep, { interpretation: ep.interpretation })).rejects.toThrow('已变化');expect(mocks.update).not.toHaveBeenCalled();
  mocks.get.mockResolvedValue({ interpretation: ep.interpretation, directing: ep.directing });mocks.update.mockRejectedValueOnce(new Error('disconnect'));
  await expect(persistShotPlanning(ep, { interpretation: ep.interpretation })).rejects.toThrow('未知');expect(mocks.update).toHaveBeenCalledTimes(1);
  mocks.update.mockResolvedValueOnce({});
  await expect(persistShotPlanning(ep, { interpretation: { ...ep.interpretation!, directorNote: 'new' } })).rejects.toThrow('回读未确认');expect(mocks.update).toHaveBeenCalledTimes(2);
});
