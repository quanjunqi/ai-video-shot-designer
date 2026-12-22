import { beforeEach, expect, it, vi } from 'vitest';
import { videoEpisode } from './__fixtures__/video';
import type { Episode } from '@/types';
const m = vi.hoisted(() => ({ run: vi.fn(), save: vi.fn(), get: vi.fn(), ep: null as Episode | null }));
vi.mock('./api/client', () => ({ api: { getEpisode: m.get, runModelTest: m.run } }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ getEpisode: () => m.ep, updateEpisode: (_: string, patch: Partial<Episode>) => Object.assign(m.ep!, patch), saveToServer: m.save }) } }));
import { prepareProductionVideoPrompt } from './production-prompt-preparation';
import { buildProductionVideoRequest } from './production-video';
import { videoAsset } from './__fixtures__/video';
const refPrompt = (body: string) => `subject_definitions:\nN/A\nsummary:\n[reference generation] One shot.\nretention_analysis:\nN/A\ndetailed_description:\n${body}\noverall_soundscape:\nRoom tone.\nnon_diegetic_music:\nN/A`;

function payload() {
  const p = buildProductionVideoRequest({ episode: videoEpisode(), shotId: 'u2', modelCode: 'h3-video-ref', assets: [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')], origin: 'http://studio', defaultTransitionMode: 'first_last_frame' });
  p.input.prompt = refPrompt('[Shot 1] 转身。'); return p;
}
const success = () => ({ ok: true, run: { extracted: { request_id: 'safe-request', 'choices.0.message.content': JSON.stringify({ prompt: refPrompt('[Shot 1] Turns around.') }) } } });
beforeEach(() => {
  vi.resetAllMocks(); m.ep = videoEpisode();
  m.get.mockImplementation(async () => ({ production: structuredClone(m.ep!.production) }));
  m.run.mockImplementation(async () => {
    expect(m.save).toHaveBeenCalled(); expect(m.get).toHaveBeenCalled();
    expect(m.ep!.production!.find(s => s.id === 'u2')!.promptPreparations!.at(-1)!.status).toBe('submitting');
    return success();
  });
});
it('先保存回读意图，保存响应和安全请求号，重复操作复用有效结果', async () => {
  const p = payload();
  expect((await prepareProductionVideoPrompt('e', 'u2', p, 'text')).input.prompt).toBe(refPrompt('[Shot 1] Turns around.'));
  expect(m.ep!.production![1].promptPreparations![0].gatewayRequestId).toBe('safe-request');
  await prepareProductionVideoPrompt('e', 'u2', p, 'text'); expect(m.run).toHaveBeenCalledTimes(1);
});
it('意图回读失败不调用模型', async () => {
  m.get.mockResolvedValueOnce({ production: [] });
  await expect(prepareProductionVideoPrompt('e', 'u2', payload(), 'text')).rejects.toThrow('回读未确认');
  expect(m.run).not.toHaveBeenCalled();
});
it('网络未知保存后阻止刷新再次调用，即使输入已改变', async () => {
  m.run.mockRejectedValueOnce(new Error('network'));
  await expect(prepareProductionVideoPrompt('e', 'u2', payload(), 'text')).rejects.toThrow('未知');
  m.ep = structuredClone(m.ep);
  await expect(prepareProductionVideoPrompt('e', 'u2', payload(), 'other')).rejects.toThrow('原调用未确认');
  expect(m.run).toHaveBeenCalledTimes(1);
});
it('非法响应留档并停止，下一次显式操作才携带原响应修订', async () => {
  m.run.mockResolvedValueOnce({ ok: true, run: { extracted: { 'choices.0.message.content': 'bad JSON' } } });
  await expect(prepareProductionVideoPrompt('e', 'u2', payload(), 'text')).rejects.toThrow('有效JSON');
  expect(m.run).toHaveBeenCalledTimes(1);
  expect(m.ep!.production![1].promptPreparations![0].response).toBe('bad JSON');
  await prepareProductionVideoPrompt('e', 'u2', payload(), 'text');
  expect(m.run.mock.calls[1][1].messages[0].content).toContain('bad JSON');
  expect(m.ep!.production![1].promptPreparations).toHaveLength(2);
});
