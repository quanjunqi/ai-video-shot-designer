import { describe, expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { addStoryboardEditCandidate, assertStoryboardRegion, selectStoryboardCandidate, storyboardEditPrompt } from './storyboard-edit';
import { compositionToken, cutReviewToken, latestStoryboard, shotReviewToken } from './storyboard-review';
import type { StoryboardEditIntent } from '@/types/storyboard-review';

function fixture() {
  const card = videoCard();
  const start = { assetId: 'ast_start', url: '/api/v1/assets/ast_start/content', sha256: 'a'.repeat(64), name: 'start' };
  const end = { ...start, assetId: 'ast_end', name: 'end' };
  card.storyboardReview = { revisions: [{ id: 'old', createdAt: 1, reason: 'old', shotToken: shotReviewToken(card, '原文'), start, end }] };
  const intent: StoryboardEditIntent = { id: 'new', createdAt: 2, baseRevisionId: 'old', shotToken: shotReviewToken(card, '原文'), basisToken: '', pose: 'start', original: start, annotated: end,
    region: { x: .2, y: .3, width: .1, height: .1 }, instruction: '删残留包', preserve: '保留左肩包', modelCode: 'gpt-image-2', aspectRatio: '16:9',
    frame: { requestId: 'request', prompt: '', status: 'succeeded', taskId: 'job', frame: { ...start, assetId: 'ast_candidate', name: 'candidate' } } };
  return { card, intent };
}
describe('单帧修订候选与审核依据', () => {
  it('返回开拍候选不替换较好旧图、不继承旧结束图；选中才使本镜及切点失效', () => {
    const { card, intent } = fixture(); const before = compositionToken(card, '原文'); const right = videoCard({ id: 'right' });
    const cut = cutReviewToken(card, right, '原文');
    card.storyboardReview!.composition = { token: before, approvedAt: 1 };
    card.storyboardReview = addStoryboardEditCandidate(card, '原文', intent);
    expect(latestStoryboard(card)!.id).toBe('old'); expect(compositionToken(card, '原文')).toBe(before);
    expect(card.storyboardReview.revisions[1].end).toBeUndefined();
    card.storyboardReview = selectStoryboardCandidate(card, '原文', 'new');
    expect(latestStoryboard(card)!.id).toBe('new'); expect(compositionToken(card, '原文')).not.toBe(before);
    expect(cutReviewToken(card, right, '原文')).not.toBe(cut); expect(card.storyboardReview.composition).toBeUndefined();
    expect(card.storyboardReview.revisions[0].end).toBeDefined();
  });
  it('结束图修订保留原开拍图，重复恢复不追加候选；过期和非法ID不回退', () => {
    const { card, intent } = fixture();intent.pose = 'end';
    card.storyboardReview = addStoryboardEditCandidate(card, '原文', intent);
    expect(card.storyboardReview.revisions[1].start).toEqual(intent.original);
    expect(addStoryboardEditCandidate(card, '原文', intent).revisions).toHaveLength(2);
    expect(() => selectStoryboardCandidate(card, '新原文', 'new')).toThrow('过期');
    card.storyboardReview.selectedRevisionId = 'missing';expect(latestStoryboard(card)).toBeUndefined();
  });
  it('未知任务不允许选版，坐标与文本无效拒绝；提示词区分两张参考', () => {
    const { card, intent } = fixture();card.storyboardReview!.editIntent = { ...intent, frame: { ...intent.frame, status: 'unknown' } };
    expect(() => selectStoryboardCandidate(card, '原文', 'old')).toThrow('未知');
    for (const region of [{x:-.1,y:0,width:.1,height:.1},{x:.9,y:0,width:.2,height:.1},{x:0,y:0,width:0,height:1},{x:NaN,y:0,width:1,height:1}]) expect(() => assertStoryboardRegion(region)).toThrow('有效');
    expect(() => storyboardEditPrompt('start', intent.region, '', '保留')).toThrow('填写');
    expect(storyboardEditPrompt('start', intent.region, '删包', '保留人物')).toContain('图2是同一原图');
  });
});
