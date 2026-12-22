import { z } from 'zod';
import { spatialPointSchema } from './scene-spatial';
import { openingViewSchema } from './shot-camera-contract';
import { spatialSiteOptions } from './scene-occupancy';
import { planningJsonKey } from './planning-json-key';
import { cameraIntentOptions } from './shooting-strategy-context';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

const endpointSchema = spatialPointSchema.extend(openingViewSchema.shape).strict();
export const strategyCameraIntentSchema = z.object({ start: endpointSchema, end: endpointSchema,
  path: z.array(spatialPointSchema.strict()).min(1).max(20), axisMode: z.literal('fixed').optional() }).strict();
export type StrategyCameraIntent = z.infer<typeof strategyCameraIntentSchema>;

/** Compatibility text is a deterministic projection, never a second proposal. */
export function compileStrategyCamera(intent: StrategyCameraIntent) {
  const describe = (p: StrategyCameraIntent['start'], label: string) => `机位坐标(${p.x},${p.y})，${label}镜头朝${p.direction}，${label}入画人物${JSON.stringify(p.visibleCharacters)}`;
  return { cameraStart: describe(intent.start, '开拍'), cameraEnd: describe(intent.end, '收尾'),
    route: `${intent.path.length === 1 ? '固定摄影机位置' : '连续摄影机路径'}${JSON.stringify(intent.path)}，${intent.axisMode === 'fixed' ? `全程固定光轴朝${intent.start.direction}，不摇转` : `光轴从${intent.start.direction}到${intent.end.direction}`}` };
}

export function assertStrategyCameraIntent(intent: StrategyCameraIntent, layout: SceneSpatialLayout, groupIndex: number) {
  assertFixedAxisGeometry(intent);
  const samePoint = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x === b.x && a.y === b.y;
  if (!samePoint(intent.start, intent.path[0]) || !samePoint(intent.end, intent.path.at(-1)!)) throw new Error(`覆盖组${groupIndex}cameraIntent.path首末点与start/end不一致，不自动补路径`);
  if ([intent.start, intent.end].some(p => new Set(p.visibleCharacters).size !== p.visibleCharacters.length)) throw new Error(`覆盖组${groupIndex}cameraIntent端点入画人物重复`);
  const cameras = spatialSiteOptions(layout).filter(s => s.role === 'camera');
  const sites = intent.path.map(p => cameras.find(c => samePoint(c, p)));
  const recovery = () => `。本次返回布局的同版无编号机位表：${JSON.stringify(cameraIntentOptions(layout))}。仅保持该布局时从position选择坐标、按nextPositions连接；修改布局后本表失效，须重新计算。保留原文入画职责，不自动换点；此表不证明FOV或动态遮挡`;
  if (sites.some(s => !s)) throw new Error(`覆盖组${groupIndex}cameraIntent.path包含当前布局不存在的摄影机坐标，不自动换点${recovery()}`);
  for (let i = 1; i < sites.length; i++) if (sites[i]!.id === sites[i - 1]!.id || !sites[i - 1]!.nextCameraIds?.includes(sites[i]!.id)) {
    throw new Error(`覆盖组${groupIndex}cameraIntent.path相邻点不在当前可连接机位表，不自动绕路或删点${recovery()}`);
  }
}

function assertFixedAxisGeometry(intent: StrategyCameraIntent) {
  if (intent.axisMode === 'fixed' && (intent.path.length !== 1 || intent.start.direction !== intent.end.direction
    || intent.start.x !== intent.end.x || intent.start.y !== intent.end.y)) throw new Error('固定光轴须为单一固定机位及相同起止方向，不自动改路径或终向');
}

/** Narrow contradiction guard, not a general motion-language interpreter. */
export function assertFixedAxisText(intent: StrategyCameraIntent, value: string, label: string) {
  if (intent.axisMode !== 'fixed') return;
  assertFixedAxisGeometry(intent);
  const conflict = value.split(/[，。；\n]|但是|但|而是|却|\bbut\b/i).some(clause => Array.from(clause.matchAll(/摇转|摇镜|摇摄|摇向|摇到|摇回|摇动|推镜|拉镜|移镜|移动|位移|跟拍|跟随|pan\b|tilt\b|dolly\b/gi))
    .some(match => !/(?:不|未|无|禁止|避免|取消|无需|不得|不要|no\s|without\s)[^，。；\n]{0,18}$/i.test(clause.slice(0, match.index))));
  if (conflict) throw new Error(`固定光轴与${label}中的运镜声明矛盾，不自动删除摇转文字`);
}

export function assertStrategyFrameIntent(intent: StrategyCameraIntent, route: ShotSpatialRoute, opening?: z.infer<typeof openingViewSchema>, ending?: z.infer<typeof openingViewSchema>) {
  assertFixedAxisGeometry(intent);
  if (planningJsonKey(route.cameraPath) !== planningJsonKey(intent.path)) throw new Error('摄影实际cameraPath偏离策略cameraIntent.path，不自动换点；无法履行须报告strategy_conflict');
  for (const [label, expected, actual] of [['openingView', intent.start, opening], ['endingView', intent.end, ending]] as const) {
    if (!actual || actual.direction !== expected.direction || planningJsonKey([...actual.visibleCharacters].sort()) !== planningJsonKey([...expected.visibleCharacters].sort())) {
      throw new Error(`摄影${label}偏离策略cameraIntent的端点方向或入画职责；应为${JSON.stringify({ direction: expected.direction, visibleCharacters: expected.visibleCharacters })}，实际${JSON.stringify(actual)}；不自动修复模型结果`);
    }
  }
}
