import type { ShotPlan, ShootingStrategy } from '@/types/shot-planning';
import { planningJsonKey } from './planning-json-key';
import type { OpeningView } from './shot-camera-contract';

const fields = { 景别: 'shotSize', 焦距: 'lens', 运镜: 'movement', 构图: 'composition', 机位说明: 'cameraZone', 摄影用途: 'movePurpose' } as const;
const sameValue = (a: unknown, b: unknown) => planningJsonKey(a) === planningJsonKey(b);
type CameraField = typeof fields[keyof typeof fields];
export interface CameraRevisionScope { targets: { shotIndex: number; fields: CameraField[] }[] }
type CameraSnapshot = Pick<ShotPlan['shots'][number], 'camera'> & { cameraPath: NonNullable<ShotPlan['shots'][number]['spatialRoute']>['cameraPath']; openingView?: OpeningView; endingView?: OpeningView; frameNote?: string; lookAtAnchorIds?: string[]; visibleCharacters?: string[] };

/** Only this explicit standalone syntax creates a field mask. No free-form
 * intent inference and no copying old values over model-generated values. */
export function cameraRevisionScope(previous: ShotPlan, feedback: string): CameraRevisionScope | undefined {
  const clauses = feedback.split(/[。；\n]/).map(c => c.trim());
  const requests = clauses.filter(c => c.startsWith('仅修改第'));
  if (!requests.length) return undefined;
  if (clauses.includes('保持摄影机位不变')) throw new Error('摄影字段定向修订与保持摄影机位不变的全字段冻结冲突，请明确修订范围');
  const targets: CameraRevisionScope['targets'] = [];
  for (const request of requests) {
    const match = /^仅修改第([1-9]\d*)镜的(.+)$/.exec(request);
    if (!match) throw new Error('摄影字段范围格式无效，请使用“仅修改第2镜的景别和焦距”独立短句');
    const shotIndex = Number(match[1]), names = match[2].split(/和|及|[、，,]/).map(n => n.trim());
    if (names.some(n => !Object.hasOwn(fields, n)) || new Set(names).size !== names.length) throw new Error('摄影字段范围含未知或重复字段，可选景别、焦距、运镜、构图、机位说明、摄影用途');
    if (shotIndex > previous.shots.length || targets.some(t => t.shotIndex === shotIndex)) throw new Error('摄影字段范围镜号越界或重复');
    targets.push({ shotIndex, fields: names.map(n => fields[n as keyof typeof fields]) });
  }
  if (previous.shots.some(s => !s.spatialRoute?.cameraPath.length || Object.values(fields).some(f => typeof s.camera[f] !== 'string'))) throw new Error('旧方案缺少完整摄影字段或实际机位路径，无法验证摄影字段范围');
  return { targets };
}

export function scopedCameraPrompt(previous: ShotPlan, scope?: CameraRevisionScope) {
  if (!scope) return '';
  return `\n【摄影字段定向修订，程序逐字段核对】仅允许以下镜号和camera字段改变：${JSON.stringify(scope.targets)}。未列出的镜头及摄影字段、全部实际cameraPath、取景note、lookAtAnchorIds、visibleCharacters、openingView、endingView和原文覆盖组保持原值；可改字段目标见人工意见。输出完整模型提案，不用省略字段，不由程序恢复旧值。若认为必须联动修改，说明冲突并停止，不擅自扩范围。旧摄影依据：${JSON.stringify(previous.shots.map((s, i) => ({ shotIndex: i + 1, camera: s.camera, cameraPath: s.spatialRoute?.cameraPath, note: s.spatialRoute?.note, lookAtAnchorIds: s.spatialRoute?.lookAtAnchorIds, openingView: previous.spatialProposal?.framing.groups[i]?.openingView, endingView: previous.spatialProposal?.framing.groups[i]?.endingView, visibleCharacters: previous.spatialProposal?.framing.groups[i]?.visibleCharacters })))}`;
}

export function assertScopedCameraGroups(previous: ShotPlan, strategy: ShootingStrategy, scope?: CameraRevisionScope) {
  if (scope && !sameValue(previous.shots.map(s => s.sourceIds), strategy.coveragePlan?.map(g => g.sourceIds))) throw new Error('摄影字段定向修订不能改变原文覆盖组，请保留原分组');
}

export function assertScopedCameras(previous: ShotPlan, next: CameraSnapshot[], scope?: CameraRevisionScope) {
  if (!scope) return;
  if (next.length !== previous.shots.length) throw new Error('摄影字段定向修订不能改变镜头数量');
  const drift: { shotIndex: number; field: string; before: unknown; after: unknown }[] = [];
  next.forEach((shot, i) => {
    const before = previous.shots[i], allowed = scope.targets.find(t => t.shotIndex === i + 1)?.fields ?? [];
    for (const field of Object.values(fields)) if (!allowed.includes(field) && !sameValue(before.camera[field], shot.camera[field])) drift.push({ shotIndex: i + 1, field: `camera.${field}`, before: before.camera[field], after: shot.camera[field] });
    if (!sameValue(before.spatialRoute?.cameraPath, shot.cameraPath)) drift.push({ shotIndex: i + 1, field: 'cameraPath', before: before.spatialRoute?.cameraPath, after: shot.cameraPath });
    for (const [field, oldValue, newValue] of [
      ['note', before.spatialRoute?.note, shot.frameNote], ['lookAtAnchorIds', before.spatialRoute?.lookAtAnchorIds, shot.lookAtAnchorIds],
      ['visibleCharacters', previous.spatialProposal?.framing.groups[i]?.visibleCharacters, shot.visibleCharacters],
      ['openingView', previous.spatialProposal?.framing.groups[i]?.openingView, shot.openingView],
      ['endingView', previous.spatialProposal?.framing.groups[i]?.endingView, shot.endingView],
    ] as const) if (!sameValue(oldValue, newValue)) drift.push({ shotIndex: i + 1, field, before: oldValue, after: newValue });
  });
  if (drift.length) throw new Error(`摄影字段定向修订出现未允许变化：${JSON.stringify(drift)}；只修允许字段，不能挪机位或重写其他摄影设置`);
}
