import { z } from 'zod';
import type { ShootingStrategy } from '@/types/shot-planning';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';
import { spatialViewEvidence, spatialViewDiagnostics } from './scene-view';

export const openingViewSchema = z.object({
  direction: z.enum(['北', '北偏东', '东北', '东偏北', '东', '东偏南', '东南', '南偏东', '南', '南偏西', '西南', '西偏南', '西', '西偏北', '西北', '北偏西']),
  visibleCharacters: z.array(z.string().trim().min(1).max(800)),
}).strict();
export type OpeningView = z.infer<typeof openingViewSchema>;

/** Check explicit endpoint optical-axis statements only. Intermediate pans,
 * actor facing directions and unlabelled prose are not endpoint declarations. */
export function assertEndpointViewText(fields: Record<string, string>, opening?: OpeningView, ending?: OpeningView) {
  const directions = [...openingViewSchema.shape.direction.options].sort((a, b) => b.length - a.length).join('|');
  const pattern = new RegExp(`(?:(?:光轴|镜头|摄影机|相机)(?:方向)?(?:均)?(?:朝向?|面向|转向|为)|(?:连续)?(?:摇向|摇转至))正?(${directions})(?=[\\s，。；;、]|微俯|微仰|取景|拍摄|$)`, 'g');
  for (const [field, text] of Object.entries(fields)) {
    for (const clause of text.split(/[，。；;\n]/)) {
      for (const match of clause.matchAll(pattern)) {
        const prefix = clause.slice(0, match.index);
        const markers = [...prefix.matchAll(/开拍|起始|收尾|结束/g)];
        const marker = markers.at(-1)?.[0];
        if (!marker || /不|并非|不是|禁止|避免/.test(prefix.slice((markers.at(-1)?.index ?? 0) + marker.length))) continue;
        const endpoints = /(?:开拍|起始)(?:和|与|及)(?:收尾|结束)/.test(prefix) ? ['openingView', 'endingView'] as const : [/收尾|结束/.test(marker) ? 'endingView' : 'openingView'] as const;
        for (const endpoint of endpoints) {
          const expected = endpoint === 'endingView' ? ending : opening;
          if (expected && expected.direction !== match[1]) throw new Error(`${field}明确${marker}光轴${match[1]}与${endpoint}.${expected.direction}不一致；须由模型统一端点和生成文字，不自动替换方向`);
        }
      }
    }
  }
}

/** Only labelled, adjacent camera x/y pairs or labelled parenthesized pairs.
 * Unrecognized prose remains unresolved; never extract arbitrary prop numbers. */
export function explicitCameraPosition(value: string) {
  const label = '(?:取坐标|机位保持|机位坐标|摄影机坐标|相机坐标|坐标)';
  const xy = new RegExp(`${label}\\s*[:：]?\\s*x\\s*=\\s*(-?\\d+(?:\\.\\d+)?)\\s*[,，、]\\s*y\\s*=\\s*(-?\\d+(?:\\.\\d+)?)`, 'i').exec(value)
    ?? new RegExp(`(?:${label}|机位|摄影机|相机)\\s*[:：]?\\s*[（(]\\s*(-?\\d+(?:\\.\\d+)?)\\s*[,，]\\s*(-?\\d+(?:\\.\\d+)?)\\s*[）)]`).exec(value);
  return xy ? { x: Number(xy[1]), y: Number(xy[2]) } : undefined;
}

export function assertCameraIntentEndpoints(group: NonNullable<ShootingStrategy['coveragePlan']>[number], path: { x: number; y: number }[], groupIndex: number) {
  for (const [field, actual] of [['cameraStart', path[0]], ['cameraEnd', path.at(-1)]] as const) {
    const expected = explicitCameraPosition(group[field]);
    if (expected && actual && (expected.x !== actual.x || expected.y !== actual.y)) {
      throw new Error(`覆盖组${groupIndex}.${field}策略明确机位坐标${JSON.stringify(expected)}与摄影实际${JSON.stringify(actual)}不一致；不能默默换点。请按策略选择当前合法C，无法履行则返回strategy_conflict，不自动修改策略或点位`);
    }
  }
}

function endpointShot(route: ShotSpatialRoute, view: OpeningView, endpoint: 'opening' | 'ending', composition = '') {
  const actors = route.actors ?? [];
  const site = endpoint === 'opening' ? 'openingSiteId' : 'endingSiteId';
  const presence = endpoint === 'opening' ? 'leaves' : 'enters';
  if (new Set(view.visibleCharacters).size !== view.visibleCharacters.length || view.visibleCharacters.some(name =>
    !actors.some(a => a.name === name && a[site] && (a.presence === 'onsite' || a.presence === presence)))) {
    throw new Error(endpoint === 'opening' ? '开拍入画人物缺少实际开拍占位、重复或尚未入场；不能将后续入画者提前到openingView'
      : '收尾入画人物缺少实际收尾占位、重复或已离场；不能将已离场者写入endingView');
  }
  // This is a projection of explicit model input, not a new model proposal.
  // Both targets and camera are scoped to the selected instant only.
  return { camera: { shotSize: '全景' as const, lens: '', movement: '固定', composition, movePurpose: '', cameraZone: `镜头朝${view.direction}` },
    spatialRoute: { ...route, cameraPath: endpoint === 'opening' ? route.cameraPath.slice(0, 1) : route.cameraPath.slice(-1), note: '', actors: actors.filter(a => a[site])
      .map(a => ({ ...a, openingSiteId: a[site], endingSiteId: a[site] })) },
    screenAction: view.visibleCharacters.map(name => `${name}入画。`).join('') };
}

/** Only explicitly timed clauses. Commas inherit an endpoint; a new sentence
 * or an intermediate transition clears it. Never infer actor-relative left. */
export function endpointCompositionText(text: string, endpoint: 'opening' | 'ending') {
  const clauses: string[] = [];
  let scope: 'opening' | 'ending' | undefined;
  for (const part of text.split(/([，,。；;\n])/)) {
    if (/^[。；;\n]$/.test(part)) { scope = undefined; continue; }
    if (/^[，,]$/.test(part)) continue;
    const start = /^\s*(?:开拍|起始)/.test(part), end = /^\s*(?:收尾|结束时)/.test(part);
    if (start) scope = 'opening';
    else if (end) scope = 'ending';
    if (/随后|过程中|中途|摇转|转为|然后|^\s*随/.test(part)) scope = undefined;
    if (scope === endpoint) clauses.push(part);
  }
  return clauses.join('，');
}

export function endpointCompositionEvidence(layout: SceneSpatialLayout, route: ShotSpatialRoute, view: OpeningView, endpoint: 'opening' | 'ending', fields: Record<string, string>) {
  const composition = Object.values(fields).map(text => endpointCompositionText(text, endpoint)).join('；');
  // An endpoint declaration does not make a rolled/reflected/top-down camera a
  // normal upright direct view. Keep that existing unsupported-view boundary.
  const visualMode = Object.values(fields).join('；').match(/倒影|镜中|反射|监控画面|屏幕内|垂直俯拍|垂直顶拍|正俯|正上方|俯视90|鱼眼|360度|荷兰角|倒置|横滚/)?.[0];
  const shot = endpointShot(route, view, endpoint, [composition, visualMode].filter(Boolean).join('；'));
  return { composition, evidence: spatialViewEvidence(layout, shot), issues: spatialViewDiagnostics(layout, shot) };
}

export function assertEndpointComposition(layout: SceneSpatialLayout, route: ShotSpatialRoute, fields: Record<string, string>, opening?: OpeningView, ending?: OpeningView) {
  for (const [endpoint, view] of [['opening', opening], ['ending', ending]] as const) {
    if (!view) continue;
    const result = endpointCompositionEvidence(layout, route, view, endpoint, fields);
    if (result.issues.length) throw new Error(`${endpoint === 'opening' ? '开拍' : '收尾'}时点构图矛盾：${result.issues.join('；')}。只核明确时点左右/前后，不替模型改构图，不证明FOV或遮挡`);
  }
}

export function openingViewEvidence(layout: SceneSpatialLayout, route: ShotSpatialRoute, opening: OpeningView) {
  return spatialViewEvidence(layout, endpointShot(route, opening, 'opening'));
}

export function assertOpeningView(layout: SceneSpatialLayout, route: ShotSpatialRoute, opening: OpeningView) {
  const issues = spatialViewDiagnostics(layout, endpointShot(route, opening, 'opening'));
  if (issues.length) throw new Error(`开拍时点取景矛盾：${issues.join('；')}。仅核对开拍前半平面，不证明全程/FOV/动态遮挡`);
}

export function endingViewEvidence(layout: SceneSpatialLayout, route: ShotSpatialRoute, ending: OpeningView) {
  return spatialViewEvidence(layout, endpointShot(route, ending, 'ending'));
}

export function assertEndingView(layout: SceneSpatialLayout, route: ShotSpatialRoute, ending: OpeningView) {
  const issues = spatialViewDiagnostics(layout, endpointShot(route, ending, 'ending'));
  if (issues.length) throw new Error(`收尾时点取景矛盾：${issues.join('；')}。仅核对收尾前半平面，不证明全程/FOV/动态遮挡`);
}
