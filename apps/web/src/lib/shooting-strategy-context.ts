import { spatialSiteOptions } from './scene-occupancy';
import { describeFrameSites } from './frame-site-evidence';
import { planningJsonKey } from './planning-json-key';
import type { SceneSpatialLayout } from './scene-spatial';
import type { ShootingStrategy } from '@/types/shot-planning';

/** Strategy chooses world-space intent; only photography selects catalogue IDs.
 * The coordinates and edges are projections of the same authoritative menu. */
export function cameraIntentOptions(layout: SceneSpatialLayout) {
  const cameras = spatialSiteOptions(layout).filter(s => s.role === 'camera');
  const point = (s: { x: number; y: number }) => ({ x: s.x, y: s.y });
  return cameras.map(s => ({ position: point(s), label: s.label, spaceIds: s.spaceIds,
    nextPositions: (s.nextCameraIds ?? []).map(id => point(cameras.find(other => other.id === id)!)),
  }));
}

/** Read-only prompt projection, never a replacement for the archived model
 * result. Decode historical IDs using their own layout and selection policy. */
export function strategyRevisionContext(strategy: ShootingStrategy, boundLayout?: SceneSpatialLayout) {
  if (strategy.spatialLayout?.geometryVersion !== 2) return strategy;
  const sites = spatialSiteOptions(strategy.spatialLayout);
  const expand = (value: string) => value.replace(/\bC\d+\b/g, id => {
    const site = sites.find(s => s.id === id && s.role === 'camera');
    return site ? `历史机位坐标(${site.x},${site.y})` : `【无法解码的历史机位编号${id}，不得沿用】`;
  });
  const context = { ...strategy,
    scenes: strategy.scenes.map(s => ({ ...s, viewpoint: expand(s.viewpoint), informationOrder: expand(s.informationOrder),
      performanceRhythm: expand(s.performanceRhythm), coverage: expand(s.coverage), cutPolicy: expand(s.cutPolicy) })),
    coveragePlan: strategy.coveragePlan?.map(g => ({ ...g, cutInReason: expand(g.cutInReason), cameraStart: expand(g.cameraStart),
      cameraEnd: expand(g.cameraEnd), route: expand(g.route), occlusion: expand(g.occlusion) })),
  };
  if (boundLayout && planningJsonKey(boundLayout) === planningJsonKey(strategy.spatialLayout)) {
    const { spatialLayout: _layout, ...rest } = context;
    return { ...rest, layoutSource: '本轮只读共享布局（同一快照，不重复传输）' };
  }
  return context;
}

/** Lossless table projection of the actor-free strategy evidence. The shared
 * statement is an encoding template, not an inferred screen-space relation. */
export function strategyCameraEvidence(layout: SceneSpatialLayout, sceneIds: string[]) {
  const anchors: [string, string][] = [];
  const indexes = new Map<string, number>();
  const sites = describeFrameSites(layout, [], sceneIds).map(site => ({
    position: [site.x, site.y] as [number, number],
    relations: site.anchors.map(anchor => {
      let index = indexes.get(anchor.anchorId);
      if (index === undefined) {
        index = anchors.length;
        indexes.set(anchor.anchorId, index);
        anchors.push([anchor.anchorId, anchor.name]);
      }
      return [index, anchor.siteXRelativeToAnchor, anchor.siteYRelativeToAnchor] as [number, string, string];
    }),
  }));
  return { version: 'strategy-site-table-v1',
    columns: { anchors: ['anchorId', 'name'], position: ['x', 'y'], relations: ['anchorIndex（从0开始）', 'siteXRelativeToAnchor', 'siteYRelativeToAnchor'] },
    statementTemplate: '机位相对「anchors[anchorIndex].name」：siteXRelativeToAnchor、siteYRelativeToAnchor，不是设施相对机位的方向',
    anchors, sites,
  };
}
