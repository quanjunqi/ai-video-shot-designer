import { shotEndsInScene } from './shot-space';
import { z } from 'zod';
import type { ShotCard } from '@/types';

const schema = z.object({ shots: z.array(z.object({ shotId: z.string().min(1), issues: z.array(z.object({
  sourceQuote: z.string().trim().min(1), message: z.string().trim().min(1),
})) })) });

/** 独立复核轮只指出原文事实问题，不重写镜头、不自行批准。 */
export function buildDirectingSourceReviewPrompt(source: string, cards: ShotCard[], previous?: ShotCard): string {
  return `你是分镜连续性复核员。独立核对原文与候选镜头，只输出JSON：{"shots":[{"shotId":"输入ID","issues":[{"sourceQuote":"逐字原文引文","message":"具体错误字段、现值与应有状态"}]}]}。每镜必须返回；无问题issues为空数组。
issues仅放最终确认需要修改的错误；自检过程、曾怀疑但已排除的问题、正确状态和解释全部不输出。如果分析后认为“不构成错误/未发现问题/正确的起点”，就不要创建该issue。每条message必须同时指出一个确实错误的具体字段现值，以及原文要求而尚未满足的目标值；两者一致则issues为空。不能先声称错误，随后在同一message承认现值正确。
只检查可由原文证实的问题，不评论创作风格。逐项检查：1开拍人物bodyState/视线/道具状态是否提前完成本镜拿起、放下、递接、开关等动作；2本镜每个动作包括最后的收回/放回/关闭是否在收尾和道具after中完成，有无漏项；3endPose是否执行了下一镜动作或与结构化after冲突；4同物持有人/左右手/衣袋/不可逆状态、光源与光斑是否符合原文。activity的具体功能结合detail理解，不能只看on/off猜测手机手电。人物初始场景介绍中的正在进行状态可以作为开场，不要强行退到全剧之前。
重要时间口径：world/characters/props/before是全部本镜动作尚未执行的瞬间；changes/after/endPose才是执行结果。若动作是“把手机从右耳放下”，开拍仍贴耳是正确；若动作是“打开手电”，开拍手电关闭是正确。绝不能要求开拍图片已经完成本镜动作，这会恰好造成被检查的跳动作问题。先分别检查起点与终点，再比较动作链。
一镜有多个顺序动作时，所有人物的开拍状态统一处于第一条动作之前，不是各自在即将操作道具的中途。例如先甲放收据、再乙移杯，开拍乙尚未触杯且杯仍在桌面可以成立，不能要求乙已拿杯。引文必须直接复制原行，保留内嵌【字幕】等标记；删去标记后拼接的句子不算逐字引文。
手指按住桌面纸张不等于手持悬空，holder=无人/placement=surface可以与手接触纸边共存；按支撑与承重关系判断，不把所有接触都改为hand。前镜的入场动作已经执行，后镜可见该人物是正确连续性；不得把前镜openingBeforeActions中画外状态当成前镜最终出态。
人物时点同样逐项复核：visibility=enters_later者开拍位于画外，仅在entryAction原文动作时入画；不可要求其提前站在室内。characterPresence.excluded是本镜不出场的候选，排除引文虽逐字存在仍可能语义不成立；检查是否把当镜动作主体删掉、把下一镜入场提前或把已经入场的人又当成未到。不能将场次人物表机械变成每镜同框。原件、新开回执、副本及新旧容器分别核对，不因外观相似认成同一实体。
新增道具要核对出现时点：全剧后文有这个物体，不代表当前人物已经持有。逐件检查本镜动作、此前已建立状态或当前必要环境依据；“擦手”不自动证明手持抹布，不能借后场道具补当前手部。不得仅因前镜已错加某物就当作原文事实持续放行。
同场人物空间需结合前镜characters、actions与endPose检查：画面左右可随机位变化，但柜台前/后、门内/外等物理关系不能在没有移动动作时互换。前镜characters是前镜开拍状态，必须先执行其actions再判断本镜起点，不能把前镜开拍位置机械当作收尾。换场不继承旧人物位置。若原文未明确初始站位，允许一致的导演设计；不要为修复跳位凭空增补走动剧情。涉及前镜设计矛盾时引用关联的逐字动作，并在message明确这是跨镜设计冲突，不冒称原文规定了站位。
不把无变化的措辞差异当错误。原文未指定左右手、精确站位或机位时，允许导演作具体且前后兼容的可拍性设计；不要把合理的左右手选择误判为新增剧情。若下一动作已指定某手或衣袋，本镜可提前采用兼容的持握方式，但不能提前完成下一动作。只有与明确原文或前镜已知状态矛盾，或无动作地换手，才报告问题；不要求导演把已拿起物体写成hand=none来回避设计。物体外观仍遵循身份表，不能臆造剧情道具；不要求景别、色彩等创作项唯一。issue必须有逐字原文依据，不能虚构引文。特别检查长动作句的后半段，不把中途状态当最终收尾。复核通过不代表实片已验收。
共享空间布局和spatialRoute是统一设计依据，不是原文实测。逐镜核对camera/人物朝向与同版固定门、桌、墙的位置是否一致；换机位不能搬动设施，也不能凭空增加人物绕行、停顿或移动动作。二维路径检查不能证明高度、门缝后可见性或微小道具可辨性。若指出空间设计冲突，引用有关原文动作并明确其设计性质，不冒称原文规定了坐标。
${cards.some(c => c.propContinuity?.openingEvidence?.length) ? '换场openingEvidence仅为候选引文，必须逐件确认它是本场开场状态、确实支持before的持有人/左右手/位置/开关等字段；仅有姓名或道具名不算状态依据，后续拿起/递接不能提前。跨场剪辑省略的动作不必补拍，但未被本场原文明确重建的旧状态继续保持。引文错误或before不受支持时必须报告issues。\n' : ''}【全剧原文】${source}
【前镜】${JSON.stringify(previous ? { id: previous.id, sceneId: previous.sceneId, endPose: previous.event.endPose, after: previous.propContinuity?.after,
    ...(shotEndsInScene(previous, cards[0]) ? { openingBeforeActions: { characters: previous.world.characters }, executedActions: previous.event.steps } : {}) } : null)}
【本批候选】${JSON.stringify(cards.map(c=>({ id:c.id, sceneId:c.sceneId, openingScene:c.base.location, endScene:c.refs.endScene, camera:c.camera, actions:c.event.steps, dialogue:c.acting.dialog,
    planning:c.planning, characters:c.world.characters, characterPresence:c.characterPresence, props:c.world.props, sceneState:c.world.sceneState, endPose:c.event.endPose, continuity:c.propContinuity && { before:c.propContinuity.before, changes:c.propContinuity.changes, after:c.propContinuity.after,
      ...(c.propContinuity.openingEvidence?.length ? { openingEvidence:c.propContinuity.openingEvidence } : {}) } })))}`;
}

export function assertDirectingSourceReview(source: string, cards: ShotCard[], content: string): void {
  const result = schema.parse(JSON.parse(content.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')));
  if (result.shots.length !== cards.length || new Set(result.shots.map(c=>c.shotId)).size !== cards.length
    || cards.some(c=>!result.shots.some(r=>r.shotId===c.id))) throw new Error('原文复核返回的镜头ID/数量不匹配');
  for (const reviewed of result.shots) {
    for (const issue of reviewed.issues) {
      if (!source.includes(issue.sourceQuote)) throw new Error('原文复核引用不在剧本中，不能当作可靠复核结果');
    }
  }
  const issues = result.shots.flatMap(r=>r.issues.map(i=>`「${i.sourceQuote}」：${i.message}`));
  if (issues.length) throw new Error(`分镜原文复核未通过：${issues.join('；')}`);
}
