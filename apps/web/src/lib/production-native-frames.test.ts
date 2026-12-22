import { expect, it } from 'vitest';
import { nativeEndingFrame, nativeFrameModel, canConfirmStaticEnd, staticEndKey } from './production-native-frames';
import { retargetProduction } from './production-retarget';
import { buildVideoGeneratePayload } from './shot-video';
import { videoEpisode } from './__fixtures__/video';
import { splitFixture } from './__fixtures__/execution-split';
import { splitBasis, splitReviewKey } from './execution-split';
import type { ExecutionSplitPlan } from '@/types/execution-split';
it('显式首尾字段成对且不能混普通参考，模型显示名不能冒充能力', () => {
  const input = { modelCode: 'h3-video-frames', prompt: 'p', durationSeconds: 4, referenceImageUrls: [] };
  expect(nativeFrameModel(input.modelCode)).toBe(true); expect(nativeFrameModel('H3 显式首尾帧')).toBe(false);
  expect(() => buildVideoGeneratePayload({ ...input, firstFrameUrl: '/first' })).toThrow('成对');
  expect(() => buildVideoGeneratePayload({ ...input, firstFrameUrl: '/first', lastFrameUrl: '/end', referenceImageUrls: ['/extra'] })).toThrow('混传');
  expect(buildVideoGeneratePayload({ ...input, firstFrameUrl: '/first', lastFrameUrl: '/end' }).input).toMatchObject({ first_frame_url: '/first', last_frame_url: '/end' });
  expect(buildVideoGeneratePayload({ ...input, firstFrameUrl: '/first', lastFrameUrl: '/end' }).input).not.toHaveProperty('reference_image_urls');
});
function setup() {
  const e = videoEpisode(), { card, parts } = splitFixture();
  // The first action is static gaze; voice belongs to the second generation part.
  parts[1].sourceIds.unshift(parts[0].sourceIds.pop()!);
  for (const p of parts) p.timing = p.sourceIds.map(id => ({ sourceIds: [id], seconds: p.durationSeconds / p.sourceIds.length }));
  const source = '第一集\n1-1 实验室 日 内\n人物：林小满、焦叔\n△林小满看向焦叔。\n焦叔：先核对颜色。\n△林小满俯身查看。\n林小满：标签呢？';
  const plan: ExecutionSplitPlan = { id: 'split', source, cardId: card.id, capacity: 15, parts, basis: splitBasis(card, source, 15) };
  plan.reviewKey = splitReviewKey(plan); e.directing = [card]; e.executableUnits![0].shotIds = [card.id]; e.executableUnits![0].durationSeconds = 8;
  e.executableUnits![0].executionSlice = { plan, partIndex: 0 }; e.executionTarget!.maxUnitSeconds = 15;
  return { e, s: e.production![0], card };
}
it('中段首尾同图须显式确认，换首图使确认失效，身体变化不可确认', () => {
  const { e, s, card } = setup();
  expect(canConfirmStaticEnd(e, s)).toBe(true);
  expect(() => nativeEndingFrame(e, s, [card], [card])).toThrow('显式确认');
  s.nativeStaticEndSource = staticEndKey(e, s);
  expect(nativeEndingFrame(e, s, [card], [card])).toBe(s.keyframeUrl);
  s.keyframeUrl = '/changed'; expect(() => nativeEndingFrame(e, s, [card], [card])).toThrow('显式确认');
  e.executableUnits![0].executionSlice!.plan.parts[0].endCharacters[0].bodyState = '俯身';
  e.executableUnits![0].executionSlice!.plan.reviewKey = splitReviewKey(e.executableUnits![0].executionSlice!.plan);
  expect(canConfirmStaticEnd(e, s)).toBe(false);
});
it('没有正式分镜来源不猜终点；相同容量切换不改变片段和Take，未知阻止切换', () => {
  const e = videoEpisode(), s = e.production![0];
  expect(() => nativeEndingFrame(e, s, e.directing!, e.directing!)).toThrow('已审正式分镜');
  const before = structuredClone(e.production), units = structuredClone(e.executableUnits);
  const target = retargetProduction(e, 'H3首尾', 'h3-video-frames', e.executionTarget!.maxUnitSeconds);
  expect(target.modelCode).toBe('h3-video-frames'); expect(e.production).toEqual(before); expect(e.executableUnits).toEqual(units);
  expect(() => retargetProduction(e, 'x', 'x', 1)).toThrow('相同容量');
  s.promptPreparations = [{ id: 'unknown', basis: 'old', prompt: 'p', status: 'unknown' }];
  expect(() => retargetProduction(e, 'x', 'x', e.executionTarget!.maxUnitSeconds)).toThrow('原调用未结束');
});
