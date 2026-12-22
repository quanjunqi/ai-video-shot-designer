import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, ShotCard } from '@/types';
import { videoCard, videoEpisode } from '@/lib/__fixtures__/video';
import { shotReviewToken } from '@/lib/storyboard-review';
import { StoryboardReadbackError } from '@/lib/storyboard-persistence';
const mocks = vi.hoisted(() => ({ episode: undefined as unknown as Episode, listAssets: vi.fn(), saveDirectingShot: vi.fn(), refreshStoryboard: vi.fn() }));
vi.mock('./useGatewayModels', () => ({ useStageModel: () => ({ code: 'image', name: 'image' }) }));
vi.mock('@/lib/api/client', () => ({ api: { listAssets: mocks.listAssets }, ApiError: class extends Error {} }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ getEpisode: () => mocks.episode, saveDirectingShot: mocks.saveDirectingShot, refreshStoryboard: mocks.refreshStoryboard }) } }));
vi.mock('@/stores/useProjectStore', () => ({ useProjectStore: Object.assign((selector: (state: { projects: never[] }) => unknown) => selector({ projects: [] }), { getState: () => ({ getProject: () => undefined }) }) }));
import { useStoryboardReview } from './useStoryboardReview';

beforeEach(() => {
  vi.clearAllMocks();
  const card = videoCard();
  const frame = (id: string, sha: string) => ({ assetId: `ast_${id}`, url: `/api/v1/assets/ast_${id}/content`, sha256: sha.repeat(64), name: id });
  const pair = { shotToken: shotReviewToken(card, '原文'), sceneName: card.refs.scene!, layout: frame('layout', 'a'), material: frame('material', 'b') };
  card.storyboardReview = { revisions: [], frameReferences: { start: pair, end: pair } };
  mocks.episode = { ...videoEpisode(), scriptDraft: '原文', directing: [card] };
  mocks.listAssets.mockResolvedValue({ items: [pair.layout, pair.material].map(frame => ({ id: frame.assetId, sha256: frame.sha256, content_type: 'image/png' })) });
  mocks.saveDirectingShot.mockResolvedValue(undefined);
});
const hook = () => renderHook(() => useStoryboardReview(mocks.episode, mocks.episode.directing![0], '原文'));
describe('参考设置保存入口', () => {
  it('经专用保存路径保留旧图与另一时点，不调用模型；失效时可逐时点清除', async () => {
    mocks.episode.directing![0].storyboardReview!.frameReferences!.end!.shotToken = '旧依据';
    const { result } = hook();
    await act(async () => { expect(await result.current.saveFrameReferences('start')).toBe(true); });
    const changed = mocks.saveDirectingShot.mock.calls[0][1] as ShotCard;
    expect(changed.storyboardReview!.frameReferences!.start).toBeUndefined();
    expect(changed.storyboardReview!.frameReferences!.end!.shotToken).toBe('旧依据');
    expect(changed.storyboardReview!.revisions).toEqual([]);
  });
  it('媒体回读时原文变化不保存', async () => {
    const media = await mocks.listAssets();
    mocks.listAssets.mockImplementation(async () => { mocks.episode.scriptDraft = '新原文'; return media; });
    const { result } = hook();
    await act(async () => { expect(await result.current.saveFrameReferences('start', {})).toBe(false); });
    expect(mocks.saveDirectingShot).not.toHaveBeenCalled();
    expect(result.current.state.status).toBe('error');
  });
  it('保存回读未知时阻止重复保存，明确重读后恢复', async () => {
    mocks.saveDirectingShot.mockRejectedValueOnce(new StoryboardReadbackError('保存待确认'));
    const { result } = hook();
    await act(async () => { await result.current.saveFrameReferences('start'); });
    expect(result.current.state.status).toBe('unknown');
    await act(async () => { await result.current.saveFrameReferences('start'); });
    expect(mocks.saveDirectingShot).toHaveBeenCalledTimes(1);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.state.status).toBe('idle');
  });
  it('未确认不保存；新构图模式可不配材质，保留另一时点及旧历史', async () => {
    const card = mocks.episode.directing![0];
    card.storyboardReview!.frameReferences!.start!.material = undefined;
    const { result } = hook();
    await act(async () => { expect(await result.current.saveFrameReferences('start', {}, { confirmed: false, instruction: '' })).toBe(false); });
    expect(mocks.saveDirectingShot).not.toHaveBeenCalled();
    await act(async () => { expect(await result.current.saveFrameReferences('start', {}, { confirmed: true, instruction: '保持远侧单肩关系' })).toBe(true); });
    const changed = mocks.saveDirectingShot.mock.calls[0][1] as ShotCard;
    expect(changed.storyboardReview!.frameReferences!.start).toMatchObject({ mode: 'composition', confirmed: true, instruction: '保持远侧单肩关系' });
    expect(changed.storyboardReview!.frameReferences!.end).toEqual(card.storyboardReview!.frameReferences!.end);
    expect(changed.storyboardReview!.revisions).toEqual(card.storyboardReview!.revisions);
  });
  it('生成未知时不能修改参考或清除设置', async () => {
    const card = mocks.episode.directing![0];
    card.storyboardReview!.generation = { start: { status: 'unknown' }, end: { status: 'ready' } } as unknown as NonNullable<ShotCard['storyboardReview']>['generation'];
    const { result } = hook();
    await act(async () => { expect(await result.current.saveFrameReferences('start')).toBe(false); });
    expect(mocks.saveDirectingShot).not.toHaveBeenCalled();
  });
});
