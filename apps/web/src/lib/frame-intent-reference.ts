import { z } from 'zod';
import { planningJsonKey } from './planning-json-key';
import { spatialSiteOptions } from './scene-occupancy';
import { assertStrategyCameraIntent } from './strategy-camera-intent';
import { describeFrameSites } from './frame-site-evidence';
import type { ShootingStrategy } from '@/types/shot-planning';
import type { BlockingProposal, FrameProposal } from './shot-spatial-proposal';

const text = z.string().trim().min(1).max(800);
export const creativeFrameCameraSchema = z.object({ shotSize: z.enum(['远景', '全景', '中景', '中近景', '近景', '特写']),
  lens: text, movement: text, composition: text, cameraZone: text, movePurpose: text }).strict();
const wireSchema = z.object({ version: z.literal('camera-intent-ref-v1'), groups: z.array(z.object({
  groupIndex: z.number().int().positive(), intentKey: z.string().regex(/^[a-f0-9]{64}$/),
  lookAtAnchorIds: z.array(text), visibleCharacters: z.array(text), note: text, camera: creativeFrameCameraSchema,
}).strict()).min(1).max(160) }).strict();

export interface FrameIntentBinding {
  groups: { groupIndex: number; intentKey: string; frame: Pick<FrameProposal['groups'][number], 'cameraSiteIds' | 'openingView' | 'endingView'> }[];
}

/** The model explicitly references immutable strategy facts. Never overlay these
 * facts on a second, contradictory camera proposal. */
export async function bindFrameIntents(strategy: ShootingStrategy, blocking: BlockingProposal): Promise<FrameIntentBinding> {
  const layout = strategy.spatialLayout, groups = strategy.coveragePlan;
  if (!layout || !groups || groups.length !== blocking.groups.length) throw new Error('摄影意图引用缺少当前布局或完整人物依据');
  const sites = spatialSiteOptions(layout).filter(s => s.role === 'camera');
  return { groups: await Promise.all(groups.map(async (group, i) => {
    const intent = group.cameraIntent;
    if (!intent) throw new Error(`第${i + 1}组没有结构化摄影意图，不能伪造引用`);
    assertStrategyCameraIntent(intent, layout, i + 1);
    const frame = { cameraSiteIds: intent.path.map(p => sites.find(s => s.x === p.x && s.y === p.y)!.id),
      openingView: { direction: intent.start.direction, visibleCharacters: [...intent.start.visibleCharacters] },
      endingView: { direction: intent.end.direction, visibleCharacters: [...intent.end.visibleCharacters] } };
    const snapshot = { layout, group, blocking: blocking.groups[i], frame };
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(planningJsonKey(snapshot)));
    return { groupIndex: i + 1, intentKey: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''), frame: structuredClone(frame) };
  })) };
}

export function compileFrameReferences(decoded: unknown, binding: FrameIntentBinding) {
  const parsed = wireSchema.safeParse(decoded);
  if (!parsed.success) {
    const cameraFieldsOnly = parsed.error.issues.every(issue => issue.path[0] === 'groups' && issue.path[2] === 'camera');
    throw new Error(cameraFieldsOnly
      ? `摄影字段未通过：${parsed.error.message}。shotSize只能取远景、全景、中景、中近景、近景、特写之一；不自动改写模型值`
      : `新摄影须声明camera-intent-ref-v1并仅输出intentKey；禁止混写cameraSiteIds/openingView/endingView或回退旧格式：${parsed.error.message}`);
  }
  if (parsed.data.groups.length !== binding.groups.length) throw new Error('摄影意图引用覆盖组缺失或多出');
  return { groups: parsed.data.groups.map((g, i) => {
    const expected = binding.groups[i];
    if (g.groupIndex !== expected.groupIndex || g.intentKey !== expected.intentKey) throw new Error(`第${i + 1}组摄影意图引用过期、错组或键不一致，不替换模型键`);
    const { intentKey: _key, ...creative } = g;
    return { ...creative, ...structuredClone(expected.frame) };
  }) };
}

export function buildReferencedFramePrompt(source: string, strategy: ShootingStrategy, blocking: BlockingProposal, binding: FrameIntentBinding) {
  const layout = strategy.spatialLayout!;
  const evidence = blocking.groups.map((g, i) => ({ groupIndex: g.groupIndex,
    cameras: describeFrameSites(layout, g.actors, [g.openingSceneId, g.endSceneId]).filter(c => binding.groups[i].frame.cameraSiteIds.includes(c.id)) }));
  return `你是摄影机位规划员。策略已经确定机位路径与两端光轴，本轮用camera-intent-ref-v1显式引用，不重新选择C、不重新写两端view、不改人物/原文归属。按每组intentKey逐项输出，程序严格展开只读frame；错键/夹带第二套cameraSiteIds或openingView/endingView会拒绝，不自动替你修正。
你仍负责真实焦距、景别、连续运动、构图、全过程入画职责和拍摄理由。cameraZone按已声明机位说明开拍及收尾光轴；两端不同要写固定机位连续摇转或真实连续路径，不写固定光轴。composition/note的端点左右分别用“开拍…”和“收尾…”标时点，不混用世界方位、端点或人物名单顺序。x东/y北；设施相对机位的方向不能与机位相对设施反读。
shotSize只能取“远景、全景、中景、中近景、近景、特写”六项之一；双人/过肩等写入composition，景别变化写入movement/composition，不能拼成“中景到近景”等新景别。
不得增加人物动作/停顿/等待，不以参考图、潜台词或摄影需要新增转身、挪人。只拍收尾人物不等于把其他物理在场者删除。全镜visibleCharacters必须包含所有起止入画职责及真实中途入画者，不借空数组隐藏动作。lookAtAnchorIds只用真实布局ID；note说明实际机位限制，不能声称未验证的动态遮挡/FOV已解决。
正forward只说明前半平面。须按本轮显式条件（如有）选择mm焦距；全景应容纳全身，其他景别仍核人物中心不在水平画外。门扇、伞面、手部和人体遮挡另核，前半平面/空wallIds不证明可辨。固定机位位置与光轴运动分开，不把末方向当开拍；中途运动可拍性不能仅凭两个端点确认。
构图中对手部、手机、伞面的可辨要求属于设计目标，明确待预演核验，不写已证明“全程可读/完全可见/在光轴内可读”。须说明要看清的具体动作及真实限制，不能仅替换措辞冒充效果改善。设施相对人物的方位要随人物两端位置分别核对，不能把固定设施写成始终在移动人物同侧，也不能以世界南北直接称画面背景。
如果已确定的策略确实不可执行，只输出{"status":"strategy_conflict","groupIndex":1,"reason":"具体端点/路径条件及需要重订的策略；不是重复抄写失误"}。不得因抄错本轮键或C编号而声称策略不可拍。
只输出JSON：{"version":"camera-intent-ref-v1","groups":[{"groupIndex":1,"intentKey":"下表本组64位键","lookAtAnchorIds":[],"visibleCharacters":["全过程须入画姓名"],"note":"取景限制","camera":{"shotSize":"全景","lens":"18mm","movement":"与策略一致的真实连续运动","composition":"开拍…；收尾…","cameraZone":"开拍镜头朝…；收尾镜头朝…","movePurpose":"拍摄理由"}}]}。
【原文】${source}
【只读布局】${JSON.stringify(layout)}
【已核对人物起止】${JSON.stringify(blocking)}
【本轮摄影意图精确引用】${JSON.stringify(binding.groups)}
【仅实际机位的取景依据】${JSON.stringify(evidence)}
【场景策略】${JSON.stringify(strategy.scenes)}
【覆盖组与摄影要求】${JSON.stringify(strategy.coveragePlan)}`;
}
