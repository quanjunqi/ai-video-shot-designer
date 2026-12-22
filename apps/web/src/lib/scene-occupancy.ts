import { spatialSegmentIntersects, spatialSegmentInterval, validateSpatialRoute, type SceneSpatialLayout, type ShotSpatialRoute } from './scene-spatial';
import { planningJsonKey } from './planning-json-key';
import { semanticSiteCatalog } from './scene-site-catalog';

// A design envelope in normalized coordinates, not a claim about human size.
const radius = 2;
type Point = { x: number; y: number };
export interface SpatialSite extends Point { id: string; spaceIds: string[] }
const envelope = (p: Point, padding = radius) => ({ x: p.x - padding, y: p.y - padding, width: padding * 2, height: padding * 2 });
const inFloor = (p: Point, f: { x: number; y: number; width: number; height: number }) => p.x - radius >= f.x && p.y - radius >= f.y && p.x + radius <= f.x + f.width && p.y + radius <= f.y + f.height;

/** Deterministic choices, recomputed from the exact layout. No model coordinate
 * is silently relocated. The coarse lattice is a design aid, not navigation. */
export function spatialSites(layout: SceneSpatialLayout): SpatialSite[] {
  if (layout.geometryVersion !== 2) return [];
  const sites: SpatialSite[] = [];
  for (let x = 5; x <= 95; x += 5) for (let y = 5; y <= 95; y += 5) {
    const spaceIds = [...new Set((layout.floorAreas ?? []).filter(f => inFloor({ x, y }, f)).map(f => f.spaceId))];
    if (!spaceIds.length || layout.anchors.some(a => a.kind === 'solid' && spatialSegmentIntersects({ x, y }, { x, y }, { x: a.x - radius, y: a.y - radius, width: a.width + radius * 2, height: a.height + radius * 2 }))) continue;
    sites.push({ id: `site-${x}-${y}`, x, y, spaceIds });
  }
  return sites;
}

/** Actor-only preflight, before a camera is selected. No provisional camera or
 * invented coordinates are needed to validate the blocking proposal. */
export function resolveSpatialActors(layout: SceneSpatialLayout, actors: ShotSpatialRoute['actors'], expectedNames: string[], validSourceIds: string[], sceneIds: string[]) {
  if (!actors) throw new Error('缺少人物起止占位actors');
  const names = actors.map(a => a.name);
  if (new Set(names).size !== names.length || planningJsonKey([...names].sort()) !== planningJsonKey([...expectedNames].sort())) throw new Error(`人物占位名单缺失、重复或不属于本镜候选身份：应有${JSON.stringify(expectedNames)}，实际${JSON.stringify(names)}；仅声音身份不创建absent占位，不能用note声称未列入来掩盖实际条目，程序不自动删人`);
  const sites = spatialSites(layout), catalog = layout.siteSelection ? semanticSiteCatalog(layout, sites) : undefined;
  const spaces = layout.spaces.filter(s => s.sceneIds.some(id => sceneIds.includes(id))).map(s => s.id);
  const lookup = (id: string) => {
    const site = (catalog ?? sites).find(s => (s.id === id || catalog?.some(c => c.id === s.id && c.selectionId === id)) && s.spaceIds.some(space => spaces.includes(space)));
    if (!site || catalog?.some(c => c.id === site.id && c.role && c.role !== 'actor')) throw new Error(`人物候选${id}未知、过期、空间或用途不符`);
    return site;
  };
  const resolved = actors.map(actor => {
    if (!actor.sourceIds.length || actor.sourceIds.some(id => !validSourceIds.includes(id))) throw new Error(`人物${actor.name}占位原文引用无效`);
    const opening = actor.presence === 'onsite' || actor.presence === 'leaves', ending = actor.presence === 'onsite' || actor.presence === 'enters';
    if (Boolean(actor.openingSiteId) !== opening || Boolean(actor.endingSiteId) !== ending) throw new Error(`人物${actor.name}在场时点与起止占位矛盾：presence=${actor.presence}，openingSiteId=${actor.openingSiteId ?? '未填'}，endingSiteId=${actor.endingSiteId ?? '未填'}。onsite须有起止点（可以移动）；enters仅结束点；leaves仅开拍点；absent均不填。走出画面、离开场次标题地点不等于离开共享布景；不得直接删终点来凑字段`);
    return { ...actor, openingSiteId: actor.openingSiteId ? lookup(actor.openingSiteId).id : undefined, endingSiteId: actor.endingSiteId ? lookup(actor.endingSiteId).id : undefined };
  });
  for (const field of ['openingSiteId', 'endingSiteId'] as const) {
    const occupied: { name: string; point: SpatialSite }[] = [];
    for (const actor of resolved) {
      if (!actor[field]) continue;
      const p = lookup(actor[field]);
      const collision = occupied.find(o => Math.abs(o.point.x - p.x) <= radius * 2 && Math.abs(o.point.y - p.y) <= radius * 2);
      if (collision) throw new Error(`${field}人物${actor.name}与${collision.name}占位重叠`);
      occupied.push({ name: actor.name, point: p });
    }
  }
  return resolved;
}

export function describeSpatialSites(layout: SceneSpatialLayout): string {
  if (layout.siteSelection) {
    return JSON.stringify(spatialSiteOptions(layout));
  }
  const sites = spatialSites(layout);
  return JSON.stringify(Object.fromEntries(layout.spaces.map(space => [space.id, sites.filter(s => s.spaceIds.includes(space.id)).map(s => s.id)])));
}

/** Shared typed catalogue; strategy and photography present the same geometry
 * without independently rebuilding or guessing its connections. */
export function spatialSiteOptions(layout: SceneSpatialLayout) {
  const catalog = semanticSiteCatalog(layout, spatialSites(layout));
  return catalog.map(s => ({ id: s.selectionId, role: s.role, label: s.label, x: s.x, y: s.y, spaceIds: s.spaceIds,
    ...(s.role === 'camera' ? { nextCameraIds: catalog.filter(other => other.role === 'camera' && other.id !== s.id && withinFloorSegment(s, other, layout)
      && !layout.anchors.some(a => a.kind === 'solid' && spatialSegmentIntersects(s, other, { x: a.x - radius, y: a.y - radius, width: a.width + radius * 2, height: a.height + radius * 2 }))).map(other => other.selectionId) } : {}) }));
}

function withinFloorSegment(a: Point, b: Point, layout: SceneSpatialLayout): boolean {
  // Exact parameter intervals, not point sampling: a continuous union of
  // eroded floors can cover a segment even when no single rectangle does.
  // Keep the existing 2-unit envelope and never join different set spaces.
  return layout.spaces.some(space => {
    const intervals = (layout.floorAreas ?? []).filter(f => f.spaceId === space.id && f.width >= radius * 2 && f.height >= radius * 2)
      .flatMap(f => {
        const interval = spatialSegmentInterval(a, b, { x: f.x + radius, y: f.y + radius, width: f.width - radius * 2, height: f.height - radius * 2 });
        return interval ? [interval] : [];
      }).sort((left, right) => left[0] - right[0]);
    let covered = 0;
    for (const [start, end] of intervals) {
      if (start > covered + 1e-9) return false;
      covered = Math.max(covered, end);
      if (covered >= 1) return true;
    }
    return false;
  });
}

export function resolveSpatialOccupancy(layout: SceneSpatialLayout, route: ShotSpatialRoute, expectedNames?: string[], validSourceIds?: string[], sceneIds?: string[]): ShotSpatialRoute {
  if (layout.geometryVersion !== 2) { validateSpatialRoute(layout, route); return route; }
  const sites = spatialSites(layout);
  const catalog = layout.siteSelection ? semanticSiteCatalog(layout, sites) : undefined;
  const allowedSpaces = sceneIds ? layout.spaces.filter(s => s.sceneIds.some(id => sceneIds.includes(id))).map(s => s.id) : undefined;
  const lookup = (id: string, role?: 'camera' | 'actor') => {
    const site = (catalog ?? sites).find(s => (s.id === id || catalog?.some(c => c.id === s.id && c.selectionId === id && (!role || !c.role || c.role === role))) && (!allowedSpaces || s.spaceIds.some(space => allowedSpaces.includes(space))));
    if (!site) throw new Error(`未知、过期或不属于本镜空间的占位候选${id}，请从本版可用候选选择`);
    if (role && catalog?.some(c => c.id === site.id && c.role && c.role !== role)) throw new Error(`候选${id}用途不符：摄影机仅选C编号，人物仅选A编号`);
    return site;
  };
  route = { ...route, cameraSiteIds: route.cameraSiteIds?.map(id => lookup(id, 'camera').id), actors: route.actors?.map(actor => ({ ...actor, openingSiteId: actor.openingSiteId ? lookup(actor.openingSiteId, 'actor').id : undefined, endingSiteId: actor.endingSiteId ? lookup(actor.endingSiteId, 'actor').id : undefined })) };
  if (!route.cameraSiteIds?.length) throw new Error('空间v2必须选择cameraSiteIds，不接受自由猜测机位坐标');
  const cameraPath = route.cameraSiteIds.map(id => lookup(id)).map(({ x, y }) => ({ x, y }));
  if (route.cameraPath.length && planningJsonKey(route.cameraPath) !== planningJsonKey(cameraPath)) throw new Error('机位候选ID与坐标不一致，禁止静默挪动机位');
  for (let i = 1; i < cameraPath.length; i++) {
    if (!withinFloorSegment(cameraPath[i - 1], cameraPath[i], layout)) throw new Error(`机位路径跨出可拍地面区域：${route.cameraSiteIds[i - 1]}→${route.cameraSiteIds[i]}，整段须连续落在同布景留足2单位余量的地面内；按nextCameraIds重新选择路线，不自动补点或挪人`);
    const obstacle = layout.anchors.find(a => a.kind === 'solid' && spatialSegmentIntersects(cameraPath[i - 1], cameraPath[i], { x: a.x - radius, y: a.y - radius, width: a.width + radius * 2, height: a.height + radius * 2 }));
    if (obstacle) throw new Error(`机位占位路径穿过「${obstacle.name}」，候选点安全不代表两点之间可直穿`);
  }
  route.actors = resolveSpatialActors(layout, route.actors, expectedNames ?? route.actors?.map(a => a.name) ?? [], validSourceIds ?? route.actors?.flatMap(a => a.sourceIds) ?? [], sceneIds ?? layout.spaces.flatMap(s => s.sceneIds));
  for (const [field, camera] of [['openingSiteId', cameraPath[0]], ['endingSiteId', cameraPath.at(-1)!]] as const) {
    const occupied: { name: string; point: Point }[] = [];
    for (const actor of route.actors) {
      if (!actor[field]) continue;
      const p = lookup(actor[field]);
      const collision = occupied.find(other => Math.abs(other.point.x - p.x) <= radius * 2 && Math.abs(other.point.y - p.y) <= radius * 2);
      if (collision) throw new Error(`${field}人物${actor.name}与${collision.name}占位重叠`);
      if (spatialSegmentIntersects(camera, camera, envelope(p, radius * 2))) {
        const label = (id: string) => catalog?.find(s => s.id === id)?.selectionId ?? id;
        const occupiedNow = route.actors.filter(a => a[field]).map(a => ({ name: a.name, point: lookup(a[field]!) }));
        const free = catalog?.filter(s => (!s.role || s.role === 'camera') && (!allowedSpaces || s.spaceIds.some(space => allowedSpaces.includes(space))) && occupiedNow.every(a => !spatialSegmentIntersects(s, s, envelope(a.point, radius * 2))))
          .sort((a, b) => (a.x - camera.x) ** 2 + (a.y - camera.y) ** 2 - (b.x - camera.x) ** 2 - (b.y - camera.y) ** 2).slice(0, 4);
        throw new Error(`${field}摄影机与人物${actor.name}占位重叠：相机(${camera.x},${camera.y})；人物占位${occupiedNow.map(a => `${a.name}=${label(a.point.id)}`).join('、')}。${free?.length ? `邻近未占用候选${JSON.stringify(free.map(s => ({ id: s.selectionId, label: s.label })))}；仅供重新选择，不保证视线/构图成立。` : ''}保留人物原文站位，不能把人挪走迁就机位`);
      }
      occupied.push({ name: actor.name, point: p });
    }
  }
  for (const actor of route.actors) if (actor.openingSiteId && actor.openingSiteId === actor.endingSiteId) {
    const p = lookup(actor.openingSiteId);
    for (let i = 1; i < cameraPath.length; i++) if (spatialSegmentIntersects(cameraPath[i - 1], cameraPath[i], envelope(p, radius * 2))) throw new Error(`机位路径穿过静止人物${actor.name}占位`);
  }
  const resolved = { ...route, cameraPath, cameraSiteIds: route.cameraSiteIds.map(id => lookup(id).id), actors: route.actors.map(actor => ({ ...actor, openingSiteId: actor.openingSiteId ? lookup(actor.openingSiteId).id : undefined, endingSiteId: actor.endingSiteId ? lookup(actor.endingSiteId).id : undefined })) };
  validateSpatialRoute(layout, resolved);
  return resolved;
}

export function describeActorMarks(route?: ShotSpatialRoute, moment?: 'opening' | 'ending'): string {
  const actors = moment ? route?.actors?.filter(a => Boolean(moment === 'opening' ? a.openingSiteId : a.endingSiteId)).map(a => ({ name: a.name, siteId: moment === 'opening' ? a.openingSiteId : a.endingSiteId })) : route?.actors;
  return actors ? `【本镜人物${moment === 'opening' ? '开拍' : moment === 'ending' ? '收尾' : '起止'}占位，均为设计并非新增动作】${JSON.stringify(actors)}；候选ID site-X-Y表示坐标(X,Y)。占位与文字站位必须一致，世界占位不代表所有人必须同框；仅2D起止检查，不表示已解算动态避让或人物视线。` : '';
}
