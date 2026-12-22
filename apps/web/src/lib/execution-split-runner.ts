import type { ShotCard } from '@/types';
import type { ExecutionSplitPlan, SplitTextRequest } from '@/types/execution-split';
import { assertSplittable, compileExecutionParts, parseExecutionSplit, splitReviewKey } from './execution-split';
import { buildDirectingSourceReviewPrompt, assertDirectingSourceReview } from './directing-source-review';
import { planningSources } from './shot-planning';
import { assertShotBlocking } from './shot-blocking';

export function buildExecutionSplitPrompt(card: ShotCard, source: string, capacity: number) {
  assertSplittable(card, capacity);
  const facts = planningSources(source).filter(f => card.planning!.sourceIds.includes(f.id));
  return `你是连续拍摄执行规划师。将一个已经确定的同场固定物理镜头划分为多个生成段，不是设计新镜头，不改变原摄影机、演员站位、服装、光源或道具身份。
每个生成段1–${capacity}秒，总时长必须恰好${card.base.estSeconds}秒。只在原文片段边界分段，每个sourceId按输入顺序恰好出现一次，整句对白不可拆开，不按字数机械等分。状态介绍也要完整归属；分段后的持续状态不重演。不要只为凑秒数增加等待、反应或动作。
每段endCharacters须完整列出原人物name、facing、headFacing、gaze、bodyState、emotion，均为该段动作执行完的状态；下一段从这个状态继续。不得提前执行下一段动作，不能换人、换衣服、挪站位，未移动的人继续原位置。endPose说明人物和道具的具体收尾。道具before/changes由原账本按引文编译，你不能另造账本；原账本单条sourceQuote涉及的动作必须整体放在同一段，不能将其引文从中拆开。后段真实尾帧只作画面衔接参考，不能当作上游有原生视频续写。
每段必须提供timing有序时间轴，每项的sourceIds为一组连续原文，seconds为该组实际执行时长（允许小数）。时间轴按序恰好覆盖本段sourceIds，seconds合计必须等于durationSeconds；对白与动作按原文交错排入时间轴，不把所有对白挪到动作后。静态站位与物件介绍是开拍已有状态，只分配必要阅读时间，不能拍成入场或新摆放。禁止在段尾增加停留或视线反应来填满时长；总时长按原镜既定估时在真实动作/完整对白间合理安排。
只输出JSON：{"parts":[{"sourceIds":["输入ID"],"durationSeconds":8,"timing":[{"sourceIds":["输入ID"],"seconds":8}],"timingReason":"本段原动作和整句对白的具体时间安排，与timing一致","endPose":"本段完成状态","endCharacters":[{"name":"原姓名","facing":"身体方向","headFacing":"头向","gaze":"视线目标","bodyState":"收尾姿态","emotion":"表情"}]}]}。
【唯一原文】${source}
【本镜有序引用】${JSON.stringify(facts.map(({ id, kind, text, speaker, tone }) => ({ id, kind, text, speaker, tone })))}
【已确认物理镜头；不能复演全镜】${JSON.stringify({ ...card, storyboardReview: undefined, prompt: undefined })}`;
}

/** The caller durably persists and reads back every stage intent and response.
 * Returned invalid content may be explicitly corrected; uncertain calls never
 * create a new submission, including after a reload. */
export async function generateExecutionSplit(input: { card: ShotCard; source: string; capacity: number; id: string; requests: SplitTextRequest[] },
  readText: (prompt: string, request: SplitTextRequest) => Promise<string>, persist: (requests: SplitTextRequest[]) => Promise<void>): Promise<ExecutionSplitPlan> {
  assertShotBlocking([input.card]);
  assertSplittable(input.card, input.capacity);
  const requests = [...input.requests];
  if (requests.some(r => r.status !== 'returned')) throw new Error('长镜分段原调用结果未知，请核对原调用记录；未重新提交');
  async function stage<T>(name: SplitTextRequest['stage'], prompt: string, parse: (value: string) => T): Promise<T> {
    const prior = requests.findLast(r => r.stage === name && (r.prompt === prompt || r.prompt.startsWith(prompt + '\n【上次响应')));
    if (prior?.error) prompt += `\n【上次响应已返回，本次显式修订】${prior.error}\n【原响应】${prior.response}`;
    const existing = requests.findLast(r => r.prompt === prompt && !r.error);
    const request: SplitTextRequest = existing ?? { id: crypto.randomUUID(), stage: name, prompt, status: 'submitting' };
    if (!existing) {
      if (prompt.length > 32000) throw new Error('分段请求超过当前文本通道单条上限，尚未提交；请核对输入规模');
      requests.push(request);
      await persist(requests);
      try { request.response = await readText(prompt, request); request.status = 'returned'; }
      catch (cause) {
        request.status = 'unknown'; request.error = cause instanceof Error ? cause.message : '调用结果未知';
        await persist(requests).catch(() => {});
        throw cause;
      }
      await persist(requests);
    }
    try { return parse(request.response!); }
    catch (cause) {
      request.error = cause instanceof Error ? cause.message : '分段内容未通过';
      await persist(requests);
      throw cause;
    }
  }
  const plan = await stage('planning', buildExecutionSplitPrompt(input.card, input.source, input.capacity),
    content => parseExecutionSplit(content, input.card, input.source, input.capacity, input.id));
  const cards = compileExecutionParts(input.card, plan);
  const reviewPrompt = buildDirectingSourceReviewPrompt(input.source, cards)
    + `\n【执行分段专检】这是同一个${input.card.base.estSeconds}秒物理镜头的${cards.length}个连续生成段，不是剪辑切镜。逐段核对：每段只能执行该段原文动作和对白；世界状态是该段开拍瞬间；前段endPose/endCharacters须能作为后段开拍状态；已完成动作不重演、未发生动作不提前。对白整句保留、发声身份不变，时间安排应能自然说完；未新增停顿或表演。摄影机/演员点位保持原物理镜头。当前尾帧参考不证明实片无缝衔接。\n【原镜】${JSON.stringify({ world: input.card.world, camera: input.card.camera, endPose: input.card.event.endPose })}\n【分段时间和收尾】${JSON.stringify(plan.parts)}`;
  await stage('review', reviewPrompt, content => assertDirectingSourceReview(input.source, cards, content));
  return { ...plan, reviewKey: splitReviewKey(plan) };
}
