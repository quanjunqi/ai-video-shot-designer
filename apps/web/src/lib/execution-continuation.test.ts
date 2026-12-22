import { describe, expect, it } from 'vitest';
import { splitFixture, splitSource } from './__fixtures__/execution-split';
import { videoAsset, videoEpisode } from './__fixtures__/video';
import { parseExecutionSplit, splitReviewKey } from './execution-split';
import { applyExecutionSplit } from './execution-split-units';
import { selectStoryboardFrame, storyboardBindingCurrent } from './creation-workflow';
import { compositionToken, shotReviewToken } from './storyboard-review';
import { buildProductionVideoRequest, resolveShotBoundaryFrames } from './production-video';

function setup() {
  const { card, parts } = splitFixture(), ep = videoEpisode();
  ep.directing = [card]; ep.scriptDraft = splitSource;
  ep.production = [ep.production![0]]; ep.production[0].takeStatus = 'none';
  ep.executableUnits = [ep.executableUnits![0]];
  ep.executableUnits[0].shotIds = [card.id]; ep.executableUnits[0].durationSeconds = 16;
  ep.executableUnits[0].assets = ep.executableUnits[0].assets.map(a => a.id === '高架桥下' ? { ...a, id: '实验室', label: '实验室' } : a);
  ep.executionTarget!.transitionMode = 'none';
  const context = { source: splitSource, style: '', aspectRatio: '9:16' }, origin = 'http://studio';
  const frame = { assetId: 'f', url: '/api/v1/assets/f/content', sha256: 'a'.repeat(64), name: '首帧' };
  card.storyboardReview = { revisions: [{ id: 'v1', createdAt: 0, reason: 'fixture', shotToken: shotReviewToken(card, splitSource), start: frame, end: frame }] };
  card.storyboardReview.facts = { token: shotReviewToken(card, splitSource), approvedAt: 0 };
  card.storyboardReview.composition = { token: compositionToken(card, splitSource), approvedAt: 0 };
  const plan = parseExecutionSplit(JSON.stringify({ parts }), card, splitSource, 15, 'p'); plan.reviewKey = splitReviewKey(plan);
  Object.assign(ep, applyExecutionSplit(ep, ep.executableUnits[0].id, plan));
  const [first, second] = ep.production!;
  const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('实验室', 'scene')];
  Object.assign(first, selectStoryboardFrame(ep, first, assets, context, origin));
  const accept = () => Object.assign(first, { takeStatus: 'accepted', takeVideoUrl: '/real-video.mp4', tailFrameUrl: '/real-tail.png',
    takeStoryboardSource: first.storyboardSource, takeExecutionSource: first.executionSource,
    takeKeyframeSourcePrompt: first.keyframeSourcePrompt, takeReferenceSource: first.keyframeReferenceSource,
    tailFrameSource: { videoUrl: '/real-video.mp4', sourcePrompt: first.keyframeSourcePrompt, referenceSource: first.keyframeReferenceSource } });
  const bind = () => Object.assign(second, selectStoryboardFrame(ep, second, assets, context, origin));
  return { ep, card, first, second, assets, context, origin, accept, bind };
}

describe('真实尾帧依赖与本段编译', () => {
  it('前段不等待后段首帧，未采纳前段不能为后段选帧', () => {
    const s = setup();
    expect(resolveShotBoundaryFrames(s.ep, s.first.id, 'first_last_frame', s.assets, s.origin, s.context).needsLastFrame).toBe(false);
    expect(() => s.bind()).toThrow('真实尾帧');
  });
  it('none模式仍承接真实尾帧，后段请求不重演前段动作或台词', () => {
    const s = setup(); s.accept(); s.bind();
    expect(s.second.keyframeUrl).toBe('/real-tail.png');
    expect(storyboardBindingCurrent(s.ep, s.second, s.assets, s.origin, false, s.context)).toBe(true);
    const frames = resolveShotBoundaryFrames(s.ep, s.second.id, 'none', s.assets, s.origin, s.context);
    expect(frames.firstFrameUrl).toBe('/real-tail.png');
    const request = buildProductionVideoRequest({ episode: s.ep, shotId: s.second.id, assets: s.assets, origin: s.origin, modelCode: 'h3-video-ref', defaultTransitionMode: 'none', storyboardContext: s.context });
    const text = JSON.stringify(request);
    expect(text).toContain('标签呢'); expect(text).not.toContain('先核对颜色');
    expect(text).toContain('execution_part_index');
  });
  it.each(['retake', 'reject', 'tail', 'source', 'approval', 'capacity', 'missing-tail-source'] as const)('%s使后段绑定失效', reason => {
    const s = setup(); s.accept(); s.bind();
    if (reason === 'retake') s.first.takeVideoUrl = '/new.mp4';
    if (reason === 'reject') s.first.takeStatus = 'rejected';
    if (reason === 'tail') s.first.tailFrameUrl = '/new-tail.png';
    if (reason === 'source') s.context.source += '\n';
    if (reason === 'approval') delete s.card.storyboardReview!.facts;
    if (reason === 'capacity') s.ep.executionTarget!.maxUnitSeconds = 12;
    if (reason === 'missing-tail-source') delete s.first.tailFrameSource;
    expect(storyboardBindingCurrent(s.ep, s.second, s.assets, s.origin, false, s.context)).toBe(false);
    expect(() => buildProductionVideoRequest({ episode: s.ep, shotId: s.second.id, assets: s.assets, origin: s.origin, modelCode: 'h3-video-ref', defaultTransitionMode: 'none', storyboardContext: s.context })).toThrow();
  });
});
