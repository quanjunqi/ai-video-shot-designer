import { describe, expect, it } from 'vitest';
import { videoAsset, videoCard, videoEpisode } from './__fixtures__/video';
import { shotReviewToken } from './storyboard-review';
import { buildStoryboardFramePrompt, generatedFrameFromAsset, storyboardReferences, storyboardReferencesCurrent, storyboardRevisionCurrent, storyboardTransportUrl, uniqueStoryboardReferences, storyboardPoseReferences, storyboardFrameReferences } from './storyboard-generation';
import { applyPropContinuity, materializePropStates } from './prop-continuity';
import { applyPropRegistry } from './prop-registry';
import type { PropState } from '@/types/prop-continuity';

describe('分镜草案与起止图编译', () => {
  it('隐藏道具仅剔除该时点参考及独立外形定义，世界账本与可见结束参考保留', () => {
    const card = videoCard();
    const registry = applyPropRegistry('铜钥匙圆形匙柄。', 'test-hash', JSON.stringify({ props: [{ name: '铜钥匙', aliases: ['钥匙'], appearanceFacts: ['圆形匙柄'], evidence: ['铜钥匙圆形匙柄。'] }] }));
    const state: PropState = { propId: registry.props[0].id, holder: '林小满', hand: 'none', placement: 'worn', position: '右裤袋内', activity: 'na', enclosure: 'na', integrity: 'intact', detail: '袋内不示' };
    const ending: PropState = { ...state, hand: 'right', placement: 'hand', position: '右手中', detail: '手持可见' };
    card.event.steps = ['林小满从右裤袋拿出铜钥匙。'];
    card.event.endPose = '右手拿着铜钥匙';
    card.propContinuity = applyPropContinuity(card, { before: [state], changes: [{ propId: state.propId, sourceQuote: card.event.steps[0], after: ending }] }, registry);
    card.world.props = materializePropStates(card.propContinuity.before, registry);
    card.refs.props = ['铜钥匙'];
    const original = structuredClone(card);
    const references = [{ kind: 'character', name: '林小满', url: '/person' }, { kind: 'prop', name: '铜钥匙', url: '/key' }, { kind: 'scene', name: '高架桥下', url: '/scene' }];
    const startRefs = storyboardFrameReferences(card, { references }, 'start', 'http://studio').map((ref, i) => ({ ...ref, index: i + 1 }));
    const endRefs = storyboardFrameReferences(card, { references }, 'end', 'http://studio');
    expect(startRefs.map(ref => ref.name)).toEqual(['林小满', '高架桥下']);
    expect(endRefs.map(ref => ref.name)).toEqual(['林小满', '铜钥匙', '高架桥下']);
    const start = buildStoryboardFramePrompt(card, 'start', startRefs, '2D');
    expect(start).toContain('参考图2=场景');
    expect(start).not.toContain('参考图3=');
    expect(start).not.toContain('圆形匙柄');
    expect(start).toContain('袋内不示');
    expect(buildStoryboardFramePrompt(card, 'end', [], '2D')).toContain('圆形匙柄');
    expect(card).toEqual(original);
    expect(references).toHaveLength(3);
  });
  it('独立结束构图用可见说明代替字段JSON，去site标签且不丢隐藏道具和终点事实', () => {
    const card = videoCard();
    card.event.endPose = '林小满在门外site-10-65，钥匙藏在右裤袋，两手空着';
    card.camera.frameViews = {
      start: { cameraZone: '室内site-10-10', composition: '开拍钥匙在右手' },
      end: { cameraZone: '门外东北角site-95-95，固定朝西南', composition: '全身侧后影，门内人物仅远景侧影' },
    };
    const before = structuredClone(card);
    const prompt = buildStoryboardFramePrompt(card, 'end', [], '二维国漫');
    expect(prompt).not.toMatch(/site-\d+-\d+|"cameraZone"|"composition"|"shotSize"/);
    for (const text of ['门外东北角', '固定朝西南', '全身侧后影', '门内人物仅远景侧影', '钥匙藏在右裤袋', '两手空着']) expect(prompt).toContain(text);
    expect(prompt).not.toContain('开拍钥匙在右手');
    expect(card).toEqual(before);
  });
  it('结束图只读结束构图与收尾，不混入开拍持物状态', () => {
    const card = videoCard();
    card.world.sceneState = '开拍钥匙在右手';
    card.event.endPose = '钥匙已完全放入右裤袋，两手空着';
    card.camera.composition = '开拍钥匙举在胸前，收尾手放下';
    card.camera.frameViews = {
      start: { cameraZone: '东侧', composition: '开拍钥匙举在胸前' },
      end: { cameraZone: '东侧', composition: '双人中景，手在身侧' },
    };
    const prompt = buildStoryboardFramePrompt(card, 'end', [], '二维国漫');
    expect(prompt).toContain('钥匙已完全放入右裤袋');
    expect(prompt).toContain('双人中景，手在身侧');
    expect(prompt).not.toContain('开拍钥匙在右手');
    expect(prompt).not.toContain('开拍钥匙举在胸前');
  });
  it('取景计划只筛结束可见人物，世界状态和开拍参考保持；未知/重复名与空构图拒绝', () => {
    const card = videoCard({ refs: { ...videoCard().refs, endScene: '街口' }, event: { ...videoCard().event, endPose: '林小满到街口；焦叔留在桥下' } });
    const refs = [{ kind: 'character', name: '林小满', url: '/a' }, { kind: 'character', name: '焦叔', url: '/b' }, { kind: 'scene', name: '街口', url: '/out' }];
    const plan = { visibleCharacters: ['林小满'], framing: '侧身看门帘；保持场景窄门结构，手表闭盖' };
    expect(storyboardPoseReferences(card, refs, 'end', plan).map(r => r.url)).toEqual(['/a', '/out']);
    expect(storyboardPoseReferences(card, refs, 'start', plan).map(r => r.url)).toEqual(['/a', '/b']);
    const prompt = buildStoryboardFramePrompt(card, 'end', [], '2D', '林小满，女，29岁。黑发。\n焦叔，男，50岁。白发。', plan);
    expect(prompt).toContain('入画人物仅：林小满');
    expect(prompt).not.toContain('焦叔');
    expect(prompt).not.toContain(card.camera.cameraZone);
    expect(prompt).not.toContain('【本镜人物】');
    expect(prompt).toContain('本次没有引用完整起始图');
    expect(card.world.characters).toHaveLength(2);
    for (const bad of [{...plan, visibleCharacters:['陌生人']}, {...plan, visibleCharacters:['林小满','林小满']}, {...plan, framing:''}]) {
      expect(() => storyboardPoseReferences(card, refs, 'end', bad)).toThrow('结束图计划');
    }
    expect(buildStoryboardFramePrompt(card, 'end', [], '2D', '', {...plan,visibleCharacters:[]})).toContain('入画人物仅：无人空镜');
  });
  it('取景变化使结束图与核对失效，起始图只在剧情/资产仍有效时可复用', () => {
    const card = videoCard({ event: { ...videoCard().event, endPose: '停步' } });
    const frame = {assetId:'a',url:'/a',sha256:'a'.repeat(64),name:'a'};
    card.storyboardReview = { revisions:[{id:'old',createdAt:1,reason:'old',shotToken:shotReviewToken(card,'原文'),start:frame,generated:{modelCode:'cloud',taskIds:[],missingReferences:[],context:{style:'2D',aspectRatio:'16:9',references:[]}}}] };
    const episode = {...videoEpisode(), directing:[card]};
    card.storyboardReview.endPlan = {visibleCharacters:['林小满'],framing:'留在桥下者不入画'};
    expect(storyboardRevisionCurrent(episode,card,'原文',[],'2D','16:9')).toBe(false);
    expect(storyboardRevisionCurrent(episode,card,'原文',[],'2D','16:9',new Set(),true)).toBe(true);
    card.event.main = '改变起点动作';
    expect(storyboardRevisionCurrent(episode,card,'原文',[],'2D','16:9',new Set(),true)).toBe(false);
  });
  it('跨空间两端参考分工，结束图沿运镜到终点而非固定开拍机位', () => {
    const card = videoCard({ refs: { ...videoCard().refs, endScene: '街口' }, event: { ...videoCard().event, endPose: '人物走到街口停步' } });
    const start = buildStoryboardFramePrompt(card, 'start', [], '2D');
    const end = buildStoryboardFramePrompt(card, 'end', [], '2D');
    expect(start).toContain('开拍空间=高架桥下；结束空间=街口');
    expect(start).toContain('不提前站到门外');
    expect(end).toContain('【当前场景】街口');
    expect(end).toContain('按本镜运镜与结束姿态到达终点');
    expect(end).not.toContain('保持与起始图一致的景别、轴线与构图');
    expect(end).toContain('不复制室内背景、机位和空间构图到室外');
    const refs = [{ kind: 'scene', name: '高架桥下', url: '/in' }, { kind: 'scene', name: '街口', url: '/out' }, { kind: 'character', name: '林小满', url: '/ch' }];
    expect(storyboardPoseReferences(card, refs, 'start').map(r => r.url)).toEqual(['/in', '/ch']);
    expect(storyboardPoseReferences(card, refs, 'end').map(r => r.url)).toEqual(['/out', '/ch']);
  });
  it('场景和质感共用图只提交一次，保留身份版本和兼任职责', () => {
    const refs = uniqueStoryboardReferences([{ url: '/api/v1/assets/ast_a/content', kind: 'scene', name: '展厅', assetId: 'a', version: 1 }, { url: 'http://studio/api/v1/assets/ast_a/content', kind: 'style', name: '基调' }], 'http://studio');
    expect(refs).toHaveLength(1);
    expect(refs[0]).toEqual(expect.objectContaining({ assetId: 'a', version: 1 }));
    expect(refs[0].name).toContain('兼作style·基调');
  });
  it('同源固定资产提交受控相对路径，外站不改写为本机资产', () => {
    expect(storyboardTransportUrl('http://127.0.0.1:4301/api/v1/assets/ast_first/content', 'http://127.0.0.1:4301')).toBe('/api/v1/assets/ast_first/content');
    expect(storyboardTransportUrl('https://other/api/v1/assets/ast_first/content', 'http://studio')).toBe('https://other/api/v1/assets/ast_first/content');
  });
  it('无基准明确缺项，未设计调度不提交；有参考按实际顺序编号', () => {
    const card = videoCard();
    expect(storyboardReferences(card, [], 'http://studio').missingReferences).toEqual(['林小满', '焦叔', '高架桥下']);
    const data = storyboardReferences(card, [videoAsset('焦叔'), videoAsset('林小满'), videoAsset('高架桥下', 'scene')], 'http://studio');
    expect(data.references.map(ref => ref.name)).toEqual(['林小满', '焦叔', '高架桥下']);
    expect(data.missingReferences).toEqual([]);
    expect(() => buildStoryboardFramePrompt({ ...card, camera: { ...card.camera, cameraZone: '' } }, 'start', [], '')).toThrow('机位尚未设计');
  });
  it('结束帧不混入开拍姿势和对白，固定风格与起始参考职责明确', () => {
    const card = videoCard({ event: { ...videoCard().event, endPose: '手机已收入左口袋，双手放下' } });
    const end = buildStoryboardFramePrompt(card, 'end', [{ index: 1, kind: 'composition', name: '本镜起始画面' }], '细腻2D国漫');
    expect(end).toContain('手机已收入左口袋');
    expect(end).toContain('细腻2D国漫');
    expect(end).not.toContain('扶住车把站立');
    expect(end).not.toContain(card.acting.dialog[0].line);
    expect(end).toContain('最后一张参考图是本镜起始画面');
    const start = buildStoryboardFramePrompt(card, 'start', [], '细腻2D国漫');
    expect(start).not.toContain('写实电影质感');
    expect(start).toContain('扶住车把站立');
    expect(start).not.toContain(card.event.endPose);
  });
  it('未审核/占位图不冒充正式参考，参考改版会失效', () => {
    const asset = videoAsset('林小满');
    const data = storyboardReferences(videoCard(), [asset], 'http://studio');
    expect(storyboardReferencesCurrent(data, [asset])).toBe(true);
    expect(storyboardReferencesCurrent(data, [{ ...asset, currentVersion: 2 }])).toBe(false);
    expect(storyboardReferences(videoCard(), [{ ...asset, stale: true }], 'http://studio').references).toEqual([]);
    expect(() => generatedFrameFromAsset({ id: 'ast_a', sha256: 'old-short', content_type: 'image/png', name: 'a' }, 'ast_a')).toThrow('摘要');
  });
  it('固定人物定义进入两帧，后续对白和动作不作为身份混入', () => {
    const card = videoCard({ event: { ...videoCard().event, endPose: '双手放下' } });
    const source = '林小满，女，29岁。齐肩黑发。\n林小满：明天见。\n△林小满跑出门。';
    for (const pose of ['start', 'end'] as const) {
      const prompt = buildStoryboardFramePrompt(card, pose, [], '2D', source);
      expect(prompt).toContain('林小满，女，29岁。齐肩黑发。');
      expect(prompt).not.toContain('明天见');
      expect(prompt).not.toContain('跑出门');
    }
  });
  it('已发布图的风格、比例、资产和同场基准变化均失效', () => {
    const asset = videoAsset('林小满');
    const card = videoCard();
    const frame = { assetId: 'a', url: '/a', sha256: 'a'.repeat(64), name: 'a' };
    card.storyboardReview = { revisions: [{ id: 'v1', shotToken: shotReviewToken(card, '原文'), createdAt: 1, reason: 'test', start: frame,
      generated: { modelCode: 'cloud', taskIds: ['t'], missingReferences: [], context: { style: '2D', aspectRatio: '16:9', references: storyboardReferences(card, [asset], 'http://studio').references } } }] };
    const episode = { ...videoEpisode(), directing: [card] };
    expect(storyboardRevisionCurrent(episode, card, '原文', [asset], '2D', '16:9')).toBe(true);
    expect(storyboardRevisionCurrent(episode, card, '原文', [asset], '3D', '16:9')).toBe(false);
    expect(storyboardRevisionCurrent(episode, card, '原文', [asset], '2D', '9:16')).toBe(false);
    expect(storyboardRevisionCurrent(episode, card, '原文', [{ ...asset, currentVersion: 2 }], '2D', '16:9')).toBe(false);
    card.storyboardReview.revisions[0].generated!.context!.sceneAnchor = { shotId: 'missing', revisionId: 'old' };
    expect(storyboardRevisionCurrent(episode, card, '原文', [asset], '2D', '16:9')).toBe(false);
  });
});
