import { describe, expect, it } from 'vitest';
import { semanticSiteCatalog } from './scene-site-catalog';
import { describeSpatialSites, resolveSpatialOccupancy, spatialSites } from './scene-occupancy';
import { sceneSpatialSchema, type SceneSpatialLayout } from './scene-spatial';
import rainFixture from './rain-site-layout.fixture.json';

const rain = (version: 'semantic-v2' | 'semantic-v3') => sceneSpatialSchema.parse({ ...rainFixture, siteSelection: version });
const cameras = (layout: SceneSpatialLayout) => semanticSiteCatalog(layout, spatialSites(layout)).filter(s => s.role === 'camera');

describe('新版机位目录的方位覆盖与旧版兼容', () => {
  it('雨剧真实多地面布局补齐东侧，保留实际四向边界且点位全部来自安全网格', () => {
    const layout = rain('semantic-v3'), safe = spatialSites(layout).filter(s => (s.x / 5 + s.y / 5) % 2 === 0), selected = cameras(layout);
    expect(selected).toHaveLength(16);
    expect(selected.some(s => s.x > 55 && s.y > 55)).toBe(true);
    for (const axis of ['x', 'y'] as const) {
      expect(Math.min(...selected.map(s => s[axis]))).toBe(Math.min(...safe.map(s => s[axis])));
      expect(Math.max(...selected.map(s => s[axis]))).toBe(Math.max(...safe.map(s => s[axis])));
    }
    for (const s of selected) expect(safe.some(p => p.id === s.id && p.x === s.x && p.y === s.y)).toBe(true);
    expect(semanticSiteCatalog(layout, [...spatialSites(layout)].reverse())).toEqual(semanticSiteCatalog(layout, spatialSites(layout)));
  });
  it('旧v2的16个C编号精确不变，新版A目录逐项保持旧编号和坐标', () => {
    const old = rain('semantic-v2'), next = rain('semantic-v3');
    expect(cameras(old).map(s => [s.x, s.y])).toEqual([[50, 70], [50, 60], [50, 90], [45, 45], [50, 40], [50, 30], [50, 10], [45, 5], [50, 20], [40, 70], [35, 65], [35, 85], [40, 60], [40, 40], [40, 30], [30, 10]]);
    expect(semanticSiteCatalog(next, spatialSites(next)).filter(s => s.role === 'actor')).toEqual(semanticSiteCatalog(old, spatialSites(old)).filter(s => s.role === 'actor'));
    expect(resolveSpatialOccupancy(old, { cameraPath: [], cameraSiteIds: ['C10'], actors: [], lookAtAnchorIds: [], note: '旧版固定' }).cameraPath).toEqual([{ x: 40, y: 70 }]);
  });
  it('新目录编译后重解析相同，角色分隔和非法点拦截仍有效', () => {
    const layout = rain('semantic-v3'), sites = semanticSiteCatalog(layout, spatialSites(layout));
    const camera = sites.find(s => s.role === 'camera' && s.x > 55 && s.y > 55)!;
    const actor = sites.find(s => s.role === 'actor')!;
    const route = { cameraPath: [], cameraSiteIds: [camera.selectionId], actors: [{ name: '唐叔', presence: 'onsite' as const, openingSiteId: actor.selectionId, endingSiteId: actor.selectionId, sourceIds: ['f1'], note: '原点' }], lookAtAnchorIds: [], note: '固定' };
    const compiled = resolveSpatialOccupancy(layout, route);
    expect(resolveSpatialOccupancy(layout, compiled)).toEqual(compiled);
    for (const id of [actor.selectionId, actor.id, 'C999', 'site-11-11']) expect(() => resolveSpatialOccupancy(layout, { ...route, cameraSiteIds: [id] })).toThrow();
    for (const c of sites.filter(s => s.role === 'camera')) for (const a of sites.filter(s => s.role === 'actor')) expect(Math.abs(c.x - a.x) > 4 || Math.abs(c.y - a.y) > 4).toBe(true);
  });
  it('点位分散不伪造跨地面缝隙的连接，不自动补通路', () => {
    const layout = rain('semantic-v3');
    const table = JSON.parse(describeSpatialSites(layout)) as { id: string; x: number; y: number; role: string; nextCameraIds?: string[] }[];
    const north = table.find(s => s.role === 'camera' && s.x === 50 && s.y === 60)!;
    const south = table.find(s => s.role === 'camera' && s.x === 50 && s.y === 40)!;
    expect(north.nextCameraIds).not.toContain(south.id);
    expect(() => resolveSpatialOccupancy(layout, { cameraPath: [], cameraSiteIds: [north.id, south.id], actors: [], lookAtAnchorIds: [], note: '非法跨缝' })).toThrow('可拍地面');
  });
  it('空网格和窄地面不造点，多空间各自保持上限并覆盖两侧', () => {
    const layout = rain('semantic-v3');
    expect(semanticSiteCatalog(layout, [])).toEqual([]);
    const narrow: SceneSpatialLayout = { geometryVersion: 2, siteSelection: 'semantic-v3', spaces: [{ id: 'a', name: '窄道', sceneIds: ['s1'] }], anchors: [], floorAreas: [{ id: 'f', spaceId: 'a', x: 0, y: 0, width: 8, height: 50, note: '窄道' }], assumptions: ['设计'] };
    expect(cameras(narrow).length).toBeGreaterThan(0);
    expect(cameras(narrow).every(s => s.x === 5)).toBe(true);
    const multi: SceneSpatialLayout = { ...narrow, spaces: [{ id: 'a', name: '西房', sceneIds: ['s1'] }, { id: 'b', name: '东房', sceneIds: ['s2'] }], floorAreas: [{ id: 'fa', spaceId: 'a', x: 0, y: 0, width: 40, height: 100, note: '西房' }, { id: 'fb', spaceId: 'b', x: 60, y: 0, width: 40, height: 100, note: '东房' }] };
    for (const id of ['a', 'b']) {
      const menu = cameras(multi).filter(s => s.spaceIds.includes(id));
      expect(menu).toHaveLength(16);
      const available = spatialSites(multi).filter(s => s.spaceIds.includes(id) && (s.x / 5 + s.y / 5) % 2 === 0);
      expect(Math.min(...menu.map(s => s.x))).toBe(Math.min(...available.map(s => s.x)));
      expect(Math.max(...menu.map(s => s.x))).toBe(Math.max(...available.map(s => s.x)));
    }
  });
});
