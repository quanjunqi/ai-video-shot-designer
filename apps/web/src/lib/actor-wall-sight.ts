import { spatialSegmentIntersects, type SceneSpatialLayout, type ShotSpatialRoute } from './scene-spatial';
import { semanticSiteCatalog } from './scene-site-catalog';
import { spatialSites } from './scene-occupancy';

const point = (id?: string) => {
  const m = id && /^site-(\d+)-(\d+)$/.exec(id);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : undefined;
};
const isWall = (a: SceneSpatialLayout['anchors'][number]) => a.kind === 'solid' && a.blocksSight && /墙/.test(a.name);

/** Only the declared ground-plane ray through an opaque wall. Furniture height,
 * body volume, FOV, moving subjects/cameras and indirect views are not solved. */
export function actorWallSightEvidence(layout: SceneSpatialLayout, route: ShotSpatialRoute, sceneIds?: string[]) {
  const spaces = layout.spaces.filter(s => !sceneIds || s.sceneIds.some(id => sceneIds.includes(id))).map(s => s.id);
  return (route.actors ?? []).flatMap(actor => {
    if (!actor.openingSiteId || actor.openingSiteId !== actor.endingSiteId || actor.movementSourceIds?.length) return [];
    const target = point(actor.openingSiteId);
    if (!target) return [];
    return route.cameraPath.map(camera => ({ name: actor.name, camera, target,
      walls: layout.anchors.filter(a => spaces.includes(a.spaceId) && isWall(a) && spatialSegmentIntersects(camera, target, a)).map(a => ({ id: a.id, name: a.name })) }));
  });
}

export function assertDirectActorWallSight(layout: SceneSpatialLayout, route: ShotSpatialRoute, visibleCharacters: string[], description: string, sceneIds: string[]) {
  if (route.cameraPath.length !== 1 || /俯拍|顶拍|高位|航拍|倒影|反射|镜中|窗洞/.test(description)) return;
  const conflicts = actorWallSightEvidence(layout, route, sceneIds).filter(e => visibleCharacters.includes(e.name) && e.walls.length);
  if (conflicts.length) throw new Error(`固定机位直视依据冲突：${JSON.stringify(conflicts)}。声明入画的静止人物与机位间二维设计视线穿过明确遮挡墙体。请重核机位和策略，不挪人物或删除真实墙体；此检查不证明整个人完全不可见，也不求解墙高/人体/三维视野`);
}

export function describeActorWallSites(layout: SceneSpatialLayout, actors: ShotSpatialRoute['actors'], sceneIds: string[]) {
  const spaceIds = layout.spaces.filter(s => s.sceneIds.some(id => sceneIds.includes(id))).map(s => s.id);
  return semanticSiteCatalog(layout, spatialSites(layout)).filter(s => s.role === 'camera' && s.spaceIds.some(id => spaceIds.includes(id)))
    .map(s => ({ id: s.selectionId, staticActorRays: actorWallSightEvidence(layout, { actors, cameraPath: [{ x: s.x, y: s.y }], lookAtAnchorIds: [], note: '候选依据' }, sceneIds)
      .map(e => ({ name: e.name, wallIds: e.walls.map(w => w.id) })) }));
}
