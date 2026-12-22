import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api/client';
import { prepareVideoPrompt } from './prepare-video-prompt';
import { buildProductionVideoRequest } from './production-video';
import { videoAsset, videoEpisode } from './__fixtures__/video';

vi.mock('@/lib/api/client', () => ({ api: { runModelTest: vi.fn() } }));

const refPrompt = (body: string) => `subject_definitions:\nN/A\nsummary:\n[reference generation] One shot.\nretention_analysis:\nN/A\ndetailed_description:\n${body}\noverall_soundscape:\nRoom tone.\nnon_diegetic_music:\nN/A`;

function payload(modelCode = 'h3-video-ref') {
  const result = buildProductionVideoRequest({ episode: videoEpisode(), shotId: 'u2', modelCode,
    assets: [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')], origin: 'http://studio', defaultTransitionMode: 'first_last_frame' });
  result.input.prompt = refPrompt('[Shot 1] 转身。<d>[Chinese]别开门。</d>');
  return result;
}

describe('视频英文预处理的网关边界', () => {
  beforeEach(() => { vi.mocked(api.runModelTest).mockReset(); });

  it('非H3沿用原请求，不调用文本模型', async () => {
    const source = payload('other-video');
    expect(await prepareVideoPrompt(source, '')).toBe(source);
    expect(api.runModelTest).not.toHaveBeenCalled();
  });

  it('使用选定云端文本模型并保留引用、参数、元数据及原文对白', async () => {
    const source = payload();
    vi.mocked(api.runModelTest).mockResolvedValue({ ok: true, run: { status: 200, duration: '1s', extracted: {
      'choices.0.message.content': JSON.stringify({ prompt: refPrompt('[Shot 1] Turns around. __H3_DIALOGUE_0__') }),
    } } });
    const result = await prepareVideoPrompt(source, 'deepseek-v4-pro');
    expect(api.runModelTest).toHaveBeenCalledWith('deepseek-v4-pro', {
      messages: [{ role: 'user', content: expect.not.stringContaining('别开门') }],
    });
    expect(result).toEqual({ ...source, input: { ...source.input,
      prompt: refPrompt('[Shot 1] Turns around. <d>[Chinese]别开门。</d>'),
    } });
    expect(source.input.prompt).toContain('转身');
  });

  it('未选模型时不发起请求，失败也不返回待提交视频', async () => {
    await expect(prepareVideoPrompt(payload(), '')).rejects.toThrow('视频尚未提交');
    expect(api.runModelTest).not.toHaveBeenCalled();
    vi.mocked(api.runModelTest).mockResolvedValue({ ok: false, run: { status: 503, duration: '1s' } });
    await expect(prepareVideoPrompt(payload(), 'text')).rejects.toThrow('调用未成功');
    expect(api.runModelTest).toHaveBeenCalledTimes(1);
  });

  it('空正文或网络错误不重试、不回落中文提示词', async () => {
    vi.mocked(api.runModelTest).mockResolvedValue({ ok: true, run: { status: 200, duration: '1s' } });
    await expect(prepareVideoPrompt(payload(), 'text')).rejects.toThrow('没有返回');
    vi.mocked(api.runModelTest).mockRejectedValue(new Error('network failure'));
    await expect(prepareVideoPrompt(payload(), 'text')).rejects.toThrow('network failure');
    expect(api.runModelTest).toHaveBeenCalledTimes(2);
  });
});
