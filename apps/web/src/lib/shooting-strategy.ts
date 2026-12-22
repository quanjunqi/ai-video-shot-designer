import { z } from 'zod';
import { planningSources, assertDirectorForPlanning } from './shot-planning';
import type { DirectorInterpretation } from '@/types';
import type { ShootingStrategy } from '@/types/shot-planning';
import { sceneSpatialSchema, validateSceneSpatial, type SceneSpatialLayout, type SpatialReference } from './scene-spatial';
import { spatialSites } from './scene-occupancy';
import { semanticSiteCatalog } from './scene-site-catalog';
import { assertPortalSideCandidates } from './scene-relations';
import { strategyCameraIntentSchema, compileStrategyCamera, assertStrategyCameraIntent } from './strategy-camera-intent';
import { planningJsonKey } from './planning-json-key';
import { layoutReferenceSchema, type StrategyLayoutBinding } from './strategy-layout-reference';

const text = z.string().trim().min(1).max(1000);
const scenesSchema = z.array(z.object({ sceneId: text, viewpoint: text, informationOrder: text,
  performanceRhythm: text, coverage: text, cutPolicy: text })).min(1).max(160);
const coverageBase = { sourceIds: z.array(text), observationRefs: z.array(text).optional(), cutInReason: text, occlusion: text };
const strategySchema = z.object({ cameraContract: z.literal('camera-intent-v1').optional(), scenes: scenesSchema,
  spatialLayout: sceneSpatialSchema.optional(), coveragePlan: z.array(z.object({ ...coverageBase,
    cameraStart: text, cameraEnd: text, route: text, cameraIntent: strategyCameraIntentSchema.optional() })).min(1).max(160).optional() });
const intentWireSchema = z.object({ cameraContract: z.literal('camera-intent-v1'), scenes: scenesSchema, spatialLayout: sceneSpatialSchema,
  coveragePlan: z.array(z.object({ ...coverageBase, cameraIntent: strategyCameraIntentSchema }).strict()).min(1).max(160) }).strict();

export function buildShootingStrategyPrompt(source: string, director: DirectorInterpretation | undefined, ratio: string, spatialReferences?: SpatialReference[]) {
  assertDirectorForPlanning(director);
  const scenes = [...new Map(planningSources(source).map(s => [s.sceneId, { sceneId: s.sceneId, scriptLabel: s.sceneLabel }])).values()];
  const layoutContract = spatialReferences === undefined ? '' : ',"spatialLayout":{"geometryVersion":2,"spaces":[{"id":"稳定空间ID","name":"布景名称","sceneIds":["ep-scene-N"]}],"floorAreas":[{"id":"地面区域ID","spaceId":"所属空间ID","x":0,"y":0,"width":100,"height":100,"note":"真实地面范围，示例数字需按布景设计"}],"anchors":[{"id":"稳定锚点ID","spaceId":"所属空间ID","name":"固定设施名称","kind":"solid或marker或portal","x":0,"y":0,"width":1,"height":1,"blocksSight":false,"provenance":"script或design","sourceIds":[],"note":"原文关系及设计假设"}],"assumptions":["未明确的尺寸方位假设"]}';
  let prompt = `你是短剧场景导演。先决定整场如何连续覆盖，再交给下一阶段细化画面，不按动作或对白机械分段。
根据本次完整导演解读及实际规则，为每场制定视点、信息揭示顺序、表演节奏、覆盖方式和切镜条件。
coverage说明以连续观察、主观反应、正反打或其他何种方式组织；cutPolicy说明何时需要改变观看位置，何时应保持同镜。
情绪节拍、换发言者、动作子句和对白开始都不自动产生新镜头。连续观察须允许在同一镜头完成问答与动作；不能用同机位重复输出多个镜号冒充连续拍摄。不得设固定镜数配额；不要把克制理解为所有动作慢一倍。
原文动作主体、道具状态、朝向和对白不得改写，推测的动机或所有权不是事实。导演规则不重建项目画风。
这是拍摄策略，不是影片分析文章。每项给能影响实际镜头的具体决定，不写泛泛的电影感。
必须另输出全剧有序coveragePlan：每组是一个连续拍摄单元，后续恰好细化为一个物理镜头。先把同一视点可连续完成的建立关系、问答、取放、静止收尾合在一组，再考虑确实需要剪辑的边界；不把每句原文变成一组，不设组数配额。
每组sourceIds按原文全局顺序分配，所有原文ID恰好一次。允许跨相邻场头但同一实际连续空间的节拍在一组；时态或真实观看位置改变再说明切点。字幕叠加和换发言人不单独成组。
必要纯反应/观察组允许sourceIds为空，但必须用observationRefs引用此前已建立的原文依据，并说明真实切入理由；不是新增原文事件。持续观察不重复分配sourceIds。
cutInReason只说明本组从前组切入的必要性，第一组建立视点。cameraStart/cameraEnd写相对固定地标的真实摄影机位置；route写从起点到终点的连续路线及行动期间如何跟随，固定机位允许两端相同。occlusion逐项解释关键手部/人物/物件何时可见、何时被遮挡，不能要求不透明袋内物品提前可见。不要把“弧线移动、不切机位”当成路线证明：绕自行车或门框需说明从哪一侧绕行、是否穿越人物行进路径、能否赶上动作；若未建立足够空间或路线存在冲突，应选择明确切点，不能新增角色转身/等待来迁就摄影机。
sceneId必须逐字使用下面“场次ID清单”中的ep-scene-N，不能使用剧本标题替代ID。顺序、数量与清单一致。
只返回一个完整JSON根对象，所有字段均需输出：{"scenes":[{"sceneId":"ep-scene-N","viewpoint":"观众跟随的视点","informationOrder":"信息先后与依据","performanceRhythm":"对白/动作/停顿如何衔接","coverage":"场景覆盖方式","cutPolicy":"改变视点的必要条件与保持同镜的条件"}],"coveragePlan":[{"sourceIds":["原文ID"],"cutInReason":"切入依据","cameraStart":"机位起点","cameraEnd":"机位终点","route":"连续路径或固定","occlusion":"关键可见性与遮挡"}]${layoutContract}}。
【场次ID清单】${JSON.stringify(scenes)}
【完整导演解读与规则快照】${JSON.stringify(director)}
【画幅】${ratio}
【原文】${source}
【引用与场次】${JSON.stringify(planningSources(source))}
${spatialReferences === undefined ? '' : `【先建立共享空间基准，再制定所有覆盖组】必须输出上述根对象里的spatialLayout；枚举中的“或”表示选一个值，不是字面值。坐标数值为示例，按本剧设计；宽高必须大于0，x+width和y+height都不超过100。每个锚点sourceIds均须输出，设计补充可为空数组。
spaces按实际地点建立唯一布景空间ID，同地点不同场次/时态仍复用基础空间；所有spaces的sceneIds展开后必须与场次清单恰好一致，每个场次只登记一次，不得把全部场次重复放进每个space。一个场次同时涉及门内外/玻璃两侧时，建立一个联合布景空间，用anchors表达内部区域和通道；不要把同一场次重复登记为两个space。anchors为固定桌、门、墙、棚柱、通道等，全片使用同一套俯视坐标x向东、y向北，所有坐标0–100，矩形由x/y左下角与width/height定义，不能越界。相邻门内外空间使用相邻坐标区域，不要各自从0重画。同一锚点唯一ID，同一位置；剧情可携带物件不是固定锚点，不把钥匙或人的动作固化进布局。
kind=solid表示摄影机不能穿过的实体，如桌/墙/柱；marker表示不挡路的地标；portal表示实际通道开口。blocksSight只在不透明且覆盖机位视线高度的墙/遮板等为true，低桌不能一概当不透视高墙；无已知依据须在note与assumptions列出设计假设。墙有门洞必须拆成门洞两侧墙段，不画完整墙后指望portal自动挖洞。
原文固定设施锚点的name须使用所引原文中的连续名称；例如原文“玻璃门”就命名“玻璃门”，不要改成原文不存在的“玻璃门门洞”而丢失方位绑定。portal只是类型，不需加进名字。逐项核对具名人物“站在门南侧/北侧”的开拍要求：联合布景的雨棚/门厅地面应在玻璃门实际对应侧，不能一边写门南侧一边把全部可用地面画在门北侧；该侧必须有留足余量的人物候选。不为满足候选而反转原文方位。
geometryVersion必须是2。floorAreas是允许摄影机和人物落脚的地面矩形，可与桌墙底面重叠，程序会扣除实体；L形区域用相互重叠的多个矩形，不能用一个大矩形把墙外空地算成室内。地面应涵盖本剧实际拍摄的空间及相邻通道。程序在5单位网格生成候选点，并要求占位中心四周留2单位设计余量，不表示人体真实尺寸；预留座位、桌后、过道及摄影机空间，桌靠墙不等于贴死墙，原文北侧有人坐着就须留出桌北侧座位地面。禁止把人物站位、手持物或会开关的活动门板登记成永久solid；仅固定门框/墙体占固定位，门扇状态与遮挡交后续逐镜原文审阅。
程序使用semantic-v5：每布景相机候选最多16个，优先保留安全网格实际东西南北边界、空间分散和通道侧点；人物目录独立，优先保留门洞正对两侧的近门与较远站位、非遮挡设施交互点，再保留地面分散点。近门与远点是备选，不证明肩后同框或人体遮挡已解决。站位必须从本轮实际A候选设计，不可假设目录外坐标；门内外两人对望或看手持物时，还须核两人视线是否穿过门洞而非实墙。策略阶段只设计地标、世界坐标与连续覆盖意图，不输出C编号；摄影阶段才根据已生成的同版目录选择C。若提供无编号机位表，按position与nextPositions设计可落实的位置和路径；新建或修改布局时表尚未生成或已失效，只能提出待摄影核对的意图，不能声称任意坐标已可执行。相邻矩形地面边界即使相接也不保证留2单位余量的连续路线，不能声称自动跨越。端点安全不证明FOV、动态遮挡或全程可拍。
provenance=script仅表示该锚点身份/关系有sourceIds逐字原文依据，并不表示坐标或尺寸来自原文实测；无原文依据的补充设定必须标design并说明理由。所有未写明的门桌关系/宽度/坐标都是待核对导演布局，在assumptions逐条列出。可做不违背原文的美术空间设计，不凭空改变人物动作/朝向或增加等待迁就机位。不要因原文没建筑尺寸就无法创作，也不能把自己补的布局当已审核场景图。
coveragePlan的cameraStart/cameraEnd/route/occlusion必须引用这份布局的稳定锚点及坐标，不在每组重画地理。固定摄影机的位置相对固定地标不变，人物经过不能被描述成摄影机移动。先选择能看清重点的简单机位，确需移动才给能在原文行动期间完成的路径；不要以更少镜数或更多停顿为优化目标。
【已有场景资产版本与文字设定】${JSON.stringify(spatialReferences)}。仅提供文字及版本摘要，未向你提供图片像素；不得声称已看过图或已与图一致。名称相符的资产文字优先约束布局；资产缺布局时仍为待核对草案，不以“已有图”假定门桌方向。`}`;

  if (spatialReferences !== undefined) {
    prompt = prompt.replace('"coveragePlan":[{"sourceIds":["原文ID"],"cutInReason":"切入依据","cameraStart":"机位起点","cameraEnd":"机位终点","route":"连续路径或固定","occlusion":"关键可见性与遮挡"}]', '"cameraContract":"camera-intent-v1","coveragePlan":[{"sourceIds":["原文ID"],"cutInReason":"切入依据","cameraIntent":{"start":{"x":30,"y":20,"direction":"东北","visibleCharacters":["开拍直接入画姓名"]},"end":{"x":30,"y":20,"direction":"东南","visibleCharacters":["收尾直接入画姓名"]},"path":[{"x":30,"y":20}]},"occlusion":"关键可见性与遮挡"}]');
    prompt = prompt.replace('cameraStart/cameraEnd写相对固定地标的真实摄影机位置；route写从起点到终点的连续路线及行动期间如何跟随，固定机位允许两端相同。', 'cameraIntent.start/end分别声明真实世界坐标、标准八/十六方位光轴和该时点直接入画姓名，cameraIntent.path完整列出实际连续坐标路径，固定位置仅一个点。');
    prompt = prompt.replace('coveragePlan的cameraStart/cameraEnd/route/occlusion必须引用这份布局的稳定锚点及坐标', 'coveragePlan的cameraIntent与occlusion必须引用这份布局的稳定锚点及坐标');
    prompt += '\n【正式机位交接契约】根层cameraContract必须为camera-intent-v1。每组只输出cameraIntent结构化机位，不输出cameraStart/cameraEnd/route三个派生文字字段；它们由程序按显式协议生成，不能混写。path首末点分别等于start/end坐标，单点固定机位允许起止光轴不同。新布局按当前安全C坐标及相邻连接校验，不能靠任意坐标或删入画人物绕过原文职责。摄影阶段严格保持path、起止光轴及直接入画名单；若需联动修改须报告冲突，不能默默改点改方向。此契约只固定设计依据，不证明FOV、门扇/人体遮挡或连续动作可拍。';
  }
  return prompt;
}

export function parseShootingStrategy(content: string, source: string, requireCoverage = false, requireSpatial = false, selectionPolicy: SceneSpatialLayout['siteSelection'] = 'semantic-v5', requireCameraIntent = false, layoutBinding?: StrategyLayoutBinding): ShootingStrategy {
  let payload: unknown;
  try { payload = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw new Error('拍摄策略格式错误：返回内容不是有效JSON；原响应保留，请修订格式后继续'); }
  if (layoutBinding) {
    const reference = z.object({ layoutRef: layoutReferenceSchema, spatialLayout: z.never().optional() }).passthrough().safeParse(payload);
    if (!reference.success || planningJsonKey(reference.data.layoutRef) !== planningJsonKey(layoutBinding.reference)) throw new Error('本轮策略必须仅用匹配的layout-ref-v1引用共享布局；禁止缺失/错误键或混写spatialLayout，程序不恢复模型布局');
    const reuse = intentWireSchema.omit({ spatialLayout: true }).extend({ layoutRef: layoutReferenceSchema }).strict().safeParse(payload);
    if (!reuse.success) throw new Error(`layout-ref-v1策略字段不符合契约：${reuse.error.issues.map(issue => `${issue.path.join('.')}：${issue.message}`).join('；')}；原响应保留，不自动移动或补齐字段`);
    const { layoutRef: _reference, ...data } = reuse.data;
    payload = { ...data, spatialLayout: structuredClone(layoutBinding.layout) };
  }
  const wire = intentWireSchema.safeParse(payload);
  if (requireCameraIntent && !wire.success) throw new Error(`新空间策略必须输出共享布局spatialLayout、camera-intent-v1及cameraIntent起止点/方向/入画职责/path，不输出派生cameraStart/cameraEnd/route；原响应保留：${wire.error.message}`);
  const checked = strategySchema.safeParse(wire.success ? { ...wire.data,
    coveragePlan: wire.data.coveragePlan.map(group => ({ ...group, ...compileStrategyCamera(group.cameraIntent) })) } : payload);
  if (!checked.success) throw new Error(`拍摄策略字段不符合契约：${checked.error.issues.map(issue => `${issue.path.join('.')}：${issue.message}`).join('；')}`);
  const strategy = checked.data;
  if (requireSpatial && !strategy.spatialLayout) throw new Error('拍摄策略缺少共享空间布局spatialLayout，不能让各镜自行猜测');
  if (requireSpatial && strategy.spatialLayout?.geometryVersion !== 2) throw new Error('新策略必须使用空间v2、声明floorAreas，再由程序提供机位候选');
  // Selection policy belongs to the application, not the model's layout design.
  if (requireSpatial && strategy.spatialLayout) strategy.spatialLayout.siteSelection = selectionPolicy;
  if (strategy.spatialLayout) validateSceneSpatial(strategy.spatialLayout, planningSources(source));
  if (strategy.cameraContract || strategy.coveragePlan?.some(g => g.cameraIntent)) {
    if (!strategy.cameraContract || !strategy.spatialLayout || !strategy.coveragePlan?.every(g => g.cameraIntent)) throw new Error('camera-intent-v1协议与逐组cameraIntent/布局不完整，不能混用旧组');
    for (const [i, group] of strategy.coveragePlan.entries()) {
      assertStrategyCameraIntent(group.cameraIntent!, strategy.spatialLayout, i + 1);
      const expected = compileStrategyCamera(group.cameraIntent!);
      if (planningJsonKey(expected) !== planningJsonKey({ cameraStart: group.cameraStart, cameraEnd: group.cameraEnd, route: group.route })) throw new Error(`覆盖组${i + 1}派生摄影文字偏离cameraIntent；不能用重复文字掩盖结构化依据变化`);
    }
  }
  if (strategy.spatialLayout?.geometryVersion === 2) {
    const sites = spatialSites(strategy.spatialLayout);
    if (strategy.spatialLayout.spaces.some(space => !sites.some(site => site.spaceIds.includes(space.id)))) throw new Error('布景没有留出可用占位候选，请修订地面、通道与固定设施布局');
    if (requireSpatial && strategy.spatialLayout.spaces.some(space => ![0, 1].every(parity => sites.some(site => site.spaceIds.includes(space.id) && (site.x / 5 + site.y / 5) % 2 === parity)))) throw new Error('布景缺少分离的人物/摄影机占位余量，请修订布局而非挪动人物');
    if (requireSpatial) {
      const sources = planningSources(source);
      for (const anchor of strategy.spatialLayout.anchors.filter(a => a.kind === 'portal' && a.provenance === 'script')) {
        if (!anchor.sourceIds.some(id => sources.find(s => s.id === id)?.text.includes(anchor.name))) throw new Error(`原文通道锚点「${anchor.name}」名称不在所引原文中；请用原文连续设施名，portal类型不加进名称，不模糊猜别名`);
      }
      assertPortalSideCandidates(strategy.spatialLayout, sources, semanticSiteCatalog(strategy.spatialLayout, sites));
      assertStrategyCameraSites(strategy);
    }
  }
  if (requireCoverage && !strategy.coveragePlan) throw new Error('新拍摄策略缺少连续覆盖组coveragePlan，请先确定真实切点与摄影机路径');
  if (strategy.coveragePlan && JSON.stringify(strategy.coveragePlan.flatMap(group => group.sourceIds)) !== JSON.stringify(planningSources(source).map(s => s.id))) {
    throw new Error('拍摄策略连续覆盖组的原文ID必须按序恰好覆盖一次，不得遗漏、重复、重排或加入未知ID');
  }
  const established = new Set<string>();
  for (const group of strategy.coveragePlan ?? []) {
    if (!group.sourceIds.length && !group.observationRefs?.length) throw new Error('纯观察覆盖组缺少observationRefs原文依据');
    for (const id of group.sourceIds) established.add(id);
    if (group.observationRefs?.some(id => !established.has(id))) throw new Error('覆盖组观察引用尚未建立或不存在，不得提前借用后文');
  }
  const expected = [...new Set(planningSources(source).map(s => s.sceneId))];
  if (JSON.stringify(strategy.scenes.map(s => s.sceneId)) !== JSON.stringify(expected)) throw new Error(`拍摄策略场次缺失、重复或顺序不一致。必须逐字使用：${expected.join(',')}；实际返回：${strategy.scenes.map(s => s.sceneId).join(',')}`);
  return strategy;
}

/** Check only explicit candidate IDs and paired coordinate syntax in camera
 * endpoints. Prose directions and unlabelled numbers are not inferred. */
function assertStrategyCameraSites(strategy: ShootingStrategy) {
  const layout = strategy.spatialLayout!;
  const cameras = semanticSiteCatalog(layout, spatialSites(layout)).filter(s => s.role === 'camera');
  if (!cameras.length) return;
  const issues: string[] = [];
  for (const [index, group] of (strategy.coveragePlan ?? []).entries()) for (const field of ['cameraStart', 'cameraEnd'] as const) {
    const claims = [...group[field].matchAll(/\bC\d+\b/g)];
    for (const [i, claim] of claims.entries()) {
      const site = cameras.find(s => s.selectionId === claim[0]);
      if (!site) { issues.push(`覆盖组${index + 1}.${field}机位${claim[0]}不在当前${layout.siteSelection}候选表，不得沿用旧编号或自行造点`); continue; }
      const tail = group[field].slice(claim.index + claim[0].length, claims[i + 1]?.index);
      const xy = /^\s*[，,、：:]?\s*(?:坐标\s*[：:]?\s*)?x\s*=\s*(-?\d+(?:\.\d+)?)\s*[，,、]\s*y\s*=\s*(-?\d+(?:\.\d+)?)/i.exec(tail)
        ?? /^\s*(?:位于)?\s*[（(]\s*(-?\d+(?:\.\d+)?)\s*[，,]\s*(-?\d+(?:\.\d+)?)\s*[）)]/.exec(tail);
      if (xy && (Number(xy[1]) !== site.x || Number(xy[2]) !== site.y)) {
        const coordinateSite = cameras.find(s => s.x === Number(xy[1]) && s.y === Number(xy[2]));
        issues.push(`覆盖组${index + 1}.${field}机位${claim[0]}明确坐标(${xy[1]},${xy[2]})与当前${layout.siteSelection}的(${site.x},${site.y})不一致；旧编号不能套新坐标，不自动恢复或移位；所写坐标${coordinateSite ? `在当前目录对应${coordinateSite.selectionId}` : '没有当前C候选'}，请模型核对拍法后自行选择并重新完整输出`);
      }
    }
  }
  if (issues.length) throw new Error(issues.join('；'));
}

