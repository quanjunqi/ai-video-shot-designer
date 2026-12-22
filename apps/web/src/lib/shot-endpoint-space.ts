import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';
import { samePhysicalSet } from './shot-spatial-continuity';

/** Event location and the final viewed area can differ when one actor leaves
 * while another remains in a shared set. This is permission to propose an end
 * view, not proof that the camera can see it or that the movement is grounded. */
export function assertShotEndpointSpace(layout: SceneSpatialLayout | undefined, shot: {
  openingSceneId: string; endSceneId: string; sourceIds: string[];
  sourceLocations: { sourceId: string; sceneId: string }[]; spatialRoute?: ShotSpatialRoute;
}, sceneIds: string[]) {
  const first = shot.sourceLocations[0], last = shot.sourceLocations.at(-1);
  if (!first || !last || shot.openingSceneId !== first.sceneId) throw new Error('镜头开拍空间与首事件实际归属不一致');
  if (!sceneIds.includes(shot.endSceneId)) throw new Error('镜头结束空间未知');
  if (shot.endSceneId === last.sceneId) return;
  const moved = shot.spatialRoute?.actors?.some(actor => actor.openingSiteId && actor.endingSiteId
    && actor.openingSiteId !== actor.endingSiteId && actor.movementSourceIds?.some(id => shot.sourceIds.includes(id)));
  if (!layout || !samePhysicalSet(layout, last.sceneId, shot.endSceneId) || !moved) {
    throw new Error('镜头端景偏离末事件空间，缺少同一联合布景内本镜人物起止移动依据；不能按下一场标题改端景');
  }
}
