import type { SceneSpatialLayout } from './scene-spatial';
import type { SpatialSite } from './scene-occupancy';

export interface SemanticSite extends SpatialSite { selectionId: string; label: string; role?: 'camera' | 'actor' }
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** A small, deterministic menu of real safe sites, not generated coordinates.
 * Labels describe geometry only; they do not promise visibility or good framing. */
export function semanticSiteCatalog(layout: SceneSpatialLayout, safe: SpatialSite[], limit = 32): SemanticSite[] {
  if (layout.siteSelection === 'semantic-v2' || layout.siteSelection === 'semantic-v3' || layout.siteSelection === 'semantic-v4' || layout.siteSelection === 'semantic-v5') {
    // Disjoint lattice parity reserves separate 2-unit envelopes by role.
    // This is a conservative design restriction, not automatic actor movement.
    return (['camera', 'actor'] as const).flatMap(role => {
      const available = safe.filter(s => (s.x / 5 + s.y / 5) % 2 === (role === 'camera' ? 0 : 1));
      // Versioned menus retain historical IDs when the selection policy changes.
      const selected = role === 'actor' && (layout.siteSelection === 'semantic-v4' || layout.siteSelection === 'semantic-v5')
        ? labelSites(layout, interactionActorSites(layout, available, 16, layout.siteSelection === 'semantic-v5'))
        : role === 'camera' && layout.siteSelection !== 'semantic-v2'
        ? labelSites(layout, balancedCameraSites(layout, available, 16))
        : semanticSiteCatalog({ ...layout, siteSelection: 'semantic-v1' }, available, 16);
      return selected.map((s, i) => ({ ...s, role, selectionId: `${role === 'camera' ? 'C' : 'A'}${i + 1}` }));
    });
  }
  const chosen = new Map<string, SpatialSite>();
  for (const space of layout.spaces) {
    const sites = safe.filter(s => s.spaceIds.includes(space.id));
    if (!sites.length) continue;
    const local = new Set<string>();
    const pick = (target: { x: number; y: number }, filter: (s: SpatialSite) => boolean = () => true) => {
      if (local.size >= limit) return;
      const site = sites.filter(filter).sort((a, b) => distance(a, target) - distance(b, target) || a.x - b.x || a.y - b.y)[0];
      if (site) { local.add(site.id); chosen.set(site.id, site); }
    };
    // Floor centres and corners preserve aisle joins and broad coverage.
    const floors = (layout.floorAreas ?? []).filter(f => f.spaceId === space.id);
    for (const fraction of [0.5, 0.15, 0.85]) for (const f of floors) {
      pick({ x: f.x + f.width * fraction, y: f.y + f.height * 0.5 });
      pick({ x: f.x + f.width * fraction, y: f.y + f.height * 0.15 });
      pick({ x: f.x + f.width * fraction, y: f.y + f.height * 0.85 });
    }
    const anchors = layout.anchors.filter(a => a.spaceId === space.id && (a.kind === 'solid' || a.kind === 'portal'));
    // Round-robin sides: a large first anchor cannot consume the entire menu.
    for (const offset of [0, -5, 5]) for (const side of ['南', '北', '西', '东']) for (const a of anchors) {
      const horizontal = side === '南' || side === '北';
      const target = horizontal ? { x: a.x + a.width / 2 + offset, y: side === '南' ? a.y - 10 : a.y + a.height + 10 }
        : { x: side === '西' ? a.x - 10 : a.x + a.width + 10, y: a.y + a.height / 2 + offset };
      pick(target, s => side === '南' ? s.y < a.y : side === '北' ? s.y > a.y + a.height : side === '西' ? s.x < a.x : s.x > a.x + a.width);
    }
  }
  return labelSites(layout, [...chosen.values()]);
}

/** Reserve interaction points before floor extremes consume the small menu.
 * Selecting a safe mark does not establish sight, reach or dynamic clearance. */
function interactionActorSites(layout: SceneSpatialLayout, safe: SpatialSite[], limit: number, nearPortal = false): SpatialSite[] {
  const chosen = new Map<string, SpatialSite>();
  for (const space of layout.spaces) {
    const sites = safe.filter(s => s.spaceIds.includes(space.id));
    if (!sites.length) continue;
    const local = new Map<string, SpatialSite>();
    const pick = (target: { x: number; y: number }, filter: (s: SpatialSite) => boolean = () => true) => {
      if (local.size >= limit) return;
      const site = sites.filter(filter).sort((a, b) => distance(a, target) - distance(b, target) || a.x - b.x || a.y - b.y)[0];
      if (site) local.set(site.id, site);
    };
    const anchors = layout.anchors.filter(a => a.spaceId === space.id);
    const portals = anchors.filter(a => a.kind === 'portal');
    // The narrow dimension identifies the two crossing sides of a doorway.
    // Keep both near and farther doorway marks before spatial spread fills the
    // menu. These are choices, not a selected blocking or visibility solution.
    for (const offset of nearPortal ? [3, 10] : [10]) for (const side of ['南', '北', '西', '东']) for (const a of portals) {
      const horizontal = side === '南' || side === '北';
      if (horizontal ? a.width < a.height : a.width > a.height) continue;
      pick(horizontal ? { x: a.x + a.width / 2, y: side === '南' ? a.y - offset : a.y + a.height + offset }
        : { x: side === '西' ? a.x - offset : a.x + a.width + offset, y: a.y + a.height / 2 },
      s => horizontal ? s.x >= a.x && s.x <= a.x + a.width && (side === '南' ? s.y < a.y : s.y > a.y + a.height)
        : s.y >= a.y && s.y <= a.y + a.height && (side === '西' ? s.x < a.x : s.x > a.x + a.width));
    }
    for (const side of ['南', '北', '西', '东']) for (const a of anchors.filter(a => a.kind === 'solid' && !a.blocksSight)) {
      const horizontal = side === '南' || side === '北';
      pick(horizontal ? { x: a.x + a.width / 2, y: side === '南' ? a.y - 5 : a.y + a.height + 5 }
        : { x: side === '西' ? a.x - 5 : a.x + a.width + 5, y: a.y + a.height / 2 },
      s => side === '南' ? s.y < a.y : side === '北' ? s.y > a.y + a.height : side === '西' ? s.x < a.x : s.x > a.x + a.width);
    }
    for (const f of (layout.floorAreas ?? []).filter(f => f.spaceId === space.id)) pick({ x: f.x + f.width / 2, y: f.y + f.height / 2 });
    while (local.size < Math.min(limit, sites.length)) {
      const remaining = sites.filter(s => !local.has(s.id));
      remaining.sort((a, b) => Math.min(...[...local.values()].map(s => distance(b, s))) - Math.min(...[...local.values()].map(s => distance(a, s))) || a.x - b.x || a.y - b.y);
      local.set(remaining[0].id, remaining[0]);
    }
    for (const site of local.values()) chosen.set(site.id, site);
  }
  return [...chosen.values()];
}

/** Cardinal/extreme coverage precedes details, so early floors cannot consume
 * every slot on one side. All targets select existing safe lattice points.
 * This menu does not promise connected movement or a usable field of view. */
function balancedCameraSites(layout: SceneSpatialLayout, safe: SpatialSite[], limit: number): SpatialSite[] {
  const chosen = new Map<string, SpatialSite>();
  for (const space of layout.spaces) {
    const sites = safe.filter(s => s.spaceIds.includes(space.id));
    if (!sites.length) continue;
    const local = new Map<string, SpatialSite>();
    const pick = (target: { x: number; y: number }, filter: (s: SpatialSite) => boolean = () => true) => {
      if (local.size >= limit) return;
      const site = sites.filter(filter).sort((a, b) => distance(a, target) - distance(b, target) || a.x - b.x || a.y - b.y)[0];
      if (site) local.set(site.id, site);
    };
    const xs = sites.map(s => s.x), ys = sites.map(s => s.y);
    const left = Math.min(...xs), right = Math.max(...xs), bottom = Math.min(...ys), top = Math.max(...ys);
    const midX = (left + right) / 2, midY = (bottom + top) / 2;
    // Reserve real extremes even for irregular or disconnected floor shapes.
    pick({ x: left, y: midY }, s => s.x === left);
    pick({ x: right, y: midY }, s => s.x === right);
    pick({ x: midX, y: bottom }, s => s.y === bottom);
    pick({ x: midX, y: top }, s => s.y === top);
    for (const x of [left, right]) for (const y of [bottom, top]) pick({ x, y });
    const portals = layout.anchors.filter(a => a.spaceId === space.id && a.kind === 'portal');
    for (const side of ['南', '北', '西', '东']) for (const a of portals) {
      const horizontal = side === '南' || side === '北';
      pick(horizontal ? { x: a.x + a.width / 2, y: side === '南' ? a.y - 10 : a.y + a.height + 10 }
        : { x: side === '西' ? a.x - 10 : a.x + a.width + 10, y: a.y + a.height / 2 },
      s => side === '南' ? s.y < a.y : side === '北' ? s.y > a.y + a.height : side === '西' ? s.x < a.x : s.x > a.x + a.width);
    }
    for (const f of (layout.floorAreas ?? []).filter(f => f.spaceId === space.id)) pick({ x: f.x + f.width / 2, y: f.y + f.height / 2 });
    // Fill remaining slots by spatial spread, with stable ties independent of input order.
    while (local.size < Math.min(limit, sites.length)) {
      const remaining = sites.filter(s => !local.has(s.id));
      remaining.sort((a, b) => Math.min(...[...local.values()].map(s => distance(b, s))) - Math.min(...[...local.values()].map(s => distance(a, s))) || a.x - b.x || a.y - b.y);
      local.set(remaining[0].id, remaining[0]);
    }
    for (const site of local.values()) chosen.set(site.id, site);
  }
  return [...chosen.values()];
}

function labelSites(layout: SceneSpatialLayout, sites: SpatialSite[]): SemanticSite[] {
  return sites.map((s, index) => {
    const space = layout.spaces.find(p => s.spaceIds.includes(p.id))!;
    const floors = (layout.floorAreas ?? []).filter(f => f.spaceId === space.id);
    const left = Math.min(...floors.map(f => f.x)), right = Math.max(...floors.map(f => f.x + f.width));
    const bottom = Math.min(...floors.map(f => f.y)), top = Math.max(...floors.map(f => f.y + f.height));
    const region = `${s.y < bottom + (top - bottom) / 3 ? '南' : s.y > top - (top - bottom) / 3 ? '北' : ''}${s.x < left + (right - left) / 3 ? '西' : s.x > right - (right - left) / 3 ? '东' : ''}` || '中央';
    const relations = layout.anchors.filter(a => a.spaceId === space.id && (a.kind === 'solid' || a.kind === 'portal'))
      .sort((a, b) => Number(b.kind === 'portal') - Number(a.kind === 'portal') || distance(s, { x: a.x + a.width / 2, y: a.y + a.height / 2 }) - distance(s, { x: b.x + b.width / 2, y: b.y + b.height / 2 })).slice(0, 2)
      .map(a => `${a.name}${s.y < a.y ? '南' : s.y > a.y + a.height ? '北' : ''}${s.x < a.x ? '西' : s.x > a.x + a.width ? '东' : ''}侧`);
    return { ...s, selectionId: `P${index + 1}`, label: `${space.name}·${region}区域${relations.length ? '；' + relations.join('、') : ''}` };
  });
}
