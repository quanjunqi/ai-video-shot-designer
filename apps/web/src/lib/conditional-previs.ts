import { z } from 'zod';
import { openingViewEvidence, endingViewEvidence } from './shot-camera-contract';
import { planningJsonKey } from './planning-json-key';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';
import type { FrameProposal } from './shot-spatial-proposal';

const positive = z.number().finite().positive();
export const previsConditionsSchema = z.object({ version: z.literal('conditional-design-v1'), assumption: z.string().trim().min(1),
  metersPerUnit: positive, sensorWidthMm: positive, aspectRatio: positive, actorHeightMeters: positive, actorHalfWidthMeters: positive,
  cameraHeightsMeters: z.array(positive).min(1), walkingSpeedMps: z.tuple([positive, positive]),
}).strict().refine(v => v.walkingSpeedMps[0] <= v.walkingSpeedMps[1], '步速范围顺序错误');
export type PrevisConditions = z.infer<typeof previsConditionsSchema>;

/** Rectilinear, level-camera billboard model only. Every value is a declared
 * design condition, never an inferred measurement or dynamic visibility proof. */
export function conditionalFraming(layout: SceneSpatialLayout, route: ShotSpatialRoute, frame: FrameProposal['groups'][number], conditions: PrevisConditions, groupIndex: number) {
  const c = previsConditionsSchema.parse(conditions), cameraHeight = c.cameraHeightsMeters[groupIndex - 1];
  if (cameraHeight === undefined) throw new Error(`条件预演缺少第${groupIndex}镜的相机高度，不能猜测`);
  const lens = /^\s*(\d+(?:\.\d+)?)\s*mm\s*$/i.exec(frame.camera.lens);
  const focal = lens ? Number(lens[1]) : 0;
  const basis = planningJsonKey({ layout, route, frame, conditions: c, groupIndex });
  if (!(focal > 0)) return { basis, status: 'unresolved' as const, reason: '焦距不是明确正数mm，不推断实际画幅', endpoints: [] };
  const sensorHeight = c.sensorWidthMm / c.aspectRatio;
  const endpoints = (['opening', 'ending'] as const).map(endpoint => {
    const view = endpoint === 'opening' ? frame.openingView : frame.endingView;
    if (!view) return { endpoint, status: 'unresolved' as const, targets: [] };
    const evidence = endpoint === 'opening' ? openingViewEvidence(layout, route, view) : endingViewEvidence(layout, route, view);
    if (evidence.direction.status !== 'explicit') return { endpoint, status: 'unresolved' as const, targets: [] };
    return { endpoint, status: 'conditional' as const, targets: view.visibleCharacters.map(name => {
      const t = evidence.targets.find(t => t.id === name), depth = (t?.forward[0] ?? 0) * c.metersPerUnit;
      const right = (t?.right[0] ?? 0) * c.metersPerUnit;
      if (!(depth > 1e-6)) return { name, status: 'behind_or_on_axis' as const, depthMeters: depth };
      const x = right * 2 * focal / (depth * c.sensorWidthMm), halfWidth = c.actorHalfWidthMeters * 2 * focal / (depth * c.sensorWidthMm);
      const bottom = -cameraHeight * 2 * focal / (depth * sensorHeight), top = (c.actorHeightMeters - cameraHeight) * 2 * focal / (depth * sensorHeight);
      return { name, status: 'conditional' as const, depthMeters: depth, centerX: x, left: x - halfWidth, right: x + halfWidth, bottom, top,
        centerOutsideHorizontalFrame: Math.abs(x) > 1 + 1e-6,
        wholeBodyFits: x - halfWidth >= -1 - 1e-6 && x + halfWidth <= 1 + 1e-6 && bottom >= -1 - 1e-6 && top <= 1 + 1e-6 };
    }) };
  });
  return { basis, status: 'conditional' as const, horizontalFovDegrees: 2 * Math.atan(c.sensorWidthMm / (2 * focal)) * 180 / Math.PI, endpoints,
    limitation: '设计尺度、传感器、水平光轴和人物面向相机的矩形包络假设；不求解俯仰、真实人体/遮挡、门扇、伞面或模型执行效果' };
}

/** Endpoint chord is a declared straight-path scenario, not measured travel. */
export function conditionalMotionTiming(input: { from: { x: number; y: number }; to: { x: number; y: number }; budgetSeconds: number; extraActionSeconds: [number, number] }, conditions: PrevisConditions) {
  const c = previsConditionsSchema.parse(conditions), extra = input.extraActionSeconds;
  if (!Number.isFinite(input.budgetSeconds) || input.budgetSeconds < 0 || extra.some(n => !Number.isFinite(n) || n < 0) || extra[0] > extra[1]
    || ![input.from.x, input.from.y, input.to.x, input.to.y].every(Number.isFinite)) throw new Error('条件动作预算或范围无效');
  const distanceMeters = Math.hypot(input.to.x - input.from.x, input.to.y - input.from.y) * c.metersPerUnit;
  const minSeconds = distanceMeters / c.walkingSpeedMps[1] + extra[0], maxSeconds = distanceMeters / c.walkingSpeedMps[0] + extra[1];
  return { basis: planningJsonKey({ input, conditions: c }), distanceMeters, minSeconds, maxSeconds, budgetSeconds: input.budgetSeconds,
    status: input.budgetSeconds < minSeconds ? 'outside_assumed_range' as const : input.budgetSeconds >= maxSeconds ? 'within_assumed_range' as const : 'depends_on_execution' as const,
    limitation: '按起止直线、显式步速范围与附加动作串行验算；未实测路径、并行、门扇或伞骨，不改原时长，不证明实际通过' };
}

export function assertConditionalFraming(report: ReturnType<typeof conditionalFraming>, shotSize: string) {
  if (report.status === 'unresolved' || report.endpoints.some(e => e.status === 'unresolved')) throw new Error('显式条件预演尚缺焦距或端点依据，不能当成已验证');
  const conflicts = report.endpoints.flatMap(e => e.targets.filter(t => t.status !== 'conditional' || t.centerOutsideHorizontalFrame
    || (shotSize === '全景' && !t.wholeBodyFits)).map(t => ({ endpoint: e.endpoint, ...t })));
  if (conflicts.length) throw new Error(`显式设计条件下取景越界：${JSON.stringify(conflicts)}。按原条件重核焦距/光轴/景别，不挪人物或伪改条件；只是所声明水平光轴矩形模型的冲突，非实片不可拍证明`);
}

/** At a fixed level-camera geometry all normalized rectangle coordinates scale
 * linearly with focal length. This is input evidence, never a selected lens or
 * a correction to a returned frame. Reuse the delivery check's exact model. */
export function conditionalLensEvidence(layout: SceneSpatialLayout, route: ShotSpatialRoute, frame: FrameProposal['groups'][number], conditions: PrevisConditions, groupIndex: number) {
  const report = conditionalFraming(layout, route, { ...frame, camera: { ...frame.camera, lens: '1mm' } }, conditions, groupIndex);
  const endpoints = report.endpoints.map(endpoint => ({ endpoint: endpoint.endpoint, status: endpoint.status,
    targets: endpoint.targets.map(target => {
      if (target.status !== 'conditional') return { name: target.name, status: target.status };
      const extent = Math.max(Math.abs(target.left), Math.abs(target.right), Math.abs(target.bottom), Math.abs(target.top));
      return { name: target.name, status: target.status, depthMeters: target.depthMeters,
        maximumFullBodyFocalMm: 1 / extent };
    }),
  }));
  const targets = endpoints.flatMap(endpoint => endpoint.targets);
  const resolved = endpoints.length === 2 && endpoints.every(endpoint => endpoint.status === 'conditional' && endpoint.targets.length > 0)
    && targets.every(target => 'maximumFullBodyFocalMm' in target && Number.isFinite(target.maximumFullBodyFocalMm));
  return { status: resolved ? 'conditional' as const : 'unresolved' as const, endpoints,
    ...(resolved ? { maximumFullBodyFocalMm: Math.min(...targets.flatMap(target => 'maximumFullBodyFocalMm' in target ? [target.maximumFullBodyFocalMm] : [])) } : {}),
    limitation: '仅固定端点、水平光轴和显式矩形/高度的全身上限；1mm是线性计算基准，绝不是选用焦距。未求解俯仰/动态遮挡/手部或伞面可辨性，无合理镜头时应重订策略，不用极端焦距或降级景别掩盖矛盾。' };
}
