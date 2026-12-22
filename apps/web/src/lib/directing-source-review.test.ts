import { describe, expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { assertDirectingSourceReview, buildDirectingSourceReviewPrompt } from './directing-source-review';

describe('原文复核响应契约', () => {
  const card = videoCard();
  const source = '林乔从锁孔拔回铜钥匙，重新放入左侧胸袋。';
  const response = (issues: {sourceQuote:string;message:string}[]) => JSON.stringify({shots:[{shotId:card.id,issues}]});
  it('同场复核保留前镜人物站位和动作，换场不继承人物空间', () => {
    const previous = videoCard();
    previous.sceneId = card.sceneId;
    previous.world.characters[0].position = '柜台后偏左';
    previous.event.steps = ['林乔把收据放在柜台上。'];
    expect(buildDirectingSourceReviewPrompt(source, [card], previous)).toContain('柜台后偏左');
    expect(buildDirectingSourceReviewPrompt(source, [card], previous)).toContain('林乔把收据放在柜台上。');
    previous.sceneId = 'different-scene';
    expect(buildDirectingSourceReviewPrompt(source, [card], previous)).not.toContain('柜台后偏左');
  });
  it('缺镜/重复镜/不存在的引用不能伪装成通过', () => {
    expect(()=>assertDirectingSourceReview(source,[card],'{"shots":[]}')).toThrow('数量');
    expect(()=>assertDirectingSourceReview(source,[card],response([{sourceQuote:'凭空动作',message:'错误'}]))).toThrow('引用不在');
    const one = {shotId:card.id,issues:[]};
    expect(()=>assertDirectingSourceReview(source,[card],JSON.stringify({shots:[one,one]}))).toThrow('数量');
  });
  it('换场重建引文须送给独立复核检查状态含义，不能只靠引文存在放行', () => {
    const next = videoCard();
    next.propContinuity = { registry: { sourceHash: 'h', props: [] }, carried: [], before: [], changes: [], after: [],
      openingEvidence: [{ propId: 'prop:相片', sourceQuote: '周远站在门内，右手拿着相片。' }] };
    const prompt = buildDirectingSourceReviewPrompt(source, [next]);
    expect(prompt).toContain('"openingEvidence":[{"propId":"prop:相片","sourceQuote":"周远站在门内，右手拿着相片。"}]');
    expect(prompt).toContain('仅有姓名或道具名不算状态依据');
    expect(prompt).toContain('后续拿起/递接不能提前');
  });
  it('有原文依据的漏动作拒绝，明确空问题表才通过', () => {
    expect(()=>assertDirectingSourceReview(source,[card],response([{sourceQuote:source,message:'after仍在锁孔，漏掉拔回和入袋'}]))).toThrow('漏掉拔回');
    expect(()=>assertDirectingSourceReview(source,[card],response([]))).not.toThrow();
  });
});
