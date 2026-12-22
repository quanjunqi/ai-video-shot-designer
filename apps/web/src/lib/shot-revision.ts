import type { ShotPlan, ShootingStrategy } from '@/types/shot-planning';
import { planningJsonKey } from './planning-json-key';
import { samePhysicalSet } from './shot-spatial-continuity';

type BeforeAfter = { field: string; before: unknown; after: unknown };
export interface ShotRevisionComparison {
  previousPlanId: string;
  baselineKey: string;
  shotCountBefore: number;
  shotCountAfter: number;
  sourceGroupsChanged: boolean;
  layoutGeometryChanged: boolean;
  layoutTextChanged: boolean;
  changes: BeforeAfter[];
}

/** Exclude prose only when reporting geometric change. IDs, source ownership,
 * dimensions and sight-blocking properties remain part of the comparison. */
function geometry(strategy?: ShootingStrategy) {
  const layout = strategy?.spatialLayout;
  return layout ? { ...layout, assumptions: undefined, siteSelection: undefined,
    spaces: layout.spaces.map(space => ({ ...space, name: undefined })),
    anchors: layout.anchors.map(anchor => ({ ...anchor, note: undefined })),
    floorAreas: layout.floorAreas?.map(area => ({ ...area, note: undefined })) } : null;
}
const changed = (a: unknown, b: unknown) => planningJsonKey(a) !== planningJsonKey(b);

/** Bounded leaf differences make preservation failures actionable without
 * rewriting the proposal or misreporting a name change as a moved wall. */
function layoutDifferences(before: unknown, after: unknown, path = 'spatialLayout', result: BeforeAfter[] = []): BeforeAfter[] {
  if (result.length >= 8 || !changed(before, after)) return result;
  if (before && after && typeof before === 'object' && typeof after === 'object' && Array.isArray(before) === Array.isArray(after)) {
    const left = Object.entries(before), right = Object.entries(after);
    for (const key of new Set([...left, ...right].map(([key]) => key))) {
      layoutDifferences(left.find(([k]) => k === key)?.[1], right.find(([k]) => k === key)?.[1], `${path}.${key}`, result);
    }
  } else result.push({ field: path, before, after });
  return result;
}

function layoutText(strategy?: ShootingStrategy) {
  const layout = strategy?.spatialLayout;
  return layout ? { assumptions: layout.assumptions, spaces: layout.spaces.map(({ id, name }) => ({ id, name })), anchors: layout.anchors.map(({ id, note }) => ({ id, note })),
    floorAreas: layout.floorAreas?.map(({ id, note }) => ({ id, note })) } : null;
}

/** Recognize only explicit standalone preservation clauses, not arbitrary
 * feedback intent. Ambiguous or conflicting requests stay with human review. */
export function preservesActorPositions(feedback: string) {
  const clauses = feedback.split(/[，。；、\n]/).map(c => c.trim());
  const preserve = /^(?:不挪人|不移动人物|不要移动人物|不改变人物站位|不要改变人物站位|人物站位不变|保持人物站位不变|保留原人物站位|保留人物站位)$/;
  const redesign = /^(?:可以|允许|请|需要)(?:挪动人物|挪人|重新安排人物站位|调整人物站位)/;
  return clauses.some(c => preserve.test(c)) && !clauses.some(c => redesign.test(c));
}

export function actorPreservationPrompt(previous: ShotPlan, feedback: string) {
  if (!preservesActorPositions(feedback)) return '';
  if (previous.shots.some(shot => !shot.spatialRoute?.actors)) throw new Error('旧方案缺少人物占位依据，无法验证不挪人；请先核对原占位');
  return `\n【明确保留人物占位】本次修订明确不移动人物。下列是旧方案已经编译的起止点，不是示例；按本版候选表选择同坐标A编号，不得另选附近点。人物在场状态/站位发生变化会在独立审阅前被拒绝，不由程序恢复旧值。${JSON.stringify(previous.shots.map((shot, index) => ({ shotIndex: index + 1, actors: shot.spatialRoute?.actors?.map(({ name, presence, openingSiteId, endingSiteId }) => ({ name, presence, openingSiteId, endingSiteId })) })))}`;
}

export function assertActorPreservation(previous: ShotPlan, next: Pick<ShotPlan, 'shots' | 'strategy'>, feedback: string) {
  if (!preservesActorPositions(feedback)) return;
  actorPreservationPrompt(previous, feedback);
  const comparison = compareShotRevision(previous, next);
  if (comparison.shotCountBefore !== comparison.shotCountAfter || comparison.sourceGroupsChanged) throw new Error('明确保留人物站位时镜头/事件分组变化，无法逐镜核对；请保留原分组或明确修订要求');
  const drift = comparison.changes.filter(c => c.field.endsWith('.actorPositions')
    || (c.field.endsWith('.openingSceneId') || c.field.endsWith('.endSceneId'))
    && !(previous.strategy?.spatialLayout && typeof c.before === 'string' && typeof c.after === 'string'
      && samePhysicalSet(previous.strategy.spatialLayout, c.before, c.after)));
  if (drift.length) throw new Error(`本次明确不挪人，但人物占位或所在空间被改变：${JSON.stringify(drift)}。请模型保留原点位，不能用相同的站位文字掩盖坐标变化`);
}

/** Only explicit standalone clauses activate these constraints. Corrections to
 * the geometry itself require removing that preservation instruction. */
export function preserves(feedback: string, subject: string) {
  return feedback.split(/[，。；\n]/).some(clause => clause.trim() === `保持${subject}不变`);
}

export function photographyPreservationPrompt(previous: ShotPlan, feedback: string, scopedCamera = false) {
  const layout = preserves(feedback, '共享布局'), camera = preserves(feedback, '摄影机位');
  if (!layout && !camera) return '';
  if (layout && !previous.strategy?.spatialLayout) throw new Error('旧方案缺少共享布局，无法验证保留要求');
  if (camera && previous.shots.some(shot => !shot.spatialRoute?.cameraPath?.length)) throw new Error('旧方案缺少实际机位路径，无法验证保留要求');
  const constraints = [
    layout ? '共享布局几何不变，不扩大地面或移动固定锚点。' : '',
    camera ? '摄影字段、实际机位路径与原文覆盖组不变，不另选附近机位。'
      : scopedCamera ? '摄影字段与实际机位路径遵从另附定向修订范围，不能重选C机位或改动未允许字段。'
        : '本次未要求冻结摄影机位，可按修订意见重新选择C机位、光轴及真实连续运镜；不能挪人或改剧情迁就摄影。',
  ].join('');
  return `\n【明确保留摄影依据】以下是本次要求不变的已编译依据，不是示例；${constraints}输出仍由模型完整给出，程序不会替你恢复旧值。${JSON.stringify({
    ...(layout ? { spatialLayout: previous.strategy?.spatialLayout } : {}),
    ...(camera ? { cameras: previous.shots.map(shot => ({ camera: shot.camera, cameraPath: shot.spatialRoute?.cameraPath })) } : {}),
  })}`;
}

export function assertPhotographyPreservation(previous: ShotPlan, next: { strategy?: ShootingStrategy; shots?: ShotPlan['shots'] }, feedback: string) {
  photographyPreservationPrompt(previous, feedback);
  if (preserves(feedback, '共享布局') && changed(geometry(previous.strategy), geometry(next.strategy))) throw new Error(`明确保持共享布局不变，但受保护字段变化（含布局几何、身份及关联）；实际差异（最多8项）${JSON.stringify(layoutDifferences(geometry(previous.strategy), geometry(next.strategy)))}。只修所列差异，不把名称变化当坐标移动；保留原布局，程序不恢复模型值`);
  if (preserves(feedback, '摄影机位') && next.shots) {
    const comparison = compareShotRevision(previous, { ...next, shots: next.shots });
    if (comparison.shotCountBefore !== comparison.shotCountAfter || comparison.sourceGroupsChanged
      || comparison.changes.some(c => /\.(?:camera|cameraPath)$/.test(c.field))) throw new Error('明确保持摄影机位不变，但摄影字段、实际机位路径或事件分组已改变；不能用相同机位文字掩盖坐标变化');
  }
}

/** The independent reviewer cannot verify preservation without the baseline.
 * Report deterministic deltas; do not copy old values over the model result. */
export function compareShotRevision(previous: ShotPlan, next: Pick<ShotPlan, 'shots' | 'strategy'> & Partial<Pick<ShotPlan, 'spatialProposal'>>): ShotRevisionComparison {
  const changes: BeforeAfter[] = [];
  const compare = (field: string, before: unknown, after: unknown) => { if (changed(before, after)) changes.push({ field, before, after }); };
  for (let i = 0; i < Math.max(previous.shots.length, next.shots.length); i++) {
    const before = previous.shots[i], after = next.shots[i];
    for (const key of ['camera', 'sourceIds', 'observationRefs', 'sourceLocations', 'openingSceneId', 'endSceneId', 'screenAction', 'durationSeconds', 'timingReason', 'timingPlan'] as const) compare(`shots.${i}.${key}`, before?.[key], after?.[key]);
    compare(`shots.${i}.cameraPath`, before?.spatialRoute?.cameraPath, after?.spatialRoute?.cameraPath);
    if (previous.spatialProposal && next.spatialProposal) compare(`shots.${i}.frameEndpoints`,
      { opening: previous.spatialProposal.framing.groups[i]?.openingView, ending: previous.spatialProposal.framing.groups[i]?.endingView },
      { opening: next.spatialProposal.framing.groups[i]?.openingView, ending: next.spatialProposal.framing.groups[i]?.endingView });
    const marks = (shot: typeof before) => shot?.spatialRoute?.actors?.map(({ name, presence, openingSiteId, endingSiteId }) => ({ name, presence, openingSiteId, endingSiteId })).sort((a, b) => a.name.localeCompare(b.name));
    compare(`shots.${i}.actorPositions`, marks(before), marks(after));
  }
  if (changed(geometry(previous.strategy), geometry(next.strategy))) compare('strategy.layoutGeometry', geometry(previous.strategy), geometry(next.strategy));
  compare('strategy.siteSelection', previous.strategy?.spatialLayout?.siteSelection, next.strategy?.spatialLayout?.siteSelection);
  compare('strategy.performanceRhythm', previous.strategy?.scenes.map(s => s.performanceRhythm), next.strategy?.scenes.map(s => s.performanceRhythm));
  compare('strategy.coverageOcclusion', previous.strategy?.coveragePlan?.map(g => g.occlusion), next.strategy?.coveragePlan?.map(g => g.occlusion));
  compare('strategy.cameraIntents', previous.strategy?.coveragePlan?.map(g => g.cameraIntent), next.strategy?.coveragePlan?.map(g => g.cameraIntent));
  return { previousPlanId: previous.id, baselineKey: planningJsonKey([previous.basis, previous.strategy, previous.shots]),
    shotCountBefore: previous.shots.length, shotCountAfter: next.shots.length,
    sourceGroupsChanged: changed(previous.shots.map(s => s.sourceIds), next.shots.map(s => s.sourceIds)),
    layoutGeometryChanged: changed(geometry(previous.strategy), geometry(next.strategy)),
    layoutTextChanged: changed(layoutText(previous.strategy), layoutText(next.strategy)), changes };
}
