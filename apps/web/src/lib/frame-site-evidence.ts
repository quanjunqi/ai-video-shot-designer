import { spatialSegmentIntersects, type SceneSpatialLayout, type ShotSpatialRoute } from './scene-spatial';
import { semanticSiteCatalog } from './scene-site-catalog';
import { spatialSites } from './scene-occupancy';
import { spatialViewOptions } from './scene-view';

/** The endpoint chord is the only available actor path evidence. A camera on
 * its interior is an unresolved planning risk, not proof of a real collision.
 * Moving cameras need synchronized trajectories and are not solved here. */
export function fixedCameraCrossingEvidence(route: Pick<ShotSpatialRoute, 'cameraPath' | 'actors'>) {
  const camera = route.cameraPath[0];
  if (!camera || route.cameraPath.some(p => p.x !== camera.x || p.y !== camera.y)) return [];
  const point = (id?: string) => { const m = id && /^site-(\d+)-(\d+)$/.exec(id); return m ? { x: Number(m[1]), y: Number(m[2]) } : undefined; };
  return (route.actors ?? []).filter(a => a.presence === 'onsite').flatMap(actor => {
    const opening = point(actor.openingSiteId), ending = point(actor.endingSiteId);
    if (!opening || !ending) return [];
    const dx = ending.x - opening.x, dy = ending.y - opening.y, cx = camera.x - opening.x, cy = camera.y - opening.y;
    const lengthSquared = dx * dx + dy * dy, fraction = lengthSquared ? (cx * dx + cy * dy) / lengthSquared : 0;
    if (Math.abs(dx * cy - dy * cx) > 1e-6 || fraction <= 0 || fraction >= 1) return [];
    return [{ actor: actor.name, camera, opening, ending, chordFraction: fraction,
      limitation: '固定机位在人物起止连线内部；连线不是实际中途轨迹，缺中途路径/高度依据，不能只改收尾光轴宣称连续可拍或声称已证明碰撞' }];
  });
}

/** Exact ground-plane centreline overlap, not silhouettes or a 3D occlusion
 * verdict. Offscreen actors can still lie between camera and visible targets. */
export function actorRayOverlapEvidence(actors: ShotSpatialRoute['actors'], camera: { x: number; y: number }, endpoint: 'opening' | 'ending') {
  const key = endpoint === 'opening' ? 'openingSiteId' : 'endingSiteId';
  const allowedPresence = endpoint === 'opening' ? ['onsite', 'leaves'] : ['onsite', 'enters'];
  const points = (actors ?? []).filter(a => allowedPresence.includes(a.presence)).flatMap(a => {
    const match = a[key] && /^site-(\d+)-(\d+)$/.exec(a[key]!);
    return match ? [{ name: a.name, x: Number(match[1]), y: Number(match[2]) }] : [];
  });
  return points.flatMap(target => points.flatMap(near => {
    if (near.name === target.name) return [];
    const dx = target.x - camera.x, dy = target.y - camera.y;
    const nx = near.x - camera.x, ny = near.y - camera.y, lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared ? (nx * dx + ny * dy) / lengthSquared : 0;
    if (Math.abs(dx * ny - dy * nx) > 1e-6 || fraction <= 0 || fraction >= 1) return [];
    return [{ endpoint, nearerActor: near.name, fartherActor: target.name, camera, nearerPoint: { x: near.x, y: near.y },
      fartherPoint: { x: target.x, y: target.y }, rayFraction: fraction,
      limitation: '俯视中心线同射线前后重叠，需核人体/手部遮挡；未给高度、体宽及姿态，不能据此断言完全遮挡或可辨' }];
  }));
}

/** Rectangle-relative world axes, including nonblocking markers. Touching an
 * edge belongs to its span, not a claimed exterior side. No screen projection. */
export function siteAnchorRelations(layout: SceneSpatialLayout, point: { x: number; y: number }, sceneIds: string[]) {
  const spaces = layout.spaces.filter(s => s.sceneIds.some(id => sceneIds.includes(id))).map(s => s.id);
  return layout.anchors.filter(a => spaces.includes(a.spaceId)).map(a => {
    const siteXRelativeToAnchor = point.x < a.x ? '西' : point.x > a.x + a.width ? '东' : 'X范围内';
    const siteYRelativeToAnchor = point.y < a.y ? '南' : point.y > a.y + a.height ? '北' : 'Y范围内';
    return { anchorId: a.id, name: a.name, siteXRelativeToAnchor, siteYRelativeToAnchor,
      statement: `机位相对「${a.name}」：${siteXRelativeToAnchor}、${siteYRelativeToAnchor}，不是设施相对机位的方向`,
    };
  });
}

/** Fixed facilities relative to each physically present actor endpoint, not
 * the camera. Opposite endpoint sides disprove an "always" side claim, but
 * neither endpoint proves a continuous path or a screen foreground/background. */
export function actorAnchorRelations(layout: SceneSpatialLayout, actors: ShotSpatialRoute['actors'], sceneIds: string[]) {
  return (actors ?? []).flatMap(actor => (['opening', 'ending'] as const).flatMap(endpoint => {
    if (!(endpoint === 'opening' ? ['onsite', 'leaves'] : ['onsite', 'enters']).includes(actor.presence)) return [];
    const id = endpoint === 'opening' ? actor.openingSiteId : actor.endingSiteId;
    const match = id && /^site-(\d+)-(\d+)$/.exec(id);
    if (!match) return [];
    const point = { x: Number(match[1]), y: Number(match[2]) };
    return [{ actor: actor.name, endpoint, point, anchors: siteAnchorRelations(layout, point, sceneIds).map(a => ({
      anchorId: a.anchorId, name: a.name,
      anchorXRelativeToActor: a.siteXRelativeToAnchor === '东' ? '西' : a.siteXRelativeToAnchor === '西' ? '东' : 'X范围重叠',
      anchorYRelativeToActor: a.siteYRelativeToAnchor === '北' ? '南' : a.siteYRelativeToAnchor === '南' ? '北' : 'Y范围重叠',
    })) }];
  }));
}

/** Endpoint evidence only: movement can have different intermediate positions,
 * door states and occlusion. An empty wall list never proves a shot feasible. */
export function frameSiteEvidence(layout: SceneSpatialLayout, actors: ShotSpatialRoute['actors'], camera: { x: number; y: number }, sceneIds: string[]) {
  const spaces = layout.spaces.filter(s => s.sceneIds.some(id => sceneIds.includes(id))).map(s => s.id);
  const ray = (id?: string) => {
    const match = id && /^site-(\d+)-(\d+)$/.exec(id);
    if (!match) return null;
    const target = { x: Number(match[1]), y: Number(match[2]) };
    return { dx: target.x - camera.x, dy: target.y - camera.y,
      wallIds: layout.anchors.filter(a => spaces.includes(a.spaceId) && a.kind === 'solid' && a.blocksSight
        && /墙/.test(a.name) && spatialSegmentIntersects(camera, target, a)).map(a => a.id) };
  };
  const axes = (actor: NonNullable<ShotSpatialRoute['actors']>[number], openingSiteId?: string, endingSiteId?: string) => spatialViewOptions(layout, {
    openingSceneId: sceneIds[0], endSceneId: sceneIds.at(-1),
    camera: { shotSize: '全景', lens: '未选', movement: '固定', cameraZone: '镜头朝北', composition: '', movePurpose: '候选依据' },
    screenAction: `${actor.name}入画。`, spatialRoute: { cameraPath: [camera], actors: [{ ...actor, openingSiteId, endingSiteId }], lookAtAnchorIds: [], note: '候选依据' },
  }, [actor.name]).map(o => o.direction);
  return (actors ?? []).filter(a => a.presence !== 'absent').map(actor => ({ name: actor.name,
    opening: ray(actor.openingSiteId), ending: ray(actor.endingSiteId),
    openingFrontAxes: actor.openingSiteId ? axes(actor, actor.openingSiteId, actor.openingSiteId) : [],
    endingFrontAxes: actor.endingSiteId ? axes(actor, actor.endingSiteId, actor.endingSiteId) : [],
    fixedFrontAxes: axes(actor, actor.openingSiteId, actor.endingSiteId),
  }));
}

export function describeFrameSites(layout: SceneSpatialLayout, actors: ShotSpatialRoute['actors'], sceneIds: string[]) {
  const spaces = layout.spaces.filter(s => s.sceneIds.some(id => sceneIds.includes(id))).map(s => s.id);
  return semanticSiteCatalog(layout, spatialSites(layout)).filter(s => s.role === 'camera' && s.spaceIds.some(id => spaces.includes(id)))
    .map(s => ({ id: s.selectionId, x: s.x, y: s.y, anchors: siteAnchorRelations(layout, s, sceneIds), actors: frameSiteEvidence(layout, actors, s, sceneIds).map(({ fixedFrontAxes: _fixed, ...endpointEvidence }) => endpointEvidence),
      actorRayOverlaps: [...actorRayOverlapEvidence(actors, s, 'opening'), ...actorRayOverlapEvidence(actors, s, 'ending')], actorCameraCrossings: fixedCameraCrossingEvidence({ cameraPath: [s], actors }) }));
}
