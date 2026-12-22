import { z } from 'zod';
import { planningJsonKey, samePlanningJsonKey } from './planning-json-key';
import type { Asset } from '@/types';

const text = z.string().trim().min(1).max(1200);
export const spatialRectSchema = z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), width: z.number().positive().max(100), height: z.number().positive().max(100) });
export const spatialPointSchema = z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) });
export const sceneSpatialSchema = z.object({
  geometryVersion: z.literal(2).optional(),
  siteSelection: z.enum(['semantic-v1', 'semantic-v2', 'semantic-v3', 'semantic-v4', 'semantic-v5']).optional(),
  floorAreas: z.array(spatialRectSchema.extend({ id: text, spaceId: text, note: text })).min(1).max(100).optional(),
  spaces: z.array(z.object({ id: text, name: text, sceneIds: z.array(text).min(1) })).min(1).max(160),
  anchors: z.array(z.object({ id: text, spaceId: text, name: text, kind: z.enum(['solid', 'marker', 'portal']),
    x: z.number().min(0).max(100), y: z.number().min(0).max(100), width: z.number().positive().max(100), height: z.number().positive().max(100),
    blocksSight: z.boolean(), provenance: z.enum(['script', 'design']), sourceIds: z.array(text), note: text })).max(200),
  assumptions: z.array(text).max(60),
});
export const actorMarkSchema = z.object({ name: text, presence: z.enum(['onsite', 'enters', 'leaves', 'absent']),
  openingSiteId: text.optional(), endingSiteId: text.optional(), sourceIds: z.array(text).min(1), movementSourceIds: z.array(text).optional(), note: text });
export const shotSpatialSchema = z.object({ cameraPath: z.array(spatialPointSchema).max(20).default([]),
  cameraSiteIds: z.array(text).min(1).max(20).optional(), actors: z.array(actorMarkSchema).max(100).optional(),
  lookAtAnchorIds: z.array(text).max(20), note: text });
export type SceneSpatialLayout = z.infer<typeof sceneSpatialSchema>;
export type ShotSpatialRoute = z.infer<typeof shotSpatialSchema>;
export interface SpatialReference { id: string; name: string; version: number; sha256: string; description: string; prompt: string; status: string; stale: boolean; profile: Record<string, string>; imagePresent: boolean }

/** Text and immutable asset versions only. A text model has not inspected the image. */
export function sceneSpatialReferences(assets: Asset[], projectId: string, episodeId: string): SpatialReference[] {
  return assets.filter(a => a.projectId === projectId && a.kind === 'scene' && (a.episodeId === episodeId || a.scope === 'global'))
    .map(a => { const version = a.versions.find(v => v.version === a.currentVersion);
      return { id: a.id, name: a.name, version: a.currentVersion, sha256: version?.sha256 ?? '', description: a.description, prompt: a.prompt, status: a.status, stale: Boolean(a.stale),
        profile: version?.profileSnapshot ?? {}, imagePresent: Boolean(version?.imageUrl ?? a.imageUrl) }; })
    .sort((a, b) => a.id.localeCompare(b.id));
}
export function sceneSpatialKey(layout: SceneSpatialLayout): string { return planningJsonKey(['spatial-v1', layout]); }

export function validateSceneSpatial(layout: SceneSpatialLayout, facts: { id: string; sceneId: string; location: string }[]): void {
  const expected = [...new Set(facts.map(f => f.sceneId))].sort();
  const actual = layout.spaces.flatMap(s => s.sceneIds).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('共享空间布局场次缺失、重复或未知');
  if (new Set(layout.spaces.map(s => s.id)).size !== layout.spaces.length || new Set(layout.anchors.map(a => a.id)).size !== layout.anchors.length) throw new Error('共享空间或锚点ID重复');
  const samePlace = new Map<string, string>();
  for (const fact of facts) {
    const space = layout.spaces.find(s => s.sceneIds.includes(fact.sceneId))!;
    const prior = samePlace.get(fact.location.trim());
    if (prior && prior !== space.id) throw new Error(`同一地点「${fact.location}」不能在各镜重建不同空间`);
    samePlace.set(fact.location.trim(), space.id);
  }
  for (const anchor of layout.anchors) {
    const space = layout.spaces.find(s => s.id === anchor.spaceId);
    if (!space || anchor.sourceIds.some(id => !facts.some(f => f.id === id && space.sceneIds.includes(f.sceneId)))) throw new Error(`空间锚点${anchor.id}的空间或原文引用无效`);
    if (anchor.provenance === 'script' && !anchor.sourceIds.length) throw new Error(`原文锚点${anchor.id}缺少原文依据；补充布局须标design`);
    if (anchor.x + anchor.width > 100 || anchor.y + anchor.height > 100) throw new Error(`空间锚点${anchor.id}超出统一坐标范围`);
  }
  if (layout.geometryVersion === 2 && !layout.floorAreas?.length) throw new Error('空间v2缺少可拍地面区域floorAreas');
  const floorIds = new Set<string>();
  for (const floor of layout.floorAreas ?? []) {
    if (floorIds.has(floor.id) || !layout.spaces.some(s => s.id === floor.spaceId) || floor.x + floor.width > 100 || floor.y + floor.height > 100) throw new Error(`地面区域${floor.id}重复、未知空间或越界`);
    floorIds.add(floor.id);
  }
}

// Liang–Barsky segment/closed rectangle intersection. Inclusive boundaries are
// conservative: a camera touching a solid requires an explicit alternate path.
export function spatialSegmentInterval(a: { x: number; y: number }, b: { x: number; y: number }, r: z.infer<typeof spatialRectSchema>): [number, number] | undefined {
  let lo = 0, hi = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.width - a.x], [-dy, a.y - r.y], [dy, r.y + r.height - a.y]]) {
    if (p === 0) { if (q < 0) return undefined; }
    else { const t = q / p; if (p < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t); if (lo > hi) return undefined; }
  }
  return [lo, hi];
}

export function spatialSegmentIntersects(a: { x: number; y: number }, b: { x: number; y: number }, r: z.infer<typeof spatialRectSchema>): boolean {
  return spatialSegmentInterval(a, b, r) !== undefined;
}

/** Only declared fixed 2D obstacles/anchor sight lines. Not actor blocking, FOV,
 * speed, height, lens readability, container visibility or image recognition. */
export function validateSpatialRoute(layout: SceneSpatialLayout, route: ShotSpatialRoute): void {
  const solids = layout.anchors.filter(a => a.kind === 'solid');
  const points = route.cameraPath;
  if (!points.length) throw new Error('机位路径为空，请选择有效机位候选');
  for (let i = 0; i < points.length; i++) {
    const block = solids.find(r => spatialSegmentIntersects(points[i], points[Math.max(0, i - 1)], r));
    if (block) throw new Error(`机位路径穿过固定实体「${block.name}」：路径点${i + 1}(${points[i].x},${points[i].y})及其前段与实体范围x=[${block.x},${block.x + block.width}]、y=[${block.y},${block.y + block.height}]相交；请按同版布局绕行或另设真实切点`);
  }
  for (const id of route.lookAtAnchorIds) {
    const target = layout.anchors.find(a => a.id === id);
    if (!target) throw new Error(`机位引用未知空间锚点${id}`);
    // A large counter can be partially visible while its centre is occluded.
    // Reject only when one convex blocker covers the entire target rectangle
    // from every declared camera point; do not infer total hiding from its centre.
    const corners = [{ x: target.x, y: target.y }, { x: target.x + target.width, y: target.y },
      { x: target.x, y: target.y + target.height }, { x: target.x + target.width, y: target.y + target.height }];
    if (points.every(p => solids.some(r => r.blocksSight && r.id !== id && corners.every(c => spatialSegmentIntersects(p, c, r))))) throw new Error(`固定锚点「${target.name}」的声明视线被实体阻挡，不能保证入画`);
  }
}

export interface SharedSpatialBinding { layout: SceneSpatialLayout; approvedKey?: string; references?: SpatialReference[]; projectId?: string; episodeId?: string }
export function assertSpatialReferencesCurrent(binding: SharedSpatialBinding | undefined, assets: Asset[]): void {
  if (!binding?.references) return;
  if (!binding.projectId || !binding.episodeId || !samePlanningJsonKey(planningJsonKey(binding.references), planningJsonKey(sceneSpatialReferences(assets, binding.projectId, binding.episodeId)))) {
    throw new Error('共享空间引用的场景资产已变化，请重新核对布局和机位');
  }
}
export function assertSpatialApproved(binding?: SharedSpatialBinding): void {
  if (binding && !samePlanningJsonKey(binding.approvedKey, sceneSpatialKey(binding.layout))) throw new Error('共享空间布局尚未核对或已改版，请先审阅布局假设再采纳');
}
export function describeSpatialBinding(binding?: SharedSpatialBinding, sceneIds?: string[]): string {
  if (!binding) return '';
  assertSpatialApproved(binding);
  const spaces = sceneIds ? binding.layout.spaces.filter(s => s.sceneIds.some(id => sceneIds.includes(id))) : binding.layout.spaces;
  return `【共享空间基准，所有镜头复用，不得换图重排】归一化俯视坐标x向东、y向北，数值为布局设计而非建筑实测；${JSON.stringify({ spaces, anchors: binding.layout.anchors.filter(a => spaces.some(s => s.id === a.spaceId)), assumptions: binding.layout.assumptions })}。原文约束优先；设计补充不是新剧情。隐藏道具不因布局登记就提前入画；仅呈现当前机位实际可见部分。`;
}
