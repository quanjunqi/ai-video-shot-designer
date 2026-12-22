import { expect, it, vi } from 'vitest';
import { assertFrameCastReview, frameCastContext, frameCastReviewKey } from './frame-cast';
import { videoCard } from './__fixtures__/video';
import { buildH3Prompt } from './h3-prompt';
import { buildNativeFrameReferences } from './shot-video';
import { compileH3EnglishPrompt } from './h3-english-prompt';

function setup() {
  const card = videoCard();
  const context = frameCastContext([card], '/first', '/end', 'asset-v1');
  const review = { basis: context.basis, confirmedAt: 1, actors: context.actors.map((a, i) => ({ ...a, opening: i ? '右后方短发男性' : '左前方长发女性背影', ending: i ? '左侧短发男性' : '右侧长发女性' })) };
  return { card, context, review };
}
it('换机位可以换画面左右，人物ID不换；换帧/调度/参考后旧核对失效', () => {
  const { card, context, review } = setup();
  assertFrameCastReview(context, review);
  expect(review.actors.map(a => a.id)).toEqual(card.world.characters.map(c => c.id));
  for (const changed of [frameCastContext([card], '/new', '/end', 'asset-v1'), frameCastContext([card], '/first', '/end', 'asset-v2')]) expect(() => assertFrameCastReview(changed, review)).toThrow('依据已变化');
  card.world.characters[0].gaze = '手机';
  expect(() => assertFrameCastReview(frameCastContext([card], '/first', '/end', 'asset-v1'), review)).toThrow('依据已变化');
  expect(frameCastReviewKey(review)).toBe(frameCastReviewKey({ ...review, confirmedAt: 123 }));
});
it('开拍未入画的人物不得提前出现；缺人/重人/同描述不能通过', () => {
  const { card } = setup(); card.world.characters[1].visibility = 'enters_later';
  const context = frameCastContext([card], '/first', '/end', 'refs');
  const review = { basis: context.basis, confirmedAt: 1, actors: context.actors.map((a, i) => ({ ...a, opening: a.opening === null ? null : '左前方女性', ending: `收尾第${i}人` })) };
  assertFrameCastReview(context, review);
  review.actors[1].opening = '右侧男人'; expect(() => assertFrameCastReview(context, review)).toThrow('提前');
  review.actors[1].opening = null; review.actors[1].ending = review.actors[0].ending; expect(() => assertFrameCastReview(context, review)).toThrow('消歧');
  review.actors.pop(); expect(() => assertFrameCastReview(context, review)).toThrow('不得增漏');
});
it('无声静态段全程状态成立，不改物理卡；动态段仍保留原有动作顺序与对白', () => {
  const { card, review } = setup(); const before = structuredClone(card);
  const opts = { h3InputMode: 'FL2VA' as const, references: buildNativeFrameReferences('/a', '/a', 'http://studio'), frameCast: review.actors, durationSeconds: 4 };
  const staticCard = { ...card, acting: { ...card.acting, dialog: [] } };
  const held = buildH3Prompt([staticCard], { ...opts, staticHold: true });
  expect(held).toContain('simultaneous existing states throughout');
  expect(held).not.toMatch(/依序完成|严格依照本段时间轴|\(S\d+\)/);
  const moving = buildH3Prompt([card], opts);
  expect(moving).not.toContain('simultaneous existing');
  expect(moving).toContain('Person 2 (S1)');
  expect(moving).toContain('<d>[Chinese]零点以后别往东边老商场跑，那边拆了一半，导航都绕。</d>');
  expect(card).toEqual(before);
});
it('英文整理不能把人1改成人2或丢失人物对应；不自动再调用', async () => {
  const source = 'integrated_multimodal_description:\n[Shot 1] Person 1 是左侧女人。Person 2 是右侧男人。\n\noverall_soundscape:\nQuiet.\n\nnon_diegetic_music:\nN/A';
  const rewrite = vi.fn(async () => JSON.stringify({ prompt: source.replace('Person 1', 'Person 2').replace('是左侧女人。', 'is the woman on the left.').replace('是右侧男人。', 'is the man on the right.') }));
  await expect(compileH3EnglishPrompt(source, rewrite)).rejects.toThrow('改变了');
  expect(rewrite).toHaveBeenCalledOnce();
});
