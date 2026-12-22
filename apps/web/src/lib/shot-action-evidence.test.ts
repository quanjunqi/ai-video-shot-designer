import { describe, expect, it } from 'vitest';
import { shotActionClaims, shotActionReviewEvidence, validateActionChecks, type ActionCheck } from './shot-action-evidence';
import { planningSources } from './shot-planning';
import type { ShotPlan } from '@/types/shot-planning';

const source = '第一集\n1-1 实验室 日 内\n人物：林夏、周工、林夏父亲\n△林夏收回手，看向周工。周工站在桌北侧。林夏父亲回看林夏。';
const facts = planningSources(source);
function plan(action = '林夏收回手，看向周工。'): ShotPlan {
  return { id: 'test', basis: 'test', modelCode: 'test', createdAt: '2026-12-06', sourceExcerpts: facts,
    strategy: { scenes: [] }, shots: [{ sourceIds: facts.map(f => f.id), openingSceneId: 'ep-scene-1', endSceneId: 'ep-scene-1', screenAction: action,
      narrativeBeat: '收束', purpose: '观察', audienceInfo: '手已收回', visualFocus: '视线', cutReason: '开场', durationSeconds: 6, timingReason: '自然动作',
      camera: { shotSize: '中景', lens: '35mm', movement: '固定', composition: '两人入画', cameraZone: '镜头朝北', movePurpose: '观察' } }] };
}
function checks(p: ShotPlan): ActionCheck[] {
  return shotActionClaims(p).map(c => ({ claimId: c.id, verdict: 'supported', sourceIds: [facts[0].id], reason: '明确核对' }));
}
const validate = (p: ShotPlan, c = checks(p)) => validateActionChecks(p, facts, c);

describe('程序枚举的动作事实复核', () => {
  it('场次节奏按原文事件归属，跨空间收尾不提前认领下场；同场多镜聚合范围且不混入前场', () => {
    const script = '第一集\n1-1 门厅 日 内\n人物：林夏\n△林夏走出门厅到雨棚。\n1-2 雨棚 日 外\n人物：林夏\n△林夏取出手机。\n林夏：我来了。';
    const original = planningSources(script), p = plan(), base = p.shots[0];
    p.sourceExcerpts = original;
    p.shots = original.map((fact, i) => ({ ...base, sourceIds: [fact.id], sourceLocations: [{ sourceId: fact.id, sceneId: fact.sceneId }],
      openingSceneId: fact.sceneId, endSceneId: 'ep-scene-2', screenAction: fact.text, cutReason: i ? '观察' : '开场' }));
    p.strategy = { scenes: ['ep-scene-1', 'ep-scene-2'].map((sceneId, i) => ({ sceneId, viewpoint: '观察', informationOrder: '原文顺序', performanceRhythm: i ? '取手机后答话。' : '连续走出门厅。', coverage: '连续观察', cutPolicy: '按需切镜' })),
      spatialLayout: { spaces: [{ id: 'joint', name: '联合空间', sceneIds: ['ep-scene-1', 'ep-scene-2'] }], anchors: [], assumptions: [] } };
    const before = JSON.stringify(p), rhythm = shotActionClaims(p).filter(c => c.field.endsWith('.performanceRhythm'));
    expect(rhythm.map(c => c.shotIndex)).toEqual([1, 2]);
    expect(rhythm[1].allowedSourceIds).toEqual(original.filter(s => s.sceneId === 'ep-scene-2').map(s => s.id));
    expect(rhythm[1].allowedSourceIds).not.toContain(original[0].id);
    const evidence = shotActionReviewEvidence(p, original), claim = evidence.claims.find(c => c.id === rhythm[1].id)!;
    expect(evidence.groups.find(g => g.id === claim.evidenceGroupId)!.localSourceIds).toEqual(rhythm[1].allowedSourceIds);
    expect(JSON.stringify(p)).toBe(before);
    // Explicit source bindings outrank the physical opening-space label too.
    p.shots[0].openingSceneId = 'ep-scene-2';
    expect(shotActionClaims(p).find(c => c.field === 'scenes.1.performanceRhythm')!.shotIndex).toBe(2);
    p.shots[1].sourceLocations = [];
    expect(shotActionClaims(p).find(c => c.field === 'scenes.1.performanceRhythm')!.shotIndex).toBe(3);
    // Old simplified records have no bindings; never use endSceneId fallback.
    p.shots[0].openingSceneId = 'ep-scene-1';
    p.shots.forEach(shot => { delete shot.sourceLocations; });
    expect(shotActionClaims(p).find(c => c.field === 'scenes.1.performanceRhythm')!.shotIndex).toBe(2);
  });
  it('摄影说明逐句入清单；相同frame说明不重复，不同说明不能遗漏', () => {
    const p = plan();
    p.shots[0].spatialRoute = { cameraPath: [], actors: [], lookAtAnchorIds: [], note: '滴水线始终在人物南侧。手部可辨待预演。' };
    p.spatialProposal = { version: 1, blocking: { groups: [] }, framing: { groups: [{ groupIndex: 1, cameraSiteIds: ['C1'], lookAtAnchorIds: [], visibleCharacters: [], note: p.shots[0].spatialRoute.note, camera: { ...p.shots[0].camera, shotSize: '中景' } }] } };
    expect(shotActionClaims(p).filter(c => c.field === 'shots.0.spatialRoute.note').map(c => c.text)).toEqual(['滴水线始终在人物南侧。', '手部可辨待预演。']);
    expect(shotActionClaims(p).some(c => c.field.startsWith('spatialProposal.'))).toBe(false);
    p.spatialProposal.framing.groups[0].note = '另一个不相同的摄影说明。';
    expect(shotActionClaims(p).filter(c => c.field.startsWith('spatialProposal.')).map(c => c.text)).toEqual(['另一个不相同的摄影说明。']);
    const c = checks(p);
    expect(() => validate(p, c.filter(item => item.claimId !== 'shots.0.spatialRoute.note:1'))).toThrow('缺失');
    expect(shotActionReviewEvidence(p, facts).claims.some(c => c.id === 'shots.0.spatialRoute.note:1')).toBe(true);
  });
  it('同主体明确转向设施支持一般转身家族，视线、头部、否定及他人不替代身体动作', () => {
    const examples = [
      ['林夏转向玻璃门。', true], ['林夏的视线转向玻璃门。', false],
      ['林夏转头看向玻璃门。', false], ['林夏没有转向玻璃门。', false],
      ['周工转向玻璃门。', false], ['林夏看向玻璃门。', false],
    ] as const;
    for (const [action, supported] of examples) {
      const local = planningSources(`第一集\n1-1 实验室 日 内\n人物：林夏、周工\n△${action}`);
      const p = plan('林夏转身推门。'); p.shots[0].sourceIds = local.map(s => s.id);
      const c = shotActionClaims(p).map(claim => ({ claimId: claim.id, verdict: 'staging' as ActionCheck['verdict'], sourceIds: [] as string[], reason: '摄影设计' }));
      c[0] = { ...c[0], verdict: 'supported', sourceIds: [local[0].id] };
      expect(validateActionChecks(p, local, c).length === 0, action).toBe(supported);
    }
  });
  it('摄影用途的人物动作同样逐句核对，缺漏拒绝，旧卡省略用途可读取', () => {
    const p = plan(); p.shots[0].camera.movePurpose = '周工转身走到门口。镜头观察交接。';
    const claims = shotActionClaims(p).filter(c => c.field === 'shots.0.camera.movePurpose');
    expect(claims.map(c => c.text)).toEqual(['周工转身走到门口。', '镜头观察交接。']);
    const c = checks(p);
    const evidence = shotActionReviewEvidence(p, facts);
    expect(evidence.claims.find(claim => claim.id === claims[0].id)?.explicitActorChanges).toEqual(['周工转身走到门口']);
    expect(evidence.claims.find(claim => claim.id === claims[1].id)?.explicitActorChanges).toEqual([]);
    const action = c.find(item => item.claimId === claims[0].id)!;
    action.verdict = 'staging'; action.sourceIds = [];
    expect(validate(p, c).some(issue => issue.description.includes('camera.movePurpose') && issue.description.includes('不能作为纯摄影设计'))).toBe(true);
    action.verdict = 'supported'; action.sourceIds = [facts[2].id];
    expect(validate(p, c).some(issue => issue.description.includes('没有同主体动作证据'))).toBe(true);
    expect(() => validate(p, c.filter(item => item.claimId !== claims[1].id))).toThrow('缺失');
    const legacy = { shots: [{ ...p.shots[0], camera: { movement: '固定', composition: '两人', cameraZone: '朝北' } }] };
    expect(shotActionClaims(legacy).some(claim => claim.field.endsWith('movePurpose'))).toBe(false);
  });
  it('明确共享布景跨标题可继承前镜状态；不同布景和本镜新动作仍不可借前镜洗白', () => {
    const p = plan(); p.shots[0].sourceIds = [facts[2].id];
    p.strategy!.spatialLayout = { spaces: [{ id: 'joint', name: '联合布景', sceneIds: ['ep-scene-1', 'ep-scene-2'] }], anchors: [], assumptions: [] };
    p.shots.push({ ...p.shots[0], openingSceneId: 'ep-scene-2', endSceneId: 'ep-scene-2', sourceIds: [], screenAction: '周工仍站在桌北侧。' });
    const c = checks(p);
    for (const item of c) { item.verdict = 'staging'; item.sourceIds = []; }
    const inherited = c.find(item => item.claimId === 'shots.1.screenAction:1')!;
    inherited.verdict = 'inherited'; inherited.sourceIds = [facts[2].id];
    expect(validate(p, c)).toEqual([]);
    const evidence = shotActionReviewEvidence(p, facts), claim = evidence.claims.find(item => item.id === inherited.claimId)!;
    expect(evidence.groups.find(g => g.id === claim.evidenceGroupId)!.priorSourceIds).toEqual([facts[2].id]);
    p.shots[1].screenAction = '周工回看林夏。';
    inherited.verdict = 'supported';
    expect(validate(p, c).some(issue => issue.description.includes('没有同主体动作证据'))).toBe(true);
    p.shots[1].openingSceneId = 'other';
    expect(() => validate(p, c)).toThrow('证据ID');
  });
  it('审阅收到的分组与校验可用范围一致，同场前镜可继承，换场不借用', () => {
    const p = plan(); p.shots[0].sourceIds = [facts[0].id];
    p.shots.push({ ...p.shots[0], sourceIds: [facts[1].id], screenAction: '周工站在桌北侧。' });
    const evidence = shotActionReviewEvidence(p, facts);
    expect(evidence.claims).toHaveLength(shotActionClaims(p).length);
    const groupFor = (claimId: string) => evidence.groups.find(g => g.id === evidence.claims.find(c => c.id === claimId)?.evidenceGroupId)!;
    expect(groupFor('shots.0.screenAction:1').priorSourceIds).toEqual([]);
    expect(groupFor('shots.1.screenAction:1')).toMatchObject({ localSourceIds: [facts[1].id], priorSourceIds: [facts[0].id] });
    p.shots[1].openingSceneId = 'another'; p.shots[1].endSceneId = 'another';
    const changed = shotActionReviewEvidence(p, facts);
    const claim = changed.claims.find(c => c.id === 'shots.1.screenAction:1')!;
    expect(changed.groups.find(g => g.id === claim.evidenceGroupId)?.priorSourceIds).toEqual([]);
    const c = checks(p); c[0].sourceIds = [facts[1].id];
    expect(() => validate(p, c)).toThrow(/实际.*本镜与同空间前镜可选/);
  });
  it('整场表演策略可引用本场后镜原文，不能被当作首镜已经执行', () => {
    const p = plan(); p.shots[0].sourceIds = facts.slice(0, -1).map(f => f.id);
    p.shots.push({ ...p.shots[0], sourceIds: [facts.at(-1)!.id], screenAction: '林夏父亲回看林夏。' });
    p.strategy!.scenes = [{ sceneId: 'ep-scene-1', viewpoint: '旁观', informationOrder: '原序', coverage: '连续', cutPolicy: '必要切镜', performanceRhythm: '林夏父亲回看林夏。' }];
    const c = checks(p);
    for (const item of c.filter(a => a.claimId.startsWith('shots.1.') || a.claimId.startsWith('scenes.'))) item.sourceIds = [facts.at(-1)!.id];
    expect(validate(p, c)).toEqual([]);
    p.shots[0].screenAction = '林夏父亲回看林夏。';
    expect(validate(p, c).some(i => i.shotIndex === 1)).toBe(true);
  });
  it('逐句枚举画面、机位、时长、人物说明与覆盖策略，不依赖审阅员自行选择', () => {
    const p = plan('林夏收手。周工回看她。');
    p.shots[0].spatialRoute = { cameraPath: [{ x: 0, y: 0 }], lookAtAnchorIds: [], note: '固定', actors: [{ name: '周工', presence: 'onsite', sourceIds: [facts[0].id], note: '回看林夏', openingSiteId: 'site-10-10', endingSiteId: 'site-10-10' }] };
    p.strategy!.coveragePlan = [{ sourceIds: p.shots[0].sourceIds, cutInReason: '开场', cameraStart: '桌侧', cameraEnd: '桌侧', route: '固定', occlusion: '身体转向。' }];
    const all = shotActionClaims(p);
    expect(all.filter(c => c.field.endsWith('screenAction')).map(c => c.text)).toEqual(['林夏收手。', '周工回看她。']);
    expect(all.some(c => c.actor === '周工')).toBe(true);
    expect(all.some(c => c.field === 'coveragePlan.0.occlusion')).toBe(true);
    expect(() => validate(p, checks(p).slice(1))).toThrow('缺失');
    const duplicate = checks(p); duplicate[1] = duplicate[0]; expect(() => validate(p, duplicate)).toThrow('重复');
    const unknown = checks(p); unknown[0].claimId = 'invented'; expect(() => validate(p, unknown)).toThrow('未知');
  });
  it('甲看向乙不能证明乙回看；同主体的看向也不能证明身体转动', () => {
    expect(validate(plan('周工回看林夏。'))[0].description).toContain('没有同主体动作证据');
    expect(validate(plan('林夏收回手，身体略向北转。'))[0].description).toContain('没有同主体动作证据');
    const p = plan('林夏父亲回看林夏。'), c = checks(p); c[0].sourceIds = [facts.at(-1)!.id];
    expect(validate(p, c)).toEqual([]);
    const gaze = plan('林夏回看周工。'), gazeChecks = checks(gaze); gazeChecks[0].sourceIds = [facts[1].id];
    expect(validate(gaze, gazeChecks)).toEqual([]);
    p.shots[0].screenAction = '林夏回看周工。';
    expect(validate(p, c)[0].description).toContain('林夏动作变化');
  });
  it('原文同主体同类动作、静态摄影、否定动作保留；不要求正文包含机位设计', () => {
    const p = plan('林夏父亲回看林夏。'), c = checks(p); c[0].sourceIds = [facts.at(-1)!.id];
    for (const check of c.slice(1)) { check.verdict = 'staging'; check.sourceIds = []; }
    expect(validate(p, c)).toEqual([]);
    const negative = plan('周工没有回看林夏。'), no = checks(negative); no[0].verdict = 'staging'; no[0].sourceIds = [];
    expect(validate(negative, no)).toEqual([]);
    const camera = plan('镜头停下后保持固定。'); const ca = checks(camera); ca[0].verdict = 'staging'; ca[0].sourceIds = [];
    expect(validate(camera, ca)).toEqual([]);
  });
  it('人物动作变化不能用摄影设计或继承状态豁免，unsupported强制形成事实问题', () => {
    const p = plan('周工回看林夏。'), c = checks(p); c[0].verdict = 'staging'; c[0].sourceIds = [];
    expect(validate(p, c)[0].description).toContain('不能作为纯摄影设计');
    c[0].verdict = 'unsupported'; c[0].reason = '原文没有该反应';
    expect(validate(p, c)[0].description).toContain('原文没有该反应');
  });
  it('仅允许具体合法引用，未来或换场不能伪装持续状态', () => {
    const p = plan(), c = checks(p); c[0].sourceIds = [];
    expect(() => validate(p, c)).toThrow('缺少原文依据');
    c[0].sourceIds = ['unknown']; expect(() => validate(p, c)).toThrow('证据ID');
    c[0].sourceIds = [facts[0].id, facts[0].id]; expect(() => validate(p, c)).toThrow('证据ID');
    c[0].verdict = 'inherited'; c[0].sourceIds = [facts[0].id]; expect(() => validate(p, c)).toThrow('证据ID');
    p.shots.push({ ...p.shots[0], screenAction: '周工仍站在北侧。', sourceIds: [] });
    const inherited = checks(p); const later = inherited.find(a => a.claimId === 'shots.1.screenAction:1')!;
    later.verdict = 'inherited'; later.sourceIds = [facts[0].id];
    for (const item of inherited.filter(a => a.claimId.startsWith('shots.1.') && a !== later)) { item.verdict = 'staging'; item.sourceIds = []; }
    expect(validate(p, inherited)).toEqual([]);
    const camera = inherited.find(a => a.claimId === 'shots.1.camera.cameraZone:1')!;
    camera.sourceIds = [facts[0].id]; expect(validate(p, inherited)).toEqual([]);
    p.shots[1].openingSceneId = 'ep-scene-2'; expect(() => validate(p, inherited)).toThrow('证据ID');
  });
});
