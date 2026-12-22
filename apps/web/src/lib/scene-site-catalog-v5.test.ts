import { describe, expect, it } from 'vitest';
import { semanticSiteCatalog } from './scene-site-catalog';
import { resolveSpatialActors, spatialSiteOptions, spatialSites } from './scene-occupancy';
import { sceneSpatialSchema, type SceneSpatialLayout } from './scene-spatial';

const layout = (): SceneSpatialLayout => ({
  geometryVersion: 2, siteSelection: 'semantic-v5',
  spaces: [{ id: 'shop', name: '店内外', sceneIds: ['s1', 's2'] }],
  floorAreas: [
    { id: 'customer', spaceId: 'shop', x: 5, y: 10, width: 90, height: 45, note: '顾客区' },
    { id: 'staff', spaceId: 'shop', x: 5, y: 58, width: 65, height: 27, note: '柜台内侧' },
    { id: 'passage', spaceId: 'shop', x: 70, y: 30, width: 25, height: 55, note: '通道' },
    { id: 'street', spaceId: 'shop', x: 0, y: 87, width: 100, height: 13, note: '窄街面' },
  ],
  anchors: [
    { id: 'door', spaceId: 'shop', name: '门', kind: 'portal', x: 58, y: 85, width: 22, height: 2, blocksSight: false, provenance: 'design', sourceIds: [], note: '北墙门洞' },
    { id: 'west', spaceId: 'shop', name: '西墙段', kind: 'solid', x: 0, y: 85, width: 58, height: 2, blocksSight: true, provenance: 'design', sourceIds: [], note: '实墙' },
    { id: 'east', spaceId: 'shop', name: '东墙段', kind: 'solid', x: 80, y: 85, width: 20, height: 2, blocksSight: true, provenance: 'design', sourceIds: [], note: '实墙' },
    { id: 'counter', spaceId: 'shop', name: '柜台', kind: 'solid', x: 10, y: 55, width: 60, height: 3, blocksSight: false, provenance: 'design', sourceIds: [], note: '腰高' },
  ], assumptions: ['设计坐标，非实测或可拍证明'],
});
const menu = (l: SceneSpatialLayout) => semanticSiteCatalog(l, spatialSites(l));

describe('v5门洞前后层次候选', () => {
  it('窄街面同时提供近门及较远人物站位，保留原摄影目录', () => {
    const current = layout(), previous = { ...current, siteSelection: 'semantic-v4' as const };
    const actors = menu(current).filter(site => site.role === 'actor');
    expect(actors).toHaveLength(16);
    expect(actors).toEqual(expect.arrayContaining([
      expect.objectContaining({ x: 65, y: 90 }),
      expect.objectContaining({ x: 70, y: 95 }),
    ]));
    expect(menu(previous).filter(site => site.role === 'actor')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ x: 65, y: 90 })]));
    expect(menu(current).filter(site => site.role === 'camera'))
      .toEqual(menu(previous).filter(site => site.role === 'camera'));
    expect(sceneSpatialSchema.parse(current).siteSelection).toBe('semantic-v5');
  });

  it('只选安全点、用途隔离、顺序稳定，已编译占位可重读', () => {
    const l = layout(), safe = spatialSites(l), sites = menu(l);
    expect(semanticSiteCatalog(l, [...safe].reverse())).toEqual(sites);
    for (const site of sites) expect(safe.some(candidate => candidate.id === site.id)).toBe(true);
    const cameras = sites.filter(site => site.role === 'camera');
    const actors = sites.filter(site => site.role === 'actor');
    for (const actor of actors) for (const camera of cameras) {
      expect(Math.abs(camera.x - actor.x) > 4 || Math.abs(camera.y - actor.y) > 4).toBe(true);
    }
    const actor = actors.find(site => site.x === 65 && site.y === 90)!;
    const resolved = resolveSpatialActors(l, [{
      name: '甲', presence: 'onsite', openingSiteId: actor.selectionId,
      endingSiteId: actor.selectionId, sourceIds: ['f1'], note: '门外初态',
    }], ['甲'], ['f1'], ['s2']);
    expect(resolved[0].openingSiteId).toBe('site-65-90');
    expect(resolveSpatialActors(l, resolved, ['甲'], ['f1'], ['s2'])).toEqual(resolved);
    expect(spatialSiteOptions(l).some(site => site.id === actor.selectionId
      && site.x === 65 && site.y === 90)).toBe(true);
    expect(semanticSiteCatalog(l, [])).toEqual([]);
  });

  it('纵向通道也保留近侧和较远站位，不向布景外造点', () => {
    const l = layout();
    l.floorAreas = [{ id: 'floor', spaceId: 'shop', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }];
    l.anchors = [{ ...l.anchors[0], x: 50, y: 30, width: 2, height: 20 }];
    const actors = menu(l).filter(site => site.role === 'actor');
    expect(actors.some(site => site.x > 52 && site.x <= 57 && site.y >= 30 && site.y <= 50)).toBe(true);
    expect(actors.some(site => site.x >= 60 && site.y >= 30 && site.y <= 50)).toBe(true);
    l.floorAreas = [{ id: 'floor', spaceId: 'shop', x: 0, y: 0, width: 8, height: 100, note: '窄地面' }];
    l.anchors = [];
    expect(menu(l).filter(site => site.role === 'actor').every(site => site.x === 5)).toBe(true);
  });
});
