import { z } from 'zod';
import { axisTextEditsSchema, axisSceneFields as sceneFields, axisSourceScene, compileEndAxis, applyUniqueAxisTextEdits } from './end-axis-revision';
import { compileStrategyCamera, assertFixedAxisText } from './strategy-camera-intent';
import type { ShotPlan } from '@/types/shot-planning';

const textEdits = axisTextEditsSchema;
const schema = z.object({ version: z.literal('fixed-axis-patch-v1'), groupIndex: z.number().int().positive(), textEdits }).strict();

export function fixedAxisScope(previous: ShotPlan, feedback: string) {
  const clauses = feedback.split(/[。；\n]/).map(s => s.trim()), requests = clauses.filter(s => s.startsWith('仅将第'));
  if (!requests.length) return undefined;
  const match = requests.length === 1 && /^仅将第([1-9]\d*)镜改为固定光轴$/.exec(requests[0]);
  if (!match || clauses.includes('保持摄影机位不变')) throw new Error('固定光轴范围无效或与全部摄影字段冻结冲突');
  const index = Number(match[1]), group = previous.strategy.coveragePlan?.[index - 1], intent = group?.cameraIntent;
  const frame = previous.spatialProposal?.framing.groups[index - 1];
  if (previous.strategy.cameraContract !== 'camera-intent-v1' || !intent || !frame?.openingView || !frame.endingView
    || intent.path.length !== 1 || intent.start.x !== intent.end.x || intent.start.y !== intent.end.y
    || intent.start.direction !== intent.end.direction || !previous.shots[index - 1]) throw new Error('固定光轴修订须有同方向固定机位的结构化旧依据；其他变化须另行设计');
  return index;
}

export function fixedAxisPrompt(previous: ShotPlan, groupIndex: number, feedback: string, source: string) {
  return `你是固定光轴修订员。仅将第${groupIndex}镜由起止方向相同但中间摇转，改成全程固定光轴。保持原方向/机位/焦距/景别/机高/人物/布局/原文分组/对白动作顺序/时长及逐拍数字不变。程序将本组cameraIntent.axisMode声明为fixed并编译策略route，其余结构不变。只输出严格补丁，每个before为对应旧字段唯一逐字子串，after只联动本次拍法与被指出的可辨性说明。不能新增人物表演、站位、伞尺寸或门扇时序，不能以人体矩形落框证明动态遮挡、手部或伞面可辨。若无法保持原条件，报告冲突，不扩范围。
允许字段strategy.occlusion/frame.note/camera.movement/camera.composition/camera.cameraZone/screenAction，以及目标镜实际原文唯一所属场次的scene.viewpoint/scene.coverage。场次说明已有正确部分逐字保留；若同场其他镜仍需摇镜，不能把其他镜也说成全程固定。不改performanceRhythm或cutPolicy。固定光轴不能再写摇转跟拍，也不能将条件包络写成实片已过；交接原文动作及台词全部保留。只输出JSON：{"version":"fixed-axis-patch-v1","groupIndex":${groupIndex},"textEdits":[{"field":"camera.movement","before":"唯一旧子串","after":"新子串"}]}。
【修订意见】${feedback}
【原文】${source}
【只读原方案及条件】${JSON.stringify({ strategy: previous.strategy, shots: previous.shots, spatialProposal: previous.spatialProposal, previsConditions: previous.previsConditions })}`;
}

export function compileFixedAxis(content: string, previous: ShotPlan, groupIndex: number) {
  fixedAxisScope(previous, `仅将第${groupIndex}镜改为固定光轴`);
  const patch = schema.parse(JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')));
  if (patch.groupIndex !== groupIndex) throw new Error('固定光轴patch镜号不符合范围');
  const direction = previous.strategy.coveragePlan![groupIndex - 1].cameraIntent!.start.direction;
  const cameraEdits = patch.textEdits.filter(e => !e.field.startsWith('scene.'));
  const revised = cameraEdits.length ? compileEndAxis(JSON.stringify({ ...patch, textEdits: cameraEdits, version: 'end-axis-patch-v1', direction }), previous, groupIndex) : structuredClone(previous);
  if (patch.textEdits.some(e => e.field.startsWith('scene.'))) {
    const scene = axisSourceScene(revised, groupIndex);
    for (const field of sceneFields) {
      const key = field === 'scene.viewpoint' ? 'viewpoint' : 'coverage';
      scene[key] = applyUniqueAxisTextEdits(scene[key], patch.textEdits.filter(e => e.field === field), field);
    }
  }
  const group = revised.strategy.coveragePlan![groupIndex - 1];
  group.cameraIntent!.axisMode = 'fixed';
  Object.assign(group, compileStrategyCamera(group.cameraIntent!));
  assertFixedAxisText(group.cameraIntent!, revised.spatialProposal!.framing.groups[groupIndex - 1].camera.movement, 'camera.movement');
  return revised;
}
