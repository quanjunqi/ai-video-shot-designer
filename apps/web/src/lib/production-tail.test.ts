import { beforeEach, expect, it, vi } from 'vitest';
import { videoEpisode } from './__fixtures__/video';
import type { Episode } from '@/types';
const m = vi.hoisted(() => ({ extract: vi.fn(), upload: vi.fn(), save: vi.fn(), get: vi.fn(), ep: null as Episode | null }));
vi.mock('./tail-frame', () => ({ extractLastFrameBlob: m.extract, uploadBoundaryFrame: m.upload }));
vi.mock('./api/client', () => ({ api: { getEpisode: m.get } }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ getEpisode: () => m.ep, updateEpisode: (_: string, patch: Partial<Episode>) => Object.assign(m.ep!, patch), saveToServer: m.save }) } }));
import { captureProductionTail } from './production-tail';
beforeEach(() => {
  vi.clearAllMocks(); m.ep = videoEpisode(); m.ep.production![0].takeVideoUrl = '/real.mp4';
  m.extract.mockResolvedValue(new Blob(['image'])); m.upload.mockResolvedValue('/tail.png');
  m.get.mockImplementation(async () => ({ production: structuredClone(m.ep!.production) }));
});
it('保存并回读尾帧及精确Take来源', async () => {
  expect(await captureProductionTail('e', 'u1')).toBe('/tail.png');
  expect(m.ep!.production![0].tailFrameSource?.videoUrl).toBe('/real.mp4');
  expect(m.save).toHaveBeenCalledTimes(1); expect(m.get).toHaveBeenCalledTimes(1);
});
it('抽帧期间重拍不能把旧尾帧绑到新Take', async () => {
  m.upload.mockImplementationOnce(async () => { m.ep!.production![0].takeVideoUrl = '/retake.mp4'; return '/tail.png'; });
  await expect(captureProductionTail('e', 'u1')).rejects.toThrow('Take已变化'); expect(m.save).not.toHaveBeenCalled();
});
it('抽帧失败不上传，回读不符不允许继续', async () => {
  m.extract.mockResolvedValueOnce(null);
  await expect(captureProductionTail('e', 'u1')).rejects.toThrow('抽取失败'); expect(m.upload).not.toHaveBeenCalled();
  m.get.mockResolvedValueOnce({ production: [] });
  await expect(captureProductionTail('e', 'u1')).rejects.toThrow('回读未确认');
});
