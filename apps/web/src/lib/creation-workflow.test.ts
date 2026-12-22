import { buildProductionVideoRequest, productionFrameCastContext } from './production-video';
import { describe, expect, it } from 'vitest';
import { videoAsset, videoCard, videoEpisode } from './__fixtures__/video';
import {
  assetUsedBy,
  canInitializeProduction,
  canProduceShot,
  formalStoryboardCurrent,
  selectStoryboardFrame,
  storyboardBindingCurrent,
} from './creation-workflow';
import { shotReviewToken, compositionToken } from './storyboard-review';
const context = { source: '原文', style: '', aspectRatio: '16:9' },
  origin = 'http://studio';
function setup() {
  const ep = videoEpisode(),
    card = videoCard();
  ep.scriptDraft = '原文';
  ep.directing = [card];
  ep.executableUnits![0].shotIds = [card.id];
  const frame = {
    assetId: 'ast_frame',
    url: '/api/v1/assets/ast_frame/content',
    sha256: 'a'.repeat(64),
    name: '起始图',
  };
  card.storyboardReview = {
    revisions: [
      {
        id: 'v1',
        createdAt: 0,
        reason: '上传参考',
        shotToken: shotReviewToken(card, '原文'),
        start: frame,
        end: frame,
      },
    ],
  };
  card.storyboardReview.facts = { token: shotReviewToken(card, '原文'), approvedAt: 0 };
  card.storyboardReview.composition = { token: compositionToken(card, '原文'), approvedAt: 0 };
  const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
  return { ep, card, assets, shot: ep.production![0] };
}
describe('资产、分镜与生产绑定', () => {
  it('旧片段必须完整关联已确认真实镜头才能新增生产', () => {
    const { ep, shot } = setup();
    ep.interpretationConfirmed = true;
    expect(canProduceShot(ep, shot.id)).toBe(true);
    expect(canProduceShot(ep, 'missing')).toBe(false);
    ep.interpretationConfirmed = false;
    expect(canProduceShot(ep, shot.id)).toBe(false);
    ep.interpretationConfirmed = true;
    ep.executableUnits![0].shotIds.push('old-placeholder');
    expect(canProduceShot(ep, shot.id)).toBe(false);
    ep.executableUnits![0].shotIds = [];
    expect(canProduceShot(ep, shot.id)).toBe(false);
  });
  it('只有已确认真实镜头卡且没有生产记录时才能初始化生产', () => {
    const ep = videoEpisode();
    ep.production = [];
    ep.interpretationConfirmed = true;
    ep.directing = undefined;
    expect(canInitializeProduction(ep)).toBe(false);
    ep.directing = [];
    expect(canInitializeProduction(ep)).toBe(false);
    ep.directing = [videoCard()];
    ep.interpretationConfirmed = false;
    expect(canInitializeProduction(ep)).toBe(false);
    ep.interpretationConfirmed = true;
    expect(canInitializeProduction(ep)).toBe(true);
    ep.production = videoEpisode().production;
    expect(canInitializeProduction(ep)).toBe(false);
  });
  it('显式帧模型从已审版本送成对首尾字段，普通资产仍核版本但不混传', () => {
    const { ep, card, assets, shot } = setup();
    Object.assign(shot, selectStoryboardFrame(ep, shot, assets, context, origin));
    const input = { episode: ep, shotId: shot.id, assets, origin, modelCode: 'h3-video-frames', defaultTransitionMode: 'none' as const, storyboardContext: context };
    expect(() => buildProductionVideoRequest(input)).toThrow('人物对应尚未核对');
    const cast = productionFrameCastContext({ ...input, shot });
    shot.frameCastReview = { basis: cast.basis, confirmedAt: 1, actors: cast.actors.map((actor, i) => ({ ...actor, opening: `图中第${i + 1}人，外观和位置已核`, ending: `图中第${i + 1}人，外观和位置已核` })) };
    const request = buildProductionVideoRequest(input);
    expect(request.input.first_frame_url).toBe('http://studio/api/v1/assets/ast_frame/content');
    expect(request.input.last_frame_url).toBe('http://studio/api/v1/assets/ast_frame/content');
    expect(request.input).not.toHaveProperty('reference_image_urls');
    expect(request.input.prompt).not.toContain('<Picture 3>');
    expect(request.input.prompt).toContain('Person 1 is identified as follows.');
    shot.frameCastReview.actors[1].ending = '';
    expect(() => buildProductionVideoRequest(input)).toThrow('逐一填写');
    delete card.storyboardReview!.composition;
    expect(() => buildProductionVideoRequest(input)).toThrow('依据已变化');
  });
  it('草案能检查本镜缺项，无关资产不阻断已齐的本镜', () => {
    const { ep, card, assets } = setup();
    expect(formalStoryboardCurrent(ep, card, assets, context, origin)).toBe(true);
    expect(formalStoryboardCurrent(ep, card, assets.slice(1), context, origin)).toBe(false);
    expect(
      formalStoryboardCurrent(
        ep,
        card,
        [...assets, { ...videoAsset('别的场景', 'scene'), stale: true }],
        context,
        origin,
      ),
    ).toBe(true);
  });
  it('构图草案即使后补齐资产仍不能冒充重新生成后的正式图', () => {
    const { ep, card, assets } = setup();
    card.storyboardReview!.revisions[0].generated = { modelCode: 'test', taskIds: [], missingReferences: ['焦叔'] };
    expect(formalStoryboardCurrent(ep, card, assets, context, origin)).toBe(false);
  });
  it('仅第一镜有效审核可选帧，复用固定媒体并保留旧帧历史', () => {
    const { ep, card, assets, shot } = setup();
    const patch = selectStoryboardFrame(ep, shot, assets, context, origin);
    expect(patch.keyframeUrl).toBe('/api/v1/assets/ast_frame/content');
    expect(patch.storyboardSource?.shotId).toBe(card.id);
    expect(patch.keyframeHistory?.some((i) => i.url === shot.keyframeUrl)).toBe(true);
    delete card.storyboardReview!.composition;
    expect(() => selectStoryboardFrame(ep, shot, assets, context, origin)).toThrow('正式分镜核对');
  });
  it('换分镜版本、源文或撤销审核使绑定失效；旧Take独立保留旧来源', () => {
    const { ep, card, assets, shot } = setup();
    Object.assign(shot, selectStoryboardFrame(ep, shot, assets, context, origin));
    expect(storyboardBindingCurrent(ep, shot, assets, origin)).toBe(true);
    expect(storyboardBindingCurrent(ep, shot, assets, origin, false, { ...context, style: '新风格' })).toBe(false);
    expect(storyboardBindingCurrent(ep, shot, assets, origin, false, { ...context, aspectRatio: '9:16' })).toBe(false);
    shot.takeStoryboardSource = structuredClone(shot.storyboardSource);
    card.storyboardReview!.revisions[0].id = 'v2';
    expect(storyboardBindingCurrent(ep, shot, assets, origin)).toBe(false);
    card.storyboardReview!.revisions[0].id = 'v1';
    ep.scriptDraft = '新原文';
    expect(storyboardBindingCurrent(ep, shot, assets, origin, true)).toBe(false);
    ep.scriptDraft = '原文';
    delete card.storyboardReview!.facts;
    expect(storyboardBindingCurrent(ep, shot, assets, origin)).toBe(false);
  });
  it('选用第一镜首帧后，片段内未审的其他镜头仍不能拍摄',()=>{const {ep,card,assets,shot}=setup();const next=videoCard({id:'unreviewed',index:2,sceneId:'another-scene',status:'AWAITING_USER'});ep.directing=[card,next];ep.executableUnits![0].shotIds=[card.id,next.id];Object.assign(shot,selectStoryboardFrame(ep,shot,assets,context,origin));expect(()=>buildProductionVideoRequest({episode:ep,shotId:shot.id,assets,origin,modelCode:'h3-video-ref',defaultTransitionMode:'none',storyboardContext:context})).toThrow('尚未全部完成正式分镜核对');});
  it('关联精确匹配类型及名称，不把钥匙包当钥匙', () => {
    const { card } = setup();
    card.refs.props = ['钥匙'];
    expect(assetUsedBy(card, videoAsset('钥匙', 'prop'))).toBe(true);
    expect(assetUsedBy(card, videoAsset('钥匙包', 'prop'))).toBe(false);
    expect(assetUsedBy(card, videoAsset('钥匙', 'scene'))).toBe(false);
  });
});
