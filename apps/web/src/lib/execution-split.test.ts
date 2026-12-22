import { describe, it, expect } from 'vitest';
import { splitFixture, splitSource } from './__fixtures__/execution-split';
import { compileExecutionParts, executionCards, parseExecutionSplit, splitReviewKey, validateExecutionSplit } from './execution-split';
import { applyExecutionSplit, withdrawExecutionSplit } from './execution-split-units';
import { videoEpisode } from './__fixtures__/video';

function prepared() {
  const { card, parts } = splitFixture();
  const plan = parseExecutionSplit(JSON.stringify({ parts }), card, splitSource, 15, 'split-test');
  plan.reviewKey = splitReviewKey(plan);
  return { card, plan };
}
describe('物理镜头与连续执行段', () => {
  it('时间轴算术、顺序与无依据的段尾停留在收费复核前拒绝', () => {
    const { card, plan } = prepared();
    plan.parts[0].timing[0].seconds += 2;
    expect(() => validateExecutionSplit(plan, card, splitSource)).toThrow('时间合计');
    plan.parts[0].timing[0].seconds -= 2;
    plan.parts[1].timingReason = '结束前保留约2.5秒让两人视线落在信封上';
    expect(() => validateExecutionSplit(plan, card, splitSource)).toThrow('段尾停留');
  });
  it('未拍计划可显式撤回且失败候选归档，已有视频或未知请求拒绝撤回', () => {
    const { card, plan } = prepared(), episode = videoEpisode();
    episode.directing = [card]; episode.executableUnits![0].shotIds = [card.id]; episode.executableUnits![0].durationSeconds = 16;
    Object.assign(episode, applyExecutionSplit(episode, 'u1', plan));
    const first = episode.production![0];
    const restored = withdrawExecutionSplit(episode, first.id);
    expect(restored.executableUnits![0].id).toBe('u1');
    expect(restored.executableUnits![0].executionSplitHistory?.[0].id).toBe(plan.id);
    expect(restored.executableUnits![0].splitTextRequests).toEqual(plan.previousUnit?.splitTextRequests);
    first.takeVideoUrl = '/real.mp4';
    expect(() => withdrawExecutionSplit(episode, first.id)).toThrow('已有视频');
    first.takeVideoUrl = undefined; first.productionRequests = [{ id: 'unknown', kind: 'image', status: 'unknown' }];
    expect(() => withdrawExecutionSplit(episode, first.id)).toThrow('未结束任务');
  });
  it('原卡不变，每段只编译本段动作与整句对白，时长总和保留16秒', () => {
    const { card, plan } = prepared(), before = structuredClone(card);
    const cards = compileExecutionParts(card, plan);
    expect(card).toEqual(before);
    expect(cards.map(c => c.base.estSeconds)).toEqual([8, 8]);
    expect(cards[0].acting.dialog.map(d => d.line)).toEqual(['先核对颜色。']);
    expect(cards[1].acting.dialog.map(d => d.line)).toEqual(['标签呢？']);
    expect(cards[1].event.steps).toEqual(['林小满俯身查看。']);
    expect(cards[1].world.characters[0].bodyState).toBe(plan.parts[0].endCharacters[0].bodyState);
    expect(cards[1].event.main).not.toContain('看向焦叔');
  });
  it('重复、漏项、调序、拆对白及静默裁时都拒绝', () => {
    const { card, plan } = prepared();
    const bad = structuredClone(plan); bad.parts[1].sourceIds[0] = bad.parts[0].sourceIds[0];
    expect(() => validateExecutionSplit(bad, card, splitSource)).toThrow('恰好覆盖');
    bad.parts[1].sourceIds = plan.parts[1].sourceIds; bad.parts[1].durationSeconds = 7;
    expect(() => validateExecutionSplit(bad, card, splitSource)).toThrow('总时长');
    bad.parts[1].durationSeconds = 8; bad.parts[1].endCharacters.pop();
    expect(() => validateExecutionSplit(bad, card, splitSource)).toThrow('不能增漏人');
  });
  it('原卡/原文/摄影/容量改动后拒绝旧计划，尚未复核不得提交', () => {
    const { card, plan } = prepared(); const episode = { directing: [card], executableUnits: [{ ...videoEpisode().executableUnits![0], id: 'p', shotIds: [card.id], durationSeconds: 8, executionSlice: { plan, partIndex: 0 } }] };
    expect(executionCards(episode, 'p', splitSource)).toHaveLength(1);
    expect(() => executionCards(episode, 'p', splitSource + '\n')).toThrow('依据已变化');
    plan.reviewKey = undefined; expect(() => executionCards(episode, 'p')).toThrow('独立复核');
    card.camera.lens = '50mm'; expect(() => validateExecutionSplit(plan, card, splitSource)).toThrow('依据已变化');
  });
  it('移动/跨场/人物入场/无账本道具/技术注记不猜中间状态', () => {
    const { card, plan } = prepared();
    card.camera.movement = '缓慢向前推'; expect(() => validateExecutionSplit(plan, card, splitSource)).toThrow('固定机位');
    card.camera.movement = '固定'; card.planning!.endSceneId = 'ep-scene-2'; expect(() => validateExecutionSplit(plan, card, splitSource)).toThrow('同场');
    card.planning!.endSceneId = 'ep-scene-1'; card.world.characters[0].visibility = 'enters_later'; expect(() => validateExecutionSplit(plan, card, splitSource)).toThrow('入离场');
  });
  it('应用只替换生产单元，其他视频及物理镜头不变，旧图任务保留在计划来源', () => {
    const { card, plan } = prepared(), episode = videoEpisode();
    episode.directing = [card]; episode.executableUnits![0].shotIds = [card.id]; episode.executableUnits![0].durationSeconds = 16;
    episode.production![0].keyframeUrl = '/old-image'; episode.production![0].productionRequests = [{ id: 'image-old', kind: 'image', taskId: 'image-task', status: 'succeeded' }];
    const old = structuredClone(episode);
    const patch = applyExecutionSplit(episode, 'u1', plan);
    expect(episode).toEqual(old); expect(patch.executableUnits).toHaveLength(old.executableUnits!.length + 1);
    expect(patch.production![0].keyframeUrl).toBeUndefined();
    expect(patch.executableUnits![0].executionSlice?.plan.previousProduction?.productionRequests?.[0].id).toBe('image-old');
    expect(patch.production!.find(p => p.id === 'u2')?.takeVideoUrl).toBe(old.production!.find(p => p.id === 'u2')?.takeVideoUrl);
    episode.production![0].productionRequests!.push({ id: 'unknown', kind: 'video', status: 'unknown' });
    expect(() => applyExecutionSplit(episode, 'u1', plan)).toThrow('未结束任务');
  });
});
