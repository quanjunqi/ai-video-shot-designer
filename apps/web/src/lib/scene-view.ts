import type { PlannedShot } from '@/types/shot-planning';
import type { SceneSpatialLayout } from './scene-spatial';

type ViewShot = Pick<PlannedShot, 'camera' | 'spatialRoute' | 'screenAction'> & Partial<Pick<PlannedShot, 'openingSceneId' | 'endSceneId'>>;
type Point = { x: number; y: number };
const bearings: Record<string, number> = { 北: 0, 东北: 45, 东: 90, 东南: 135, 南: 180, 西南: 225, 西: 270, 西北: 315 };
const directionPattern = '(东北|东南|西南|西北|北|东|南|西)(?:偏(北|东|南|西))?';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const positive = /入画|可见|可辨|拍清|展示|(?:位于|在)(?:画面)?(?:左|右|中|上|下)|(?:位于|在)(?:画面)?(?:前景|中景|后景)偏?[左右]|画面(?:左|右)(?:侧|边|前|后|上|下)?(?:为|是)|画面(?:中心|中)?偏?[左右]/;
const negative = /不(?:能|可|必|需|用)?(?:入画|可见|可辨|拍清|展示|纳入)|看不到|画外|未展示|不保证|无需|无须/;
const indirect = /倒影|镜中|反射|监控画面|屏幕内/;

function heading(shot: ViewShot) {
  const description = [shot.camera.cameraZone, shot.spatialRoute?.note ?? ''].join('；');
  // A reflection may be qualified in a different clause from the face claim.
  if (indirect.test([description, shot.camera.composition, shot.screenAction ?? ''].join('；'))) return { status: 'unsupported' as const };
  if (/摇|旋转|环绕|转向/.test(shot.camera.movement) || /(?:镜头|摄影机)(?:随后|再|轻微|连续)?(?:横摇|转向|环绕)/.test(description)) return { status: 'changing' as const };
  if (/垂直俯拍|垂直顶拍|正俯|正上方|俯视90|鱼眼|360度|荷兰角|倒置|横滚/.test([description, shot.camera.composition].join('；'))) return { status: 'unsupported' as const };
  const directions: { text: string; x: number; y: number }[] = [];
  for (const clause of description.split(/[，。；\n]/)) {
    const match = new RegExp(`(?:镜头|摄影机|相机|机位)(?:始终|均)?(?:朝向?|面向)(?:正)?${directionPattern}(?=[\\s、]|拍摄|取景|观察|看|微俯|微仰|$)`).exec(clause)
      ?? new RegExp(`^\\s*朝(?:正)?${directionPattern}(?=拍摄|取景|观察|看|$)`).exec(clause);
    if (!match) continue;
    let degrees = bearings[match[1]];
    if (match[2]) {
      const delta = (bearings[match[2]] - degrees + 540) % 360 - 180;
      if (Math.abs(delta) > 90 || delta === 0) continue;
      degrees += Math.sign(delta) * 22.5;
    }
    const radians = degrees * Math.PI / 180;
    directions.push({ text: match[0].trim(), x: Math.sin(radians), y: Math.cos(radians) });
  }
  if (!directions.length) return { status: 'missing' as const };
  if (directions.some(d => Math.abs(d.x - directions[0].x) > 1e-6 || Math.abs(d.y - directions[0].y) > 1e-6)) return { status: 'ambiguous' as const };
  return { status: 'explicit' as const, ...directions[0] };
}

function point(id?: string): Point[] {
  const match = id && /^site-(\d+)-(\d+)$/.exec(id);
  return match ? [{ x: Number(match[1]), y: Number(match[2]) }] : [];
}

/** Only explicit, direct claims. No FOV, metric distance, scale or 3D visibility
 * inference. Behind every declared camera position is a conservative veto. */
export function spatialViewEvidence(layout: SceneSpatialLayout, shot: ViewShot) {
  const direction = heading(shot), path = shot.spatialRoute?.cameraPath ?? [];
  const sceneIds = [shot.openingSceneId, shot.endSceneId].filter(Boolean);
  const spaces = layout.spaces.filter(s => !sceneIds.length || s.sceneIds.some(id => sceneIds.includes(id)));
  const portals = layout.anchors.filter(a => a.kind === 'portal' && spaces.some(s => s.id === a.spaceId));
  const targets = [
    ...layout.anchors.filter(a => spaces.some(s => s.id === a.spaceId)).map(a => ({ id: a.id, name: a.name, aliases: [a.name, ...(a.kind === 'portal' && portals.length === 1 ? ['门洞'] : [])], points: [{ x: a.x, y: a.y }, { x: a.x + a.width, y: a.y }, { x: a.x, y: a.y + a.height }, { x: a.x + a.width, y: a.y + a.height }] })),
    ...(shot.spatialRoute?.actors ?? []).map(a => ({ id: a.name, name: a.name, aliases: [a.name], points: [...point(a.openingSiteId), ...point(a.endingSiteId)] })),
  ];
  const claims = [shot.screenAction ?? '', shot.camera.composition, shot.spatialRoute?.note ?? ''].flatMap(text => text.split(/[，。；\n]/));
  return { direction, cameraPath: path, targets: targets.map(target => {
    const aliases = target.aliases.filter(alias => !targets.some(other => other.id !== target.id && other.aliases.includes(alias)));
    const direct = claims.filter(clause => !negative.test(clause) && !indirect.test(clause) && positive.test(clause) && aliases.some(alias => {
      const longerNames = targets.filter(other => other.id !== target.id).flatMap(other => other.aliases).filter(name => name.length > alias.length && name.includes(alias));
      return longerNames.reduce((text, name) => text.replaceAll(name, ''), clause).includes(alias);
    }));
    const sides = direct.flatMap(clause => aliases.flatMap(alias => {
      const match = new RegExp(`${escape(alias)}(?:位于|在)?画面(?:中心|中)?偏?(左|右)(?=[侧边半上下前后方部，。；\\s]|$)`).exec(clause)
        ?? new RegExp(`${escape(alias)}(?:位于|在)(?:画面)?(?:前景|中景|后景)偏?(左|右)(?=[侧边方部，。；\\s]|$)`).exec(clause)
        ?? new RegExp(`${escape(alias)}(?:位于|在)(?:画面)?(左|右)(?:侧|边|上|下|方)`).exec(clause)
        ?? new RegExp(`画面(左|右)(?:侧|边|前|后|上|下)?(?:为|是)${escape(alias)}`).exec(clause);
      return match ? [match[1]] : [];
    }));
    const projections = direction.status === 'explicit' ? path.flatMap(camera => target.points.map(p => ({ forward: (p.x - camera.x) * direction.x + (p.y - camera.y) * direction.y, right: (p.x - camera.x) * direction.y - (p.y - camera.y) * direction.x }))) : [];
    const worldFromFirstCamera = path.length ? [...new Set(target.points.map(p => `${p.x > path[0].x ? '东' : p.x < path[0].x ? '西' : ''}${p.y > path[0].y ? '北' : p.y < path[0].y ? '南' : ''}` || '同点'))] : [];
    return { id: target.id, name: target.name, claimed: direct.length > 0, sides, points: target.points, worldFromFirstCamera,
      forward: projections.length ? [Math.min(...projections.map(p => p.forward)), Math.max(...projections.map(p => p.forward))] : [],
      right: projections.length ? [Math.min(...projections.map(p => p.right)), Math.max(...projections.map(p => p.right))] : [] };
  }) };
}

export function spatialViewDiagnostics(layout: SceneSpatialLayout, shot: ViewShot): string[] {
  const evidence = spatialViewEvidence(layout, shot);
  const issues = evidence.targets.filter(t => t.claimed && t.forward.length).flatMap(t => {
    if (t.forward[1] < -1e-6) return [`按所声明方位的设计轴，${evidence.direction.status === 'explicit' ? evidence.direction.text : '镜头方向待核'}，但声明入画的「${t.name}」全部在所有机位光轴背面；相机路径坐标${JSON.stringify(evidence.cameraPath)}，目标起止点/设施边界${JSON.stringify(t.points)}，目标相对开拍机位世界方位${JSON.stringify(t.worldFromFirstCamera)}（x东/y北）。请依据实际点位重新推导取景方向或入画职责，不能改写人物/设施位置，也不能仅将错误方位改写成相邻方位来逃避矛盾`];
    if (t.sides.length && t.sides.every(side => side === '左') && t.right[0] > 1e-6 || t.sides.length && t.sides.every(side => side === '右') && t.right[1] < -1e-6) return [`「${t.name}」的明确画面左右声明与镜头光轴投影相反；世界东西不等于画面左右，请核对取景`];
    return [];
  });
  if (issues.length) issues.push(`同点位取景核对（仅二维前半平面/左右，不证明视野或遮挡；共同方向为空时核对背景是否必须入画、是否需要连续转向或退回策略，不自动选方向或改点）：${JSON.stringify({ together: spatialViewOptions(layout, shot), perTarget: evidence.targets.filter(t => t.claimed && t.points.length).map(t => ({ name: t.name, directions: spatialViewOptions(layout, shot, [t.id]).map(o => ({ direction: o.direction, side: o.targets[0].side })) })) })}`);
  return issues;
}

/** Alternatives for a rejected fixed-axis design, never corrections to the shot.
 * Require every declared endpoint/boundary to be strictly in front at every
 * camera site. This is deliberately stronger than the conservative veto. */
export function spatialViewOptions(layout: SceneSpatialLayout, shot: ViewShot, targetIds?: string[]) {
  const evidence = spatialViewEvidence(layout, shot);
  if (evidence.direction.status !== 'explicit' || !evidence.cameraPath.length) return [];
  const targets = evidence.targets.filter(t => t.claimed && t.points.length && (!targetIds || targetIds.includes(t.id)));
  if (!targets.length) return [];
  return Object.entries(bearings).flatMap(([direction, degrees]) => {
    const radians = degrees * Math.PI / 180, x = Math.sin(radians), y = Math.cos(radians);
    const projections = targets.map(t => {
      const points = evidence.cameraPath.flatMap(c => t.points.map(p => ({ forward: (p.x - c.x) * x + (p.y - c.y) * y, right: (p.x - c.x) * y - (p.y - c.y) * x })));
      return { target: t.name, inFront: points.every(p => p.forward > 1e-6), side: points.every(p => p.right < -1e-6) ? '左' : points.every(p => p.right > 1e-6) ? '右' : '跨轴或轴上' };
    });
    return projections.every(p => p.inFront) ? [{ direction, targets: projections.map(p => ({ name: p.target, side: p.side })) }] : [];
  });
}

export function assertSpatialView(layout: SceneSpatialLayout, shot: ViewShot): void {
  const issues = spatialViewDiagnostics(layout, shot);
  if (issues.length) throw new Error(issues.join('；'));
}
