import { describe, expect, it } from 'vitest';
import { actorWallSightEvidence, assertDirectActorWallSight, describeActorWallSites } from './actor-wall-sight';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

function fixture() {
  const layout: SceneSpatialLayout = { geometryVersion: 2, siteSelection: 'semantic-v2', spaces: [{ id: 'room', name: '屋', sceneIds: ['s1'] }],
    floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '设计' }],
    anchors: [{ id: 'wall', spaceId: 'room', name: '门旁墙段', kind: 'solid', x: 40, y: 0, width: 5, height: 100, blocksSight: true, provenance: 'design', sourceIds: [], note: '不透明墙' }], assumptions: [] };
  const route: ShotSpatialRoute = { cameraPath: [{ x: 20, y: 50 }], actors: [{ name: '甲', presence: 'onsite', openingSiteId: 'site-60-50', endingSiteId: 'site-60-50', sourceIds: ['f1'], note: '静止' }], lookAtAnchorIds: [], note: '直视' };
  return { layout, route };
}
describe('固定直视的墙体设计冲突', () => {
  it('相机未穿墙但声明直视墙后静止人物时拒绝，不改点；画外人物不误拦', () => {
    const { layout, route } = fixture(), before = JSON.stringify(route);
    expect(actorWallSightEvidence(layout, route)[0].walls.map(w => w.id)).toEqual(['wall']);
    expect(() => assertDirectActorWallSight(layout, route, ['甲'], '平视', ['s1'])).toThrow('直视依据冲突');
    expect(() => assertDirectActorWallSight(layout, route, ['甲'], '平视，正常透视纵深', ['s1'])).toThrow('直视依据冲突');
    expect(JSON.stringify(route)).toBe(before);
    expect(() => assertDirectActorWallSight(layout, route, [], '平视', ['s1'])).not.toThrow();
    route.cameraPath = [{ x: 80, y: 50 }];
    expect(() => assertDirectActorWallSight(layout, route, ['甲'], '平视', ['s1'])).not.toThrow();
  });
  it('不把桌椅、其他布景墙、非遮挡墙或明确高位/反射当已解算的人体全遮挡', () => {
    for (const mode of ['table', 'other', 'transparent', 'high', 'mirror']) {
      const { layout, route } = fixture();
      if (mode === 'table') layout.anchors[0].name = '桌';
      if (mode === 'other') { layout.spaces.push({ id: 'other', name: '别处', sceneIds: ['s2'] }); layout.anchors[0].spaceId = 'other'; }
      if (mode === 'transparent') layout.anchors[0].blocksSight = false;
      expect(() => assertDirectActorWallSight(layout, route, ['甲'], mode === 'high' ? '高位俯拍' : mode === 'mirror' ? '镜中倒影' : '平视', ['s1'])).not.toThrow();
    }
  });
  it('运动人物/相机不推断全程不可见，候选视线表只返回真实候选及命中墙', () => {
    const { layout, route } = fixture(); route.actors![0].endingSiteId = 'site-60-60';
    expect(actorWallSightEvidence(layout, route)).toEqual([]);
    route.actors![0].endingSiteId = 'site-60-50'; route.cameraPath.push({ x: 80, y: 50 });
    expect(() => assertDirectActorWallSight(layout, route, ['甲'], '平视', ['s1'])).not.toThrow();
    const sites = describeActorWallSites(layout, route.actors, ['s1']);
    expect(sites.length).toBeGreaterThan(0);
    expect(sites.some(s => s.staticActorRays.some(r => r.wallIds.includes('wall')))).toBe(true);
    expect(sites.some(s => s.staticActorRays.every(r => r.wallIds.length === 0))).toBe(true);
    expect(sites.every(s => /^C\d+$/.test(s.id))).toBe(true);
  });
});
