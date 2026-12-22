import { z } from 'zod';
import { planningSources } from './shot-planning';
import { proposalRoute, type ShotSpatialProposal } from './shot-spatial-proposal';
import type { DirectorInterpretation } from '@/types';
import type { ShootingStrategy, ShotPlan } from '@/types/shot-planning';
import { shotTimingSchema, timingRangeSchema, compileTimingRanges, assertShotTiming, assertExplicitTimingTotal, assertTimingReasonFormat } from './shot-timing';
import { compileSourceSchedule, sourceScheduleSchema } from './shot-source-schedule';

const text = z.string().trim().min(1).max(800);
const detailsSchema = z.object({ groups: z.array(z.object({ groupIndex: z.number().int().positive(), screenAction: text, narrativeBeat: text, purpose: text,
  audienceInfo: text, visualFocus: text, durationSeconds: z.number().int().min(1).max(120), timingReason: text, timingPlan: z.union([timingRangeSchema, shotTimingSchema]) }).strict()).min(1).max(160) }).strict();
const scheduledDetailsSchema = z.object({ version: z.literal('source-schedule-v1'), groups: z.array(
  detailsSchema.shape.groups.element.omit({ durationSeconds: true, timingReason: true, timingPlan: true })
    .extend({ timingPlan: sourceScheduleSchema }).strict(),
).min(1).max(160) }).strict();

/** A scoped camera edit has no new detail response. Reuse the source-bound
 * detail schedule verbatim, after checking it before any paid stage. */
export function assertPreservedShotDetails(previous: ShotPlan) {
  previous.shots.forEach(shot => {
    if (!shot.timingPlan) throw new Error('仅修摄影缺少旧逐拍时间，不能补写时间表；请先完整规划');
    assertShotTiming(shot.timingPlan, shot.sourceIds, shot.durationSeconds);
  });
}

export function compilePreservedShotDetails(previous: ShotPlan, proposal: ShotSpatialProposal, strategy = previous.strategy) {
  assertPreservedShotDetails(previous);
  if (proposal.blocking.groups.length !== previous.shots.length || proposal.framing.groups.length !== previous.shots.length
    || proposal.framing.groups.some((g, i) => g.groupIndex !== i + 1) || proposal.blocking.groups.some((g, i) => g.groupIndex !== i + 1)) throw new Error('摄影修订覆盖组不一致，不能复用旧细化');
  return { shots: previous.shots.map((shot, i) => ({ ...shot, cutReason: strategy.coveragePlan?.[i].cutInReason ?? shot.cutReason, camera: proposal.framing.groups[i].camera,
    spatialRoute: proposalRoute(proposal.blocking.groups[i], proposal.framing.groups[i], previous.strategy.spatialLayout!),
  })) };
}

export function buildShotDetailsPrompt(source: string, director: DirectorInterpretation | undefined, ratio: string, strategy: ShootingStrategy, proposal: ShotSpatialProposal) {
  const sources = planningSources(source), sourceText = new Map(sources.map(s => [s.id, s.text]));
  return `你是分镜画面细化导演。空间规划已分阶段完成结构核对。只细化每组的可见动作、发声职责、叙事目的和合理估时；不得重新输出人物站位、摄影机、sourceIds或原文归属字段，这些由已核对提案组合。不是自动视觉/拍摄验收通过。
groupIndex须从1连续排列，与覆盖组一一对应，不拆组、合组或重排。严格沿原文顺序执行，不新增人物动作或台词。开拍不能提前完成掏物、递接、转身；原文人物/物品位置不是无动作可重排的建议。持续状态不用重新表演。
screenAction写清镜头实际看见的动作及声源，不把所有原文背景强行同时塞入画面；机位与朝向/可见人物以空间提案为准，物理在场不等于同框。原文没有的人物点头/回看/转身/等候禁止新增，不能为提案补剧情。不能把画外声音配现场口型；内心OS不能让其他场内人听见并回应。字幕/技术注记保持职责，不写进实物/对白。
人物视线须有可见面部/反应依据，纯物件特写不能证明双人眼神。道具未取出时不能提前看清，不复制参考图的持握。拿放/归还及开合状态连贯。
本次正式协议为source-schedule-v1。原文动作/对白只在screenAction设计其画面与声源呈现，时间安排不再用文字重写事件。timingPlan只输出totalSeconds及beats的sourceRange/startSeconds/endSeconds；禁止输出durationSeconds、timingReason或beat.reason，不能混用旧格式。系统按声明范围展开原文ID并编译结构性说明，镜头时长直接取你填写的totalSeconds，不会裁短、补范围或修改表演。
totalSeconds必须为1至120的整数秒；startSeconds/endSeconds允许小数秒。总量与节拍区间须由你共同估计并一致覆盖，不能输出小数总量再依赖程序四舍五入，也不能为凑整数补静态等待、截短台词/动作或为15秒模型容量裁时。
每个sourceRange=[起始序号,结束序号]按下方本组原文顺序表，1-based且两端包含。第一拍从1开始，下拍紧接上一拍终号+1，最后覆盖本组末项；静态设施也纳入引用，但不强制入画或另占时间。纯观察组只能[0,0]并延续既有observationRefs。
先按各范围实际动作/台词长度安排时间，再填totalSeconds。每段区间明确对应这段原文，不能把下一段对白提前说或把前段动作在下一段重演。对话与动作可合理并行，但以实际区间表达，不靠理由复述；不让不同说话人的连续台词无依据同时发声。静态初态可填0至0，真实动作从开拍即开始，不加空档、额外建立或尾部等待。区间覆盖0至totalSeconds且最大结束点等于totalSeconds，重叠不重复加总。
连续不同说话人的台词各有自己的sourceRange和起止区间，完整先后说出；不要将两人台词合为一个范围隐藏各自发声时间。原文明示同时说话时仍分各自范围，可安排区间重叠；同一句台词与有依据动作也可并行，不因此切镜。静态初态可和首动作合段，不机械要求独立零秒段。
数字是导演估时，非剧本实测；依据对白长度/动作与空间设计选择合理时长，不能为视频模型15秒容量裁短或拆镜。坐标非米数，不用设计坐标冒充真实行走距离。独立审阅仍将逐拍原文与数值区间对照，检查是否顺序合理、拖长、动作提前或并行冲突；不因引用范围完整而通过。不把所有事件合为一拍隐藏先后/时长问题，按真实表演节拍组织。
镜内不写切至/切回/跳切。摄影与人物note只读，screenAction不得凭空修补其问题。若提案与真实动作无法兼容，报告具体冲突，不编造结果。
只输出JSON：{"version":"source-schedule-v1","groups":[{"groupIndex":1,"screenAction":"可见动作顺序与发声职责","narrativeBeat":"节拍概括","purpose":"目的","audienceInfo":"观众信息","visualFocus":"必须看清什么","timingPlan":{"totalSeconds":18,"beats":[{"sourceRange":[1,3],"startSeconds":0,"endSeconds":18}]}}]}。示例范围/时长不是配额。
【原文】${source}
【导演决策】${JSON.stringify(director)}
【画幅】${ratio}
【场景策略】${JSON.stringify(strategy.scenes)}
【覆盖组】${JSON.stringify(strategy.coveragePlan)}
【每组原文顺序表，sourceRange仅在本组编号】${JSON.stringify(strategy.coveragePlan!.map((g, i) => ({ groupIndex: i + 1, sources: g.sourceIds.map((id, j) => ({ index: j + 1, id, text: sourceText.get(id) })) })))}
【只读空间提案】${JSON.stringify(proposal)}
【原文目录】${JSON.stringify(sources.map(({ raw: _raw, ...s }) => s))}`;
}

/** Assembly is the declared output contract: the detail model is never asked
 * to author these spatial fields. Strict decoding rejects attempts to do so. */
export function compileShotDetails(content: string, strategy: ShootingStrategy, proposal: ShotSpatialProposal, requireSchedule = false) {
  const payload: unknown = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  const scheduled = scheduledDetailsSchema.safeParse(payload);
  if (requireSchedule && !scheduled.success) throw new Error(`新细化必须使用source-schedule-v1且只提交原文范围与时间区间：${scheduled.error.message}`);
  const details = scheduled.success ? { groups: scheduled.data.groups.map((g, i) => ({ ...g,
    durationSeconds: g.timingPlan.totalSeconds,
    timingReason: '按有序原文节拍区间估时，重叠区间只计一次，表演长度、顺序与并行条件仍须独立复核。',
    timingPlan: compileSourceSchedule(g.timingPlan, strategy.coveragePlan?.[i]?.sourceIds ?? []),
  })) } : detailsSchema.parse(payload);
  if (details.groups.length !== strategy.coveragePlan!.length || details.groups.some((g, i) => g.groupIndex !== i + 1)) throw new Error('画面细化覆盖组缺失、重复或乱序');
  return { shots: details.groups.map(({ groupIndex: _groupIndex, ...detail }, i) => {
    const group = strategy.coveragePlan![i], marks = proposal.blocking.groups[i], frame = proposal.framing.groups[i];
    const timingPlan = 'sourceRange' in detail.timingPlan.beats[0]
      ? compileTimingRanges(timingRangeSchema.parse(detail.timingPlan), group.sourceIds) : shotTimingSchema.parse(detail.timingPlan);
    assertShotTiming(timingPlan, group.sourceIds, detail.durationSeconds);
    assertTimingReasonFormat(timingPlan);
    assertExplicitTimingTotal(detail.durationSeconds, detail.timingReason);
    return { ...detail, timingPlan, sourceIds: group.sourceIds, observationRefs: group.observationRefs ?? [], sourceLocations: marks.sourceLocations,
      openingSceneId: marks.openingSceneId, endSceneId: marks.endSceneId, camera: frame.camera,
      spatialRoute: proposalRoute(marks, frame, strategy.spatialLayout!), cutReason: group.cutInReason };
  }) };
}
