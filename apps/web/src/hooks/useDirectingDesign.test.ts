import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { videoCard, videoEpisode } from '@/lib/__fixtures__/video';

const state = vi.hoisted(() => ({
  run: vi.fn(), update: vi.fn(), save: vi.fn(), current: null as unknown,
  cards: [] as unknown[],
  projectAvailable: true,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));
vi.mock('@/features/comic/useGatewayModels', () => ({ useStageModel: () => ({ code: 'deepseek-v4-pro' }) }));
vi.mock('@/lib/api/client', () => ({ api: { runModelTest: state.run } }));
vi.mock('@/stores/useProjectStore', () => ({ useProjectStore: { getState: () => ({ getProject: () => state.projectAvailable
  ? { currentSourceVersion:1, sourceVersions:[{version:1,text:'项目完整原文'}] } : undefined }) } }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ getEpisode: () => state.current, updateEpisode: state.update, saveDirectingShot: state.save, loadFromServer: async () => {} }) } }));
vi.mock('@/stores/useAssetStore', () => ({ useAssetStore: { getState: () => ({ assets: [] }) } }));
vi.mock('@/mocks/directing', () => ({ buildDirecting: () => state.cards, buildExecutableUnits: () => [] }));
vi.mock('@/mocks/assets', () => ({ buildInterpretation: () => ({ facts: [], constraints: [], rawFacts: [], breakdown: [] }) }));

import { useDirectingDesign as useDesign } from './useDirectingDesign';
import type { Episode } from '@/types';
import type { ShotPlan } from '@/types/shot-planning';

const plan: ShotPlan = { id: 'reviewed-plan', basis: 'test-basis', createdAt: '2026-12-05T00:00:00Z', modelCode: 'test', shots: [], sourceExcerpts: [] };
vi.mock('@/lib/shot-plan-review', () => ({ assertShotPlanReviewed: () => {} }));
vi.mock('@/lib/shot-planning', () => ({ assertShotPlanCurrent: () => {}, materializeShotPlan: () => state.cards }));
vi.mock('@/lib/shot-planning-persistence', () => ({ persistShotPlanning: async (episode: Episode, patch: Partial<Episode>) => state.update(episode.id, patch) }));
// 既有逐镜缓存/失败回滚用已评审规划输入；规划覆盖与变源另由真实纯函数测试验证。
function withReviewedPlan(episode: Episode): Episode {
  return { ...episode, interpretation: { ...episode.interpretation!, shotPlanning: { candidate: plan, history: [] } } };
}
function useDirectingDesign(episode: Episode) {
  const design = useDesign(withReviewedPlan(episode));
  return { ...design, generate: () => design.generatePlan(plan) };
}

function output(card: ReturnType<typeof videoCard>) {
  return { ok: true, run: { extracted: { 'choices.0.message.content': JSON.stringify({ shots: [{
    shotId: card.id, characters: card.world.characters, props: [], cameraZone: '人物左后方',
    shotSize: '中景', lightingState: '冷白顶光', colorTemp: '偏冷中性照明', overallTone: '自然材质本色', sceneState: '门关闭', endPose: '停在门外', continuity: { before: [], changes: [] },
  }] }) } } };
}
function reviewed(card: ReturnType<typeof videoCard>) {
  return { ok:true, run:{ extracted:{ 'choices.0.message.content':JSON.stringify({shots:[{shotId:card.id,issues:[]}]}) } } };
}

describe('分镜逐镜请求及已验证结果复用', () => {
  beforeEach(() => { vi.clearAllMocks(); state.projectAvailable = true; });

  it('失败不覆盖；手动重试复用成功镜头，只调用失败镜头', async () => {
    const cards = [videoCard({ id: 'one' }), videoCard({ id: 'two', index: 2 })];
    const episode = { ...videoEpisode(), scriptDraft: '剧本原文', directing: cards };
    state.cards = cards;
    state.current = withReviewedPlan(episode);
    state.run.mockResolvedValueOnce({ ok: true, run: { extracted: { 'choices.0.message.content': '{"props":[]}' } } })
      .mockResolvedValueOnce(output(cards[0])).mockResolvedValueOnce(reviewed(cards[0])).mockRejectedValueOnce(new Error('上游截断'));
    const { result } = renderHook(() => useDirectingDesign(episode));
    await act(async () => { await result.current.generate(); });
    expect(state.run).toHaveBeenCalledTimes(4);
    expect(state.update).not.toHaveBeenCalled();
    expect(result.current.error).toContain('上游截断');
    const firstPrompt = state.run.mock.calls[1][1].messages[0].content;
    expect(firstPrompt).toContain('"id":"one"');
    expect(firstPrompt).not.toContain('"id":"two"');
    expect(state.run.mock.calls[3][1].messages[0].content).toContain('停在门外');

    state.run.mockResolvedValueOnce(output(cards[1])).mockResolvedValueOnce(reviewed(cards[1]));
    await act(async () => { await result.current.generate(); });
    expect(state.run).toHaveBeenCalledTimes(6);
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update.mock.calls[0][1].directing.map((card: { id: string }) => card.id)).toEqual(['one', 'two']);
    expect(result.current.error).toBeNull();
  });

  it('原文变化后不复用旧提示词的结果', async () => {
    const card = videoCard({ id: 'one' });
    const episode = { ...videoEpisode(), scriptDraft: '原文一', directing: [card] };
    state.cards = [card]; state.current = withReviewedPlan(episode);
    state.run.mockImplementation((_model: string, runtime: { messages: { content: string }[] }) =>
      runtime.messages[0].content.includes('你是剧本制片拆解师')
        ? Promise.resolve({ ok: true, run: { extracted: { 'choices.0.message.content': '{"props":[]}' } } })
        : Promise.resolve(runtime.messages[0].content.includes('你是分镜连续性复核员') ? reviewed(card) : output(card)));
    const { result, rerender } = renderHook(({ current }) => useDirectingDesign(current), { initialProps: { current: episode } });
    await act(async () => { await result.current.generate(); });
    const revised = { ...episode, scriptDraft: '原文二' }; state.current = revised;
    rerender({ current: revised });
    await act(async () => { await result.current.generate(); });
    expect(state.run).toHaveBeenCalledTimes(6);
    expect(state.run.mock.calls[3][1].messages[0].content).toContain('原文二');
  });

  it('内容校验拒绝不自动重发；明确再次生成才携带拒绝原因修正', async () => {
    const card = videoCard({ id: 'one' });
    const episode = { ...videoEpisode(), scriptDraft: '剧本原文', directing: [card] };
    state.cards = [card]; state.current = withReviewedPlan(episode);
    const invalid = output(card);
    const body = JSON.parse(invalid.run.extracted['choices.0.message.content']);
    delete body.shots[0].continuity;
    invalid.run.extracted['choices.0.message.content'] = JSON.stringify(body);
    state.run.mockResolvedValueOnce({ ok: true, run: { extracted: { 'choices.0.message.content': '{"props":[]}' } } })
      .mockResolvedValueOnce(invalid);
    const { result } = renderHook(() => useDirectingDesign(episode));
    await act(async () => { await result.current.generate(); });
    expect(state.run).toHaveBeenCalledTimes(2);
    expect(state.update).not.toHaveBeenCalled();
    expect(result.current.error).toContain('缺少道具开拍状态');
    state.run.mockResolvedValueOnce(output(card)).mockResolvedValueOnce(reviewed(card));
    await act(async () => { await result.current.generate(); });
    expect(state.run).toHaveBeenCalledTimes(4);
    expect(state.run.mock.calls[2][1].messages[0].content).toContain('上次响应已返回，但内容校验拒绝');
    expect(state.update).toHaveBeenCalledTimes(1);
  });

  it('同一时刻重复触发不会重复提交收费请求', async () => {
    const card = videoCard({ id: 'one' });
    const episode = { ...videoEpisode(), scriptDraft: '剧本原文', directing: [card] };
    state.cards = [card]; state.current = withReviewedPlan(episode);
    state.run.mockResolvedValueOnce({ ok: true, run: { extracted: { 'choices.0.message.content': '{"props":[]}' } } })
      .mockResolvedValueOnce(output(card)).mockResolvedValueOnce(reviewed(card));
    const { result } = renderHook(() => useDirectingDesign(episode));
    await act(async () => { await Promise.all([result.current.generate(), result.current.generate()]); });
    expect(state.run).toHaveBeenCalledTimes(3);
    expect(state.update).toHaveBeenCalledTimes(1);
  });

  it('复核请求失败保留已返回调度；明确继续时只再次复核', async () => {
    const card = videoCard({ id: 'one' });
    const episode = { ...videoEpisode(), scriptDraft: '剧本原文', directing: [card] };
    state.cards = [card]; state.current = withReviewedPlan(episode);
    state.run.mockResolvedValueOnce({ ok:true, run:{extracted:{'choices.0.message.content':'{"props":[]}'}} })
      .mockResolvedValueOnce(output(card)).mockRejectedValueOnce(new Error('复核提交未知'));
    const { result } = renderHook(() => useDirectingDesign(episode));
    await act(async () => { await result.current.generate(); });
    expect(state.run).toHaveBeenCalledTimes(3);
    expect(state.update).not.toHaveBeenCalled();
    state.run.mockResolvedValueOnce(reviewed(card));
    await act(async () => { await result.current.generate(); });
    expect(state.run).toHaveBeenCalledTimes(4);
    expect(state.run.mock.calls[3][1].messages[0].content).toContain('你是分镜连续性复核员');
    expect(state.update).toHaveBeenCalledTimes(1);
  });
  it('未加载全剧原文时不以单集冒充全剧身份表，也不提交模型请求', async () => {
    state.projectAvailable = false;
    const { result } = renderHook(() => useDirectingDesign(videoEpisode()));
    await act(async () => { await result.current.generate(); });
    expect(state.run).not.toHaveBeenCalled();
    expect(result.current.error).toContain('完整剧本尚未加载');
  });
  it('只设计选中镜头，经专用保存回读；不重新装箱或覆盖其他镜头与Take', async () => {
    const card = videoCard({ id: 'one', storyboardReview: { revisions: [] } });
    const other = videoCard({ id: 'two', index: 2 });
    const episode = { ...videoEpisode(), scriptDraft: '剧本原文', directing: [card, other] };
    state.current = withReviewedPlan(episode); state.cards = [card, other];
    state.save.mockImplementation(async (_id, changed: typeof card) => {
      const current = state.current as typeof episode;
      state.current = { ...current, directing: current.directing.map(item => item.id === changed.id ? changed : item) };
    });
    state.run.mockResolvedValueOnce({ ok: true, run: { extracted: { 'choices.0.message.content': '{"props":[]}' } } })
      .mockResolvedValueOnce(output(card)).mockResolvedValueOnce(reviewed(card));
    const { result } = renderHook(() => useDirectingDesign(episode));
    await act(async () => { await result.current.generateShot('one'); });
    expect(state.update).not.toHaveBeenCalled();
    expect(state.save).toHaveBeenCalledTimes(2);
    expect(state.save.mock.calls.at(-1)![1]).toEqual(expect.objectContaining({ id: 'one', status: 'AWAITING_USER', storyboardReview: expect.objectContaining({ revisions: [], designDraft: expect.objectContaining({ registry: expect.any(Object) }) }) }));
    expect((state.current as typeof episode).directing[1]).toBe(other);
    expect(state.save.mock.calls.at(-1)![1].acting.dialog).toEqual(card.acting.dialog);
    expect(state.run).toHaveBeenCalledTimes(3);
  });
});
