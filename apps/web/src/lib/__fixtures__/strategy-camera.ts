import { spatialSiteOptions } from '../scene-occupancy';
import { openingViewSchema, type OpeningView } from '../shot-camera-contract';
import type { ShootingStrategy } from '@/types/shot-planning';

/** Fixture serialization for the new wire protocol; never used in production. */
export function strategyCameraWireFixture(strategy: ShootingStrategy, frames: { cameraSiteIds: string[]; visibleCharacters: string[]; camera: { cameraZone: string }; openingView?: OpeningView; endingView?: OpeningView }[]) {
  if (!strategy.spatialLayout) throw new Error('fixture requires layout');
  const sites = spatialSiteOptions({ ...strategy.spatialLayout, siteSelection: strategy.spatialLayout.siteSelection ?? 'semantic-v3' });
  return { ...strategy, cameraContract: 'camera-intent-v1', coveragePlan: strategy.coveragePlan?.map((g, i) => {
    const frame = frames[i], path = frame.cameraSiteIds.map(id => { const p = sites.find(s => s.id === id)!; return { x: p.x, y: p.y }; });
    const direction = [...openingViewSchema.shape.direction.options].sort((a, b) => b.length - a.length).find(d => frame.camera.cameraZone.includes(`镜头朝${d}`)) ?? '东';
    return { sourceIds: g.sourceIds, ...(g.observationRefs ? { observationRefs: g.observationRefs } : {}), cutInReason: g.cutInReason, occlusion: g.occlusion,
      cameraIntent: { start: { ...path[0], ...(frame.openingView ?? { direction, visibleCharacters: frame.visibleCharacters }) },
        end: { ...path.at(-1), ...(frame.endingView ?? { direction, visibleCharacters: frame.visibleCharacters }) }, path } };
  }) };
}
