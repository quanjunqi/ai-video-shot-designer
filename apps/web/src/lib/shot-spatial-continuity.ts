import { assertGroundedActorSides, groundedActorSides } from './scene-relations';
import type { SceneSpatialLayout } from './scene-spatial';
import type { PlannedShot } from '@/types/shot-planning';
import type { planningSources } from './shot-planning';

type SpatialShot = Pick<PlannedShot, 'openingSceneId' | 'endSceneId' | 'spatialRoute' | 'sourceIds'>;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A new scene's explicit opening stance can establish an ellipsis. A title
 * alone, a later stance, or movement during the shot cannot reset continuity. */
function establishesOpening(shot: SpatialShot, previous: SpatialShot | undefined, sources: ReturnType<typeof planningSources>, name: string, actorSourceIds: string[]) {
  if (!previous || previous.endSceneId === shot.openingSceneId) return false;
  const first = sources.find(s => s.sceneId === shot.openingSceneId);
  if (first?.kind !== 'action' || !shot.sourceIds.includes(first.id)) return false;
  return sources.some(s => s.sceneId === first.sceneId && s.raw === first.raw
    && shot.sourceIds.includes(s.id) && actorSourceIds.includes(s.id)
    && !/走到|走向|移动|离开|转身|跑|后退|进入|拿起|放下|伸手|收回/.test(s.text)
    && new RegExp(`^${escape(name)}(?:仍)?(?:站|坐)(?:在|于)[^，。；！？\\n]+[，。；！？]?$`).test(s.text.trim()));
}
export function samePhysicalSet(layout: SceneSpatialLayout, before: string | undefined, after: string) {
  return Boolean(before && layout.spaces.some(s => s.sceneIds.includes(before) && s.sceneIds.includes(after)));
}

export function spatialActorCandidates(layout: SceneSpatialLayout, sources: ReturnType<typeof planningSources>, openingSceneId: string, previous?: SpatialShot) {
  const current = sources.find(s => s.sceneId === openingSceneId)?.characters ?? [];
  const retained = samePhysicalSet(layout, previous?.endSceneId, openingSceneId) ? previous?.spatialRoute?.actors?.filter(a => a.endingSiteId).map(a => a.name) ?? [] : [];
  return [...new Set([...current, ...retained])];
}

export function assertActorPlanContinuity(layout: SceneSpatialLayout, shots: SpatialShot[], sources: ReturnType<typeof planningSources>) {
  const movedActors = new Set<string>();
  for (const [index, shot] of shots.entries()) {
    const previous = shots[index - 1];
    if (!samePhysicalSet(layout, previous?.endSceneId, shot.openingSceneId)) movedActors.clear();
    for (const actor of shot.spatialRoute!.actors ?? []) {
      if (establishesOpening(shot, previous, sources, actor.name, actor.sourceIds)) movedActors.delete(actor.name);
    }
    assertGroundedActorSides(layout, shot.spatialRoute!, groundedActorSides(layout, sources), shot.openingSceneId, movedActors);
    for (const actor of shot.spatialRoute!.actors ?? []) {
      const reset = establishesOpening(shot, previous, sources, actor.name, actor.sourceIds);
      const priorActor = !reset && samePhysicalSet(layout, previous?.endSceneId, shot.openingSceneId) ? previous?.spatialRoute?.actors?.find(a => a.name === actor.name) : undefined;
      const prior = priorActor?.endingSiteId;
      if (prior && !actor.openingSiteId) throw new Error(`人物${actor.name}前镜仍在场，本镜不能以画外为由标成不在场；保留真实占位，不强求同框`);
      if (priorActor && !prior && actor.openingSiteId) throw new Error(`人物${actor.name}前镜不在场，本镜须有实际入场时点，不能直接补为开拍在场`);
      // A move during this shot cannot justify teleporting before it starts.
      if (prior && actor.openingSiteId && prior !== actor.openingSiteId) throw new Error(`人物${actor.name}开拍占位未承接前镜收尾；本镜移动不能倒灌开拍`);
      const moved = actor.presence === 'enters' || actor.presence === 'leaves' || actor.openingSiteId && actor.endingSiteId && actor.openingSiteId !== actor.endingSiteId;
      if (moved && !actor.movementSourceIds?.length || actor.movementSourceIds?.some(id => !shot.sourceIds.includes(id) || sources.find(s => s.id === id)?.kind !== 'action')) throw new Error(`人物${actor.name}换站位/入离场缺少本镜动作依据，不可为机位新增走动`);
      if (actor.movementSourceIds?.length) movedActors.add(actor.name);
    }
  }
}
