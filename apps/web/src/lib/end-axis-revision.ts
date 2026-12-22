import { z } from 'zod';
import { openingViewSchema } from './shot-camera-contract';
import { compileStrategyCamera } from './strategy-camera-intent';
import type { ShotPlan } from '@/types/shot-planning';

const cameraFields = ['strategy.occlusion', 'frame.note', 'camera.movement', 'camera.composition', 'camera.cameraZone', 'screenAction'] as const;
export const axisSceneFields = ['scene.viewpoint', 'scene.coverage'] as const;
const fields = [...cameraFields, ...axisSceneFields] as const;
export const axisTextEditsSchema = z.array(z.object({ field: z.enum(fields), before: z.string().min(1).max(1200), after: z.string().min(1).max(1200) }).strict()).min(1).max(20);
/** Source ownership, never the physical space reached at the end of a shot. */
export function axisSourceScene(previous: ShotPlan, groupIndex: number) {
  const shot = previous.shots[groupIndex - 1];
  const scenes = [...new Set(shot?.sourceLocations?.filter(s => shot.sourceIds.includes(s.sourceId)).map(s => s.sceneId))];
  if (scenes.length !== 1) throw new Error('光轴场次说明缺少唯一原文场次归属，不能按收尾空间猜测');
  const scene = previous.strategy.scenes.find(s => s.sceneId === scenes[0]);
  if (!scene) throw new Error('光轴场次说明没有匹配的原文场次策略');
  return scene;
}
export function applyUniqueAxisTextEdits(original: string, edits: { before: string; after: string }[], label: string) {
  const ranges = edits.map(edit => {
    const start = original.indexOf(edit.before);
    if (start < 0 || original.indexOf(edit.before, start + 1) >= 0) throw new Error(`${label}的before必须唯一逐字匹配旧文本，不猜测或全局替换`);
    return { ...edit, start, end: start + edit.before.length };
  }).sort((a, b) => a.start - b.start);
  if (ranges.some((edit, i) => i > 0 && edit.start < ranges[i - 1].end)) throw new Error('光轴文本edit重复或重叠');
  let updated = original;
  for (const edit of [...ranges].reverse()) updated = updated.slice(0, edit.start) + edit.after + updated.slice(edit.end);
  return updated;
}
const patchSchema = z.object({ version: z.literal('end-axis-patch-v1'), groupIndex: z.number().int().positive(), direction: openingViewSchema.shape.direction,
  textEdits: axisTextEditsSchema,
}).strict();

export function endAxisScope(previous: ShotPlan, feedback: string) {
  const requests = feedback.split(/[。；\n]/).map(s => s.trim()).filter(s => s.startsWith('仅调整第'));
  if (!requests.length) return undefined;
  if (feedback.split(/[。；\n]/).some(s => s.trim() === '保持摄影机位不变')) throw new Error('收尾光轴调整与全部摄影字段冻结冲突，请明确范围');
  const match = requests.length === 1 && /^仅调整第([1-9]\d*)镜的收尾光轴$/.exec(requests[0]);
  if (!match) throw new Error('收尾光轴范围无效，请使用“仅调整第2镜的收尾光轴”独立短句');
  const groupIndex = Number(match[1]), group = previous.strategy.coveragePlan?.[groupIndex - 1];
  if (!group || groupIndex > previous.shots.length) throw new Error('收尾光轴镜号越界');
  if (previous.strategy.cameraContract !== 'camera-intent-v1' || !group.cameraIntent || !previous.spatialProposal?.framing.groups[groupIndex - 1]?.endingView) throw new Error('旧方案缺少结构化收尾摄影依据，不能仅调整收尾光轴');
  return groupIndex;
}

export function endAxisPrompt(previous: ShotPlan, groupIndex: number, feedback: string, source: string) {
  return `你是收尾光轴修订员。仅调整第${groupIndex}镜的收尾光轴，不改变开拍光轴/人物/布局/机位路径/焦距/景别/机高/原文分组/对白动作顺序/时长或逐拍数字。只返回显式补丁：direction是新终向；textEdits仅修改对应旧文本中必须联动的方向及取景说明，每个before须为该字段唯一逐字子串，保留其他内容。机位坐标不动也可摇转，不能写成移动摄影机。cameraIntent.end.direction与endingView.direction以及策略派生机位文字由程序按此声明组合，不另写。若需其他改动，报告冲突，不扩范围。
允许textEdits字段：${JSON.stringify(fields)}。scene.viewpoint/scene.coverage仅作用于本镜原文唯一所属场次，不按endSceneId选择；缺少或跨多个原文场次时不得修改场次说明。只同步本镜收尾方向，其他镜的拍法及场次节奏/cutPolicy不变。方向说明须前后一致；旧视场数值若因终向改变失效，重新核对或改为诚实的定性设计限制。不得以人体矩形入画声称伞面/手部/动态遮挡已经验证，不增停顿或表演，不把“目标”写成实际验收。
只输出JSON：{"version":"end-axis-patch-v1","groupIndex":${groupIndex},"direction":"标准十六方位","textEdits":[{"field":"camera.movement","before":"唯一旧子串","after":"新子串"}]}。
【修订意见】${feedback}
【原文】${source}
【只读原方案及显式条件】${JSON.stringify({ strategy: previous.strategy, shots: previous.shots, spatialProposal: previous.spatialProposal, previsConditions: previous.previsConditions })}`;
}

/** A declared patch edits only its unique quoted substring; no repair of a
 * returned full proposal and no guessing of coordinates or missing evidence. */
export function compileEndAxis(content: string, previous: ShotPlan, groupIndex: number) {
  const patch = patchSchema.parse(JSON.parse(content));
  if (patch.groupIndex !== groupIndex) throw new Error('收尾光轴patch镜号不符合范围');
  const result = structuredClone(previous), group = result.strategy.coveragePlan![groupIndex - 1], frame = result.spatialProposal!.framing.groups[groupIndex - 1], shot = result.shots[groupIndex - 1];
  const original = { 'strategy.occlusion': group.occlusion, 'frame.note': frame.note, 'camera.movement': frame.camera.movement,
    'camera.composition': frame.camera.composition, 'camera.cameraZone': frame.camera.cameraZone, screenAction: shot.screenAction };
  const updated = { ...original };
  for (const field of cameraFields) {
    updated[field] = applyUniqueAxisTextEdits(original[field], patch.textEdits.filter(e => e.field === field), field);
  }
  if (patch.textEdits.some(e => e.field.startsWith('scene.'))) {
    const scene = axisSourceScene(result, groupIndex);
    for (const field of axisSceneFields) {
      const key = field === 'scene.viewpoint' ? 'viewpoint' : 'coverage';
      scene[key] = applyUniqueAxisTextEdits(scene[key], patch.textEdits.filter(e => e.field === field), field);
    }
  }
  group.cameraIntent!.end.direction = patch.direction;
  Object.assign(group, compileStrategyCamera(group.cameraIntent!));
  group.occlusion = updated['strategy.occlusion'];
  frame.endingView!.direction = patch.direction;
  frame.note = updated['frame.note'];
  frame.camera = { ...frame.camera, movement: updated['camera.movement'], composition: updated['camera.composition'], cameraZone: updated['camera.cameraZone'] };
  shot.screenAction = updated.screenAction;
  return result;
}
