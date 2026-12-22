import { describe, expect, it } from 'vitest';
import { semanticSiteCatalog } from './scene-site-catalog';
import { resolveSpatialActors, spatialSites } from './scene-occupancy';
import { spatialSegmentIntersects, type SceneSpatialLayout } from './scene-spatial';

const layout = (): SceneSpatialLayout => ({
  geometryVersion: 2, siteSelection: 'semantic-v4',
  spaces: [{ id: 'shop', name: '门内外共享布景', sceneIds: ['s1', 's2'] }],
  floorAreas: [
    { id: 'inside', spaceId: 'shop', x: 2, y: 2, width: 96, height: 46, note: '室内' },
    { id: 'street', spaceId: 'shop', x: 0, y: 52, width: 100, height: 34, note: '门外街面' },
  ],
  anchors: [
    { id: 'west', spaceId: 'shop', name: '北墙西段', kind: 'solid', x: 0, y: 50, width: 55, height: 2, blocksSight: true, provenance: 'design', sourceIds: [], note: '不透明墙体' },
    { id: 'east', spaceId: 'shop', name: '北墙东段', kind: 'solid', x: 75, y: 50, width: 25, height: 2, blocksSight: true, provenance: 'design', sourceIds: [], note: '不透明墙体' },
    { id: 'door', spaceId: 'shop', name: '玻璃门洞', kind: 'portal', x: 55, y: 50, width: 20, height: 2, blocksSight: false, provenance: 'design', sourceIds: [], note: '门洞' },
    { id: 'counter', spaceId: 'shop', name: '柜台', kind: 'solid', x: 18, y: 30, width: 42, height: 6, blocksSight: false, provenance: 'design', sourceIds: [], note: '腰高柜台' },
  ], assumptions: ['设计尺寸'],
});
const menu = (l: SceneSpatialLayout) => semanticSiteCatalog(l, spatialSites(l));

describe('v4人物交互候选', () => {
  it('门洞正对两侧先于地面分散点，实际射线不穿固定墙体', () => {
    const l = layout(), actors = menu(l).filter(s => s.role === 'actor');
    expect(actors).toHaveLength(16);
    const south = actors[0], north = actors[1];
    expect(south.x).toBeGreaterThanOrEqual(55); expect(south.x).toBeLessThanOrEqual(75);
    expect(north.x).toBeGreaterThanOrEqual(55); expect(north.x).toBeLessThanOrEqual(75);
    expect(south.y).toBeLessThan(50); expect(north.y).toBeGreaterThan(52);
    expect(l.anchors.filter(a => a.blocksSight).some(a => spatialSegmentIntersects(south, north, a))).toBe(false);
    for (const s of actors) expect(spatialSites(l).some(p => p.id === s.id)).toBe(true);
    expect(actors.some(s => s.y < 30 && s.x >= 18 && s.x <= 60)).toBe(true);
    expect(actors.some(s => s.y > 36 && s.y < 50 && s.x >= 18 && s.x <= 60)).toBe(true);
  });
  it('保留v3摄影目录及旧人物编号，新增版本不重编号旧数据', () => {
    const l = layout(), old = { ...l, siteSelection: 'semantic-v3' as const };
    const legacy = { ...l, siteSelection: 'semantic-v2' as const };
    expect(menu(l).filter(s => s.role === 'camera')).toEqual(menu(old).filter(s => s.role === 'camera'));
    expect(menu(old).filter(s => s.role === 'actor')).toEqual(menu(legacy).filter(s => s.role === 'actor'));
    expect(menu(old).filter(s => s.role === 'actor')[0]).toMatchObject({ selectionId: 'A1', x: 50, y: 25 });
    expect(menu(l).filter(s => s.role === 'actor')[0].id).not.toBe('site-50-25');
  });
  it('候选顺序稳定、用途隔离，编译后仍可按原版精确重读', () => {
    const l = layout(), sites = menu(l);
    expect(semanticSiteCatalog(l, [...spatialSites(l)].reverse())).toEqual(sites);
    const actors = sites.filter(s => s.role === 'actor');
    for (const c of sites.filter(s => s.role === 'camera')) for (const a of actors) {
      expect(Math.abs(c.x - a.x) > 4 || Math.abs(c.y - a.y) > 4).toBe(true);
    }
    const resolved = resolveSpatialActors(l, [{ name: '甲', presence: 'onsite', openingSiteId: actors[0].selectionId, endingSiteId: actors[0].selectionId, sourceIds: ['f1'], note: '初态' }], ['甲'], ['f1'], ['s2']);
    expect(resolveSpatialActors(l, resolved, ['甲'], ['f1'], ['s2'])).toEqual(resolved);
    expect(semanticSiteCatalog(l, [])).toEqual([]);
  });
  it('纵向门洞保留东西两侧，狭窄或无门布局仍只选实际安全点', () => {
    const l = layout(); l.floorAreas = [{ id: 'f', spaceId: 'shop', x: 0, y: 0, width: 100, height: 100, note: '设计' }];
    l.anchors = [{ ...l.anchors[2], x: 50, y: 30, width: 2, height: 20 }];
    const actors = menu(l).filter(s => s.role === 'actor');
    expect(actors[0].x).toBeLessThan(50); expect(actors[1].x).toBeGreaterThan(52);
    expect(actors.slice(0, 2).every(s => s.y >= 30 && s.y <= 50)).toBe(true);
    l.anchors = []; l.floorAreas[0].width = 8;
    expect(menu(l).filter(s => s.role === 'actor').every(s => s.x === 5)).toBe(true);
    expect(menu(l).filter(s => s.role === 'actor').length).toBeGreaterThan(0);
  });
});
