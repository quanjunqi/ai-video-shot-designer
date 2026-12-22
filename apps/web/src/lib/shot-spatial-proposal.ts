import { compileFrameReferences, creativeFrameCameraSchema, type FrameIntentBinding } from './frame-intent-reference';
import { assertStrategyOccupancy } from './strategy-camera-occupancy';
import { z } from 'zod';
import { actorMarkSchema, type SceneSpatialLayout, type ShotSpatialRoute } from './scene-spatial';
import { describeSpatialSites, resolveSpatialActors, resolveSpatialOccupancy } from './scene-occupancy';
import { assertActorPlanContinuity, spatialActorCandidates } from './shot-spatial-continuity';
import { assertSpatialView, spatialViewEvidence } from './scene-view';
import { assertDirectActorWallSight, describeActorWallSites } from './actor-wall-sight';
import { planningSources } from './shot-planning';
import { planningJsonKey } from './planning-json-key';
import { assertShotEndpointSpace } from './shot-endpoint-space';
import { describeFrameSites, fixedCameraCrossingEvidence } from './frame-site-evidence';
import { openingViewSchema, openingViewEvidence, assertOpeningView, assertEndingView, assertCameraIntentEndpoints, assertEndpointViewText, assertEndpointComposition } from './shot-camera-contract';
import type { PlannedShot, ShootingStrategy } from '@/types/shot-planning';
import { assertStrategyFrameIntent, assertFixedAxisText } from './strategy-camera-intent';

const text = z.string().trim().min(1).max(800);
const index = z.number().int().positive();
const locationSchema = z.object({ sourceId: text, sceneId: text }).strict();
const blockingSchema = z.object({ groups: z.array(z.object({ groupIndex: index, openingSceneId: text, endSceneId: text, sourceLocations: z.array(locationSchema), actors: z.array(actorMarkSchema) }).strict()).min(1).max(160) }).strict();
export const proposalCameraSchema = creativeFrameCameraSchema;
export const frameProposalSchema = z.object({ groups: z.array(z.object({ groupIndex: index, cameraSiteIds: z.array(text).min(1).max(20), lookAtAnchorIds: z.array(text), note: text, visibleCharacters: z.array(text), openingView: openingViewSchema.optional(), endingView: openingViewSchema.optional(), camera: proposalCameraSchema }).strict()).min(1).max(160) }).strict();
const conflictSchema = z.object({ status: z.literal('strategy_conflict'), groupIndex: index, reason: z.string().trim().min(1).max(4000) }).strict();
export class FrameStrategyConflictError extends Error {
  constructor(readonly groupIndex: number, reason: string) {
    super(`摄影提案报告策略不可执行：组${groupIndex}：${reason}；须先修订策略，当前未继续细化`);
    this.name = 'FrameStrategyConflictError';
  }
}
export type BlockingProposal = z.infer<typeof blockingSchema>;
export type FrameProposal = z.infer<typeof frameProposalSchema>;
export interface ShotSpatialProposal { version: 1; blocking: BlockingProposal; framing: FrameProposal }
const decode = (content: string): unknown => JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));

export function buildProposalCorrectionPrompt(prompt: string, content: string, reason: string) {
  let previous = content;
  try { previous = JSON.stringify(decode(content)); } catch { /* Preserve malformed original. */ }
  return `【本阶段定向修订】${reason}\n严格使用本阶段字段，不能补其他阶段的字段。只修正已返回的本阶段提案，不改原文、策略、前置只读提案。不可执行时说明冲突。\n${prompt}\n【已返回但被拒的本阶段输出】${previous}`;
}

function required(strategy: ShootingStrategy) {
  if (!strategy.coveragePlan || strategy.spatialLayout?.geometryVersion !== 2) throw new Error('空间提案须有连续覆盖组与v2布局');
  return { groups: strategy.coveragePlan, layout: strategy.spatialLayout };
}

export function buildBlockingProposalPrompt(source: string, strategy: ShootingStrategy) {
  const { groups, layout } = required(strategy);
  const sources = planningSources(source);
  const sceneCandidates = [...new Set(sources.map(s => s.sceneId))].map(sceneId => ({ sceneId, characters: sources.find(s => s.sceneId === sceneId)!.characters }));
  const sourceGroups = groups.map((group, i) => ({ groupIndex: i + 1, sources: group.sourceIds.map(id => {
    const fact = sources.find(s => s.id === id)!;
    return { sourceId: fact.id, scriptSceneId: fact.sceneId, allowedStartSceneIds: [fact.sceneId, `ep-scene-${fact.sceneIndex}`].filter(sceneId => sceneCandidates.some(s => s.sceneId === sceneId)),
      kind: fact.kind, text: fact.text, speaker: fact.speaker };
  }) }));
  return `你是人物站位规划员。这一阶段只选人物开拍/收尾占位，不选摄影机、不写完整分镜。每个覆盖组恰好一项，groupIndex从1连续排列。按原文先判断实际空间，再从A候选选位置；门内侧/门外侧须结合地面和门的方位，不把正确文字配到相反坐标。世界x东/y北，坐标非实测尺寸。
本镜无新动作的人可以引用同空间前镜在场依据，不能引用未来动作；movementSourceIds只引用本组动作，前镜收尾点必须成为本镜开拍点，本镜发生移动不能倒灌开拍。人物名单为开拍sceneId的画面候选，加上同一共享布景前镜收尾仍在场者：切到门外时仍留门厅的人必须保留占位，不入画不等于离场；不同布景不继承。仅声音人物不能入场。onsite须两端点，enters仅终点，leaves仅起点，absent均无；画外不等于不在布景。跨标题仍在联合布景不机械leaves。新增转身/等待/位移禁止。
actors只填写下方现场候选及同布景前组保留者；仅电话/手机语音身份不写入actors，也不为其创建absent条目，其原文对白/sourceLocations仍完整保留。没有使用的openingSiteId/endingSiteId必须省略字段，禁止null、空字符串或虚构A编号。第一组没有前镜，不写前镜收尾或沿用前镜；从第二组起才按实际上一组结束点衔接。note说明本组开拍、按本组原文动作执行的变化、收尾，不把下一组开拍状态复制成本组开拍。
场间省略例外：本组开拍场次与前组端景不同，且本组包含新场第一动作行、该行逐字明确“具名人物站在/坐在某处”时，可用该人物本场初态另选开拍占位；actor.sourceIds须包含该条站位原文，note明确场间省略与新初态，不补拍省略的走动。只有场次标题、稍后动作或同场换镜不能启用此例外；未明确重建初态的人仍继承。新初态不豁免本镜移动的动作依据或门桌方位核对。
只输出JSON：{"groups":[{"groupIndex":1,"openingSceneId":"ep-scene-N","endSceneId":"ep-scene-N","sourceLocations":[{"sourceId":"本组ID","sceneId":"事件开始所在场次ID"}],"actors":[{"name":"姓名","presence":"onsite","openingSiteId":"A编号","endingSiteId":"A编号","sourceIds":["在场依据ID"],"movementSourceIds":[],"note":"原文依据和相对门桌关系"}]}]}。
sourceLocations与各组sourceIds逐项同序，每个事件只登记开始位置，不登记目的地。sceneId从该事件allowedStartSceneIds选择：通常是scriptSceneId；仅当原文明确本事件仍从紧邻前场开始时才选前场。候选许可不证明真实归属，仍按原文判断。移动事件从室内穿门到室外，归属其开始的室内，室外收尾用endSceneId及人物endingSiteId表示；不可因动作文字出现目的地就把sourceLocations改成后场。不得把下一组事件追加进当前组。开拍空间对应首事件开始位置，端景按下述移动条件独立核对。纯观察组sourceLocations为空并保持同一空间。所有sourceLocations仍须由你完整输出，程序不补齐引用。空间不够或冲突时明确报告，不编造新候选。
事件归属与端景分开：openingSceneId对应首事件实际归属；endSceneId通常对应末事件，但同一联合布景内人物确实按本组动作移动后，允许以实际收尾画面所在场次为端景。例如甲走到门外、乙留在门厅，不能因最后一句写乙就强制镜头收在门厅。如果本镜策略跟随甲到门外收尾，endSceneId必须表达门外，不能仍抄室内事件的sourceLocations；留在门厅的乙保持自己的占位。必须保留乙的门厅占位和每条原文的sourceLocations，不将未移动人物搬到端景、不删末句；端景可见性仍交摄影及独立审阅核对。没有本镜点位移动依据或跨不同布景，不能借下一场标题改端景。
【完整原文】${source}
【布局】${JSON.stringify(layout)}
【候选表】${describeSpatialSites(layout)}
【覆盖组】${JSON.stringify(groups)}
【各场现场候选，不包含仅声音身份；同布景前组仍在场者须另保留】${JSON.stringify(sceneCandidates)}
【逐组事件开始空间目录，只能引用本组事件；前组在场依据另按继承规则核对】${JSON.stringify(sourceGroups)}`;
}

export function parseBlockingProposal(content: string, source: string, strategy: ShootingStrategy): BlockingProposal {
  const parsed = blockingSchema.parse(decode(content)), { groups, layout } = required(strategy), sources = planningSources(source);
  if (parsed.groups.length !== groups.length || parsed.groups.some((g, i) => g.groupIndex !== i + 1)) throw new Error('人物提案覆盖组缺失、重复或乱序');
  const shots: Pick<PlannedShot, 'openingSceneId' | 'endSceneId' | 'sourceIds' | 'spatialRoute'>[] = [];
  for (const [i, g] of parsed.groups.entries()) {
    const ids = groups[i].sourceIds, validScenes = [...new Set(sources.map(s => s.sceneId))];
    if (!validScenes.includes(g.openingSceneId) || !validScenes.includes(g.endSceneId)) throw new Error('人物提案起止空间未知');
    const actualIds = g.sourceLocations.map(s => s.sourceId);
    if (planningJsonKey(actualIds) !== planningJsonKey(ids)) {
      const missing = ids.filter(id => !actualIds.includes(id));
      const extra = actualIds.filter(id => !ids.includes(id));
      const firstMismatch = ids.findIndex((id, j) => actualIds[j] !== id);
      const mismatch = firstMismatch < 0 ? ids.length : firstMismatch;
      throw new Error(`人物提案原文物理归属未对应覆盖组${i + 1}：应有${ids.length}条，实际${actualIds.length}条；缺少${JSON.stringify(missing.slice(0, 12))}；越组或未知${JSON.stringify(extra.slice(0, 12))}；须严格同序且不重复。仅修本组sourceLocations及对应人物依据，不将后组事件复制入本组；首个核对位置${mismatch + 1}，应为${ids[mismatch] ?? '无'}，实际${actualIds[mismatch] ?? '无'}`);
    }
    for (const loc of g.sourceLocations) {
      const fact = sources.find(s => s.id === loc.sourceId)!;
      if (![fact.sceneId, `ep-scene-${fact.sceneIndex}`].includes(loc.sceneId) || !validScenes.includes(loc.sceneId)) throw new Error(`人物提案实际空间不属于本场或紧邻前场：覆盖组${i + 1}原文${loc.sourceId}位于${fact.sceneId}，返回${loc.sceneId}；sourceLocations不可借后场，跨门移动的收尾场次用endSceneId单独表达，不改原文事件分组`);
    }
    if (!ids.length && g.openingSceneId !== g.endSceneId) throw new Error('纯观察人物提案起终空间不一致');
    const priorIds = groups.slice(0, i).flatMap(p => p.sourceIds).filter(id => {
      const sceneId = sources.find(s => s.id === id)!.sceneId;
      return layout.spaces.some(s => s.sceneIds.includes(g.openingSceneId) && s.sceneIds.includes(sceneId));
    });
    const actors = resolveSpatialActors(layout, g.actors, spatialActorCandidates(layout, sources, g.openingSceneId, shots[i - 1]), [...ids, ...priorIds], [g.openingSceneId, g.endSceneId]);
    g.actors = actors;
    if (ids.length) assertShotEndpointSpace(layout, { ...g, sourceIds: ids, spatialRoute: { actors, cameraPath: [], lookAtAnchorIds: [], note: '人物阶段' } }, validScenes);
    shots.push({ ...g, sourceIds: ids, spatialRoute: { actors, cameraPath: [], lookAtAnchorIds: [], note: '人物阶段尚未选摄影机' } });
  }
  assertActorPlanContinuity(layout, shots, sources);
  return parsed;
}

export function buildFrameProposalPrompt(source: string, strategy: ShootingStrategy, blocking: BlockingProposal) {
  const { layout, groups } = required(strategy);
  return `你是摄影机位规划员。人物提案已完成结构核对，本轮不能改人物点/动作/原文归属。仅为每组选择C机位与真实取景，不写完整分镜。
手部、手机和伞面可辨性须写具体设计目标及待预演条件，不以焦距/中心入画声称全程可读或完全可见；不把改写措辞当效果改善。设施相对人物的世界方位逐端核对，不以世界南北直接称画面背景。
若策略声明camera-intent-v1，cameraIntent是唯一机位依据，cameraStart/cameraEnd/route只是程序派生说明。实际cameraPath必须逐点等于path，openingView/endingView必须分别等于start/end方向及入画姓名集合，固定机位也输出两端view；不能靠相同文字掩盖不同点位。不可执行时返回strategy_conflict并定位具体端点或路径条件，不得把开拍职责与收尾职责混用。
策略提供地标与世界坐标的拍摄意图；本阶段才从下方当前目录选择C编号。先核对策略位置/连续路径能否由候选落实，再决定编号；不能把历史C当当前C，不能默默换点迁就候选，无法履行时返回strategy_conflict。没有C编号的策略不等于缺少摄影意图，仍须核对其实际空间和覆盖职责。
固定机位一个C，移动机位只沿nextCameraIds；不穿墙/桌/人物。cameraZone明确写“镜头朝东北”或“镜头朝东偏北”等八/十六方位句式，不写“朝东略偏北”等未定义设计轴；摇转明确如何改变。缺失或多义光轴会被拒绝，不作为已核对通过。世界x东/y北，先核对目标在相机哪侧，再决定朝向，画面左右按光轴而非世界东西。摄影机在目标北侧通常朝南观察；不能向北拍南侧人物。cameraZone的方位文字与所选C实际点一致。
camera.movement须同时准确表达位置与光轴运动：相机位置不动但转动光轴时写“固定机位连续摇转”，不能只填“固定”却在cameraZone/note里安排摇转。仅真正无光轴运动才写“固定”。程序不会把相互矛盾的字段自动改成运动设计。候选表actorRayOverlaps给出同一端点人物中心线前后顺序；它包括画外但在场者，不证明三维遮挡或可辨，空表也不代表无遮挡。人物同轴前后重叠须检查身体/手部遮挡；前半平面与条件中心线投影都不证明背后人物或交伞手部可辨。
visibleCharacters列本镜须入画者，是对起止及动作过程的可见职责声明，不代表全部物理在场者必须同框。人物位于机位背面不能声称入画。composition和note交代真实可见的门桌背景及遮挡；门、长凳若在相机相反两侧，不强迫固定朝向同屏。不得通过改人物点、补转身/等待实现正脸。必须遵从策略摄影起止/路径；若策略不可执行则明确报告，不偷偷改策略。
新摇转/旋转/环绕提案必须在每个group根层（与camera、cameraSiteIds同级，不在camera内）另给openingView:{"direction":"东南","visibleCharacters":["开拍即须入画的人"]}。direction只取八/十六方位词（如东、东偏北、东北），表达第一个相机点的开拍光轴；不是全镜恒定方向。开拍入画者只列有起点且已在场者，随后入画者不能提前写入；全镜visibleCharacters仍保留其后续职责。开拍构图/note/cameraZone与openingView必须一致，不能用空数组隐藏开拍双人交接。程序只核起始点前半平面，不证明FOV、门扇或人体遮挡。固定机位摇转也必须提供，不能以changing跳过开拍核对。
同级必须另给endingView:{"direction":"南偏东","visibleCharacters":["收尾仍需入画的人"]}，使用最后摄影机点与人物终点核对；已离场者不写入。openingView/endingView仅声明直接入画职责，镜中反射/监控画面不能冒充人物位于直接光轴前方。两端方向与策略、cameraZone、composition、note逐一一致。cameraZone唯一方向表示开拍；不同的收尾方向明确写“随后/收尾镜头朝…”并说明连续变化，不能将结束光轴当开拍或用起点洗白末点。静止机位允许转动光轴，但目标在前半平面不代表仍在实际画幅，另核焦段/构图条件；没有尺度/传感器/高度时不假称已解FOV。
端点构图中的画面左右请逐句用“开拍…”和“收尾…”标明时点；同一句不混入过程或另一个时点。前景/后景不能按人物名单顺序填写。按端点相机和当时光轴投影核对左右，不把人物相对另一人的南北当画面左右。候选actorCameraCrossings只表示固定机位在人物起止连线内部，当前缺中途路径/高度，必须选择无该未解决风险的摄影机位或报告策略冲突；不自动挪人、不把连线当实际碰撞证明，也不能只将收尾方向反转掩盖穿机位问题。移动相机还须实际连续路线，不用一两个机位点冒充同步避让。
shotSize只能取“远景、全景、中景、中近景、近景、特写”六项之一；双人/单人/过肩等写入composition，不能拼成“中近景双人”等新景别。C编号须回查候选表真实x/y，不能从编号猜所在方位。人物起止跨过固定相机时，核对光轴是否仍能覆盖关键过程；不能把固定机位写成自动跟随。
若已核对候选仍无法履行策略，改为只输出{"status":"strategy_conflict","groupIndex":1,"reason":"具体候选/起止/光轴与策略的矛盾，以及需要策略重订的覆盖条件"}，不能同时输出groups或伪造成功camera。此状态会停止本次规划，下一次明确继续先修策略；不是允许省略难拍原文。固定摄影机位置不等于固定光轴，连续摇转必须由策略与实际movement/cameraZone明确设计；不能在文字中既写固定光轴又声称自动跟随。
先查下方静止人物墙体视线表：固定直视不能隔着不透明墙声称看清人物。不把桌椅当通高墙，不用改写“可见”掩盖真实墙段。若策略机位确实不成立，明确报告退回策略，不新增转身或挪人；高位/反射等须有真实取景设计，不能只加词逃避核对。
只输出JSON：{"groups":[{"groupIndex":1,"cameraSiteIds":["C编号"],"lookAtAnchorIds":[],"visibleCharacters":["入画姓名"],"openingView":{"direction":"东","visibleCharacters":["开拍入画姓名"]},"endingView":{"direction":"东南","visibleCharacters":["收尾入画姓名"]},"note":"实际机位和取景限制","camera":{"shotSize":"全景","lens":"焦段","movement":"固定或连续路径","composition":"实际画面构图与人物/设施左右","cameraZone":"实际位置和镜头朝向","movePurpose":"拍摄理由"}}]}。
【原文】${source}
【布局】${JSON.stringify(layout)}
【候选表】${describeSpatialSites(layout)}
【已核对人物起止】${JSON.stringify(blocking)}
【程序候选墙体视线，空wallIds仅表示未命中已声明墙，不证明可拍】${JSON.stringify(blocking.groups.map(g => ({ groupIndex: g.groupIndex, cameras: describeActorWallSites(layout, g.actors, [g.openingSceneId, g.endSceneId]) })))}
【程序候选起止取景依据】${JSON.stringify(blocking.groups.map(g => ({ groupIndex: g.groupIndex, cameras: describeFrameSites(layout, g.actors, [g.openingSceneId, g.endSceneId]) })))}
上表dx东为正、dy北为正；anchors含全部固定设施和marker，siteXRelativeToAnchor/siteYRelativeToAnchor及statement均指机位相对设施矩形的世界方位，不是设施相对机位，不能反读。范围内含边界、不推断外侧，必须核对策略和摄影文字不与此表相反。它不是画面左右或可拍证明。wallIds只检查人物起止地面射线穿过明确遮挡墙，不检查中间动作、门扇、人体、FOV/焦距。openingFrontAxes/endingFrontAxes分别只让该人开拍点/收尾点位于前半平面，是各时点八方位备选，不证明实际视野。开拍与收尾允许选择不同方向并连续摇转，不能要求它们是共同固定轴，更不能因没有共同固定轴否定摇转。空数组不等于该机位不可拍，可能需要连续摇转、仅承担部分可见职责或退回策略。每人分别列出，不要求所有物理在场者同时入画；第二组留室内者可不入画，不能仅因他被墙挡就否定只拍室外人物的机位。不能忽略侧机位后笼统声称全部候选不可拍，不自动选择/挪动人物或摄影机。
【场景策略】${JSON.stringify(strategy.scenes)}
【覆盖组与摄影要求】${JSON.stringify(groups)}`;
}

export function proposalRoute(blocking: BlockingProposal['groups'][number], frame: FrameProposal['groups'][number], layout: SceneSpatialLayout): ShotSpatialRoute {
  return resolveSpatialOccupancy(layout, { cameraPath: [], cameraSiteIds: frame.cameraSiteIds, actors: blocking.actors, lookAtAnchorIds: frame.lookAtAnchorIds, note: frame.note }, blocking.actors.map(a => a.name), undefined, [blocking.openingSceneId, blocking.endSceneId]);
}

export function parseFrameProposal(content: string, strategy: ShootingStrategy, blocking: BlockingProposal, requireOpeningView = false, intentBinding?: FrameIntentBinding): FrameProposal {
  const decoded = decode(content), { groups, layout } = required(strategy);
  if (decoded && typeof decoded === 'object' && 'status' in decoded && decoded.status === 'strategy_conflict') {
    const conflict = conflictSchema.safeParse(decoded);
    if (!conflict.success) throw new Error(`摄影策略冲突报告字段不符合契约：${conflict.error.message}；原响应保留，不按成功groups解析`);
    if (conflict.data.groupIndex > groups.length) throw new Error('摄影策略冲突引用了未知覆盖组');
    throw new FrameStrategyConflictError(conflict.data.groupIndex, conflict.data.reason);
  }
  assertStrategyOccupancy(strategy, blocking);
  const parsed = frameProposalSchema.parse(intentBinding ? compileFrameReferences(decoded, intentBinding) : decoded);
  if (parsed.groups.length !== groups.length || parsed.groups.some((g, i) => g.groupIndex !== i + 1)) throw new Error('取景提案覆盖组缺失、重复或乱序');
  for (const [i, g] of parsed.groups.entries()) {
    const marks = blocking.groups[i], route = proposalRoute(marks, g, layout);
    if (groups[i].cameraIntent) {
      assertStrategyFrameIntent(groups[i].cameraIntent, route, g.openingView, g.endingView);
      assertFixedAxisText(groups[i].cameraIntent, g.camera.movement, 'camera.movement');
    }
    assertCameraIntentEndpoints(groups[i], route.cameraPath, i + 1);
    const rotationDeclared = [g.camera.cameraZone, g.camera.composition, g.note].join('；').split(/[，。；;\n]/).some(clause => /摇转|横摇|纵摇|转动光轴/.test(clause)
      && !/(?:不|未|没有|无需|禁止|避免)(?:进行|任何|做|作)?(?:摇转|横摇|纵摇|转动光轴)/.test(clause));
    if (/^(?:固定|静止)(?:机位|镜头)?$/.test(g.camera.movement) && rotationDeclared) {
      throw new Error(`S${i + 1}camera.movement写固定，但cameraZone/composition/note明确安排摇转；相机位置固定不等于光轴固定，须由模型统一运动字段和两端方向，不自动改写`);
    }
    if (requireOpeningView && /摇|旋转|环绕|转向/.test(g.camera.movement) && !g.openingView) throw new Error(`S${i + 1}新摇转摄影缺少openingView开拍光轴及入画职责，不以changing跳过核对；旧提案只兼容读取`);
    if (requireOpeningView && /摇|旋转|环绕|转向/.test(g.camera.movement) && !g.endingView) throw new Error(`S${i + 1}新摇转摄影缺少endingView收尾光轴及入画职责，不能只核对开拍`);
    assertEndpointViewText({ ...g.camera, note: g.note }, g.openingView, g.endingView);
    if (g.endingView) {
      if (g.endingView.visibleCharacters.some(name => !g.visibleCharacters.includes(name))) throw new Error('收尾入画者不属于本镜可见职责');
      assertEndingView(layout, route, g.endingView);
    }
    if (g.openingView) {
      if (g.openingView.visibleCharacters.some(name => !g.visibleCharacters.includes(name))) throw new Error('开拍入画者不属于本镜可见职责');
      assertOpeningView(layout, route, g.openingView);
      const zone = spatialViewEvidence(layout, { camera: { ...g.camera, movement: '固定', composition: '' }, screenAction: '' }).direction;
      const opening = openingViewEvidence(layout, route, g.openingView).direction;
      if (zone.status === 'explicit' && opening.status === 'explicit' && (Math.abs(zone.x - opening.x) > 1e-6 || Math.abs(zone.y - opening.y) > 1e-6)) {
        throw new Error(`S${i + 1}openingView开拍方向与cameraZone唯一光轴不一致；不能用相反文字掩盖开拍方向，摇转后的不同方向须明确后续时点`);
      }
    }
    if (new Set(g.visibleCharacters).size !== g.visibleCharacters.length || g.visibleCharacters.some(n => !marks.actors.some(a => a.name === n && a.presence !== 'absent'))) throw new Error('取景提案入画人物不属于实际在场者');
    if (/^(?:固定|静止)(?:机位|镜头)?$/.test(g.camera.movement) && route.cameraPath.length !== 1) throw new Error('取景提案声称固定机位却选择移动路径');
    assertEndpointComposition(layout, route, { ...g.camera, note: g.note }, g.openingView, g.endingView);
    const crossing = fixedCameraCrossingEvidence(route);
    if (crossing.length) throw new Error(`S${i + 1}固定机位位于人物起止连线内部，当前提案缺少中途路径/高度依据：${JSON.stringify(crossing)}；不能仅改收尾朝向放行。须由模型重选摄影或报告strategy_conflict，不自动挪人；此处拒绝未解决风险，不声称实际碰撞已证明`);
    const viewShot = { ...marks, camera: g.camera, spatialRoute: route, screenAction: g.visibleCharacters.map(n => `${n}入画。`).join('') };
    const evidence = spatialViewEvidence(layout, viewShot);
    if (evidence.direction.status === 'missing' || evidence.direction.status === 'ambiguous') throw new Error(`S${i + 1}取景提案光轴${evidence.direction.status}：cameraZone须明确唯一“镜头朝东北/东偏北”等设计方位；未定义句式不能当作已核对方向，不自动替换文字`);
    assertSpatialView(layout, viewShot);
    assertDirectActorWallSight(layout, route, g.visibleCharacters, [g.camera.cameraZone, g.camera.composition, g.note].join('；'), [marks.openingSceneId, marks.endSceneId]);
    g.cameraSiteIds = route.cameraSiteIds!;
  }
  return parsed;
}

export function assertProposalShots(proposal: ShotSpatialProposal, shots: PlannedShot[], source: string, strategy: ShootingStrategy) {
  if (proposal.version !== 1) throw new Error('空间提案版本无效');
  const blocking = parseBlockingProposal(JSON.stringify(proposal.blocking), source, strategy);
  const framing = parseFrameProposal(JSON.stringify(proposal.framing), strategy, blocking);
  if (shots.length !== blocking.groups.length) throw new Error('镜头数量与空间提案不一致');
  for (const [i, shot] of shots.entries()) {
    const marks = blocking.groups[i], frame = framing.groups[i];
    const actual = { camera: shot.camera, spatialRoute: shot.spatialRoute, openingSceneId: shot.openingSceneId, endSceneId: shot.endSceneId, sourceLocations: shot.sourceLocations };
    const expected = { camera: frame.camera, spatialRoute: proposalRoute(marks, frame, strategy.spatialLayout!), openingSceneId: marks.openingSceneId, endSceneId: marks.endSceneId, sourceLocations: marks.sourceLocations };
    if (planningJsonKey(actual) !== planningJsonKey(expected)) throw new Error(`S${i + 1}细化或保存后的摄影/占位偏离已核对空间提案`);
  }
}
