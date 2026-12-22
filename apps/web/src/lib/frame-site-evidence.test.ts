import { describe, expect, it } from 'vitest';
import { describeFrameSites, frameSiteEvidence, siteAnchorRelations, actorAnchorRelations, actorRayOverlapEvidence, fixedCameraCrossingEvidence } from './frame-site-evidence';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

const layout: SceneSpatialLayout = { geometryVersion: 2, siteSelection: 'semantic-v2',
  spaces: [{ id: 'entrance', name: '门厅与雨棚', sceneIds: ['s1', 's2'] }],
  floorAreas: [{ id: 'floor', spaceId: 'entrance', x: 0, y: 0, width: 100, height: 100, note: '设计' }],
  anchors: [{ id: 'wall', name: '玻璃门西墙段', spaceId: 'entrance', kind: 'solid', x: 38, y: 49, width: 7, height: 6, blocksSight: true, provenance: 'design', sourceIds: [], note: '不透明墙' }], assumptions: [] };
const actors: ShotSpatialRoute['actors'] = [
  { name: '顾遥', presence: 'onsite', openingSiteId: 'site-50-65', endingSiteId: 'site-50-45', sourceIds: ['move'], movementSourceIds: ['move'], note: '推门至雨棚' },
  { name: '唐叔', presence: 'onsite', openingSiteId: 'site-50-75', endingSiteId: 'site-50-75', sourceIds: ['stay'], note: '留门厅' },
];
describe('候选机位的起止取景依据', () => {
  it('固定滴水线相对移动人物的南北随端点变化，范围边界不猜外侧', () => {
    const fixture = structuredClone(layout);
    fixture.anchors.push({ id: 'edge', name: '滴水线', spaceId: 'entrance', kind: 'marker', x: 35, y: 22, width: 30, height: 0, blocksSight: false, provenance: 'design', sourceIds: [], note: '标记' });
    const marks = [{ ...actors![0], openingSiteId: 'site-50-45', endingSiteId: 'site-50-15' }];
    const before = JSON.stringify({ fixture, marks });
    const evidence = actorAnchorRelations(fixture, marks, ['s2']);
    expect(evidence.map(e => e.endpoint)).toEqual(['opening', 'ending']);
    expect(evidence.map(e => e.anchors.find(a => a.anchorId === 'edge'))).toEqual([
      { anchorId: 'edge', name: '滴水线', anchorXRelativeToActor: 'X范围重叠', anchorYRelativeToActor: '南' },
      { anchorId: 'edge', name: '滴水线', anchorXRelativeToActor: 'X范围重叠', anchorYRelativeToActor: '北' },
    ]);
    marks[0].endingSiteId = 'site-65-22';
    expect(actorAnchorRelations(fixture, marks, ['s2'])[1].anchors.find(a => a.anchorId === 'edge')?.anchorYRelativeToActor).toBe('Y范围重叠');
    expect(JSON.stringify({ fixture, marks: [{ ...marks[0], endingSiteId: 'site-50-15' }] })).toBe(before);
    expect(actorAnchorRelations(fixture, marks, ['other']).every(e => e.anchors.length === 0)).toBe(true);
    expect(actorAnchorRelations(fixture, [{ ...marks[0], presence: 'enters' }], ['s2']).map(e => e.endpoint)).toEqual(['ending']);
    expect(actorAnchorRelations(fixture, [{ ...marks[0], presence: 'leaves' }], ['s2']).map(e => e.endpoint)).toEqual(['opening']);
    expect(actorAnchorRelations(fixture, [{ ...marks[0], presence: 'absent' }], ['s2'])).toEqual([]);
    expect(actorAnchorRelations(fixture, [{ ...marks[0], openingSiteId: 'C1', endingSiteId: undefined }], ['s2'])).toEqual([]);
  });
  it('真实S2人物跨过C9的起止连线风险不因光轴修改消失；侧机位不伪报', () => {
    const marks = [{ ...actors![0], openingSiteId: 'site-50-45', endingSiteId: 'site-50-15' }], before = JSON.stringify(marks);
    expect(fixedCameraCrossingEvidence({ cameraPath: [{ x: 50, y: 40 }], actors: marks })).toEqual([expect.objectContaining({ actor: '顾遥', chordFraction: 1 / 6 })]);
    for (const camera of [{ x: 45, y: 40 }, { x: 50, y: 45 }, { x: 50, y: 15 }, { x: 50, y: 10 }]) expect(fixedCameraCrossingEvidence({ cameraPath: [camera], actors: marks })).toEqual([]);
    expect(JSON.stringify(marks)).toBe(before);
    expect(describeFrameSites(layout, marks, ['s1']).every(c => Array.isArray(c.actorCameraCrossings))).toBe(true);
  });
  it('静止、无双端点、仅入离场与移动相机不伪造中途碰撞证明', () => {
    const marks = structuredClone(actors!); marks[0].openingSiteId = 'site-50-45'; marks[0].endingSiteId = 'site-50-15';
    expect(fixedCameraCrossingEvidence({ cameraPath: [{ x: 50, y: 40 }, { x: 60, y: 40 }], actors: marks })).toEqual([]);
    expect(fixedCameraCrossingEvidence({ cameraPath: [], actors: marks })).toEqual([]);
    marks[0].endingSiteId = marks[0].openingSiteId;
    expect(fixedCameraCrossingEvidence({ cameraPath: [{ x: 50, y: 40 }], actors: marks })).toEqual([]);
    marks[0].presence = 'enters'; marks[0].endingSiteId = 'site-50-15';
    expect(fixedCameraCrossingEvidence({ cameraPath: [{ x: 50, y: 40 }], actors: marks })).toEqual([]);
  });
  it('真实C11开拍东北/收尾东南分别可在前半平面；不能用共同固定轴否定连续摇转', () => {
    const evidence = frameSiteEvidence(layout, actors, { x: 40, y: 60 }, ['s1', 's2']);
    expect(evidence[0].openingFrontAxes).toContain('东北');
    expect(evidence[0].endingFrontAxes).toContain('东南');
    expect(evidence[0].fixedFrontAxes).not.toContain('东北');
    expect(evidence[1].openingFrontAxes).toContain('东北');
    const candidate = describeFrameSites(layout, actors, ['s1'])[0];
    expect(candidate.actors[0]).not.toHaveProperty('fixedFrontAxes');
    expect(candidate.actors[0]).toHaveProperty('openingFrontAxes');
    const enters = [{ ...actors![0], presence: 'enters' as const, openingSiteId: undefined }];
    expect(frameSiteEvidence(layout, enters, { x: 40, y: 60 }, ['s1'])[0].openingFrontAxes).toEqual([]);
  });
  it('真实C4北侧机位：唐叔在相机与顾遥之间；反向机位顺序反转，侧机位不伪报同射线', () => {
    const before = JSON.stringify(actors);
    expect(actorRayOverlapEvidence(actors, { x: 50, y: 90 }, 'opening')).toEqual([expect.objectContaining({ nearerActor: '唐叔', fartherActor: '顾遥', rayFraction: 0.6, endpoint: 'opening' })]);
    expect(actorRayOverlapEvidence(actors, { x: 50, y: 60 }, 'opening')).toEqual([expect.objectContaining({ nearerActor: '顾遥', fartherActor: '唐叔', rayFraction: 1 / 3 })]);
    expect(actorRayOverlapEvidence(actors, { x: 45, y: 90 }, 'opening')).toEqual([]);
    expect(actorRayOverlapEvidence(actors, { x: 50, y: 70 }, 'opening')).toEqual([]);
    expect(actorRayOverlapEvidence(actors, { x: 50, y: 65 }, 'opening')).toEqual([]);
    expect(JSON.stringify(actors)).toBe(before);
    expect(describeFrameSites(layout, actors, ['s1']).every(s => Array.isArray(s.actorRayOverlaps))).toBe(true);
  });
  it('只比较同一端点物理在场者，不混用起止；画外者仍保留、入离场按时点', () => {
    const marks = structuredClone(actors);
    marks[1].presence = 'leaves'; delete marks[1].endingSiteId;
    expect(actorRayOverlapEvidence(marks, { x: 50, y: 90 }, 'opening')).toHaveLength(1);
    expect(actorRayOverlapEvidence(marks, { x: 50, y: 90 }, 'ending')).toEqual([]);
    marks[1].presence = 'enters'; marks[1].endingSiteId = 'site-50-75'; delete marks[1].openingSiteId;
    expect(actorRayOverlapEvidence(marks, { x: 50, y: 90 }, 'opening')).toEqual([]);
    expect(actorRayOverlapEvidence(marks, { x: 50, y: 90 }, 'ending')).toEqual([expect.objectContaining({ fartherPoint: { x: 50, y: 45 } })]);
    marks[1].presence = 'absent';
    expect(actorRayOverlapEvidence(marks, { x: 50, y: 90 }, 'ending')).toEqual([]);
    expect(actorRayOverlapEvidence(undefined, { x: 50, y: 90 }, 'ending')).toEqual([]);
  });
  it('包含不挡路marker的矩形方位，南北不按文字猜；边界/重叠与其他布景分开', () => {
    const fixture = structuredClone(layout);
    fixture.anchors.push({ id: 'edge', name: '雨棚边缘', spaceId: 'entrance', kind: 'marker', x: 35, y: 43, width: 30, height: 2, blocksSight: false, provenance: 'script', sourceIds: ['rain'], note: '不挡路' });
    const before = JSON.stringify(fixture);
    expect(siteAnchorRelations(fixture, { x: 40, y: 40 }, ['s2']).find(a => a.anchorId === 'edge')).toMatchObject({ anchorId: 'edge', name: '雨棚边缘', siteXRelativeToAnchor: 'X范围内', siteYRelativeToAnchor: '南', statement: expect.stringContaining('机位相对「雨棚边缘」') });
    expect(siteAnchorRelations(fixture, { x: 65, y: 45 }, ['s1']).find(a => a.anchorId === 'edge')?.siteYRelativeToAnchor).toBe('Y范围内');
    expect(siteAnchorRelations(fixture, { x: 66, y: 46 }, ['s1']).find(a => a.anchorId === 'edge')).toMatchObject({ siteXRelativeToAnchor: '东', siteYRelativeToAnchor: '北' });
    expect(siteAnchorRelations(fixture, { x: 40, y: 40 }, ['other'])).toEqual([]);
    expect(describeFrameSites(fixture, actors, ['s1']).every(s => s.anchors.some(a => a.anchorId === 'edge'))).toBe(true);
    expect(JSON.stringify(fixture)).toBe(before);
  });
  it('侧机位到移动人物起止点的射线分开计算，不把全部门内机位误称墙挡', () => {
    const before = JSON.stringify({ layout, actors });
    const side = frameSiteEvidence(layout, actors, { x: 40, y: 70 }, ['s1', 's2']);
    expect(side[0].opening).toEqual({ dx: 10, dy: -5, wallIds: [] });
    expect(side[0].ending).toEqual({ dx: 10, dy: -25, wallIds: [] });
    expect(side[0].fixedFrontAxes).toContain('东');
    expect(side[1].fixedFrontAxes).toContain('东');
    const nearWall = frameSiteEvidence(layout, actors, { x: 40, y: 60 }, ['s1', 's2']);
    expect(nearWall[0].opening?.wallIds).toEqual([]);
    expect(nearWall[0].ending?.wallIds).toEqual(['wall']);
    expect(JSON.stringify({ layout, actors })).toBe(before);
  });
  it('跨固定机位的起止没有共同前半平面轴，但不将它等同不可拍或自动改点', () => {
    const result = frameSiteEvidence(layout, actors, { x: 50, y: 60 }, ['s1']);
    expect(result[0].fixedFrontAxes).toEqual([]);
    expect(result[0].opening?.dy).toBe(5);
    expect(result[0].ending?.dy).toBe(-15);
    expect(result[1].fixedFrontAxes).toContain('北');
  });
  it('逐人列出墙挡及方向，不强制画外人物入画；只取当前布景真实C候选', () => {
    const outside = frameSiteEvidence(layout, actors, { x: 40, y: 40 }, ['s2']);
    expect(outside.find(a => a.name === '唐叔')?.opening?.wallIds).toEqual(['wall']);
    expect(outside.find(a => a.name === '顾遥')?.ending?.wallIds).toEqual([]);
    const candidates = describeFrameSites(layout, actors, ['s1']);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every(c => /^C\d+$/.test(c.id))).toBe(true);
    expect(describeFrameSites(layout, actors, ['elsewhere'])).toEqual([]);
    expect(frameSiteEvidence(layout, [{ name: '画外声音', presence: 'absent', sourceIds: ['voice'], note: '仅声音' }], { x: 40, y: 40 }, ['s1'])).toEqual([]);
  });
});
