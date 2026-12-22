import { describe, expect, it } from 'vitest';
import { assertShotEndpointSpace } from './shot-endpoint-space';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

const layout: SceneSpatialLayout = { spaces: [{ id: 'entrance', name: '门厅与雨棚联合布景', sceneIds: ['s1', 's2'] }, { id: 'elsewhere', name: '别处', sceneIds: ['s3'] }], anchors: [], assumptions: [] };
function shot() {
  const spatialRoute: ShotSpatialRoute = { cameraPath: [], lookAtAnchorIds: [], note: '提案', actors: [
    { name: '甲', presence: 'onsite', openingSiteId: 'site-50-65', endingSiteId: 'site-50-45', sourceIds: ['move'], movementSourceIds: ['move'], note: '按本镜出门' },
    { name: '乙', presence: 'onsite', openingSiteId: 'site-50-75', endingSiteId: 'site-50-75', sourceIds: ['stay'], note: '留门厅' },
  ] };
  return { openingSceneId: 's1', endSceneId: 's2', sourceIds: ['move', 'stay'], sourceLocations: [{ sourceId: 'move', sceneId: 's1' }, { sourceId: 'stay', sceneId: 's1' }], spatialRoute };
}
describe('事件发生地与镜头端景', () => {
  it('甲出门、乙留门厅时允许联合布景端景不同于最后事件，不改乙点位或原文归属', () => {
    const s = shot(), original = JSON.stringify(s);
    expect(() => assertShotEndpointSpace(layout, s, ['s1', 's2', 's3'])).not.toThrow();
    expect(JSON.stringify(s)).toBe(original);
    s.endSceneId = 's1';
    expect(() => assertShotEndpointSpace(undefined, s, ['s1', 's2'])).not.toThrow();
  });
  it('静态、前镜动作引用或跨布景不能借用下一场端景', () => {
    for (const mode of ['static', 'prior', 'other', 'missing']) {
      const s = shot();
      if (mode === 'static') s.spatialRoute.actors![0].endingSiteId = 'site-50-65';
      if (mode === 'prior') s.spatialRoute.actors![0].movementSourceIds = ['previous-move'];
      if (mode === 'other') s.endSceneId = 's3';
      expect(() => assertShotEndpointSpace(mode === 'missing' ? undefined : layout, s, ['s1', 's2', 's3'])).toThrow('本镜人物起止移动依据');
    }
  });
  it('开拍仍对齐首事件，未知端景与纯观察变空间拒绝', () => {
    const s = shot(); s.openingSceneId = 's2';
    expect(() => assertShotEndpointSpace(layout, s, ['s1', 's2'])).toThrow('开拍空间');
    s.openingSceneId = 's1'; s.endSceneId = 'unknown';
    expect(() => assertShotEndpointSpace(layout, s, ['s1', 's2'])).toThrow('结束空间未知');
    s.sourceLocations = [];
    expect(() => assertShotEndpointSpace(layout, s, ['s1', 's2'])).toThrow('首事件');
  });
});
