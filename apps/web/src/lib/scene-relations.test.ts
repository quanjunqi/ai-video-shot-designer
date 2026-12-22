import { describe, expect, it } from 'vitest';
import { assertGroundedActorSides, groundedActorSides } from './scene-relations';
import { planningSources } from './shot-planning';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

const layout: SceneSpatialLayout = { spaces: [{ id: 'r', name: '实验室', sceneIds: ['ep-scene-1'] }], anchors: [{ id: 'table', spaceId: 'r', name: '工作台', kind: 'solid', x: 40, y: 40, width: 30, height: 14, blocksSight: false, provenance: 'design', sourceIds: [], note: '台' }], assumptions: [] };
const source = '第一集\n1-1 实验室 日 内\n出场人物：林夏、周工\n△林夏站在工作台南侧，周工站在北侧。\n△林夏收回手。';
const route = (south = 'site-40-30', north = 'site-40-60'): ShotSpatialRoute => ({ cameraPath: [], actors: [
  { name: '林夏', presence: 'onsite', openingSiteId: south, endingSiteId: south, sourceIds: ['s1-l1-p1'], note: '南侧' },
  { name: '周工', presence: 'onsite', openingSiteId: north, endingSiteId: north, sourceIds: ['s1-l1-p2'], note: '北侧' },
], lookAtAnchorIds: [], note: '固定' });

describe('明确原文方位约束', () => {
  it('玻璃门等portal的明确南北侧也约束人物，仍只匹配原文精确设施名', () => {
    const l: SceneSpatialLayout = { ...layout, anchors: [{ ...layout.anchors[0], id: 'door', name: '玻璃门', kind: 'portal' }] };
    const text = '1-1 雨棚 夜 外\n人物：林夏\n△林夏站在玻璃门南侧的雨棚下。';
    const constraints = groundedActorSides(l, planningSources(text));
    expect(constraints).toHaveLength(1);
    expect(() => assertGroundedActorSides(l, route('site-40-60'), constraints, 'ep-scene-1', new Set())).toThrow('玻璃门南侧');
    expect(groundedActorSides({ ...l, anchors: [{ ...l.anchors[0], name: '玻璃门门洞' }] }, planningSources(text))).toEqual([]);
  });
  it('原文明示及同动作行省略地标均有逐条原文ID', () => {
    expect(groundedActorSides(layout, planningSources(source))).toEqual([
      { name: '林夏', anchorId: 'table', side: '南', sourceId: 's1-l1-p1', sceneId: 'ep-scene-1' },
      { name: '周工', anchorId: 'table', side: '北', sourceId: 's1-l1-p2', sceneId: 'ep-scene-1' },
    ]);
  });
  it('文字说正确不能掩盖坐标南北相反；合理侧向机位不受影响', () => {
    const constraints = groundedActorSides(layout, planningSources(source));
    expect(() => assertGroundedActorSides(layout, route(), constraints, 'ep-scene-1', new Set())).not.toThrow();
    expect(() => assertGroundedActorSides(layout, route('site-40-60', 'site-40-30'), constraints, 'ep-scene-1', new Set())).toThrow('南侧');
  });
  it('不把后文站位、另行省略地标或模糊名称当作开拍事实', () => {
    const later = source.replace('林夏站在工作台南侧，周工站在北侧。', '灯亮着。\n△林夏站在工作台南侧。');
    expect(groundedActorSides(layout, planningSources(later))).toEqual([]);
    const separate = source.replace('，周工', '。\n△周工');
    expect(groundedActorSides(layout, planningSources(separate))).toHaveLength(1);
    expect(groundedActorSides({ ...layout, anchors: [{ ...layout.anchors[0], name: '长工作台' }] }, planningSources(source))).toEqual([]);
  });
  it('有此前移动证据的人不强制继承开场站位，未移动者仍检查', () => {
    const constraints = groundedActorSides(layout, planningSources(source));
    expect(() => assertGroundedActorSides(layout, route('site-70-60'), constraints, 'ep-scene-1', new Set(['林夏']))).not.toThrow();
    expect(() => assertGroundedActorSides(layout, route('site-70-60', 'site-40-30'), constraints, 'ep-scene-1', new Set(['林夏']))).toThrow('北侧');
  });
});
