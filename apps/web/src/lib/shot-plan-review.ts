import { strategyOccupancyEvidence } from './strategy-camera-occupancy';
import { conditionalFraming, assertConditionalFraming, previsConditionsSchema } from './conditional-previs';
import { shotPlanDiagnostics } from './shot-plan-diagnostics';
import { planningSources } from './shot-planning';
import { z } from 'zod';
import { planningJsonKey, samePlanningJsonKey } from './planning-json-key';
import type { DirectorInterpretation } from '@/types';
import type { ShotPlan, ShotPlanReview } from '@/types/shot-planning';
import { spatialViewEvidence } from './scene-view';
import { siteAnchorRelations, actorAnchorRelations, actorRayOverlapEvidence, fixedCameraCrossingEvidence } from './frame-site-evidence';
import { actionCheckSchema, shotActionClaims, shotActionReviewEvidence, validateActionChecks } from './shot-action-evidence';
import { openingViewEvidence, endingViewEvidence, endpointCompositionEvidence } from './shot-camera-contract';
import { encodeReviewEvidence } from './review-evidence';
import { expandReviewRows } from './review-rows';

const categories = ['facts', 'orientation', 'props', 'sound', 'visibility', 'strategy'] as const;
const text = z.string().trim().min(1).max(1800);
// Formatting-only differences in pasted multi-line evidence are not changes to story facts.
const evidenceText = (value: string) => value.replace(/^\s*△/gm, '').replace(/\s/g, '');
function matchesSourceQuote(source: string, quote: string) {
  const original = evidenceText(source), excerpt = evidenceText(quote);
  if (!excerpt) return false;
  if (original.includes(excerpt)) return true;
  // Several original sentences may be excerpted in order, omitting intervening sentences.
  // Every word and punctuation of each excerpt still has to exist in the source.
  const parts = excerpt.match(/[^。！？!?；;]+[。！？!?；;]?/g) ?? [];
  let cursor = 0;
  for (const part of parts) { const position = original.indexOf(part, cursor); if (position < 0) return false; cursor = position + part.length; }
  return parts.length > 0;
}
const schema = z.object({ shotChecks: z.array(z.object({ shotIndex: z.number().int().min(1), sourceQuote: text.optional().default(''), sourceId: text.optional(), openingSpace: text, endingSpace: text, firstAction: text,
  expectedOpeningSceneId: text, expectedEndSceneId: text, cameraFeasible: z.boolean(), stateConsistent: z.boolean(), cutJustified: z.boolean(),
  stateContinuity: text, cameraVisibility: text, cutNecessity: text })).min(1).max(160),
  checks: z.array(z.object({ category: z.enum(categories), passed: z.boolean(), evidence: text })).length(6),
  actionChecks: z.array(actionCheckSchema),
  issues: z.array(z.object({ shotIndex: z.number().int().min(1), category: z.enum(categories), description: text, sourceQuote: text.optional().default(''), sourceId: text.optional() })).max(100) });

export const shotPlanReviewSchema = schema;

export function shotPlanReviewKey(plan: ShotPlan) {
  return planningJsonKey(['grounded-review-v45-fixed-optical-axis', plan.basis, plan.strategy, plan.spatialProposal, plan.shots, plan.revision, plan.previsConditions]);
}

/** Format-only recovery already has the complete immutable candidate in its
 * base prompt. Repeating every review explanation can exceed provider limits. */
export function buildShotPlanReviewCorrectionPrompt(prompt: string, content: string, reason: string) {
  let summary: unknown = content.length <= 1200 ? content : '原响应非JSON或过长，完整响应已缓存';
  try {
    const payload: unknown = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const data = payload as Record<string, unknown>;
      const compact = (items: unknown, keys: string[]) => Array.isArray(items) ? items.map(item => item && typeof item === 'object'
        ? Object.fromEntries(keys.filter(key => key in item).map(key => [key, (item as Record<string, unknown>)[key]])) : item) : items;
      const relevant = Array.isArray(data.actionChecks) ? data.actionChecks.filter(item => item && typeof item === 'object'
        && ('verdict' in item && item.verdict === 'unsupported' || 'claimId' in item && typeof item.claimId === 'string' && reason.includes(item.claimId))) : data.actionChecks;
      summary = { actionCount: Array.isArray(data.actionChecks) ? data.actionChecks.length : Array.isArray(data.actionRows) ? data.actionRows.length : undefined,
        actionRows: Array.isArray(data.actionRows) ? data.actionRows.filter(row => Array.isArray(row) && row[1] === 'unsupported') : undefined,
        actionChecks: compact(relevant, ['claimId', 'verdict', 'sourceIds']), shotChecks: compact(data.shotChecks, ['shotIndex', 'sourceId', 'expectedOpeningSceneId', 'expectedEndSceneId']),
        checks: compact(data.checks, ['category', 'passed']), issues: compact(data.issues, ['shotIndex', 'category', 'description', 'sourceId']) };
    }
  } catch { /* The original malformed response stays in the session cache. */ }
  return `${prompt}\n【上次响应已返回但未通过复核；本次只修订此阶段】\n${reason}\n【原审阅定位摘要，非事实源；完整原响应已缓存保留】${JSON.stringify(summary)}\n只重新审阅同一候选，修正格式/证据与自身矛盾；仍完整返回全部逐句声明、逐镜检查和六类结论，不重写规划，不把摘要当通过证据。`;
}

export function buildShotPlanReviewPrompt(source: string, director: DirectorInterpretation | undefined, plan: ShotPlan, shotScope?: number, claimIndexes?: readonly number[]) {
  const sources = planningSources(source), evidence = shotActionReviewEvidence(plan, sources);
  const directory = { ...evidence, claims: evidence.claims.map((claim, i) => ({ claimIndex: i + 1, ...claim, actor: claim.actor ?? null })).filter(claim => (shotScope === undefined || claim.shotIndex === shotScope) && (claimIndexes === undefined || claimIndexes.includes(claim.claimIndex))) };
  // Keep citation permissions beside the claims, outside the shared-node
  // encoding. Indices refer to the unchanged global source directory.
  const usedGroups = new Set(directory.claims.map(claim => claim.evidenceGroupId));
  const sourceIndexes = (ids: string[]) => ids.map(id => {
    const index = sources.findIndex(source => source.id === id);
    if (index < 0) throw new Error(`审阅引用组包含未知原文ID：${id}`);
    return index + 1;
  });
  const directDirectory = { version: 'review-citations-v1', claims: directory.claims,
    groups: directory.groups.filter(group => usedGroups.has(group.id)).map(group => ({ ...group,
      localSourceIndexes: sourceIndexes(group.localSourceIds), priorSourceIndexes: sourceIndexes(group.priorSourceIds) })) };
  const sections: unknown[] = [];
  const compact = (value: unknown) => JSON.stringify({ evidenceSection: sections.push(value) });
  const prompt = `你是独立分镜审阅员，不替创作方案辩护，不重写镜头。逐镜并联查原文、画面描述、摄影与拍摄策略。
【可逆证据格式】每节{evidenceSection:N}精确指向末尾共享复核证据data数组第N项（1起）。共享包review-evidence-v1中：{$text:N}引用strings第N项完整字符串；{$node:N}引用nodes第N项完整对象/数组；{$table:{columns,rows}}按每行columns顺序展开为对象；{$object:[[键,值],...]}为原对象转义；{$json:值}为原先JSON字符串的结构化表示，按原键序JSON序列化即还原原字符串（常为basis审计快照，不是额外事实或通过证据）。引用可嵌套，索引均从1起；未摘要或删字段、字符串、数字及顺序。null仍为空/未知，不能当通过证据。必须展开对应引用再判断，不能因使用引用就跳过该节。
【响应协议review-rows-v1】下文actionChecks指逻辑审阅内容，实际只返回actionRows紧凑行：[claimIndex,verdict,[sourceIndex...],reason]。claimIndex来自程序清单；sourceIndex来自独立原文目录，均从1开始，不是场次内序号。每个claimIndex恰好一行，禁止合并或漏项；空引用仅用[]，不补不存在的索引。verdict及reason仍逐句真实判断；程序只按输入目录展开，不替你作结论。shotChecks/issues仍用原文sourceId；其余字段保持完整。不得同时返回actionChecks。
【显式条件预演（若无则不推定）】${compact(plan.previsConditions ? { conditions: plan.previsConditions,
    reports: plan.spatialProposal?.framing.groups.map((g, i) => conditionalFraming(plan.strategy!.spatialLayout!, plan.shots[i].spatialRoute!, g, plan.previsConditions!, i + 1)) } : null)}。条件不是实测；据实际投影核对取景，不混用空白条件与已声明条件。时间估算仍须逐拍核对，不因无实测步速一概否定，也不因假设范围可行就当成实片通过。
【节奏与估时落实】若修订要求删除停顿/等待，必须同时检查策略performanceRhythm、screenAction、timingReason和durationSeconds。不能只删动作字样却保留原先等待的秒数；逐镜用真实动作、对白及必要运镜解释估时，在strategy的evidence逐镜说明。没有停顿词不证明时长合理；不因15秒上限裁秒或增切镜，也不把合理原文沉默一概删除。仍有无依据停顿或时长无法解释时列strategy问题，不因本次是修订就默认通过。
【初态与真实动作分开判断，不强制拆段】纯站位/持物/空间介绍单独占正时长，若违反本次删除静态建立的要求，应指出具体区间。若同一拍同时包含这些持续状态和取手机等真实动作，可以从开拍立即执行动作；静态事实被引用不代表它额外占时，也不要求机械拆为0秒初态加动作两段。例如[站在雨棚、持伞、雨水、取手机]合段允许成立；必须按真实取手机/对白长度、因果和区间是否存在额外等待判断，不能只因前三项静态就判整个区间错误。6秒取手机可因过慢/无表演依据列strategy问题，但须说明具体长度为何不足以解释，不能声称静态项必须与动作分开或杜撰其中几秒专门停站。原文明确沉默/等待仍保留，不能一概压为0。
【事实、摄影与时间三个判断分别说明】原文范围及编译reason的结构文字不新增人物表演，纯时间设计可判staging，仍须独立评估相应区间是否合理。真正新增低头/转头等即使很小仍unsupported；包含原文人物动作与摇转的混合句用supported并引用该动作，不能因为摄影是主句就把人物动作整体豁免为staging。不要把单纯估时不合理写成声源/道具或新增动作事实；有明确初态要求冲突时，在strategy问题中定位。
【修订保护核对】若下方人工修订要求附comparison，比较其程序生成的前后差异与feedback。没有发生相机/占位变化时不要声称换了机位；仅布局note或假设文字变化不能说成几何挪动。若要求保留的机位、人数占位、覆盖组或原文归属被改变，在strategy/facts问题中列出具体字段及不被修订要求授权的变化。允许明确要求的重设计，不机械冻结全部旧值。comparison只提供创作方案差异，不证明旧方案正确，也不证明新动作符合原文。
【分类字段必须一致】supported/inherited必须有非空sourceIds；纯摄影/节奏设计没有原文动作时用staging且sourceIds可为空。reason不能说“应判staging”却把verdict填supported。人物无新动作不等于无在场依据，静止站位可引用同空间前镜，不能为凑证据新增表演。
【摄影说明不得免检】逐句清单含spatialRoute.note及不同的framing.note；同源完全相同说明只列一次。对其中人物与设施的前后/南北/始终等断言，reason必须指出对应设施与人物两端的实际坐标关系。staging只表示不是原文表演，绝不表示空间或可辨性已通过；若空间推导错误，仍可判staging，但须同时在orientation/visibility的issues指出本镜、本字段和具体错误。不以“摄影设计”豁免，不把矛盾写成纯目标来放行。端点全身/中心入画及焦距不证明手部、手机、伞面细节或动态遮挡，全程可读等确定性声明没有视觉依据须报visibility问题；真实可行性仍留给预演，改成设计目标不代表视觉通过。
【估时是设计，不冒充原文秒数】durationSeconds、timingReason和timingPlan是导演对已有动作/对白的估时，不要求剧本逐字给出秒数或“直接/随即/不停顿”等副词。动作与对白合理并行、持续持物与说话重叠、按原文顺序连续执行可判staging；不能仅以“原文没有3秒/同步/连续程度”为由判unsupported。须核对实际动作/台词、先后因果和可实现的表演，不能因此默许对白重叠、动作提前完成或新增动作。混合句中已有动作引用对应原文，秒数/摄影呈现作为设计说明；有一个真实无依据动作仍整句unsupported。
比较timingReason与时间表实际区间和并行关系：同一动作写8秒、区间却分10秒，或人物持续在场另加收束等待，须指出具体字段及多出的时段。持续状态与真实动作同区间出现不自动等于额外计时，不能重复扣算。没有原文明确停顿也不意味着一切静态观察都禁止；若本次明确要求删除额外停顿，检查是否确实删掉等待及其时长。不能仅以“未实拍/未知精确速度”否定全部估时，也不能只因数字覆盖完整就认定表演合理；存在具体不可行条件时列出条件与修订方向。动作点位概括不替代完整画面，但完整画面已有原文动作时，不能仅因占位note未重复每个步骤判漏演。
【逐句动作核对】必须以actionRows逐一覆盖下方程序声明清单每个claimIndex，不能自行漏选或合并。逻辑每项含claimId、verdict（supported原文支持/inherited已建立的持续状态/staging纯摄影或静态空间设计/unsupported无依据）、sourceIds和reason；实际按行协议用输入索引定位，不重复输出claimId/sourceIds长字符串。
清单的explicitActorChanges列出程序保守识别到的人物动作变化原片段；非空时不能判staging或inherited。逐段回查本镜原文，依据存在则supported并引用对应动作ID，没有依据则unsupported；这不是程序替你判断动作已成立，空数组也不证明没有新增动作。同一句另含摄影摇转仍不免除这些人物动作的证据责任。
camera.movePurpose也是待核事实声明，不因是用途摘要免检；其中人物动作、对白及先后必须与原文、screenAction和时间表一致，不能正文先松手再回应、用途却写回应后才松手。逐拍先读取sourceIds对应的原文再评价时间，不把前一拍已完成的撑伞重复算作后一拍行走；连续不同说话人的完整台词须有足够先后发声时间，合在一个区间不证明允许同时说。不得仅以引用齐全或各字段分别流畅认定互相一致。
输出节制：每条actionChecks.reason尽量用20至40字点明主体、依据与关键判断，不抄整句候选或整段规则；复杂混合句可稍长，仍逐动作核对。sourceIds已提供原文定位，不在reason重复完整ID列表。六类证据和issues分别写必要的具体问题，避免相同说明反复展开。必须完整返回所有声明和六类结论，不能以节省输出为由漏项或省略失败证据。
每句可能包含多个动作，reason逐项说明谁做什么、原文哪部分支持；一句有一个无依据动作就判unsupported。引用存在不等于动作成立：甲看向乙不能证明乙回看甲；看向不必然转动身体；已有静态身体朝向不等于本镜再转身。潜台词、导演策略和摄影需要不是新增反应、等待、走动的依据。不要因动作很小就默许。摄影机的推摇移与不改剧情的静态构图可判staging；人物动作变化不能归为staging。inherited只能引用同空间前镜已建立状态，不表示重演原动作；sourceIds须来自前镜。supported必须引用该声明所在镜头或策略组的具体原文；策略也独立核对，不能用错误策略给画面背书。unsupported也解释具体缺少何种依据，可以sourceIds为空；不得只列失败项。
混合句按其中人物动作决定证据责任，不按字段名或最长子句分类：例如“甲走到门口，摄影机随之摇转”，若本组原文确有甲走到门口，整句supported并引用该动作，reason另说明摇转是摄影设计；不能因句子位于occlusion或camera字段就整句staging。若新增甲低头，即使其余摄影成立仍unsupported。当前镜原文明确“乙留在室内”可用supported引用本镜状态，不能填inherited再引用本镜ID；inherited专用于前镜建立的状态。转向某目标不自动证明指定身体旋转角度或起始朝向，具体动作与静态朝向依据须分别核对。
清单ID含字段路径和句号序号；一句同时写持续站位和当前动作时可判supported并分别引用同空间前镜状态与本镜动作，reason区分两者；新执行动作的证据必须来自本镜sourceIds，不能用前镜已发生动作支持再次表演。摄影设计也可引用同空间前镜已建立位置作上下文。这些引用不能越过换场借用未来事实。完整引用表已在下方方案中提供。
【程序声明清单与允许引用分组】${JSON.stringify(directDirectory)}
上表review-citations-v1直接展开，不使用共享节点引用。localSourceIndexes/priorSourceIndexes分别与同组localSourceIds/priorSourceIds按位置一一对应，均为全局原文目录编号，不是组内序号。已有ID不能因候选的sourceIds只列本镜就误判为缺失；实际语义仍逐项核对，允许引用不代表已支持动作或持续状态。shotChecks/issues仍只定位本镜sourceIds/observationRefs，不把actionRows的前镜继承权限套给它们。
每个claim的evidenceGroupId只指向groups中同名分组；它不是原文ID，不可填入sourceIds。supported/staging/unsupported的sourceIds只能从该组localSourceIds与priorSourceIds选择；inherited只从priorSourceIds选择。全局证据目录有此ID，不表示本声明有权引用，不能引用其他组或跨空间前镜；没依据可判unsupported并用空数组，不捏造ID，不因分组可选就认定语义正确。仍须完整返回所有actionChecks。
导演可以设计原文未写的摄影方式：摄影机平移/摇镜、门扇造成的遮挡推导、构图与景别不要求剧本逐字写过，可判staging并用空sourceIds；须依据同版布局、相机点位和动作时序检查是否成立，不能仅因原文没写摄影机移动或遮挡就判unsupported。若文字说固定却实际平移，按真实矛盾退回；人物新增转身/低头/停顿/等待与摄影设计不同，不能用staging放行。必须区分摄影推导有误与缺少原文摄影指令。
检查六类：facts动作主体、顺序和不新增剧情；orientation身体/头部/视线与空间；props已放下不重新拿起、同一实体数量与持物衔接；sound台词发声者、VO/OS口型与时点；visibility摄影机能否看见本镜关键动作、是否跨空间无法执行；strategy实际切镜是否遵守coverage/cutPolicy，而非摘要复述。
【审阅职责与分时声音契约 review-duty-v1】cameraIntent.start/end、openingView/endingView的visibleCharacters是该时点的最低必见要求，不是排他入画名单；全镜visibleCharacters是该镜承担的入画职责，不是其他在场人物必然不可见的证明。不能因未列名就推定出画，也不能仅凭名单不全就声称与“另一人仍入画”矛盾、要求补名单或新增离场动作；只有候选另有明确排他构图、实际几何/画幅或原文依据时才能作相应判断。明确的“全程入画”仍须另核实际取景与遮挡，不因最低名单而自动通过。近景/远处等文字应按当时相机光轴深度核对，人物静止或留在某场景不代表位于远景，不能以世界南北代替画面纵深。
声音按同一镜内各时点分别核对发声者、听者与现场口型：听电话时不配口型，不代表随后不能按原文答话；原文有答话时不得在sound总证据写成“不回应”。OS不能被场内人物听见的限制只针对OS，不得套到真实电话声或现场对白。总证据须与逐项声明及原文一致，不能逐项确认答话、汇总却否认答话；发现候选真实矛盾应列问题，审阅自身总结有误应纠正总结，不改原文或候选来迎合误判。
空间v2的site-X-Y就是俯视坐标(X,Y)，x东/y北。程序只证明候选点/起止占位未撞固定实体；请独立比较actors所选点与原文桌南/北、门内/外、柜台两侧和身体/视线文字。桌南侧人物朝北而机位在南侧时，人物背面朝镜头，不能同时宣称正脸。原文没有行走，不能因movementSourceIds引用了放杯等手部动作就默许换站位；引用存在不等于足部移动成立。地面区域不能延伸到布景之外帮机位作弊。onsite/enters/leaves/absent须与原文时点及前镜出态一致，画外但在场仍有占位。活动门扇随开关改变遮挡，静态门洞并不保证窄缝足够展示室内人物和细物；人物移动中与摄影机如何避让、高度/视锥及小物可辨仍须独立判断，不能因程序通过而全部true。
人物presence以共享布景的起止物理在场为准；离开画面、离开门厅或雨棚的标题区域，不自动等于离开联合布景。若收尾仍在联合布景有终点，占位仍保留，onsite可以起止点不同；leaves只有开拍点，不能一边填leaves一边填终点，也不能为了格式删去事实存在的终点。程序地面校验仅证明整段在同布景带余量矩形的连续覆盖内，不证明实拍路径或动作已验收。
特别检查：引用ID正确也可能画面文字写错；持续握持不同于提前执行结尾握紧；静态姿态可在多个画面延续，不因再次看见判定重演。脚本标题不一定是每个动作的物理地点，取物可能仍在前场；以动作和明确空间归属审阅。sourceLocations也是待审声明，不能当事实源：上镜物品在室内桌上，下镜先取物再到门外，那么取物起点仍在室内；若sourceLocations和openingSceneId却标门外，即使文字重复原句也必须报facts/visibility问题。固定门外机位不能隔着遮挡物拍清室内取物；连续跟随须从实际动作起点开始，不能只在movement写跟随便通过。
逐镜区分开拍、过程和结束：不透明闭袋内物件形状开拍不可见；之后按原文打开或取出才可见，不能将后续可见误判为提前可见，也不能要求隐藏事实必须入画。透明容器按材质与遮挡判断。
先逐镜填写shotChecks，回查原文精确引用，推导首动作实际起点、结束空间、持物/身体朝向继承、机位可见性和切镜必要性，再给六类结论。expectedOpeningSceneId/expectedEndSceneId是你依据原文独立推导的实际空间ID，使用ep-scene-N，不能照抄候选错误归属。cameraFeasible/stateConsistent/cutJustified逐镜明确真假；证据写“不可见/需改”时不能同时填true。不能用候选声称“可见”代替摄影机与遮挡关系的推理。若机位、运镜、cutReason互相矛盾则标出。策略本身若偏离所选规则或包含事实错误，也必须报strategy/facts问题，不因为镜头遵循了错误策略而通过。
【事件开始与跟拍收尾必须分开】sourceLocations只登记动作开始地。例如本镜从门厅推门走到门外雨棚，事件仍归门厅，但摄影若跟随人物到雨棚结束，expectedEndSceneId须对应雨棚场次，不得照抄最后sourceLocation.sceneId或openingSceneId。另一人仍留门厅不改变跟拍收尾；若实际镜头选择留在门厅看送别，则按该真实取景独立判断，不能一律把移动目的地当镜头端景。联合布景只表示共用空间坐标，不证明两个场次ID可互换。依据完整动作结果、coveragePlan.cameraEnd/route、实际composition与endingSpace逐项比较；三者不同须报facts/strategy问题，并明确应修人物端景还是摄影拍法，不把正确文字当成元数据已正确。程序不从未划分场次区域的联合坐标推断端景。
【摇转开拍独立核对】openingView只声明第一个摄影机点、人物起点的明确方向与开拍入画者；检查其与开拍构图及cameraZone一致，不能用空名单避开实际双人同框要求。全镜visibleCharacters包含后续入画职责，不等于开拍所有人都在画内。程序开拍表仅查前半平面，末点不洗白起点矛盾，不证明FOV/动态遮挡；无openingView的旧方案仍须人工核对，changing不代表开拍已过。
OS内心独白只有观众可闻，场内他人不能听到、回应或因其产生反应；即使嘴唇未动、标了OS，若screenAction写其他人物听到此心声后反应，仍是sound/facts错误。其他原文事件触发的反应需有独立依据。
每个镜号表示一个物理镜头，不是连续画面中的段落编号；相邻同机位同构图连续表演却单列镜号，或候选明确说与前镜不切换、不需改变观看位置而仍另起镜号，必须审查cutJustified并说明真实切点；只说情绪变化不能证明需要切镜。
覆盖组本身也待审，不因镜头符合coveragePlan就默认切点合理。若声明camera-intent-v1，cameraIntent为权威结构，cameraStart/route/cameraEnd是程序派生说明；分别核对start/end及path，不混用两端。逐组核查cameraStart→route→cameraEnd与最终camera是否一致，绕桌/自行车/门框从哪侧走、是否穿过演员或遮挡物、是否能在原文连续行动期间完成。只有“不切机位/弧线移动”而无路线依据不能证明可拍；不能为摄影机擅自让人物等待、转身或新增空间。若关键条件不足以支持本镜，报strategy/visibility问题并说明具体缺口。无需凭空要求精确米数或虚构场地尺寸。
若有spatialLayout，以它作为全场同版的导演空间草案，而不是每镜自行猜布局；spatialRoute坐标必须与最终camera文字相符，检查机位与人物原文朝向是否变成背面、门洞/遮挡物的路线是否可行。坐标是设计提案，不是原文实测；不违背原文的门桌位置设计可以成立，不因原文没建筑尺寸直接判错。但待核对假设不等于已看过资产图，更不等于实片可拍。程序2D检测不覆盖视线高度、画幅、微小钥匙可辨性、人体挡位、动作速度，需独立说明。文字声称固定但路径多点移动，或每镜换门桌位置必须报错。不要为“不切”插入原文没有的停顿或人物行进，也不要把后期字幕画到手机屏幕或道具上。
不要凭空认定认出/交还/交换等动机。连续观察若每个动作或换发言人都切镜，或同机位无必要另起镜号，是策略未执行。不得因为镜数多或少直接判错，需具体理由。非对白镜不必有新信息；必要空镜/反应镜可以成立。
只要有实质问题，对应passed=false且issues逐项列出；不能写通过后再在evidence指出矛盾。没有问题才全部passed=true且issues空。每类evidence必须点名具体镜号和已检查的描述；strategy要比较实际切镜与策略。
每个passed=false的category都必须有同category的issues，且每条含具体shotIndex与本镜sourceId。其他类别有问题不表示六类全不通过；没有发现该类别实质问题应如实通过，不能把“尚待预演”泛化为全部false。禁止仅在evidence里写问题却漏掉issues，或将节奏估时问题填成声源/道具错误。
shotChecks和issues的每条证据优先只返回sourceId，从下方独立原文证据目录选择本镜sourceIds或observationRefs中的一个ID，系统回填逐字原句，省略sourceQuote。不能从候选画面编写引文；如兼容返回sourceQuote，也必须与所选原文一致。checks必须完整给facts、orientation、props、sound、visibility、strategy六项，即使发现问题也不能只输出失败项。
只返回JSON：{"version":"review-rows-v1","actionRows":[[1,"supported",[1],"逐个动作、主体及状态的具体核对"]],"shotChecks":[{"shotIndex":1,"sourceId":"s1-l1-p1","openingSpace":"首动作实际起点","endingSpace":"动作结束空间","expectedOpeningSceneId":"ep-scene-N","expectedEndSceneId":"ep-scene-N","cameraFeasible":true,"stateConsistent":true,"cutJustified":true,"firstAction":"首个实际动作与其位置","stateContinuity":"前镜持物与朝向如何继承","cameraVisibility":"实际机位/遮挡/运镜能否看见全部重点","cutNecessity":"实际切点与规则和策略是否一致"}],"checks":[{"category":"facts","passed":true,"evidence":"具体依据"},{"category":"orientation","passed":true,"evidence":"具体依据"},{"category":"props","passed":true,"evidence":"具体依据"},{"category":"sound","passed":true,"evidence":"具体依据"},{"category":"visibility","passed":true,"evidence":"具体依据"},{"category":"strategy","passed":true,"evidence":"具体依据"}],"issues":[{"shotIndex":1,"category":"上述类别","description":"具体问题和修订方向","sourceId":"s1-l1-p1"}]}。行内容仅为格式示例，必须独立核对全部输入，不能照抄示例判定或引用。
【独立原文证据目录】${JSON.stringify(sources.map((s, i) => ({ sourceIndex: i + 1, id: s.id, text: s.text })))}
【唯一剧情事实源】${source}
【导演解读含规则】${JSON.stringify(director)}
【本次人工审阅修订要求，逐条核对落实但不得改变原文】${compact(plan.revision ? { ...plan.revision, comparison: plan.revision.comparison ? { ...plan.revision.comparison, baselineKey: undefined } : undefined } : '无')}
【策略和完整镜头】${compact({ strategy: plan.strategy, shots: plan.shots })}
【结构化策略与人物端点联合依据】${JSON.stringify(plan.spatialProposal ? strategyOccupancyEvidence(plan.strategy, plan.spatialProposal.blocking) : [])}。逐端核对，不交换开拍/收尾墙体与投影。无问题只表示未触发有限二维否决，不证明FOV或动态可拍。
【摄影起始职责及程序开拍证据】${compact(plan.spatialProposal?.framing.groups.map((frame, i) => ({ shotIndex: i + 1, openingView: frame.openingView,
  visibleCharacters: frame.visibleCharacters, evidence: frame.openingView && plan.strategy?.spatialLayout && plan.shots[i]?.spatialRoute
    ? openingViewEvidence(plan.strategy.spatialLayout, plan.shots[i].spatialRoute!, frame.openingView) : '旧提案未声明，不视为开拍通过' })) ?? [])}
【摄影收尾职责及程序端点证据】${compact(plan.spatialProposal?.framing.groups.map((frame, i) => ({ shotIndex: i + 1, endingView: frame.endingView,
  evidence: frame.endingView && plan.strategy?.spatialLayout && plan.shots[i]?.spatialRoute
    ? endingViewEvidence(plan.strategy.spatialLayout, plan.shots[i].spatialRoute!, frame.endingView) : '旧提案未声明，不视为收尾通过' })) ?? [])}。逐项对照策略cameraEnd/route和摄影文字，正forward不等于落入真实画幅；不能用开拍方向代替收尾。若有显式尺度/画幅/高度/焦距条件，按条件验算取景，缺参数不默认编造，更不以程序未证明可拍断言所有候选不可拍。
【程序取景几何证据】${compact(plan.strategy?.spatialLayout ? plan.shots.map((shot, i) => ({ shotIndex: i + 1, ...spatialViewEvidence(plan.strategy!.spatialLayout!, shot) })) : [])}
【明确端点构图的瞬时左右证据】${compact(plan.spatialProposal?.framing.groups.map((frame, i) => ({ shotIndex: i + 1,
  endpoints: (['opening', 'ending'] as const).flatMap(endpoint => {
    const view = endpoint === 'opening' ? frame.openingView : frame.endingView;
    const route = plan.shots[i]?.spatialRoute;
    return view && route && plan.strategy?.spatialLayout ? [{ endpoint, ...endpointCompositionEvidence(plan.strategy.spatialLayout, route, view, endpoint, { ...frame.camera, note: frame.note }) }] : [];
  }),
})) ?? [])}。只按明确时点及单一直接光轴核左右，未标时点/过程中/镜中呈现不假装通过。前景一词不证明哪个人离相机近；请另核真实站位，不以世界东西代替画面左右。
【固定机位与人物起止连线风险】${JSON.stringify(plan.shots.map((shot, i) => ({ shotIndex: i + 1, risks: shot.spatialRoute ? fixedCameraCrossingEvidence(shot.spatialRoute) : [] })))}。人物起止连线穿过固定机位时，当前协议没有人物中途路径/高度，不能仅将末光轴改朝南就通过。连线风险不是实测碰撞，移动相机空表也不证明避让；不能杜撰绕行、停步或场地尺寸。须按真实路径条件另核摄影，不能为原方案辩护。
【程序人物端点同射线风险】${JSON.stringify(plan.shots.map((shot, i) => ({ shotIndex: i + 1, overlaps: (['opening', 'ending'] as const).flatMap(endpoint => {
  const camera = endpoint === 'opening' ? shot.spatialRoute?.cameraPath[0] : shot.spatialRoute?.cameraPath.at(-1);
  return camera ? actorRayOverlapEvidence(shot.spatialRoute?.actors, camera, endpoint) : [];
}) })))}。此表保留画外但物理在场的人，近人仍可能挡远人。逐项检查关键交接手部、身体与脸部是否有实际可见依据，不能只说“在前半平面/焦距广/已声明可见”就通过。中心线重叠只证明俯视顺序，不证明完全遮挡；非空不机械否定，空表不证明无人体遮挡。存在未解决的交接遮挡且候选只声称清楚时，报visibility问题并要求改摄影或提供可核对的取景条件，不新增挪人动作。
【程序实际机位相对全部设施的世界方位，含marker】${compact(plan.strategy?.spatialLayout ? plan.shots.map((shot, i) => ({ shotIndex: i + 1,
  sites: (shot.spatialRoute?.cameraPath ?? []).map(p => ({ ...p, anchors: siteAnchorRelations(plan.strategy!.spatialLayout!, p, [shot.openingSceneId, shot.endSceneId]) })),
})) : [])}。相对矩形的范围内/边界不推断外侧。此表不是画面左右或可拍证明；必须核对strategy及camera文字是否与实际坐标相反，不能因是摄影设计就放行方位矛盾。
【固定设施相对人物两端的世界方位】${compact(plan.strategy?.spatialLayout ? plan.shots.map((shot, i) => ({ shotIndex: i + 1,
  endpoints: actorAnchorRelations(plan.strategy!.spatialLayout!, shot.spatialRoute?.actors, [shot.openingSceneId, shot.endSceneId]),
})) : [])}。anchorXRelativeToActor/anchorYRelativeToActor是设施相对该人物端点的方向，不是人物相对设施或相机方向。范围重叠含边界，不猜外侧。逐项核对screenAction、策略及摄影note/composition的“始终在人物某侧”等声明；固定设施不动，人物移动后相对侧可能改变，双端方向相反时不能写始终同侧。即使双端相同也不证明中途全程同侧；此表不含实际运动路径。世界南北不能直接写画面背景/前景，须结合对应时点的机位与光轴另核；本表不证明FOV、门扇/人体/伞面动态遮挡或可辨性。
【固定光轴职责】cameraIntent.axisMode=fixed声明全程不摇转、机位不移动，须核对摄影、画面及策略说明是否仍藏有中间摇转；旧方案无此字段时，即使起终同向也不能推断全程固定。声明合规不证明人物/手部/道具全程可辨或动态无遮挡。
【时间安排说明来源】新source-schedule-v1将原文范围与时间区间编译为持久化reason，编译文字只描述引用与重叠，不是另一次表演或通过证据。必须自行对照每拍sourceIds的原文动作/对白与实际区间、全镜screenAction，检查发声顺序、动作因果、并行是否可行、静态建立/行走是否拖长；不因没有重复台词文字就省略节奏复核。
上述forward为目标相对光轴的前后投影，right为画面右方向投影，均为设计坐标而非米数；负forward是背后，正right在画面右侧。方位词按八/十六方位设计轴解释（北偏东22.5度等），非实测机位角度。仅明确且不转向的光轴适用，missing/ambiguous/changing/unsupported不能当已几何验证。worldFromFirstCamera是程序计算的目标相对开拍机位的世界方位，不可把同y坐标的正东写成北侧偏西；同属世界西北象限也不直接决定画面左右。不要把设计单位与50mm焦距组合断言真实画幅/分辨率；未知尺度与像素可辨性留待预演，不因没有米数直接判错。仍须检查确实存在的遮挡、方向矛盾和不可能的同时入画；不要以这些范围限制替候选辩护。`;
  const scope = shotScope === undefined ? '' : `\n【逐镜独立审阅范围review-scope-v1】本轮只输出第${shotScope}镜的actionRows、恰好一条shotChecks（shotIndex=${shotScope}）、该镜六类checks与issues。程序清单已只列本镜声明，claimIndex仍为全方案原编号，禁止重编或输出其他镜声明。全文与所有镜头是只读上下文：仍独立检查本镜与前后镜的事实继承、切点、节奏、策略及空间关系。下文“全部/完整”指本轮清单全部项，不重做其他镜的输出；不得因范围缩小跳过跨镜核对。checks证据只描述本镜，问题定位本镜；全局策略对本镜有影响也须指出。仍返回review-rows-v1。每条reason指出具体依据，避免抄写整句候选或在多个类别复述同一推导。`;
  const batch = claimIndexes === undefined ? '' : `\n【声明输出批次review-batch-v1】${JSON.stringify({ shotIndex: shotScope, claimIndexes })}\n本批actionRows只输出上述编号，恰好每条一行，不能重编或补入本镜其他编号。前述本镜“全部声明”在本批仅指这份清单全部项；本镜shotChecks与六类checks仍完整返回，须结合全上下文检查时间、摄影和上下镜衔接，不能因为声明输出分批跳过这些职责。其他批次不在本次输出范围，但上下文内的真实矛盾仍须在本镜issues说明。理由与各类证据点明必要事实，勿重复抄写全段候选。`;
  return `${prompt.split('\n')[0]}${scope}${batch}\n${prompt.split('\n').slice(1).join('\n')}\n【共享复核证据review-evidence-v1】${JSON.stringify(encodeReviewEvidence(sections))}`;
}

export function parseShotPlanReview(content: string, source: string, plan: ShotPlan): ShotPlanReview {
  let payload: unknown;
  try { payload = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw new Error('分镜审阅格式错误：返回内容不是有效JSON；原响应已保留，请修订格式后重新复核'); }
  const checked = schema.safeParse(expandReviewRows(payload, source, plan));
  if (!checked.success) throw new Error(`分镜审阅字段不符合契约：${checked.error.issues.map(issue => `${issue.path.join('.')}：${issue.message}`).join('；')}`);
  const review = checked.data;
  const originals = planningSources(source);
  review.issues.push(...validateActionChecks(plan, originals, review.actionChecks));
  for (const item of [...review.shotChecks, ...review.issues]) {
    if (!item.sourceId) continue;
    const candidate = plan.shots[item.shotIndex - 1];
    const fact = originals.find(s => s.id === item.sourceId);
    if (!fact || !candidate || ![...candidate.sourceIds, ...(candidate.observationRefs ?? [])].includes(item.sourceId)) throw new Error(`S${item.shotIndex}复核证据ID无效或不属于本镜：${item.sourceId}`);
    if (item.sourceQuote && evidenceText(item.sourceQuote) !== evidenceText(fact.text)) throw new Error(`S${item.shotIndex}复核证据ID与引文不一致`);
    item.sourceQuote = fact.text;
  }
  if (new Set(review.checks.map(c => c.category)).size !== categories.length) throw new Error('镜头复核缺少必检类别或类别重复');
  if (JSON.stringify(review.shotChecks.map(c => c.shotIndex)) !== JSON.stringify(plan.shots.map((_, i) => i + 1))) throw new Error('逐镜空间与状态复核缺失或乱序');
  for (const shot of review.shotChecks) {
    if (!matchesSourceQuote(source, shot.sourceQuote)) throw new Error(`S${shot.shotIndex}复核引文无效：${shot.sourceQuote}。请从原文逐字摘取一个短句，不引用候选画面或改写。`);
  }
  for (const issue of review.issues) {
    if (issue.shotIndex > plan.shots.length || !matchesSourceQuote(source, issue.sourceQuote)) throw new Error(`镜头复核引用或镜号无效：S${issue.shotIndex} ${issue.sourceQuote}。请逐字摘取原文短句。`);
  }
  for (const shot of review.shotChecks) {
    const candidate = plan.shots[shot.shotIndex - 1];
    // Explicit self-contradictions require another review, never flipped flags.
    const decisions = [
      { passed: shot.cameraFeasible, explanation: shot.cameraVisibility },
      { passed: shot.stateConsistent, explanation: shot.stateContinuity },
      { passed: shot.cutJustified, explanation: shot.cutNecessity },
    ];
    for (const decision of decisions) {
      const saysFailure = /(?<!无|不)(?:必须|需要|需)(?:调整|修改|合并|纠正)|切点不成立|切镜不成立/.test(decision.explanation);
      const saysPass = /(?:本镜|连续镜头|切点|切镜)(?:作为[^，。；]{0,12})?(?:成立|符合策略)|(?:机位可行|无需修改|无需调整)/.test(decision.explanation);
      if ((decision.passed && saysFailure) || (!decision.passed && saysPass && !saysFailure)) {
        throw new Error(`分镜审阅自身矛盾：S${shot.shotIndex}真假结论与解释不一致，请仅重新审阅当前方案并给出一致证据`);
      }
    }
    const fail = (category: typeof categories[number], description: string) => review.issues.push({ shotIndex: shot.shotIndex, category, description, sourceQuote: shot.sourceQuote });
    if (shot.expectedOpeningSceneId !== candidate.openingSceneId || shot.expectedEndSceneId !== candidate.endSceneId) fail('facts', `首末动作实际空间${shot.expectedOpeningSceneId}→${shot.expectedEndSceneId}与候选${candidate.openingSceneId}→${candidate.endSceneId}不一致；${shot.openingSpace}；${shot.endingSpace}`);
    if (!shot.cameraFeasible) fail('visibility', shot.cameraVisibility);
    if (!shot.stateConsistent) fail('props', shot.stateContinuity);
    if (!shot.cutJustified) fail('strategy', shot.cutNecessity);
  }
  for (const issue of shotPlanDiagnostics(plan)) {
    const quote = review.shotChecks.find(check => check.shotIndex === issue.shotIndex)!.sourceQuote;
    if (!review.issues.some(prior => prior.shotIndex === issue.shotIndex && prior.category === issue.category && prior.description === issue.description)) review.issues.push({ ...issue, sourceQuote: quote });
  }
  // An explicit issue or per-shot contradiction always vetoes a passing summary.
  review.checks = review.checks.map(c => ({ ...c, passed: c.passed && !review.issues.some(i => i.category === c.category) }));
  const missingIssues = review.checks.filter(c => !c.passed && !review.issues.some(i => i.category === c.category));
  if (missingIssues.length) throw new Error(`未通过的复核类别缺少可修订问题：${missingIssues.map(c => `${c.category}：${c.evidence}`).join('；')}。请逐类核对；确有问题须在同category的issues提供具体镜号和原文ID，没有实质问题则如实通过，不把其他类别的问题扩散到全部类别`);
  return { ...review, inputKey: shotPlanReviewKey(plan) };
}

export function assertShotPlanReviewed(plan: ShotPlan) {
  const diagnostics = shotPlanDiagnostics(plan);
  if (diagnostics.length) throw new Error(`镜头方案存在待预演核对的矛盾：${diagnostics.map(issue => `S${issue.shotIndex} ${issue.description}`).join('；')}`);
  if (!plan.strategy || !plan.review || !samePlanningJsonKey(plan.review.inputKey, shotPlanReviewKey(plan))) throw new Error('镜头方案尚未完成当前版本的事实与导演策略复核，请重新规划');
  if (plan.previsConditions) {
    const conditions = previsConditionsSchema.parse(plan.previsConditions);
    if (!plan.strategy.spatialLayout || !plan.spatialProposal || conditions.cameraHeightsMeters.length !== plan.shots.length
      || plan.spatialProposal.framing.groups.length !== plan.shots.length) throw new Error('条件预演缺少完整布局、逐镜摄影或高度依据');
    plan.spatialProposal.framing.groups.forEach((frame, i) => {
      const route = plan.shots[i].spatialRoute;
      if (!route) throw new Error('条件预演缺少镜头路线');
      assertConditionalFraming(conditionalFraming(plan.strategy.spatialLayout!, route, frame, conditions, i + 1), frame.camera.shotSize);
    });
  }
  const claims = shotActionClaims(plan), actions = plan.review.actionChecks;
  if (!actions || actions.length !== claims.length || new Set(actions.map(a => a.claimId)).size !== claims.length
    || claims.some(c => !actions.some(a => a.claimId === c.id))) throw new Error('镜头方案动作逐项复核缺失或未通过');
  const unsupported = actions.filter(a => a.verdict === 'unsupported');
  if (unsupported.length) throw new Error(`镜头方案动作逐项复核未通过：${unsupported.map(a => `${a.claimId}：${a.reason}`).join('；')}`);
  if (plan.review.issues.length || !plan.review.shotChecks || plan.review.shotChecks.length !== plan.shots.length || plan.review.checks.length !== categories.length
    || plan.review.shotChecks.some((c, i) => c.shotIndex !== i + 1)
    || plan.review.shotChecks.some((c, i) => !c.cameraFeasible || !c.stateConsistent || !c.cutJustified
      || c.expectedOpeningSceneId !== plan.shots[i].openingSceneId || c.expectedEndSceneId !== plan.shots[i].endSceneId)
    || plan.review.checks.some(c => !categories.includes(c.category))
    || new Set(plan.review.checks.map(c => c.category)).size !== categories.length || plan.review.checks.some(c => !c.passed)) {
    throw new Error(`镜头方案复核未通过：${plan.review.issues.map(i => `S${i.shotIndex} ${i.description}`).join('；') || '必检项未通过'}`);
  }
}

