import { describe, expect, it } from 'vitest';
import { semanticSiteCatalog } from './scene-site-catalog';
import { describeSpatialSites, resolveSpatialOccupancy, spatialSites } from './scene-occupancy';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';
import { buildShotPlanningPrompt } from './shot-planning';

const layout = (): SceneSpatialLayout => ({ geometryVersion: 2, siteSelection: 'semantic-v1', spaces: [{ id: 'lab', name: '实验室', sceneIds: ['ep-scene-1'] }], floorAreas: [{ id: 'floor', spaceId: 'lab', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], anchors: [{ id: 'desk', spaceId: 'lab', name: '工作台', kind: 'solid', x: 40, y: 40, width: 20, height: 20, blocksSight: false, provenance: 'design', sourceIds: [], note: '设计' }], assumptions: ['尺寸待核对'] });
const catalog = (l = layout()) => semanticSiteCatalog(l, spatialSites(l));
const route = (): ShotSpatialRoute => ({ cameraPath: [], cameraSiteIds: ['P1'], actors: [], lookAtAnchorIds: [], note: '固定' });

describe('少量语义机位候选', () => {
  it('门的候选方位标签来自实际坐标，不仅标记实体设施', () => {
    const l = layout(); l.anchors = [{ ...l.anchors[0], kind: 'portal', name: '玻璃门' }];
    for (const side of ['南', '北', '西', '东']) expect(catalog(l).some(s => s.label.includes(`玻璃门${side}侧`))).toBe(true);
    for (const s of catalog(l)) {
      if (s.label.includes('玻璃门南')) expect(s.y).toBeLessThan(40);
      if (s.label.includes('玻璃门北')) expect(s.y).toBeGreaterThan(60);
    }
    l.anchors.push(...[10, 20, 30].map((y, i) => ({ ...l.anchors[0], id: `wall${i}`, kind: 'solid' as const, name: `墙${i}`, x: 5, y, width: 3, height: 3 })));
    expect(catalog(l).every(s => s.label.includes('玻璃门'))).toBe(true);
  });
  it('新生成按用途分离且保留间隔，不能用人物编号或其坐标绕过机位用途', () => {
    const l = layout(); l.siteSelection = 'semantic-v2';
    const sites = catalog(l), cameras = sites.filter(s => s.role === 'camera'), actors = sites.filter(s => s.role === 'actor');
    expect(sites.length).toBeLessThanOrEqual(32);
    expect(cameras.length).toBeGreaterThan(0); expect(actors.length).toBeGreaterThan(0);
    for (const c of cameras) for (const a of actors) expect(Math.abs(c.x - a.x) > 4 || Math.abs(c.y - a.y) > 4).toBe(true);
    for (const id of [actors[0].selectionId, actors[0].id]) expect(() => resolveSpatialOccupancy(l, { ...route(), cameraSiteIds: [id] })).toThrow();
    const compiled = resolveSpatialOccupancy(l, { ...route(), cameraSiteIds: [cameras[0].selectionId], actors: [{ name: '甲', presence: 'onsite', openingSiteId: actors[0].selectionId, endingSiteId: actors[0].selectionId, sourceIds: ['f1'], note: '固定站位' }] });
    expect(resolveSpatialOccupancy(l, compiled)).toEqual(compiled);
    expect(() => resolveSpatialOccupancy(l, { ...route(), cameraSiteIds: [cameras[0].selectionId], actors: [{ name: '甲', presence: 'onsite', openingSiteId: cameras[0].selectionId, endingSiteId: cameras[0].selectionId, sourceIds: ['f1'], note: '错误用途' }] })).toThrow();
  });
  it('名单确定且显著缩小，四侧和相邻人物槽位保留，标签服从真实方位', () => {
    const l = layout(), sites = catalog(l);
    expect(sites).toEqual(catalog(l));
    expect(sites.length).toBeLessThanOrEqual(32);
    expect(sites.length).toBeLessThan(spatialSites(l).length / 4);
    for (const side of ['南', '北', '西', '东']) expect(sites.filter(s => s.label.includes(`工作台${side}侧`)).length).toBeGreaterThanOrEqual(2);
    for (const s of sites) {
      expect(spatialSites(l).some(p => p.id === s.id)).toBe(true);
      if (s.label.includes('工作台南')) expect(s.y).toBeLessThan(40);
      if (s.label.includes('工作台北')) expect(s.y).toBeGreaterThan(60);
    }
  });
  it('设施多仍受上限约束，窄地面仍返回真实可用候选', () => {
    const l = layout();
    l.anchors = Array.from({ length: 12 }, (_, i) => ({ ...l.anchors[0], id: `a${i}`, name: `柱${i}`, x: 10 + i % 4 * 20, y: 10 + Math.floor(i / 4) * 25, width: 3, height: 3 }));
    expect(catalog(l).length).toBeLessThanOrEqual(32);
    l.anchors = []; l.floorAreas![0].width = 8;
    expect(catalog(l).length).toBeGreaterThan(0);
    expect(catalog(l).every(s => s.x === 5)).toBe(true);
  });
  it('编号精确编译且重复解析不变；未提供点、旧编号改版和混用同点均不能蒙混通过', () => {
    const l = layout(), sites = catalog(l);
    const compiled = resolveSpatialOccupancy(l, route());
    expect(compiled.cameraPath).toEqual([{ x: sites[0].x, y: sites[0].y }]);
    expect(resolveSpatialOccupancy(l, compiled)).toEqual(compiled);
    for (const id of ['P999', 'site-11-11', 'site-10-10']) expect(() => resolveSpatialOccupancy(l, { ...route(), cameraSiteIds: [id] })).toThrow('候选');
    expect(() => resolveSpatialOccupancy(l, { ...route(), cameraPath: [{ x: 1, y: 1 }] })).toThrow('坐标不一致');
    const actor = { name: '甲', presence: 'onsite' as const, openingSiteId: sites[0].selectionId, endingSiteId: sites[0].id, sourceIds: ['f1'], note: '同点' };
    expect(() => resolveSpatialOccupancy(l, { ...route(), actors: [actor] })).toThrow('摄影机与人物');
    try { resolveSpatialOccupancy(l, { ...route(), actors: [actor] }); }
    catch (cause) {
      expect(cause).toBeInstanceOf(Error);
      const message = cause instanceof Error ? cause.message : '';
      expect(message).toContain(`甲=${sites[0].selectionId}`);
      const choices = JSON.parse(message.match(/邻近未占用候选(\[.*\])；/)![1]) as { id: string; label: string }[];
      expect(choices.length).toBeGreaterThan(0);
      for (const choice of choices) {
        const s = sites.find(p => p.selectionId === choice.id)!;
        expect(Math.abs(s.x - sites[0].x) > 4 || Math.abs(s.y - sites[0].y) > 4).toBe(true);
      }
    }
    l.floorAreas![0].width = 8;
    expect(() => resolveSpatialOccupancy(l, compiled)).toThrow('候选');
  });
  it('旧v2密集点兼容，新提示仅提供小表而无自由坐标示例', () => {
    const l = layout(); delete l.siteSelection;
    expect(resolveSpatialOccupancy(l, { ...route(), cameraSiteIds: ['site-10-10'] }).cameraPath).toEqual([{ x: 10, y: 10 }]);
    const prompt = buildShotPlanningPrompt('第一集\n1-1 实验室 日 内\n人物：甲\n△甲放下杯子。', { themeAndConflict: { theme: '交付', coreConflict: '等待' }, keySceneFocus: [{ scene: '1-1', directorIntent: '观察' }] }, '16:9', { spatialLayout: layout(), scenes: [] });
    expect(prompt).toContain('只从下方小表逐字选择P编号');
    expect(prompt).toContain(describeSpatialSites(layout()));
    expect(prompt).not.toContain('"cameraPath":[{"x":10,"y":20}]');
  });
});
