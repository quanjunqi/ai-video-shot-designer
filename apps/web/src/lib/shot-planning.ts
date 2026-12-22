import { assertScriptReady } from '@/config/script/script-preflight';
import { z } from 'zod';
import { planningJsonKey, samePlanningJsonKey } from './planning-json-key';
import type { DirectorInterpretation, Episode, ShotCard } from '@/types';
import type { ShotPlan, ShootingStrategy } from '@/types/shot-planning';
import { sceneSpatialSchema, shotSpatialSchema, validateSceneSpatial, assertSpatialApproved, type SpatialReference } from './scene-spatial';
import { describeSpatialSites, resolveSpatialOccupancy } from './scene-occupancy';
import { groundedActorSides } from './scene-relations';
import { assertActorPlanContinuity, spatialActorCandidates } from './shot-spatial-continuity';
import { assertProposalShots, type ShotSpatialProposal } from './shot-spatial-proposal';
import { assertSpatialView } from './scene-view';
import { shotTimingSchema, assertExplicitTimingTotal, assertShotTiming, assertTimingDialogueScope } from './shot-timing';
import { assertShotEndpointSpace } from './shot-endpoint-space';
import { assertFixedAxisText } from './strategy-camera-intent';

const text = z.string().trim().min(1).max(800);
const schema = z.object({ shots: z.array(z.object({
  sourceIds: z.array(text), observationRefs: z.array(text).optional(), openingSceneId: text, endSceneId: text,
  sourceLocations: z.array(z.object({ sourceId: text, sceneId: text })).optional(), screenAction: text.optional(),
  spatialRoute: shotSpatialSchema.optional(),
  narrativeBeat: text, purpose: text, audienceInfo: text, visualFocus: text, cutReason: text,
  durationSeconds: z.number().int().min(1).max(120), timingReason: text, timingPlan: shotTimingSchema.optional(),
  camera: z.object({ shotSize: z.enum(['远景', '全景', '中景', '中近景', '近景', '特写']),
    lens: text, movement: text, composition: text, cameraZone: text, movePurpose: text }),
})).min(1).max(160) });

/** 标点只产生可引用原文片段，不在此决定镜头边界。对白始终保持整句。 */
export function planningSources(source: string) {
  const ir = assertScriptReady(source);
  return ir.scenes.flatMap((scene, sceneIndex) => scene.lines.filter(line => line.kind !== 'marker').flatMap((line, lineIndex) => {
    const actionText = line.text.replace(/^\s*△\s*/, '');
    const parts = line.kind === 'action' ? actionText.match(/[^，。；！？!?;]+[，。；！？!?;]?/g) ?? [actionText] : [line.text];
    return parts.filter(part => part.trim()).map((part, partIndex) => ({
      id: `s${sceneIndex + 1}-l${lineIndex + 1}-p${partIndex + 1}`, sceneId: `ep-scene-${sceneIndex + 1}`,
      sceneIndex, sceneLabel: scene.label, location: scene.location ?? scene.label, time: scene.time ?? '',
      characters: scene.characters, kind: line.kind, text: part, raw: line.raw, speaker: line.speaker, tone: line.tone,
    }));
  }));
}

export function shotPlanBasis(source: string, director: DirectorInterpretation | undefined, ratio: string, spatialReferences?: SpatialReference[]) {
  return planningJsonKey(['strategy-v20-endpoint-space', source, director, ratio, spatialReferences]);
}

export function assertDirectorForPlanning(director?: DirectorInterpretation) {
  if (!director?.themeAndConflict?.coreConflict?.trim() || !director.keySceneFocus?.some(item => item.directorIntent?.trim())) {
    throw new Error('请先完成导演解读，至少明确核心冲突和场景导演意图；不再按对白自动拆镜');
  }
}

export function buildShotPlanningCorrectionPrompt(prompt: string, content: string, reason: string): string {
  const spatialAdvice = /占位|在场时点|地面|机位路径|光轴|取景|入画/.test(reason) ? '\n【空间修订】先核对共享布景与起止物理在场，不按离开画面或场次标题机械填写leaves；收尾有真实站位且仍在联合布景时核对onsite。不得直接删正确的结束点凑字段。若候选表提供nextCameraIds，相机移动仅沿其相邻点连接；该表只校验地面与静态实体，仍须核对人物避让与取景。光轴冲突以报错给出的相机/目标坐标与相对世界方位为依据，先判断目标到底在相机哪侧，不仅把西北改成西偏北；同步cameraZone、movement、composition及画面左右。若原策略路径确实不能执行，明确说明，不能挪人或补剧情迁就。' : '';
  // Serialization only: keep every field and string value. The original paid
  // response remains in session.responses, never overwrite it with this copy.
  let previous = content;
  try { previous = JSON.stringify(JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))); }
  catch { /* Malformed output stays intact for format correction. */ }
  const correction = `【上次响应已返回但未通过复核；本次只修订此阶段】\n${reason}${spatialAdvice}`;
  const spatialPriority = spatialAdvice ? '【先解决空间矛盾，再填写完整镜头】允许重新选择符合策略的摄影机C候选，不要求保留错误C编号。先把人物A点与原文相对门/桌的站位核对，再从真实C点和取景方向决定构图；禁止保留错误坐标仅修改方位文字。人物/设施不能为构图挪动。若原策略要求的同框确实无法落实，明确报告策略冲突，不反复复制被拒方案。\n' + correction + '\n' : '';
  return `${spatialPriority}${prompt}\n${spatialAdvice ? '' : correction}\n【被拒绝输出】${previous}\n保留正确内容，修正所列问题，不补剧情。
【引用修订原则】对照有序原文逐项检查：每个sourceId在所有镜头的sourceIds中合计恰好出现一次，且顺序与原文一致。重复项只去掉多余引用，必须保留一次；不得把重复事件全部删除。缺失项须恢复该原文事件及其实际画面/声源，不只补ID。持续观看已发生事件使用observationRefs，不得重新表演。逐镜同步sourceLocations与sourceIds，保留正确的物品状态、对白、镜头目的与切点。重新输出完整方案，不输出补丁。`;
}

export function buildShotPlanningPrompt(source: string, director: DirectorInterpretation | undefined, ratio: string, strategy?: ShootingStrategy) {
  assertDirectorForPlanning(director);
  const sources = planningSources(source);
  const routeContract = !strategy?.spatialLayout ? '' : strategy.spatialLayout.geometryVersion === 2
    ? ',"spatialRoute":{"cameraSiteIds":["本版可用候选ID"],"actors":[{"name":"真实候选人物姓名","presence":"onsite","openingSiteId":"本版可用候选ID","endingSiteId":"本版可用候选ID","sourceIds":["原文ID"],"movementSourceIds":[],"note":"开拍与收尾的原文依据和相对设施关系"}],"lookAtAnchorIds":[],"note":"机位朝向与限制"}'
    : ',"spatialRoute":{"cameraPath":[{"x":10,"y":20}],"lookAtAnchorIds":[],"note":"机位与可见范围"}';
  return `【生成对象】shots是一组实际物理镜头，sourceIds是镜头内连续发生的节拍；多个动作/发言可属于同一个镜头。先按整场coverage组织节拍，再选择真实切点，最后才填写shots。镜内推近/摇移不得自动另起镜号；同机位有意跳切也须交代实际切点，不得同时说无需改变观看位置。物理镜头时长按表演需要估计，模型片段容量由下游单元处理，不在此按容量切镜。
一个物理镜头内部的movement和cameraZone只能描述连续运动与真实移动路径，不能使用切至、切回或跳切偷偷容纳多个镜头。
共享布局镜头在cameraZone明确写“镜头朝北/东北/东/东南/南/西南/西/西北”之一，可另说明微俯或微仰。机位在桌南侧不等于镜头朝南；镜头朝北不能直接拍到身后南门，人物在机位西边不能声称向东拍该人物。画面左右以光轴为准，不机械等于世界东西。仅需要叙事重点入画，身后背景可如实留画外；不为同框挪动人物/门桌。摇镜则明确朝向如何随动作改变，不能把一个方向套全程。归一化坐标不是米数，不据它伪造50mm真实拍摄距离。
cutReason只解释从前镜切入本镜的边界；本镜内部不切、字幕叠加或延续同一画面属于镜内节拍，不得另列物理镜号。若有时间跳切，明确时间省略及切点。
可见性按开拍→动作过程→结束分别推导，剧情事实不等于此刻画面可见：不透明合口袋里的钥匙不能提前看清形状；只有原文打开袋口、取出后才可呈现，不能为展示道具新增开袋动作。透明容器可见与被遮挡须按实际材质和机位判断。screenAction必须交代这一时序，不要求每个原文事实都同屏可见。
每镜视觉职责须与构图可见内容一致：两人视线必须由面部/反应/可辨倒影建立；纯物件特写只证明物件状态，不能靠写“同时看向”假定眼神入画。延续前镜已建立状态与本镜重新证明须区分。技术标记（蒙太奇、闪回、字幕）不是实体地点，也不要求摄影机穿过不连续空间。
【人物在场依据与事件归属分开】actors[].sourceIds不得为空。人物本镜没有新动作但仍在场，可以引用同一实际空间前镜已建立其站位/在场的原文ID；该ID只作为人物说明依据，不重复加入本镜顶层sourceIds，不表示重新执行之前动作。人物sourceIds与本镜事件sourceIds不是同一用途。别为补依据新增回看、转身、点头或重复对白；movementSourceIds仍必须是本镜真实移动/入离场动作。
字段契约以下方唯一完整JSON骨架为准：文本字段为非空字符串（不超过800字），sourceIds等引用字段为字符串数组，durationSeconds为1–120整数，shots为1–160项。只选单个枚举值，不输出“/”连接的选项。精简screenAction与note，避免重复抄写整场事实，仍保留必须发生的动作与声源。
你是短剧分镜导演。根据完整导演解读先确定叙事节拍、信息揭示和情绪转折，再决定镜数、视点、切点和合理时长。不要按动作行数、对白有无、镜号循环景别拆镜。一镜有一个主要叙事目的，可容纳自然连续动作；不要为同一状态无理由切镜。关键线索要可辨识，人物反应要有观看时间。
镜头规划先于人物调度和图片生成。必须执行下方已确定拍摄策略，而不是只在摘要复述。叙事节拍不等于物理镜头；一镜可含问答、沉默、多个连续动作。换发言者不自动切镜；同机位同构图连续表演必须合成一镜，不能列两个镜号再写“不切镜”。先检查每个切点是否真正需要改变观看位置，不需要则合并，但不设镜数配额。
必须具体说明每镜screenAction（画面实际看见的动作、持续状态与发声职责，不能只列关键词）、purpose、audienceInfo（观众新知道什么或继续观察什么）、visualFocus（必须看清什么）、narrativeBeat、cutReason（第一镜写建立视点；后镜说明为什么此时切入，不能只写硬切）、timingReason（动作/说话/反应各需多少时间）。durationSeconds由动作和对白实际长度估计，不套8/6秒或平均分配，不强迫满足视频模型单次容量；后续单元装箱另行处理。
原文片段只是引用单元，不等于镜头。同一句动作可按已有片段分配到多个镜头，也可合并多个片段；sourceIds标记首次发生的事件/状态建立，按输入全局顺序恰好覆盖每个ID一次，不重排、不重复、不漏。持续状态或已建立物体可多次被观看，用observationRefs引用，不表示重演动作。observationRefs是字符串ID数组，例如["s1-l1-p1"]，不得返回对象、原文或带sceneId的结构；没有观察引用时用空数组。原文明确的未操作、未移动、保留位置等否定/持续状态也须在sourceIds首次恰好分配一次，后镜才使用observationRefs，不能因状态持续就跳过首次引用。必要纯观察镜可sourceIds为空，但必须有合法observationRefs与切镜理由。旁白、声音、字幕和技术标记也必须分配且保留原职责。人物反应可用visualFocus描述，但不可新增未发生的动作、台词或持物。单纯空间介绍可作为同镜背景，不必另开空镜。
openingSceneId/endSceneId必须使用输入sceneId，表示实际物理空间，不是标题归属。sourceLocations为每个sourceId按同序标注实际sceneId。若场次标题后先描述在前场取物，该动作可归前场，后镜从门外到达接起；不能因为标题变化强迫取物动作单独切镜。仅允许本场或紧邻前场的空间归属，且必须有原文依据。一个物理镜头可覆盖相邻标题中的同一实际空间动作；若实际发生跨空间运动，必须给可执行机位，不能固定机位穿门。画面左右随摄影机变化，但身体朝向、视线目标与物理空间要兼容；绝不能让镜头遮住本镜必须看清的关键动作。
拿放状态须逐镜衔接：物品放桌后可就地合盖/推动，不得悄悄重新拿回手。持续握持不是再执行一次攥紧；结尾受话后的身体反应不能提前到台词前。VO/OS独立声源不分配现场口型。OS内心独白只有观众能听见，其他角色不能听到、回应或因该句产生反应；若有其他原文事件引发反应，明确其依据。原文没有转身就不要为机位需要新增转身。
解读中的潜台词是创作解释，不冒充原文事实；若解读把未明确所有权的物品称为交还、认出等，以剧本为准，不继承解读中的推测为新事实。有歧义时在purpose注明导演呈现选择，不补剧情。项目画风由项目美术设定管理，勿重新定义。
只返回JSON：{"shots":[{"sourceIds":["输入ID"],"observationRefs":[],"sourceLocations":[{"sourceId":"输入ID","sceneId":"实际空间ID"}],"openingSceneId":"输入sceneId","endSceneId":"输入sceneId","screenAction":"实际画面、动作顺序及发声职责","narrativeBeat":"用一个字符串概括本镜一个或多个叙事节拍，不能返回数组","purpose":"目的","audienceInfo":"观众获得的信息","visualFocus":"画面重点","cutReason":"切入理由","durationSeconds":4,"timingReason":"时长依据","camera":{"shotSize":"远景/全景/中景/中近景/近景/特写之一","lens":"适合视点的焦段","movement":"运镜","composition":"构图","cameraZone":"明确机位与被摄对象关系","movePurpose":"拍摄理由"}${routeContract}}]}
【先行拍摄策略】${JSON.stringify(strategy ?? '未提供，仅允许结构草稿，不可采纳')}
若策略含coveragePlan，shots必须与覆盖组一一对应且每镜sourceIds逐字等于该组sourceIds，不得拆组、合组或重排。将该组机位起终点、route及occlusion落实在camera与screenAction中；不能只复述“连续”，也不能为符合分组新增人物动作。对策略本身的路线矛盾，应由独立审阅退回，不偷偷改变组界。
${strategy?.spatialLayout ? `【统一空间布局执行】所有镜头严格引用strategy.spatialLayout，同一锚点位置固定，不可为构图改门桌关系。${strategy.spatialLayout.geometryVersion === 2 ? '每镜spatialRoute按下方候选ID选择；不输出自由坐标。' : '每镜spatialRoute须返回cameraPath坐标数组。'}固定机位只选一个点；连续运动按真实折线路径选择多个点，相邻点之间直线段不能穿实体。只列当前镜头实际需要入画的固定锚点，不强求所有原文背景事实都同屏；机位必须与cameraZone/movement/composition一致。lookAtAnchorIds只证明固定锚点的大体视线，不证明微小钥匙轮廓、人物口型或容器内容可辨；这些仍单独说明和审阅。禁止因已画布局就在未打开袋前展示袋内物件，不为机位新增角色行进/转身/停顿。` : ''}
【完整导演决策】${JSON.stringify(director)}
${strategy?.spatialLayout?.geometryVersion === 2 ? `【空间v2占位选择】每镜spatialRoute必须输出cameraSiteIds数组和actors数组。禁止猜cameraPath数字；cameraPath可省略或[]，系统按所选ID编译坐标。${strategy.spatialLayout.siteSelection ? ((strategy.spatialLayout.siteSelection === 'semantic-v2' || strategy.spatialLayout.siteSelection === 'semantic-v3' || strategy.spatialLayout.siteSelection === 'semantic-v4' || strategy.spatialLayout.siteSelection === 'semantic-v5') ? '摄影机cameraSiteIds仅选C编号，人物openingSiteId/endingSiteId仅选A编号，两类候选分开预留占位间隔；不能交叉使用编号或自行拼坐标。先确定人物原文站位并跨镜继承，再选摄影机。' : '只从下方小表逐字选择P编号，不能把坐标拼成ID或自造编号。') + '表中label是实际相对设施方位，x/y仅供核对方向，不需要计算新坐标。不同人物不能选同一编号。' : 'ID site-X-Y表示同版坐标(X,Y)，不得构造候选表之外的ID。'}固定机位选一个ID，移动机位选连续折线路径的多个ID，安全端点之间仍不可穿桌墙或越出地面。
actors必须恰好覆盖本镜开拍场景的画面候选人物（包含本镜稍后入场或始终不出场者），每项{name,presence:"onsite/enters/leaves/absent之一",openingSiteId?,endingSiteId?,sourceIds:["支持该时点/关系的原文ID"],movementSourceIds:["仅当入离场/换站位时引用本镜动作ID"],note:"开拍/结束的相对桌墙关系及原文依据"}。onsite两个点均须有；enters只有结束点；leaves只有开拍点；absent不带点。仅画外但仍在该布景的人仍有占位，不能用absent逃避碰撞。进入/离开/位移须有本镜动作依据，不新增转身或绕行。相机和各人物均按中心周围2单位设计占位，禁止同点或相互挤占；同场无位移动作保持前镜收尾ID。双人都在桌南侧时不能为了正脸把其中一人搬到北侧；摄影机在人物背后应如实拍背面。布局没有符合原文的候选点时不得编造新点或增走动来迁就；明确返回不能完成的字段，让校验停止。
presence表示共享布景中的起止物理在场，不表示是否入画、是否离开场次标题地点。onsite允许起止点不同，只要本镜有移动原文；例如门厅与雨棚同属联合布景，人物从门厅走到雨棚仍是onsite并保留两端点；走出雨棚后仍在布局已声明地面内也不自动变成leaves。只有真实离开该布景且收尾没有可记录占位才用leaves，不为适配字段擅自删除仍在场的终点。
${(strategy.spatialLayout.siteSelection === 'semantic-v2' || strategy.spatialLayout.siteSelection === 'semantic-v3' || strategy.spatialLayout.siteSelection === 'semantic-v4' || strategy.spatialLayout.siteSelection === 'semantic-v5') ? '摄影机候选的nextCameraIds给出同布景带2单位余量的连续地面与静态实体直线连接；移动只选表内相邻连接，固定机位仍只选一个ID。不连通不能用安全端点冒充安全路线，不自动补中间点；连接不保证人物动态避让、取景朝向、视野、镜头可辨或速度合理，仍须逐项审阅。' : ''}
返回示意spatialRoute:{"cameraSiteIds":["实际候选ID"],"actors":[{"name":"真实候选姓名","presence":"onsite","openingSiteId":"真实候选ID","endingSiteId":"真实候选ID","sourceIds":["原文ID"],"note":"依据与相对固定设施关系"}],"lookAtAnchorIds":[],"note":"机位朝向和视线限制"}。
【程序计算的可用候选，按布景分组】${describeSpatialSites(strategy.spatialLayout)}` : ''}
${strategy?.spatialLayout?.geometryVersion === 2 ? `【程序从明确原文识别的站位关系】${JSON.stringify(groundedActorSides(strategy.spatialLayout, sources))}。这些来自原文，不得用相反坐标加一段正确方位文字来糊弄；x东/y北，桌南侧y小于桌y，桌北侧y大于桌y+height，东西同理。原文未明确的关系不在此自动推断。` : ''}
【画幅】${ratio}
【剧本原文】${source}
【有序原文片段】${JSON.stringify(sources.map(s => ({ id: s.id, sceneId: s.sceneId, sceneIndex: s.sceneIndex, sceneLabel: s.sceneLabel, location: s.location, time: s.time, characters: s.characters, kind: s.kind, text: s.text, speaker: s.speaker, tone: s.tone })))}`;
}

export function parseShotPlan(content: string, source: string, director: DirectorInterpretation | undefined, ratio: string, modelCode: string, id: string, createdAt: string, strategy?: ShootingStrategy, spatialReferences?: SpatialReference[], spatialProposal?: ShotSpatialProposal): ShotPlan {
  assertDirectorForPlanning(director);
  let payload: unknown;
  try { payload = JSON.parse(content.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')); }
  catch { throw new Error('镜头方案格式错误：必须返回完整JSON；候选保留，请修订后重新检查'); }
  const checked = schema.safeParse(payload);
  if (!checked.success) throw new Error(`镜头方案字段不符合契约：${checked.error.issues.map(issue => `${issue.path.join('.')}：${issue.message}`).join('；')}。请修订原字段，不能自动猜值`);
  const result = checked.data;
  if (spatialReferences !== undefined && !strategy?.spatialLayout) throw new Error('新方案缺少共享空间基准，不能跳过布局直接规划');
  if (strategy?.spatialLayout) validateSceneSpatial(sceneSpatialSchema.parse(strategy.spatialLayout), planningSources(source));

  const sources = planningSources(source), ids = sources.map(item => item.id);
  const actual = result.shots.flatMap(shot => shot.sourceIds);
  if (JSON.stringify(actual) !== JSON.stringify(ids)) {
    const missing = sources.filter(s => !actual.includes(s.id)).map(s => `${s.id}=${s.text}`);
    const repeated = [...new Set(actual.filter((id, i) => actual.indexOf(id) !== i))].map(id => {
      const quote = sources.find(s => s.id === id)?.text ?? '';
      const positions = result.shots.flatMap((shot, index) => shot.sourceIds.filter(value => value === id).map(() => `S${index + 1}`));
      return `${id}=${quote}（出现于${positions.join('、')}；只保留一次，不得全部删除）`;
    });
    const foreign = actual.filter(id => !ids.includes(id));
    throw new Error(`镜头方案的原文片段存在遗漏、重复或乱序，原镜头未替换。缺失：${missing.join('；') || '无'}；重复：${repeated.join('、') || '无'}；未知：${foreign.join('、') || '无'}。期望顺序：${ids.join(',')}`);
  }
  if (strategy?.coveragePlan && JSON.stringify(result.shots.map(shot => shot.sourceIds)) !== JSON.stringify(strategy.coveragePlan.map(group => group.sourceIds))) {
    throw new Error('镜头方案与先行连续覆盖组不一致：每组须恰好细化为一镜，不能把连续表演再次拆碎；如组界不合理应重新制定策略');
  }
  if (strategy?.coveragePlan?.some((group, i) => group.observationRefs?.some(id => !result.shots[i].observationRefs?.includes(id)))) {
    throw new Error('镜头方案遗漏覆盖组的持续观察依据observationRefs');
  }
  for (const [shotIndex, shot] of result.shots.entries()) {
    const intent = strategy?.coveragePlan?.[shotIndex]?.cameraIntent;
    if (intent) assertFixedAxisText(intent, shot.camera.movement, 'camera.movement');
    assertExplicitTimingTotal(shot.durationSeconds, shot.timingReason);
    if (shot.timingPlan) {
      assertShotTiming(shot.timingPlan, shot.sourceIds, shot.durationSeconds);
      assertTimingDialogueScope(shot.timingPlan, sources);
    }
    if (spatialProposal && !shot.timingPlan) throw new Error('正式细化镜头缺少原文节拍估时timingPlan');
    if (strategy?.spatialLayout) {
      if (!shot.spatialRoute) throw new Error('镜头缺少同版共享布局的spatialRoute机位路径');
      shot.spatialRoute = resolveSpatialOccupancy(strategy.spatialLayout, shot.spatialRoute, spatialActorCandidates(strategy.spatialLayout, sources, shot.openingSceneId, result.shots[shotIndex - 1]), ids, [shot.openingSceneId, shot.endSceneId]);
    }
    const facts = shot.sourceIds.map(id => sources.find(item => item.id === id)!);
    if (strategy?.spatialLayout) assertSpatialView(strategy.spatialLayout, shot);
    if (shot.observationRefs?.some(id => !ids.includes(id))) throw new Error('观察镜引用不存在');
    if (!facts.length) {
      if (!shot.observationRefs?.length || !sources.some(s => s.sceneId === shot.openingSceneId) || shot.openingSceneId !== shot.endSceneId) throw new Error('纯观察镜缺少有效依据或空间不明确');
      if (strategy && !shot.screenAction) throw new Error('镜头方案缺少实际画面');
      continue;
    }
    if (strategy && (!shot.screenAction || !shot.sourceLocations)) throw new Error('镜头方案缺少实际画面或原文物理空间归属');
    if (shot.sourceLocations) {
      if (JSON.stringify(shot.sourceLocations.map(s => s.sourceId)) !== JSON.stringify(shot.sourceIds)) throw new Error('原文物理空间归属未完整对应镜头引用');
      for (const [index, location] of shot.sourceLocations.entries()) {
        const fact = facts[index];
        if (![fact.sceneId, `ep-scene-${fact.sceneIndex}`].includes(location.sceneId) || !sources.some(s => s.sceneId === location.sceneId)) throw new Error('原文物理空间不属于本场或紧邻前场');
      }
      assertShotEndpointSpace(strategy?.spatialLayout, { ...shot, sourceLocations: shot.sourceLocations }, [...new Set(sources.map(s => s.sceneId))]);
      continue;
    }
    const scene = facts[0].sceneId;
    if (facts.some(item => item.sceneId !== scene)) throw new Error('单镜引用跨越剧本场次，请明确转场边界');
    const sceneIndex = facts[0].sceneIndex;
    if (shot.endSceneId !== scene || ![scene, `ep-scene-${sceneIndex}`].includes(shot.openingSceneId)
      || !sources.some(item => item.sceneId === shot.openingSceneId)) throw new Error('镜头起终空间不属于本场或紧邻前场');
  }
  if (strategy?.spatialLayout?.geometryVersion === 2) assertActorPlanContinuity(strategy.spatialLayout, result.shots, sources);
  if (spatialProposal && !strategy) throw new Error('空间提案缺少绑定策略');
  if (spatialProposal && strategy) assertProposalShots(spatialProposal, result.shots, source, strategy);
  return { id, createdAt, modelCode, ...(spatialProposal ? { spatialProposal } : {}), basis: shotPlanBasis(source, director, ratio, spatialReferences), ...(spatialReferences !== undefined ? { spatialReferences } : {}), sourceExcerpts: sources.map(({id, text, kind, speaker, tone}) => ({id, text, kind, speaker, tone})), shots: result.shots, ...(strategy ? { strategy } : {}) };
}

export function assertShotPlanCurrent(plan: ShotPlan, source: string, director: DirectorInterpretation | undefined, ratio: string, spatialReferences = plan.spatialReferences) {
  if (!samePlanningJsonKey(plan.basis, shotPlanBasis(source, director, ratio, spatialReferences))) throw new Error('剧本、导演解读、画幅或场景资产依据已变化，请重新规划镜头');
  // 保存或恢复的候选同样重新校验覆盖，不信任持久化数据。
  if (spatialReferences !== undefined && plan.strategy?.coveragePlan && plan.strategy.spatialLayout?.geometryVersion === 2 && !plan.spatialProposal) throw new Error('正式镜头缺少分阶段空间提案，请重新规划');
  parseShotPlan(JSON.stringify(plan), source, director, ratio, plan.modelCode, plan.id, plan.createdAt, plan.strategy, spatialReferences, plan.spatialProposal);
}

export function materializeShotPlan(episode: Episode, plan: ShotPlan, source: string, ratio: string): ShotCard[] {
  assertShotPlanCurrent(plan, source, episode.interpretation?.directorInterpretation, ratio);
  const spatialBinding = plan.strategy?.spatialLayout ? { layout: plan.strategy.spatialLayout, approvedKey: plan.spatialApproval, references: plan.spatialReferences, projectId: episode.projectId, episodeId: episode.id } : undefined;
  assertSpatialApproved(spatialBinding);
  const sources = planningSources(source);
  return plan.shots.map((shot, index) => {
    const facts = shot.sourceIds.map(id => sources.find(item => item.id === id)!);
    const scene = sources.find(item => item.sceneId === shot.openingSceneId)!;
    const endScene = sources.find(item => item.sceneId === shot.endSceneId)!;
    const actions = facts.filter(item => item.kind === 'action').map(item => item.text);
    const dialog = facts.filter(item => item.kind === 'dialogue').map(item => ({ speaker: item.speaker!, line: item.text, tone: item.tone }));
    const empty = facts.some(item => item.kind === 'technical' && item.text === '空镜');
    const names = empty ? [] : scene.characters;
    return {
      id: `${episode.id}-plan-${plan.id}-${index + 1}`, index: index + 1,
      sceneId: `ep${episode.index}-s${scene.sceneIndex + 1}`, sceneLabel: scene.sceneLabel,
      planning: { ...shot, ...(spatialBinding ? { spatialBinding } : {}) }, status: 'AWAITING_USER',
      base: { storyTime: scene.time, location: scene.location, weather: '无特殊天气', ratio, estSeconds: shot.durationSeconds },
      refs: { characters: names, scene: scene.location, ...(scene.sceneId !== endScene.sceneId ? { endScene: endScene.location } : {}), props: [], style: '项目全局风格', other: [] },
      world: { characters: names.map(name => ({ id: `${episode.id}-char-${encodeURIComponent(name)}`, name,
        position: '', facing: '', headFacing: '', gaze: '', emotion: '', bodyState: '', costumeState: '' })), props: [],
        sceneState: '', timeState: '', weatherState: '', lightingState: '', priorCause: '' },
      event: { main: actions.join('') || shot.visualFocus, steps: actions, trigger: '按本镜原文顺序执行', complete: '完成本镜叙事目的', endPose: '' },
      acting: { characterId: '', emotion: '', intensity: '', expression: '', breathing: '', gaze: '', dialog },
      camera: { ...shot.camera }, visual: { keyLight: '', quality: '', colorTemp: '', overallTone: '', weatherFx: '' },
      audio: { ambient: facts.filter(item => item.kind === 'sound').map(item => item.text).join('；'), sfx: '', sync: '' },
      scriptAnnotations: { subtitles: facts.filter(item => item.kind === 'subtitle').map(item => item.text), technical: facts.filter(item => item.kind === 'technical').map(item => item.text) },
      causal: { priorNeeded: '', endState: '', outcome: shot.audienceInfo, nextAffect: '', irreversible: [] }, checklist: [],
    };
  });
}

