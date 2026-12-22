import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

interface Fact { id: string; sceneId: string; raw: string; text?: string; characters: string[]; kind: string }
export interface GroundedSide { name: string; anchorId: string; side: string; sourceId: string; sceneId: string }
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Deliberately narrow: named actor + stands/sits + exact fixed anchor + cardinal
 * side. An omitted anchor inherits only within the same original action line,
 * after an explicit assignment. No cross-line pronoun or fuzzy-name guesses. */
export function groundedActorSides(layout: SceneSpatialLayout, facts: Fact[]): GroundedSide[] {
  const result: GroundedSide[] = [], visited = new Set<string>();
  for (const fact of facts.filter(f => f.kind === 'action')) {
    // Only the first action line is an opening state. Later standing statements
    // may follow movement and must not be applied backwards to an earlier shot.
    const key = fact.sceneId;
    if (visited.has(key)) continue;
    visited.add(key);
    let previousAnchor: string | undefined;
    for (const clause of fact.raw.split(/[，。；！？\n]/)) {
      const name = fact.characters.find(n => new RegExp(`${escape(n)}(?:仍)?(?:站|坐)(?:在|于)`).test(clause));
      if (!name) { previousAnchor = undefined; continue; }
      const content = clause.replace(new RegExp(`^.*?${escape(name)}(?:仍)?(?:站|坐)(?:在|于)`), '').trim();
      const exact = layout.anchors.filter(a => (a.kind === 'solid' || a.kind === 'portal') && new RegExp(`^${escape(a.name)}[东西南北]侧`).test(content));
      let anchorId: string | undefined, side: string | undefined;
      if (exact.length === 1) { anchorId = exact[0].id; side = content.slice(exact[0].name.length, exact[0].name.length + 1); }
      else if (previousAnchor && /^[东西南北]侧/.test(content)) { anchorId = previousAnchor; side = content[0]; }
      if (anchorId && side) { const sourceId = facts.find(f => f.sceneId === fact.sceneId && f.raw === fact.raw && f.text?.includes(clause.trim()))?.id ?? fact.id;
        result.push({ name, anchorId, side, sourceId, sceneId: fact.sceneId }); previousAnchor = anchorId; }
      else previousAnchor = undefined;
    }
  }
  return result;
}

export function assertGroundedActorSides(layout: SceneSpatialLayout, route: ShotSpatialRoute, relations: GroundedSide[], openingSceneId: string, priorMoved: Set<string>): void {
  const lookupPoint = (id: string) => { const parts = /^site-(\d+)-(\d+)$/.exec(id); return parts ? { x: Number(parts[1]), y: Number(parts[2]) } : undefined; };
  for (const actor of route.actors ?? []) {
    if (priorMoved.has(actor.name)) continue;
    const relation = relations.filter(r => r.name === actor.name && r.sceneId === openingSceneId).at(-1);
    if (!relation) continue;
    const anchor = layout.anchors.find(a => a.id === relation.anchorId)!;
    const compatible = (id: string) => {
      const p = lookupPoint(id);
      return p && (relation.side === '南' ? p.y < anchor.y : relation.side === '北' ? p.y > anchor.y + anchor.height : relation.side === '西' ? p.x < anchor.x : p.x > anchor.x + anchor.width);
    };
    if (actor.openingSiteId && !compatible(actor.openingSiteId)) throw new Error(`人物${actor.name}开拍候选${actor.openingSiteId}与原文${relation.sourceId}「${anchor.name}${relation.side}侧」矛盾；不得用文字改称正确方位`);
    if (!actor.movementSourceIds?.length && actor.endingSiteId && !compatible(actor.endingSiteId)) throw new Error(`人物${actor.name}收尾占位与原文「${anchor.name}${relation.side}侧」矛盾`);
  }
}

/** Opening portal relations must already have legal actor choices in the set.
 * Do not pay for shot planning against a layout that cannot represent them. */
export function assertPortalSideCandidates(layout: SceneSpatialLayout, facts: Fact[], sites: { x: number; y: number; spaceIds: string[]; role?: string }[]): void {
  for (const relation of groundedActorSides(layout, facts)) {
    const anchor = layout.anchors.find(a => a.id === relation.anchorId)!;
    if (anchor.kind !== 'portal') continue;
    const compatible = sites.some(p => p.role === 'actor' && p.spaceIds.includes(anchor.spaceId)
      && (relation.side === '南' ? p.y < anchor.y : relation.side === '北' ? p.y > anchor.y + anchor.height : relation.side === '西' ? p.x < anchor.x : p.x > anchor.x + anchor.width));
    if (!compatible) throw new Error(`共享布局无法表达原文${relation.sourceId}：人物${relation.name}须在「${anchor.name}${relation.side}侧」，本版没有该侧人物候选。请在策略阶段重核门内外地面与通道，不进入收费镜头规划，不挪动原文人物或删去方位要求`);
  }
}
