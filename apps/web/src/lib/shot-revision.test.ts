import { describe, expect, it } from 'vitest';
import { assertActorPreservation, assertPhotographyPreservation, photographyPreservationPrompt, compareShotRevision, preservesActorPositions } from './shot-revision';
import type { ShotPlan } from '@/types/shot-planning';
import { cameraRevisionScope, assertScopedCameras, assertScopedCameraGroups, scopedCameraPrompt } from './scoped-camera-revision';

function plan(): ShotPlan {
  return { id: 'before', basis: 'basis', createdAt: '2026-12-06', modelCode: 'test', sourceExcerpts: [],
    strategy: { scenes: [], spatialLayout: { spaces: [{ id: 'room', name: '室内', sceneIds: ['s1'] }],
      anchors: [{ id: 'desk', name: '桌', kind: 'solid', spaceId: 'room', x: 40, y: 40, width: 20, height: 20, blocksSight: false, provenance: 'design', sourceIds: [], note: '低桌' }], assumptions: ['尺寸待核'],
      floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '地面' }] } },
    shots: [{ sourceIds: ['a1'], openingSceneId: 's1', endSceneId: 's1', screenAction: '乙回看甲', narrativeBeat: '确认', purpose: '观察', audienceInfo: '状态', visualFocus: '人物', cutReason: '开场', durationSeconds: 5, timingReason: '原文',
      camera: { shotSize: '中景', lens: '35mm', movement: '固定', cameraZone: '镜头朝北', composition: '甲左乙右', movePurpose: '关系' },
      spatialRoute: { cameraPath: [{ x: 20, y: 20 }], lookAtAnchorIds: [], note: '固定', actors: [{ name: '甲', presence: 'onsite', sourceIds: ['a1'], openingSiteId: 'site-30-30', endingSiteId: 'site-30-30', note: '站立' }] } }] };
}
describe('修订前后拍法对照', () => {
  it('显示空间名属于文字差异；坐标/空间身份/原文归属仍保护，报实际路径且不改输出', () => {
    const before = plan(), after = structuredClone(before);
    after.strategy!.spatialLayout!.spaces[0].name = '改名';
    const raw = JSON.stringify(after);
    expect(() => assertPhotographyPreservation(before, after, '保持共享布局不变。')).not.toThrow();
    expect(compareShotRevision(before, after)).toMatchObject({ layoutGeometryChanged: false, layoutTextChanged: true });
    expect(JSON.stringify(after)).toBe(raw);
    after.strategy!.spatialLayout!.spaces[0].name = '室内'; after.strategy!.spatialLayout!.anchors[0].x = 45;
    expect(() => assertPhotographyPreservation(before, after, '保持共享布局不变。')).toThrow('"field":"spatialLayout.anchors.0.x","before":40,"after":45');
    after.strategy!.spatialLayout!.anchors[0].x = 40; after.strategy!.spatialLayout!.spaces[0].id = 'other';
    expect(() => assertPhotographyPreservation(before, after, '保持共享布局不变。')).toThrow('spatialLayout.spaces.0.id');
    after.strategy!.spatialLayout!.spaces[0].id = 'room'; after.strategy!.spatialLayout!.spaces[0].sceneIds = ['s2'];
    expect(() => assertPhotographyPreservation(before, after, '保持共享布局不变。')).toThrow('spatialLayout.spaces.0.sceneIds.0');
    after.strategy!.spatialLayout!.spaces[0].sceneIds = ['s1']; after.strategy!.spatialLayout!.anchors[0].name = '墙';
    expect(() => assertPhotographyPreservation(before, after, '保持共享布局不变。')).toThrow('spatialLayout.anchors.0.name'); // Semantic facility names affect sight checks.
  });
  it('只改第二镜焦距和景别，其他摄影文字及真实路径仍受保护，原结果不被改写', () => {
    const before = plan(); before.shots.push(structuredClone(before.shots[0]));
    const scope = cameraRevisionScope(before, '仅修改第2镜的景别和焦距。恢复全景28mm。');
    expect(scope?.targets).toEqual([{ shotIndex: 2, fields: ['shotSize', 'lens'] }]);
    const after = before.shots.map(s => ({ camera: structuredClone(s.camera), cameraPath: structuredClone(s.spatialRoute!.cameraPath), frameNote: s.spatialRoute!.note, lookAtAnchorIds: s.spatialRoute!.lookAtAnchorIds }));
    after[1].camera.shotSize = '全景'; after[1].camera.lens = '28mm';
    expect(() => assertScopedCameras(before, after, scope)).not.toThrow();
    after[0].camera.lens = '85mm';
    const raw = JSON.stringify(after);
    expect(() => assertScopedCameras(before, after, scope)).toThrow('camera.lens');
    expect(JSON.stringify(after)).toBe(raw);
    after[0].camera.lens = before.shots[0].camera.lens;
    after[1].camera.movePurpose = '新用途';
    expect(() => assertScopedCameras(before, after, scope)).toThrow('camera.movePurpose');
    after[1].camera.movePurpose = before.shots[1].camera.movePurpose;
    after[1].cameraPath[0].x++;
    expect(() => assertScopedCameras(before, after, scope)).toThrow('cameraPath');
    after[1].cameraPath[0].x--;
    after[1].frameNote = '悄悄改取景';
    expect(() => assertScopedCameras(before, after, scope)).toThrow('note');
    expect(scopedCameraPrompt(before, scope)).toContain('未列出的镜头及摄影字段');
    expect(photographyPreservationPrompt(before, '保持共享布局不变。', true)).not.toContain('可按修订意见重新选择C机位');
  });
  it('范围歧义、未知字段、越界、重复、冲突与旧依据缺失不猜测', () => {
    const before = plan();
    for (const text of ['仅修改第1镜的气氛', '仅修改第1镜的焦距和焦距', '仅修改第2镜的焦距', '仅修改第1镜的焦距。仅修改第1镜的景别', '仅修改第1镜的焦距。保持摄影机位不变', '仅修改第一镜的焦距']) expect(() => cameraRevisionScope(before, text)).toThrow();
    before.shots[0].spatialRoute = undefined;
    expect(() => cameraRevisionScope(before, '仅修改第1镜的焦距')).toThrow('旧方案');
    expect(cameraRevisionScope(before, '请改善摄影，必要时重新设计')).toBeUndefined();
    expect(() => assertScopedCameras(before, [], undefined)).not.toThrow();
  });
  it('摄影字段修订仍绑定原文分组与镜头数量', () => {
    const before = plan(), scope = cameraRevisionScope(before, '仅修改第1镜的摄影用途');
    expect(() => assertScopedCameraGroups(before, { scenes: [], coveragePlan: [{ sourceIds: ['a2'], cutInReason: '开场', cameraStart: '北', cameraEnd: '北', route: '固定', occlusion: '待验' }] }, scope)).toThrow('覆盖组');
    expect(() => assertScopedCameras(before, [], scope)).toThrow('镜头数量');
  });
  it('布局保护不隐含冻结机位，摄影保护不隐含冻结未要求保留的布局', () => {
    const before = plan();
    const layoutOnly = photographyPreservationPrompt(before, '保持共享布局不变。允许纠正摄影机位。');
    expect(layoutOnly).toContain('可按修订意见重新选择C机位');
    expect(layoutOnly).not.toContain('不另选附近机位');
    expect(layoutOnly).toContain('共享布局几何不变');
    expect(layoutOnly).not.toContain('"cameras"');
    const cameraOnly = photographyPreservationPrompt(before, '保持摄影机位不变。');
    expect(cameraOnly).toContain('不另选附近机位');
    expect(cameraOnly).not.toContain('不扩大地面或移动固定锚点');
    expect(cameraOnly).not.toContain('"spatialLayout"');
    const both = photographyPreservationPrompt(before, '保持共享布局不变。保持摄影机位不变。');
    expect(both).toContain('不另选附近机位'); expect(both).toContain('共享布局几何不变');
  });
  it('同联合布景的端景标签纠正不冒充挪人，实际点位和跨布景仍保护', () => {
    const before = plan(); before.strategy!.spatialLayout!.spaces[0].sceneIds.push('s2');
    const after = structuredClone(before); after.shots[0].endSceneId = 's2';
    expect(() => assertActorPreservation(before, after, '不挪人。')).not.toThrow();
    expect(compareShotRevision(before, after).changes.some(c => c.field.endsWith('endSceneId'))).toBe(true);
    after.shots[0].spatialRoute!.actors![0].endingSiteId = 'site-35-30';
    expect(() => assertActorPreservation(before, after, '不挪人。')).toThrow('人物占位');
    after.shots[0].spatialRoute = structuredClone(before.shots[0].spatialRoute); after.shots[0].endSceneId = 's3';
    expect(() => assertActorPreservation(before, after, '不挪人。')).toThrow('所在空间');
  });
  it('保持机位文字却改实际路径时拒绝；节奏和时长调整仍可保留', () => {
    const before = plan(), after = structuredClone(before);
    after.shots[0].durationSeconds = 3; after.shots[0].timingReason = '连续动作3秒';
    expect(() => assertPhotographyPreservation(before, after, '保持摄影机位不变。保持共享布局不变。')).not.toThrow();
    after.shots[0].spatialRoute!.cameraPath[0].x = 30;
    expect(() => assertPhotographyPreservation(before, after, '保持摄影机位不变。')).toThrow('实际机位路径');
    expect(after.shots[0].spatialRoute!.cameraPath[0].x).toBe(30);
    expect(() => assertPhotographyPreservation(before, after, '请调整机位')).not.toThrow();
  });
  it('候选政策升级独立记录，不冒充实体几何改变或移人', () => {
    const before = plan(), after = structuredClone(before);
    before.strategy!.spatialLayout!.siteSelection = 'semantic-v2';
    after.strategy!.spatialLayout!.siteSelection = 'semantic-v3';
    expect(() => assertPhotographyPreservation(before, after, '保持共享布局不变。保持摄影机位不变。')).not.toThrow();
    const diff = compareShotRevision(before, after);
    expect(diff.layoutGeometryChanged).toBe(false);
    expect(diff.changes).toContainEqual({ field: 'strategy.siteSelection', before: 'semantic-v2', after: 'semantic-v3' });
    expect(() => assertActorPreservation(before, after, '不挪人。')).not.toThrow();
  });
  it('共享地面扩大与锚点移动在策略阶段拒绝，布局注记改写允许', () => {
    const before = plan(), after = structuredClone(before);
    after.strategy!.spatialLayout!.floorAreas![0].width = 110;
    expect(() => assertPhotographyPreservation(before, { strategy: after.strategy }, '保持共享布局不变。')).toThrow('布局几何');
    after.strategy = structuredClone(before.strategy); after.strategy!.spatialLayout!.anchors[0].note = '同一低桌';
    expect(() => assertPhotographyPreservation(before, { strategy: after.strategy }, '保持共享布局不变。')).not.toThrow();
    expect(() => assertPhotographyPreservation({ ...before, strategy: undefined }, after, '保持共享布局不变。')).toThrow('缺少共享布局');
  });
  it('明确不挪人时拒绝改位，不自动恢复；明确改站位和不明确指令不硬冻结', () => {
    const before = plan(), after = structuredClone(before); after.shots[0].spatialRoute!.actors![0].openingSiteId = 'site-35-30';
    expect(() => assertActorPreservation(before, after, '只删错误动作，不挪人。')).toThrow('人物占位');
    expect(after.shots[0].spatialRoute!.actors![0].openingSiteId).toBe('site-35-30');
    expect(() => assertActorPreservation(before, after, '请调整人物站位')).not.toThrow();
    expect(preservesActorPositions('不保留人物站位')).toBe(false);
    expect(preservesActorPositions('不挪人，可以挪人')).toBe(false);
    expect(preservesActorPositions('保留正确拍法')).toBe(false);
  });
  it('删除错误表演不冒充换机位，布局文字修改不冒充几何移动', () => {
    const before = plan(), after = structuredClone(before);
    after.shots[0].screenAction = '甲看向乙'; after.strategy!.spatialLayout!.anchors[0].note = '低工作台';
    const result = compareShotRevision(before, after);
    expect(result.changes.map(c => c.field)).toEqual(['shots.0.screenAction']); expect(result.layoutGeometryChanged).toBe(false); expect(result.layoutTextChanged).toBe(true);
    expect(result.sourceGroupsChanged).toBe(false); expect(before.shots[0].screenAction).toBe('乙回看甲');
  });
  it('相机、人物占位和物理布局变化如实进入审阅，不替模型恢复旧值', () => {
    const before = plan(), after = structuredClone(before);
    after.shots[0].camera.cameraZone = '镜头朝南'; after.shots[0].spatialRoute!.actors![0].endingSiteId = 'site-35-30';
    after.strategy!.spatialLayout!.anchors[0].x = 50;
    const result = compareShotRevision(before, after);
    expect(result.changes.map(c => c.field)).toEqual(['shots.0.camera', 'shots.0.actorPositions', 'strategy.layoutGeometry']);
    expect(result.layoutGeometryChanged).toBe(true); expect(after.shots[0].camera.cameraZone).toBe('镜头朝南');
    expect(result.layoutTextChanged).toBe(false);
  });
  it('镜数、事件归属和场景边界变化不能只写成局部表演修订', () => {
    const before = plan(), after = structuredClone(before); after.shots.push({ ...after.shots[0], sourceIds: ['a2'] });
    after.shots[0].endSceneId = 's2';
    const result = compareShotRevision(before, after);
    expect(result.shotCountAfter).toBe(2); expect(result.sourceGroupsChanged).toBe(true);
    expect(result.changes.some(c => c.field === 'shots.0.endSceneId')).toBe(true);
  });
});
