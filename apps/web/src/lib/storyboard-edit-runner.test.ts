import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asset, Episode } from '@/types';
import type { StoryboardReview } from '@/types/storyboard-review';
import { videoCard, videoEpisode } from './__fixtures__/video';
import { latestStoryboard, shotReviewToken } from './storyboard-review';

const mocks = vi.hoisted(() => ({ generate: vi.fn(), getTask: vi.fn(), listTasks: vi.fn(), listAssets: vi.fn(), save: vi.fn(), load: vi.fn(), assets: [] as Asset[], episode: undefined as unknown as Episode }));
vi.mock('@/lib/api/client', () => ({ api: mocks, ApiError: class ApiError extends Error {} }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ getEpisode: () => mocks.episode, saveStoryboardReview: mocks.save }) } }));
vi.mock('@/stores/useProjectStore', () => ({ useProjectStore: { getState: () => ({ getProject: () => ({ styleId: 's', aspectRatio: '16:9', currentSourceVersion: 1, sourceVersions: [{ version: 1, text: '原文' }] }) }) } }));
vi.mock('@/stores/useAssetStore', () => ({ useAssetStore: { getState: () => ({ assets: mocks.assets, loadAssetsFromServer: mocks.load }) } }));
vi.mock('@/stores/useStyleStore', () => ({ useStyleStore: { getState: () => ({ styles: [{ id: 's', prompt: '2D' }] }) } }));
import { runStoryboardEdit } from './storyboard-edit-runner';
const frame = (id: string) => ({ assetId: `ast_${id}`, url: `/api/v1/assets/ast_${id}/content`, sha256: 'a'.repeat(64), name: id });
const task = () => ({ id: 'job', status: 'succeeded', result_payload: { result: { 'output.image_urls.0': frame('result').url } } });
const input = () => ({ baseRevisionId: 'base', pose: 'start' as const, annotated: frame('annotation'), region: { x: .1, y: .2, width: .2, height: .3 }, instruction: '清包', preserve: '保留右手伞' });
const run = () => runStoryboardEdit('e', 'c1', 'new', 'gpt-image-2', 'http://studio', input());
const query = () => runStoryboardEdit('e', 'c1', 'query', '', 'http://studio');
beforeEach(() => {
  vi.clearAllMocks();mocks.assets = [];
  const card = videoCard();card.storyboardReview = { revisions: [{ id: 'base', createdAt: 1, reason: 'base', shotToken: shotReviewToken(card, '原文'), start: frame('original'), end: frame('end') }] };
  mocks.episode = { ...videoEpisode(), scriptDraft: '原文', directing: [card] };
  mocks.save.mockImplementation(async (_ep: string, _id: string, review: StoryboardReview) => { mocks.episode.directing![0].storyboardReview = structuredClone(review); });
  mocks.load.mockResolvedValue(true);
  mocks.listAssets.mockResolvedValue({items: ['original', 'annotation', 'result', 'end'].map(id => ({id:`ast_${id}`,name:id,sha256:'a'.repeat(64),content_type:'image/png'}))});
  mocks.generate.mockResolvedValue({ task_id: 'job' });mocks.getTask.mockImplementation(async () => task());
});
describe('局部修订收费链路与恢复', () => {
  it('意图先保存再提交1张，原图/标注顺序准确；只入候选且不改旧结束图', async () => {
    mocks.generate.mockImplementation(async () => { expect(mocks.episode.directing![0].storyboardReview!.editIntent!.frame.status).toBe('submitting');return {task_id:'job'}; });
    await run();expect(mocks.generate).toHaveBeenCalledTimes(1);
    const req = mocks.generate.mock.calls[0][0];expect(req.input.reference_images.map((r:{url:string}) => r.url)).toEqual([frame('original').url,frame('annotation').url]);
    const card = mocks.episode.directing![0];expect(latestStoryboard(card)?.id).toBe('base');expect(card.storyboardReview!.revisions[1].end).toBeUndefined();
    expect(card.storyboardReview!.revisions[1].generated!.context!.style).toBe('2D');
    expect(card.storyboardReview!.revisions[1].generated!.missingReferences).toContain('林小满');
    await query();expect(card.storyboardReview!.revisions).toHaveLength(2);expect(mocks.generate).toHaveBeenCalledTimes(1);
  });
  it('丢响应未知不重发，通过原标识恢复且保留完整候选', async () => {
    mocks.generate.mockRejectedValueOnce(new Error('响应丢失'));await expect(run()).rejects.toThrow('响应丢失');
    const intent = mocks.episode.directing![0].storyboardReview!.editIntent!;expect(intent.frame.status).toBe('unknown');
    await expect(run()).rejects.toThrow('先查询');
    mocks.listTasks.mockResolvedValue({items:[{...task(),project_id:'p',episode_id:'e',intent_payload:{metadata:{storyboard_edit_request_id:intent.frame.requestId}}}]});
    await query();expect(mocks.generate).toHaveBeenCalledTimes(1);expect(mocks.episode.directing![0].storyboardReview!.revisions).toHaveLength(2);
  });
  it('意图保存失败/资产摘要不符不收费；重复点击共用锁', async () => {
    mocks.save.mockRejectedValueOnce(new Error('保存失败'));await expect(run()).rejects.toThrow('保存失败');expect(mocks.generate).not.toHaveBeenCalled();
    mocks.listAssets.mockResolvedValueOnce({items:[]});await expect(run()).rejects.toThrow('摘要');expect(mocks.generate).not.toHaveBeenCalled();
    const first=run();await expect(run()).rejects.toThrow('正在处理');await first;expect(mocks.generate).toHaveBeenCalledTimes(1);
  });
  it('收费结果到达时原文改变，保留固定结果但不绑定候选', async () => {
    mocks.getTask.mockImplementation(async () => {mocks.episode.scriptDraft='新原文';return task();});
    await expect(run()).rejects.toThrow('已变化');const review=mocks.episode.directing![0].storyboardReview!;
    expect(review.editIntent!.frame.frame).toEqual(frame('result'));expect(review.revisions).toHaveLength(1);
    await expect(query()).rejects.toThrow('已变化');expect(mocks.generate).toHaveBeenCalledTimes(1);
  });
  it('运行任务可查询，ready查询不提交；模型成功但无固定资产时只恢复交付', async () => {
    mocks.getTask.mockResolvedValueOnce({id:'job',status:'running'});await run();expect(mocks.episode.directing![0].storyboardReview!.editIntent!.frame.status).toBe('running');
    mocks.listAssets.mockResolvedValueOnce({items:[]});await expect(query()).rejects.toThrow('尚未交付');expect(mocks.generate).toHaveBeenCalledTimes(1);
    const intent=mocks.episode.directing![0].storyboardReview!.editIntent!;intent.frame.status='ready';intent.frame.taskId=undefined;
    await query();expect(mocks.generate).toHaveBeenCalledTimes(1);
  });
  it('业务failed但上游可能已计费必须保留unknown，禁止新修订重发', async () => {
    mocks.getTask.mockResolvedValue({id:'job',status:'failed',error:'模型中心读不到上游结果；上游可能已生成并计费，请勿重发：409 DELIVERY_RECOVERY_UNAVAILABLE'});
    await expect(run()).rejects.toThrow('请勿重发');
    expect(mocks.episode.directing![0].storyboardReview!.editIntent!.frame.status).toBe('unknown');
    await expect(run()).rejects.toThrow('先查询');expect(mocks.generate).toHaveBeenCalledTimes(1);
  });
  it('回读对象键重排不使原任务失效，查询可继续交付候选', async () => {
    mocks.getTask.mockResolvedValueOnce({id:'job',status:'running'});await run();
    const card=mocks.episode.directing![0];
    card.storyboardReview!.revisions[0].start=Object.fromEntries(Object.entries(card.storyboardReview!.revisions[0].start).reverse()) as typeof card.storyboardReview.revisions[0]['start'];
    await query();expect(card.storyboardReview!.revisions).toHaveLength(2);expect(mocks.generate).toHaveBeenCalledTimes(1);
  });
});
