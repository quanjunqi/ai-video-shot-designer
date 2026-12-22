import { describe, expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { shotReviewToken } from './storyboard-review';
import { assertFrameReferencePlan, assertFrameReferenceMedia, separateFrameReferences } from './storyboard-frame-references';
import type { StoryboardFrameReferencePlan } from '@/types/storyboard-review';

const fixedFrame = (id: string, digest: string) => ({ assetId: `ast_${id}`, url: `/api/v1/assets/ast_${id}/content`, sha256: digest.repeat(64), name: id });
describe('按时点分工的固定构图/材质参考', () => {
  const card = videoCard();
  const pair = () => ({ shotToken: shotReviewToken(card, '原文'), sceneName: '高架桥下', layout: fixedFrame('layout', 'a'), material: fixedFrame('material', 'b') });
  it('分别绑定空间、原文与机位，任何依据变化均拒绝', () => {
    const plan = { start: pair() };
    expect(() => assertFrameReferencePlan(card, '原文', plan)).not.toThrow();
    expect(() => assertFrameReferencePlan(card, '新原文', plan)).toThrow('已变化');
    expect(() => assertFrameReferencePlan({ ...card, camera: { ...card.camera, lens: '85mm' } }, '原文', plan)).toThrow('已变化');
    expect(() => assertFrameReferencePlan(card, '原文', { end: { ...pair(), sceneName: '街口' } })).toThrow('空间');
  });
  it('拒绝缺失、可变URL和重复用途图片', () => {
    expect(() => assertFrameReferencePlan(card, '原文', { start: { ...pair(), material: undefined } } as unknown as StoryboardFrameReferencePlan)).toThrow('成对');
    expect(() => assertFrameReferencePlan(card, '原文', { start: { ...pair(), layout: { ...pair().layout, url: 'https://example.com/test.png' } } })).toThrow('固定图片');
    expect(() => assertFrameReferencePlan(card, '原文', { start: { ...pair(), material: pair().layout } })).toThrow('同一张');
  });
  it('实际媒体缺失、摘要或类型不匹配都拒绝', () => {
    const plan = { start: pair() };
    const media = [plan.start.layout, plan.start.material].map(frame => ({ id: frame.assetId, sha256: frame.sha256, content_type: 'image/png' }));
    expect(() => assertFrameReferenceMedia(plan, media)).not.toThrow();
    expect(() => assertFrameReferenceMedia(plan, media.slice(1))).toThrow('媒体');
    expect(() => assertFrameReferenceMedia(plan, media.map(item => ({ ...item, content_type: 'video/mp4' })))).toThrow('媒体');
    expect(() => assertFrameReferenceMedia(plan, media.map(item => ({ ...item, sha256: '0'.repeat(64) })))).toThrow('摘要');
  });
  it('替换整幅环境和前帧，保留身份顺序；未配置时点沿用旧链路', () => {
    const refs = ['scene', 'character', 'style', 'prop', 'composition'].map(kind => ({ kind, url: `/${kind}.png`, name: kind }));
    expect(separateFrameReferences(refs, { start: pair() }, 'start').map(ref => ref.kind)).toEqual(['layout', 'material', 'character', 'prop']);
    expect(separateFrameReferences(refs, { start: pair() }, 'end')).toBe(refs);
    expect(() => separateFrameReferences([{ ...refs[1], revision: 'a'.repeat(64) }], { start: pair() }, 'start')).toThrow('身份图');
  });
  it('新构图模式仅追加构图，材质可选，保留场景和风格且要求确认', () => {
    const set = { ...pair(), mode: 'composition' as const, confirmed: true, material: undefined };
    expect(() => assertFrameReferencePlan(card, '原文', { start: set })).not.toThrow();
    expect(() => assertFrameReferencePlan(card, '原文', { start: { ...set, confirmed: false } })).toThrow('确认');
    expect(() => assertFrameReferencePlan(card, '原文', { start: { ...set, instruction: '字'.repeat(1601) } })).toThrow('1600');
    const refs = ['scene', 'character', 'style', 'prop'].map(kind => ({ kind, url: `/${kind}.png`, name: kind }));
    expect(separateFrameReferences(refs, { start: set }, 'start').map(ref => ref.kind)).toEqual(['layout', 'scene', 'character', 'style', 'prop']);
    expect(() => assertFrameReferenceMedia({ start: set }, [{ id: set.layout.assetId, sha256: set.layout.sha256, content_type: 'image/png' }])).not.toThrow();
  });
});
