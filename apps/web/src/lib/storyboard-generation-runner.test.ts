import { beforeEach, describe, expect, it, vi } from 'vitest';
import { videoAsset, videoCard, videoEpisode } from './__fixtures__/video';
import type { Asset, Episode } from '@/types';
import type { StoryboardReview } from '@/types/storyboard-review';

const mocks = vi.hoisted(() => ({ generate: vi.fn(), getTask: vi.fn(), listTasks: vi.fn(), listAssets: vi.fn(), save: vi.fn(), load: vi.fn(), assets: [] as Asset[], episode: undefined as unknown as Episode }));
vi.mock('@/lib/api/client', () => ({ api: mocks, ApiError: class ApiError extends Error {} }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ getEpisode: () => mocks.episode, saveStoryboardReview: mocks.save }) } }));
vi.mock('@/stores/useProjectStore', () => ({ useProjectStore: { getState: () => ({ getProject: () => ({ styleId: 's', aspectRatio: '16:9', currentSourceVersion: 1, sourceVersions: [{ version: 1, text: '原文' }] }) }) } }));
vi.mock('@/stores/useAssetStore', () => ({ useAssetStore: { getState: () => ({ assets: mocks.assets, loadAssetsFromServer: mocks.load }) } }));
vi.mock('@/stores/useStyleStore', () => ({ useStyleStore: { getState: () => ({ styles: [{ id: 's', prompt: '2D国漫' }] }) } }));
import { prepareStoryboardGeneration, runStoryboardGeneration, storyboardGenerationContext } from './storyboard-generation-runner';
import { shotReviewToken } from './storyboard-review';

const task = (id: string) => ({ id, status: 'succeeded', result_payload: { result: { 'output.image_urls.0': `http://studio/api/v1/assets/ast_${id}/content` } } });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.assets = [];
  mocks.episode = { ...videoEpisode(), scriptDraft: '原文', directing: [videoCard({ event: { ...videoCard().event, endPose: '双手放下，停留车旁' } })] };
  mocks.load.mockResolvedValue(true);
  mocks.save.mockImplementation(async (_ep: string, _shot: string, review: StoryboardReview) => { mocks.episode = { ...mocks.episode, directing: [{ ...mocks.episode.directing![0], storyboardReview: structuredClone(review) }] }; });
  mocks.generate.mockResolvedValueOnce({ task_id: 'first' }).mockResolvedValueOnce({ task_id: 'last' });
  mocks.getTask.mockImplementation(async (id: string) => task(id));
  mocks.listAssets.mockResolvedValue({ items: ['first', 'last'].map(id => ({ id: `ast_${id}`, sha256: 'a'.repeat(64), content_type: 'image/png', name: id })) });
});
const run = (mode: 'new' | 'end' | 'replace-end' | 'query' | 'continue') => runStoryboardGeneration('e', 'c1', mode, 'gpt-image-2', 'http://studio', '测试起止');
describe('收费生图提交与恢复', () => {
  const configure = () => {
    const card = mocks.episode.directing![0];
    const frame = (id: string, sha: string) => ({ assetId: `ast_${id}`, url: `/api/v1/assets/ast_${id}/content`, sha256: sha.repeat(64), name: id });
    const start = { shotToken: shotReviewToken(card, '原文'), sceneName: card.refs.scene!, layout: frame('layout', 'b'), material: frame('material', 'c') };
    const end = { ...start, layout: frame('endlayout', 'd') };
    card.storyboardReview = { revisions: [], frameReferences: { start, end } };
    mocks.assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
    const media = [start.layout, start.material, end.layout].map(item => ({ id: item.assetId, sha256: item.sha256, content_type: 'image/png', name: item.name }));
    mocks.listAssets.mockResolvedValue({ items: [...media, ...['first', 'last'].map(id => ({ id: `ast_${id}`, sha256: 'a'.repeat(64), content_type: 'image/png', name: id }))] });
    return structuredClone(card.storyboardReview.frameReferences!);
  };
  it('正式提交按时点使用构图/材质+身份；编号与实传一致，不混入全场景和原start', async () => {
    const plan = configure();
    await run('new');
    const requests = mocks.generate.mock.calls.map(call => call[0]);
    expect(requests).toHaveLength(2);
    expect(requests[0].input.reference_images.map((ref: { url: string }) => ref.url)).toEqual([plan.start!.layout.url, plan.start!.material!.url, 'http://studio/林小满.png', 'http://studio/焦叔.png'].map(url => url.replace('林小满', encodeURIComponent('林小满')).replace('焦叔', encodeURIComponent('焦叔'))));
    expect(requests[1].input.reference_images[0].url).toBe(plan.end!.layout.url);
    expect(requests[1].input.reference_images).toHaveLength(4);
    expect(requests[1].input.prompt).toContain('图1=本时点构图');
    expect(requests[1].input.prompt).toContain('图4=人物');
    expect(requests[1].input.prompt).not.toContain('图5=');
    const review = mocks.episode.directing![0].storyboardReview!;
    expect(review.revisions[0].generated!.context!.frameReferences).toEqual(plan);
    expect(review.generation!.frameReferences).toEqual(plan);
  });
  it('新构图无材质模式的预览与实际请求同序同词，并保留场景', async () => {
    configure();
    const plan = mocks.episode.directing![0].storyboardReview!.frameReferences!;
    for (const pose of ['start', 'end'] as const) {
      plan[pose] = { ...plan[pose]!, material: undefined, mode: 'composition', confirmed: true, instruction: '远侧左肩单包，双手空置' };
    }
    const preview = prepareStoryboardGeneration(storyboardGenerationContext('e', 'c1'), 'http://studio');
    expect(preview.startRefs.map(ref => ref.kind)).toEqual(['layout', 'character', 'character', 'scene']);
    expect(preview.endUsesStart).toBe(false);
    await run('new');
    for (const [i, pose] of (['start', 'end'] as const).entries()) {
      const request = mocks.generate.mock.calls[i][0];
      expect(request.input.prompt).toBe(preview[pose === 'start' ? 'startPrompt' : 'endPrompt']);
      expect(request.input.prompt).toContain('远侧左肩单包，双手空置');
      expect(request.input.reference_images.map((ref: { url: string }) => ref.url)).toEqual(preview[pose === 'start' ? 'startRefs' : 'endRefs'].map(ref => new URL(ref.url).pathname.startsWith('/api/v1/assets/') ? new URL(ref.url).pathname : ref.url));
    }
  });
  it('基础模式结束预览明确保留本次起始图占位，提交绑定实际交付资产', async () => {
    const preview = prepareStoryboardGeneration(storyboardGenerationContext('e', 'c1'), 'http://studio');
    expect(preview.endUsesStart).toBe(true);
    await run('new');
    expect(mocks.generate.mock.calls[1][0].input.prompt).toBe(preview.endPrompt);
    expect(mocks.generate.mock.calls[1][0].input.reference_images.at(-1).url).toBe('/api/v1/assets/ast_first/content');
  });
  it('媒体回读期间改机位在收费前拒绝，不能用await前的快照继续', async () => {
    configure();
    const media = await mocks.listAssets();
    mocks.listAssets.mockImplementation(async () => {
      mocks.episode.directing![0].camera.lens = '85mm';
      return media;
    });
    await expect(run('new')).rejects.toThrow('已变化');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('首帧返回后参考变化保留已付费原片，拒绝新增结束图和发布', async () => {
    configure();
    mocks.getTask.mockImplementation(async (id: string) => {
      mocks.episode.directing![0].storyboardReview!.frameReferences!.end!.layout.sha256 = 'e'.repeat(64);
      return task(id);
    });
    await expect(run('new')).rejects.toThrow('已变化');
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.episode.directing![0].storyboardReview!.generation!.start.frame).toBeTruthy();
    expect(mocks.episode.directing![0].storyboardReview!.revisions).toHaveLength(0);
  });
  it('明确另建结束任务只发一张，复用start且完整保留未知generation', async () => {
    await run('new');
    const review=mocks.episode.directing![0].storyboardReview!;
    review.revisions=[];review.generation!.published=false;review.generation!.end={...review.generation!.end,status:'unknown',frame:undefined,error:'提交结果未知'};
    const interrupted=structuredClone(review.generation!);
    mocks.generate.mockReset().mockResolvedValue({task_id:'last'});
    await run('replace-end');
    const saved=mocks.episode.directing![0].storyboardReview!;
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.generate.mock.calls[0][0].metadata.storyboard_pose).toBe('end');
    expect(saved.generation!.start).toEqual(interrupted.start);
    expect(saved.generationHistory).toEqual([interrupted]);
    expect(saved.generation!.end.requestId).not.toBe(interrupted.end.requestId);
    expect(saved.revisions).toHaveLength(1);
  });
  it('运行中、已发布或依据变化不能另建中断结束图任务', async () => {
    await run('new');mocks.generate.mockClear();
    await expect(run('replace-end')).rejects.toThrow('无法保留');
    const review=mocks.episode.directing![0].storyboardReview!;review.revisions=[];review.generation!.published=false;review.generation!.end.status='running';
    await expect(run('replace-end')).rejects.toThrow('无法保留');
    review.generation!.end.status='unknown';mocks.episode.directing![0].event.main='修改起点';
    await expect(run('replace-end')).rejects.toThrow('无法保留');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('跨空间显式取景重做只发一张：仅可见人物+终点场景，无室内及原start，计划快照保留', async () => {
    const card = mocks.episode.directing![0];
    card.refs.endScene = '街口';
    mocks.assets = [videoAsset('林小满'),videoAsset('焦叔'),videoAsset('高架桥下','scene'),videoAsset('街口','scene')];
    await run('new');
    const start = structuredClone(mocks.episode.directing![0].storyboardReview!.generation!.start);
    mocks.episode.directing![0].storyboardReview!.endPlan = {visibleCharacters:['林小满'],framing:'仅门外林小满侧身，门内人物不入画'};
    mocks.generate.mockReset().mockResolvedValue({task_id:'last'});
    await run('end');
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    const request = mocks.generate.mock.calls[0][0];
    expect(request.input.reference_images).toHaveLength(2);
    expect(request.input.prompt).toContain('入画人物仅：林小满');
    expect(request.input.reference_images.some((r:{url:string})=>r.url.includes('ast_first'))).toBe(false);
    const review = mocks.episode.directing![0].storyboardReview!;
    expect(review.generation!.start).toEqual(start);
    expect(review.revisions.at(-1)!.generated!.context!.endPlan).toEqual(review.endPlan);
  });
  it('跨空间计划无终点场景或人物名单无效时不收费', async () => {
    const card = mocks.episode.directing![0];card.refs.endScene='街口';
    card.storyboardReview={revisions:[],endPlan:{visibleCharacters:['林小满'],framing:'门外侧身'}};
    await expect(run('new')).rejects.toThrow('终点场景');
    expect(mocks.generate).not.toHaveBeenCalled();
    card.storyboardReview.endPlan.visibleCharacters=['不存在'];
    await expect(run('new')).rejects.toThrow('结束图计划');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('仅重做结束图只提交一次，保留原起始图/任务和两个完整历史版本', async () => {
    await run('new');
    const first = structuredClone(mocks.episode.directing![0].storyboardReview!.generation!);
    mocks.generate.mockReset().mockResolvedValue({ task_id: 'last' });
    await run('end');
    const review = mocks.episode.directing![0].storyboardReview!;
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.generate.mock.calls[0][0].metadata.storyboard_pose).toBe('end');
    expect(review.generation!.start).toEqual(first.start);
    expect(review.generation!.end.requestId).not.toBe(first.end.requestId);
    expect(review.revisions).toHaveLength(2);
    expect(review.revisions[0].start).toEqual(review.revisions[1].start);
  });
  it('后上传新起始版本不能复用更早生成任务的旧start', async () => {
    await run('new');
    const review=mocks.episode.directing![0].storyboardReview!;
    review.revisions.push({...review.revisions[0], id:'uploaded', start:{...review.revisions[0].start,assetId:'ast_other'}});
    review.selectedRevisionId = 'uploaded';
    mocks.generate.mockClear();
    await expect(run('end')).rejects.toThrow('有效');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('没有有效起始图或参考已变时，结束单帧重做不收费', async () => {
    await expect(run('end')).rejects.toThrow('有效');
    expect(mocks.generate).not.toHaveBeenCalled();
    await run('new');
    mocks.generate.mockClear();
    mocks.episode.directing![0].event.main = '修改了动作';
    await expect(run('end')).rejects.toThrow('有效');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('选中局部修订开拍候选后，结束重做只复用该图且只提交一张', async () => {
    await run('new');
    const review = mocks.episode.directing![0].storyboardReview!;
    const original = review.revisions[0];
    review.revisions.push({ ...original, id: 'local-edit', start: { ...original.start, assetId: 'ast_edited', url: '/api/v1/assets/ast_edited/content' }, end: undefined });
    review.selectedRevisionId = 'local-edit';
    mocks.listAssets.mockResolvedValue({items: ['first','last','edited'].map(id => ({id:`ast_${id}`,sha256:'a'.repeat(64),content_type:'image/png',name:id}))});
    mocks.generate.mockReset().mockResolvedValue({task_id:'last'});
    await run('end');
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.generate.mock.calls[0][0].input.reference_images.at(-1).url).toBe('/api/v1/assets/ast_edited/content');
    expect(mocks.episode.directing![0].storyboardReview!.generation!.start.frame!.assetId).toBe('ast_edited');
  });
  it('先保存提交标识，后发请求；两张齐备才发布，结束图参考真实起始图', async () => {
    mocks.generate.mockReset().mockImplementation(async () => {
      const g = mocks.episode.directing![0].storyboardReview!.generation!;
      const pose = g.start.frame ? 'end' : 'start';
      expect(g[pose].status).toBe('submitting');
      expect(g[pose].requestId).toBeTruthy();
      expect(mocks.episode.directing![0].storyboardReview!.revisions).toHaveLength(0);
      return { task_id: pose === 'start' ? 'first' : 'last' };
    });
    await run('new');
    const review = mocks.episode.directing![0].storyboardReview!;
    expect(review.revisions).toHaveLength(1);
    expect(review.generation!.published).toBe(true);
    expect(mocks.generate.mock.calls[1][0].input.reference_images[0].url).toBe('/api/v1/assets/ast_first/content');
    expect(review.revisions[0].generated!.missingReferences).toContain('林小满');
  });
  it('丢提交响应后不重发，查询原请求恢复；只查询不收费生成结束图', async () => {
    mocks.generate.mockReset().mockRejectedValueOnce(new TypeError('响应丢失'));
    await expect(run('new')).rejects.toThrow('响应丢失');
    const g = mocks.episode.directing![0].storyboardReview!.generation!;
    expect(g.start.status).toBe('unknown');
    g.start.prompt = '已提交的旧编译提示词，查询必须仍恢复原任务';
    await expect(run('new')).rejects.toThrow('旧任务');
    mocks.listTasks.mockResolvedValue({ items: [{ ...task('first'), project_id: 'p', episode_id: 'e', intent_payload: { metadata: { storyboard_request_id: g.start.requestId } } }] });
    await run('query');
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.episode.directing![0].storyboardReview!.generation!.start.frame).toBeTruthy();
    expect(mocks.episode.directing![0].storyboardReview!.revisions).toHaveLength(0);
    mocks.generate.mockResolvedValueOnce({ task_id: 'last' });
    await run('continue');
    expect(mocks.generate).toHaveBeenCalledTimes(2);
    expect(mocks.episode.directing![0].storyboardReview!.revisions).toHaveLength(1);
  });
  it('旧待提交提示词不能与重新筛选的参考混用，保留记录且不收费', async () => {
    await run('new');
    const review = mocks.episode.directing![0].storyboardReview!;
    review.revisions = [];
    review.generation!.published = false;
    review.generation!.end = { requestId: 'old-ready', status: 'ready', prompt: '旧参考编号提示词' };
    mocks.generate.mockClear();
    await expect(run('continue')).rejects.toThrow('生图编译依据已更新');
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.episode.directing![0].storyboardReview!.generation!.end.prompt).toBe('旧参考编号提示词');
    expect(mocks.episode.directing![0].storyboardReview!.generation!.start.frame).toBeTruthy();
  });
  it('生成期间镜头被修改，保留已付费结果，不继续提交结束图也不发布', async () => {
    mocks.getTask.mockImplementation(async (id: string) => {
      mocks.episode.directing![0].event.main = '用户修改动作';
      return task(id);
    });
    await expect(run('new')).rejects.toThrow('已变化');
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.episode.directing![0].storyboardReview!.generation!.start.frame).toBeTruthy();
    expect(mocks.episode.directing![0].storyboardReview!.revisions).toHaveLength(0);
  });
  it('先存意图失败、读资产失败均不提交；重复点击不重复收费', async () => {
    mocks.save.mockRejectedValueOnce(new Error('数据库断开'));
    await expect(run('new')).rejects.toThrow('数据库断开');
    expect(mocks.generate).not.toHaveBeenCalled();
    mocks.load.mockResolvedValueOnce(false);
    await expect(run('new')).rejects.toThrow('读取失败');
    expect(mocks.generate).not.toHaveBeenCalled();
    const first = run('new');
    await expect(run('new')).rejects.toThrow('正在进行');
    await first;
    expect(mocks.generate).toHaveBeenCalledTimes(2);
  });
});
