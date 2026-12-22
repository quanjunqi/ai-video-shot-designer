import { describe, expect, it } from 'vitest';
import { describeActorMarks, describeSpatialSites, resolveSpatialOccupancy, spatialSites } from './scene-occupancy';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

const layout = (): SceneSpatialLayout => ({ geometryVersion: 2, spaces: [{ id: 'room', name: '店', sceneIds: ['s1'] }],
  floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }],
  anchors: [{ id: 'table', spaceId: 'room', name: '桌', kind: 'solid', x: 40, y: 40, width: 20, height: 20, blocksSight: false, provenance: 'design', sourceIds: [], note: '桌' }], assumptions: ['设计单位占位，非实测'] });
const actor = (name = '甲', site = 'site-30-30') => ({ name, presence: 'onsite' as const, openingSiteId: site, endingSiteId: site, sourceIds: ['f1'], note: '站在桌南侧' });
const route = (): ShotSpatialRoute => ({ cameraPath: [], cameraSiteIds: ['site-10-10'], actors: [actor()], lookAtAnchorIds: ['table'], note: '固定观察' });

describe('程序机位候选与逐镜人物占位', () => {
  it('重叠地面连续覆盖无需强造中间网格点；正反方向与多块交接都保留原点', () => {
    const l = layout(); l.anchors = []; l.floorAreas = [
      { id: 'lobby', spaceId: 'room', x: 18, y: 20, width: 48, height: 46, note: '门厅' },
      { id: 'awning', spaceId: 'room', x: 28, y: 12, width: 50, height: 12, note: '雨棚' },
    ];
    for (const cameraSiteIds of [['site-30-20', 'site-35-25'], ['site-35-25', 'site-30-20']]) {
      const r = resolveSpatialOccupancy(l, { ...route(), actors: [], lookAtAnchorIds: [], cameraSiteIds });
      expect(r.cameraSiteIds).toEqual(cameraSiteIds);
      expect(r.cameraPath).toHaveLength(2);
    }
    l.floorAreas = [0, 30, 60].map((x, i) => ({ id: `f${i}`, spaceId: 'room', x, y: 0, width: 40, height: 30, note: '连续地面' }));
    expect(() => resolveSpatialOccupancy(l, { ...route(), actors: [], lookAtAnchorIds: [], cameraSiteIds: ['site-5-10', 'site-95-10'] })).not.toThrow();
  });
  it('连续地面仍须满足占位余量，真实细缝、斜穿L形缺口和跨布景拼接拒绝', () => {
    const l = layout(); l.anchors = [];
    l.floorAreas = [{ id: 'a', spaceId: 'room', x: 0, y: 0, width: 52, height: 100, note: '左' }, { id: 'b', spaceId: 'room', x: 48.001, y: 0, width: 51.999, height: 100, note: '右' }];
    const r = { ...route(), actors: [], lookAtAnchorIds: [], cameraSiteIds: ['site-10-10', 'site-90-10'] };
    expect(() => resolveSpatialOccupancy(l, r)).toThrow('跨出');
    l.floorAreas = [{ id: 'a', spaceId: 'room', x: 0, y: 0, width: 100, height: 30, note: '横' }, { id: 'b', spaceId: 'room', x: 70, y: 0, width: 30, height: 100, note: '竖' }];
    expect(() => resolveSpatialOccupancy(l, { ...r, cameraSiteIds: ['site-10-10', 'site-90-90'] })).toThrow('跨出');
    l.spaces.push({ id: 'other', name: '另一布景', sceneIds: ['s2'] });
    l.floorAreas = [{ id: 'a', spaceId: 'room', x: 0, y: 0, width: 60, height: 100, note: '本布景' }, { id: 'b', spaceId: 'other', x: 40, y: 0, width: 60, height: 100, note: '另一布景' }];
    expect(() => resolveSpatialOccupancy(l, r)).toThrow('跨出');
  });
  it('候选连接与静态路线校验一致，不承诺动态人物避让', () => {
    const l = layout(); l.siteSelection = 'semantic-v2';
    const entries: { id: string; role: string; nextCameraIds?: string[] }[] = JSON.parse(describeSpatialSites(l));
    for (const entry of entries.filter(e => e.role === 'camera')) for (const next of entry.nextCameraIds ?? []) {
      expect(() => resolveSpatialOccupancy(l, { ...route(), actors: [], lookAtAnchorIds: [], cameraSiteIds: [entry.id, next] })).not.toThrow();
    }
    expect(entries.some(e => (e.nextCameraIds?.length ?? 0) > 0)).toBe(true);
  });
  it('走到联合布景另一端用onsite保留两端，矛盾须反馈原字段而非删点', () => {
    const r = { ...route(), actors: [{ ...actor(), endingSiteId: 'site-70-30', movementSourceIds: ['f1'] }] };
    expect(resolveSpatialOccupancy(layout(), r).actors?.[0].endingSiteId).toBe('site-70-30');
    expect(() => resolveSpatialOccupancy(layout(), { ...r, actors: [{ ...r.actors[0], presence: 'leaves' }] })).toThrow(/presence=leaves.*openingSiteId=site-30-30.*endingSiteId=site-70-30/);
    expect(r.actors[0].endingSiteId).toBe('site-70-30');
  });
  it('候选点确定且地面/设施余量生效，不移动模型选择', () => {
    const sites = spatialSites(layout());
    expect(sites).toEqual(spatialSites(layout()));
    expect(sites.some(s => s.id === 'site-50-50')).toBe(false);
    expect(sites.some(s => s.id === 'site-40-35')).toBe(true);
    const r = resolveSpatialOccupancy(layout(), route(), ['甲'], ['f1'], ['s1']);
    expect(r.cameraPath).toEqual([{ x: 10, y: 10 }]);
    expect(route().cameraPath).toEqual([]);
  });
  it('自由坐标、伪造ID、旧ID和矛盾坐标不能通过', () => {
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), cameraSiteIds: undefined, cameraPath: [{ x: 10, y: 10 }] })).toThrow('必须选择');
    for (const id of ['site-50-50', 'site-11-11', 'unknown']) expect(() => resolveSpatialOccupancy(layout(), { ...route(), cameraSiteIds: [id] })).toThrow('候选');
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), cameraPath: [{ x: 15, y: 10 }] })).toThrow('坐标不一致');
    const l = layout(); l.floorAreas![0].width = 8;
    expect(() => resolveSpatialOccupancy(l, route())).toThrow('候选');
    expect(() => resolveSpatialOccupancy(layout(), route(), ['甲'], ['f1'], ['other'])).toThrow('本镜空间');
  });
  it('安全端点不保证路线安全，绕行合法且保留全部点', () => {
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), cameraSiteIds: ['site-10-50', 'site-90-50'] })).toThrow('路径穿过');
    const r = resolveSpatialOccupancy(layout(), { ...route(), cameraSiteIds: ['site-10-50', 'site-10-10', 'site-90-10', 'site-90-50'] });
    expect(r.cameraPath).toHaveLength(4);
  });
  it('不准从两个安全地面端点直穿未声明地面', () => {
    const l = layout(); l.anchors = []; l.floorAreas = [{ id: 'a', spaceId: 'room', x: 0, y: 0, width: 30, height: 100, note: '左' }, { id: 'b', spaceId: 'room', x: 70, y: 0, width: 30, height: 100, note: '右' }];
    expect(() => resolveSpatialOccupancy(l, { ...route(), actors: [], cameraSiteIds: ['site-10-10', 'site-90-10'] })).toThrow('跨出');
  });
  it('人物不能进入桌墙、同时重叠或与摄影机挤占', () => {
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), actors: [actor('甲', 'site-50-50')] })).toThrow('候选');
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), actors: [actor(), actor('乙')] })).toThrow('人物乙与甲');
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), actors: [actor('甲', 'site-10-10')] })).toThrow('摄影机与人物');
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), cameraSiteIds: ['site-10-20', 'site-90-20'], actors: [actor('甲', 'site-50-20')] })).toThrow('静止人物');
  });
  it('完整人物身份与在场时点独立核对，不用absent逃避矛盾坐标', () => {
    expect(() => resolveSpatialOccupancy(layout(), route(), ['甲', '乙'])).toThrow('名单');
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), actors: [actor(), actor()] })).toThrow('名单');
    expect(() => resolveSpatialOccupancy(layout(), route(), ['甲'], ['other'])).toThrow('引用无效');
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), actors: [{ ...actor(), presence: 'absent' }] })).toThrow('时点');
    expect(() => resolveSpatialOccupancy(layout(), { ...route(), actors: [{ name: '甲', presence: 'enters', endingSiteId: 'site-30-30', sourceIds: ['f1'], note: '原文入场' }] })).not.toThrow();
  });
  it('旧座位侵入桌面与北墙的反例不再有合法人物候选', () => {
    const l = layout(); l.anchors[0] = { ...l.anchors[0], x: 10, y: 85, width: 80, height: 8 };
    l.anchors.push({ ...l.anchors[0], id: 'wall', name: '北墙', x: 0, y: 95, width: 100, height: 5 });
    const sites = spatialSites(l);
    expect(sites.some(s => s.x >= 55 && s.x <= 63 && s.y >= 90 && s.y <= 96)).toBe(false);
  });
  it('静帧开拍只带开拍占位，结束只带结束，不泄漏后续移动', () => {
    const r = { ...route(), actors: [{ ...actor(), endingSiteId: 'site-70-30' }] };
    expect(describeActorMarks(r, 'opening')).toContain('site-30-30');
    expect(describeActorMarks(r, 'opening')).not.toContain('site-70-30');
    expect(describeActorMarks(r, 'ending')).not.toContain('site-30-30');
    expect(describeActorMarks(r)).toContain('site-70-30');
  });
});
