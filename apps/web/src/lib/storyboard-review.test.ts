import { describe, expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { compositionToken, cutReviewToken, decisionLabel, shotReviewToken, shotSourceEvidence } from './storyboard-review';
import type { StoryboardRevision } from '@/types/storyboard-review';

const revision: StoryboardRevision = { id: 'v1', createdAt: 0, reason: '修正姿态', shotToken: '', start: { assetId: 'a', url: '/a', sha256: 'a', name: '起始图' } };
describe('正式分镜审核的依赖关系', () => {
  it('同值及确认状态不失效；修改时长/原文使本镜凭据失效', () => {
    const card = videoCard(); const token = shotReviewToken(card, '原文');
    expect(shotReviewToken({ ...card, status: 'AWAITING_USER', checklist: [{ label: 'a', ok: true }] }, '原文')).toBe(token);
    expect(shotReviewToken({ ...card, base: { ...card.base, estSeconds: 9 } }, '原文')).not.toBe(token);
    expect(shotReviewToken(card, '新原文')).not.toBe(token);
    expect(decisionLabel({ token, approvedAt: 0 }, token)).toBe('已通过');
    expect(decisionLabel({ token, approvedAt: 0 }, 'different')).toBe('需重新核对');
  });
  it('画面改版使本镜构图和两个切点失效，不使邻镜构图失效', () => {
    const left = videoCard({ id: 'left' }); const middle = videoCard({ id: 'middle', storyboardReview: { revisions: [revision] } }); const right = videoCard({ id: 'right' });
    const changed = { ...middle, storyboardReview: { revisions: [revision, { ...revision, id: 'v2' }] } };
    expect(compositionToken(changed, '')).not.toBe(compositionToken(middle, ''));
    expect(cutReviewToken(left, changed, '')).not.toBe(cutReviewToken(left, middle, ''));
    expect(cutReviewToken(changed, right, '')).not.toBe(cutReviewToken(middle, right, ''));
    expect(compositionToken(left, '')).toBe(compositionToken({ ...left }, ''));
    expect(shotReviewToken(changed, '')).toBe(shotReviewToken(middle, ''));
  });
  it('跨场或场尾不建立同场切点；邻镜插入改变切点凭据', () => {
    const left = videoCard();
    expect(cutReviewToken(left, videoCard({ sceneId: 'other' }), '')).toBeUndefined();
    expect(cutReviewToken(left, undefined, '')).toBeUndefined();
    expect(cutReviewToken(left, videoCard({ id: 'new' }), '')).not.toBe(cutReviewToken(left, videoCard({ id: 'old' }), ''));
  });
  it('不把导演扩写算作原文依据，字符范围可精确回切', () => {
    const card = videoCard(); const source = `开头${card.acting.dialog[0].line}结尾`;
    const matches = shotSourceEvidence(card, source);
    expect(matches).toHaveLength(1);
    expect(source.slice(matches[0].start, matches[0].end)).toBe(card.acting.dialog[0].line);
    expect(shotSourceEvidence(card, '不存在')).toEqual([]);
  });
});
