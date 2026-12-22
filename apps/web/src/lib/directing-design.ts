import { shotEndsInScene } from './shot-space';
import { z } from 'zod';
import type { DirectorInterpretation, ShotCard } from '@/types';
import { assertShotBlocking } from '@/lib/shot-blocking';
import type { PropRegistry } from '@/types/prop-continuity';
import { applyPropContinuity, describePropExit, materializePropStates } from './prop-continuity';
import { applyCharacterPresence } from './character-presence';
import { parseScript } from '@/config/script/script-parser';
import { requiresPropAsset } from './prop-registry';

const text = z.string().trim().min(1).max(600);
const designSchema = z.object({ shots: z.array(z.object({
  shotId: text,
  characters: z.array(z.object({ name: text, position: text, facing: text, headFacing: text, gaze: text, bodyState: text,
    visibility: z.enum(['visible', 'enters_later']).optional(), entryAction: text.optional() })),
  absentCharacters: z.array(z.object({ name: text, sourceQuote: text })).default([]),
  props: z.array(z.object({ name: text, holder: text, position: text, state: text, intact: text })).default([]),
  continuity: z.unknown().optional(),
  cameraZone: text,
  frameViews: z.object({
    start: z.object({ cameraZone: text, composition: text }),
    end: z.object({ cameraZone: text, composition: text }),
  }).optional(),
  movement: text.optional(),
  // 产品采用五级景别；中近景属于近景范围，兼容模型常用术语但不放行未知值。
  shotSize: z.preprocess((value) => value === '中近景' ? '近景' : value,
    z.enum(['远景', '全景', '中景', '近景', '特写'])),
  lightingState: text,
  colorTemp: z.string().trim().max(600),
  overallTone: z.string().trim().max(600),
  sceneState: text,
  endPose: text,
})).min(1) });

/** 仅供明确再次生成时修正已返回的无效内容；不自动重发网络失败/提交未知请求。 */
export function buildDirectingCorrectionPrompt(prompt: string, content: string, reason: string): string {
  return `${prompt}\n【上次响应已返回，但内容校验拒绝】\n拒绝原因：${reason}\n${content}\n请修正上述响应后返回完整本镜JSON，不新增动作。同场before的已知道具从前镜出态继承，不用本镜完成状态覆盖；换场则按本镜开场原文重建，确有差异须返回openingEvidence逐字状态证据，不为省略动作补拍，不强行复制前场状态。人物bodyState同样保持动作之前，不得写刚放下/刚递出等完成态。shotId逐字复制本批固定镜头的id，不缩写、不改拼写。只修复内容，不解释。`;
}

/** 模型仅设计调度；对白、动作次序与镜头身份由剧本派生层持有。 */
export function buildDirectingDesignPrompt(source: string, cards: ShotCard[], interpretation?: DirectorInterpretation, previous?: ShotCard, registry?: PropRegistry): string {
  const sourceLines = parseScript(source).scenes.flatMap(scene => scene.lines).filter(line => line.kind === 'action');
  const firstNamedLines = [...new Set(cards.flatMap(card => card.world.characters.map(ch => ch.name)))].map(name => ({
    name, firstNamedActionRaw: sourceLines.find(line => line.text.includes(name))?.raw,
  }));
  const propFormat = registry ? '"continuity":{"before":[],"changes":[]}'
    : '"props":[{"name":"道具名","holder":"持有人或无人","position":"具体位置","state":"开拍状态","intact":"完好程度"}]';
  return `你是分镜导演。只为给定镜头设计开拍调度与收尾，不改镜头数、顺序、台词和动作。只输出JSON，无Markdown。
每个镜头的world只描述第一条动作尚未开始的瞬间，不能选动作中途或完成时刻。第一条动作若是拿起/递出，道具起始仍在桌面或原持有人；若是取出手机，手机起始仍在衣袋；若是开启照明，光源起始仍关闭；若是放下物体，起始仍由原持有人持有。每件物体分别按原文处理，不把手机、独立手电或其他道具的起点相互套用。已完成状态只写endPose。钥匙/手机归属、左右手和衣袋不得倒置。
人物身份/衣着遵循剧本全局定义。输入characters是场次画面候选，不等于每镜全部已入画。每个候选必须且只能归入characters或absentCharacters；两数组姓名并集必须恰好等于输入候选集合。absentCharacters也不能填写候选集合外的全剧人物，不能将全剧其他角色补成排除者；不可新增电话/画外角色。characters只保留本镜可见参与者；开拍可见者visibility为visible，不写entryAction；本镜中途入画者visibility为enters_later，entryAction逐字引用本镜包含姓名的入画动作，position/bodyState为入画前的真实画外位置和状态，不提前站到室内。absentCharacters为本镜始终不入画者，逐项提供name/sourceQuote，引用全剧具名原句说明其尚未出场或已离开。不能无依据删人，现场对白角色不可排除。空镜必须characters为空。机位、身体朝向、头向、视线、开拍姿态分别写具体；遵守原文侧身/侧背要求，禁默认正对观众。换场重新建立空间，不继承上场桌子/人物。
VO/电话/录音的声音身份与在场人物分开；OS人物可以入镜但不对此句口型。scriptAnnotations.subtitles只供后期，不可转成道具文字或动作；technical为原文技术提示，空镜不擅自加人，黑屏不是字幕文字。开场前的人物入画时点仍须按动作复核，不能把场次名单当全镜头同时在场。
排除引文sourceQuote从全剧原文逐字复制，包括行内【字幕】；不要把去字幕后的镜头动作当原文引文。下方首个具名动作仅为定位线索，不自动证明入场/离场，仍须判断当前镜头的先后。道具只写本镜明确操作、当前画面必要或前镜已知的物体，不因全剧身份表有某物就擅自放进本镜人物手中。
对白括注的擦手等动作不等于指定抹布，不从后文借道具补当前手部。前镜已知物体仍须与原文对照，不延续已识别的错加物。同场柜台前后、门内外等物理关系保持连续，画面左右可随机位改变；不要为新构图无动作地把人物移到柜台另一侧。
返回格式：{"shots":[{"shotId":"输入id","characters":[{"name":"输入姓名","position":"画面位置","facing":"身体朝向","headFacing":"头向","gaze":"视线目标","bodyState":"开拍姿态","visibility":"visible"}],"absentCharacters":[{"name":"本镜不出场的候选","sourceQuote":"全剧具名原句"}],${propFormat},"cameraZone":"具体摄影机区域","shotSize":"远景/全景/中景/近景/特写","lightingState":"具体照明","colorTemp":"本场光源与白平衡关系","overallTone":"本场材质本色与明暗层次","sceneState":"具体空间状态","endPose":"动作执行后的完整人物/道具/空间收尾状态"}]}
每镜额外返回colorTemp和overallTone两个字符串：colorTemp描述本场光源与白平衡关系，overallTone描述本场材质本色、饱和度与明暗层次。全剧视觉基准仅作为设计依据；不同场景分别落实，不把别场光色写进当前镜头。局部暖灯不等于整面墙橙黄，冷照明不等于所有材质青蓝，肤色保留自然层次。原文明确的光源数量、位置与冷暖必须保留；未定义色温不编造数值。相邻同场镜头继承一致的美术设定，仅按动作改变照明。空间母版与人物动作状态分开。
planning.spatialBinding是已经核对的共享空间基准，spatialRoute是本镜摄影机路径。人物位置、朝向、视线与收尾须遵循同版固定门桌墙的关系，不能为构图重新摆放设施，也不能把摄影机路径当成人物新增行走动作。坐标尺寸是导演设计，未指定的人物站位可以一致地补充，但不可冒称原文实测。路径检查不保证人物遮挡、高度或小道具可辨性，须结合景别与原文动作核对。
若spatialRoute.actors已给人物起止候选点，按site-X-Y的坐标落实站位，不重新自由摆人。presence=enters者visibility必须enters_later并按原文entryAction入场；absent者归入absentCharacters。onsite/leaves是物理开拍在场，并不强求入画：只在画外者可以归入absentCharacters并给出不入画依据，其真实占位仍保留在actors中；同一布景从画外进入画面可用visibility=enters_later，不必声称此前离开了布景。身体朝向与摄影机坐标要符合正侧背关系，不为展示正脸移到柜台另一侧。若所选点与原文矛盾须让校验/复核退回，不能在文字中另设一套站位或改动作。
额外返回frameViews:{"start":{"cameraZone":"仅开拍时点机位与光轴","composition":"仅开拍可见人物、取景范围与道具正反面"},"end":{"cameraZone":"仅收尾时点机位与光轴","composition":"仅收尾可见人物、取景范围与道具正反面"}}。它是已评审camera的分时点落实，不改变摄影策略、机位、景别或布局。start严禁混入后续展示、拿取、转头、移动后的状态；未展示的画面内容不能提前成为视线目标。对照spatialRoute坐标确认面对的人或设施所在世界方向，不把画面前后当世界南北。仅描述该时点，不写内部ID、JSON、审计解释或整段动作过程。
精简文字，勿解释设计。场次之间硬切，场内保持轴线与物件状态连续。固定镜头若提供endScene，表示本镜动作跨空间：scene是第一动作之前的开拍空间，endScene是动作结束的空间。此时必须额外返回movement字符串说明摄影机如何拍到起点动作并经过真实通道到达终点，禁止默认固定机位或从终点倒拍而遮住取物；sceneState仅写开拍空间，endPose明确终点位置、光源与收尾。后续镜从该收尾承接，不重复取物出门。
${registry ? `【固定道具身份与状态契约】
每镜必须返回continuity:{"before":[状态],"changes":[{"propId":"固定ID","sourceQuote":"本镜动作逐字引文，至少6字","after":状态}]}。有道具不能返回空数组。禁止返回旧版props字段来代替continuity。道具sourceQuote从下方本批固定镜头actions的原文子句逐字选取，可依次连接相邻子句但保留标点；不要自行添加△等原行格式标记，也不要补主语。排除人物的sourceQuote仍从全剧原行取证，两种引文用途不同。
状态格式：{"propId":"身份表ID原样复制","holder":"在场人物名或无人","hand":"left/right/both/none之一","placement":"hand/worn/surface/container之一","position":"具体位置","activity":"on/off/blocked/na之一","enclosure":"open/closed/na之一","integrity":"intact/torn/broken之一","detail":"部件、封条、红色滑键等具体可见状态，不混入已完成动作"}。斜杠是选项分隔，不是可返回值。
before是第一动作之前，开关/撕封/取出/放下等已完成状态只能通过changes推进；每次变化引用本镜动作，按原文顺序，不能用下一镜动作。changes中的每个propId必须已在before或前镜账本中存在；首次出现也要明确动作前状态，不能只返回变化后状态。例如“从包里取出钥匙”必须先在before声明钥匙位于包内（placement为container、holder为无人、hand为none），再按动作写changes；不能从after倒推出before。surface/container无持有人且hand为none；worn表示随身衣袋，holder为该人物但hand为none；hand必须有持有人和具体手。无关状态用na，本体完整不等于部件已安装。
同场沿用已知收尾的所有字段：直接复制前镜状态对象，包括position与detail的原始字符串，不能同义改写、增添外观词或把画面左右变化写成物体移动。状态变化只在changes中表达。换场可重建position和detail但不凭空换手或恢复完整。未展示的已知道具不需要重复返回，后台保留账本。新增物体必须在身份表中，不能用缺件/开关状态另起名字。endPose只收束本镜动作，描述必须与变化后状态一致。
推荐同场已有物体的before只返回{"propId":"固定ID","inherit":true}，系统直接继承前镜完整收尾，避免重复改写位置与detail。inherit条目不得携带其他状态字段，不能用于新物体或换场；本镜动作造成的变化仍完整写changes。首次出现或换场则按完整状态格式返回。
实体使用必须优先固定ID；共享别名不得随机合并。usageRoles含prop的衣物已经参与独立持拿/交接，应按道具跟踪且仍是同一实体，不能复制一件。身份表assetRole=scene/wardrobe且usageRoles不含prop的实体由场景/人物基准负责外观，不必为所有家具衣物填before；仅本镜明确改变其状态时跟踪，避免把身份表整份搬进每镜。prop实体按实际可见或操作需要跟踪。放入某人物衣袋是placement=worn、holder=该人物、hand=none；放入放在桌上的容器才是placement=container、holder=无人、hand=none。JSON字段必须严格双引号，禁止在字符串外写注释。
【全剧身份表】${JSON.stringify(registry.props)}
【前镜已知出态】${JSON.stringify(previous?.propContinuity?.after ?? [])}${previous && !shotEndsInScene(previous, cards[0]) ? '\n【换场开拍状态重建】本场开场原文明示的持有状态可以不同于前场收尾，不必补拍省略动作。仅对确有差异的道具，在continuity中额外返回openingEvidence:[{"propId":"固定ID","sourceQuote":"本镜开场原文中同时包含人物姓名和道具名称的完整逐字状态句"}]，before填写该开场状态。引文须位于本镜首次道具变化之前；动作子句被拆开时可按原顺序连接，保留所有标点。不得用后续拿起/交接动作冒充开拍状态，不可用于同场或破损复原。独立复核须核对引文确实说明该before状态。' : ''}` : ''}
【全剧本】\n${source}\n【完整导演解读】\n${JSON.stringify(interpretation)}
【候选首个具名动作的原行定位】${JSON.stringify(firstNamedLines)}
【同场前镜实际收尾，仅作本镜起点依据】\n${previous && shotEndsInScene(previous, cards[0]) ? previous.event.endPose : '新场开场，按剧本重新建立空间'}
【同场前镜人物开拍与动作，先执行动作再推断收尾位置】\n${previous && shotEndsInScene(previous, cards[0]) ? JSON.stringify({ characters: previous.world.characters, actions: previous.event.steps }) : '新场不继承上场位置'}
【同场前镜美术基准】\n${previous && shotEndsInScene(previous, cards[0]) ? JSON.stringify(previous.visual) : '新场依照全剧基准和本场光源分别设计'}
【已评审镜头规划】${JSON.stringify(cards.map(card => card.planning))}。有planning时，镜数、叙事目的、画面重点、切点、时长与摄影策略均已确定；调度只落实站位、朝向、视线、持物和起止状态，不覆盖已评审camera，不遮挡visualFocus。原文片段可能是同一动作句的连续子句，结合全剧前后文确定主语，不补动作或漏执行。纯对白/反应镜不编造操作道具动作。
【本批固定镜头】\n${JSON.stringify(cards.map((card) => ({ id: card.id, scene: card.base.location, endScene: card.refs.endScene, visualBasis: card.visual, characters: card.world.characters.map((character) => character.name), beforeFirstAction: card.event.steps[0], actions: card.event.steps, dialogue: card.acting.dialog, scriptAnnotations: card.scriptAnnotations })))}`;
}

export function applyDirectingDesign(cards: ShotCard[], content: string, registry?: PropRegistry, previous?: ShotCard, source?: string): ShotCard[] {
  const parsed: unknown = JSON.parse(content.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, ''));
  const result = designSchema.parse(parsed);
  const byId = new Map(result.shots.map((shot) => [shot.shotId, shot]));
  if (byId.size !== cards.length || result.shots.length !== cards.length || cards.some((card) => !byId.has(card.id))) {
    throw new Error(`分镜调度返回的镜头数量或ID不匹配，原镜头未覆盖；预期shotId=${JSON.stringify(cards.map(card => card.id))}；实际shotId=${JSON.stringify(result.shots.map(shot => shot.shotId))}`);
  }
  let prior = previous;
  const designed = cards.map((card) => {
    const design = byId.get(card.id)!;
    if (card.refs.endScene && card.refs.endScene !== card.refs.scene && !design.movement) throw new Error(`镜头 ${card.index} 跨空间运镜尚未设计`);
    const characters = applyCharacterPresence(card, design.characters, design.absentCharacters, source);
    if (registry && !design.continuity) throw new Error(`镜头 ${card.index} 缺少道具开拍状态与变化账本，旧版props不能替代`);
    const continuity = registry ? applyPropContinuity({ ...card, world: { ...card.world, characters } }, design.continuity, registry, prior) : undefined;
    const props = continuity ? materializePropStates(continuity.before, registry!) : design.props;
    const endPose = continuity ? `${design.endPose}\n道具收尾账本：${describePropExit(continuity) || '本镜无展示道具'}` : design.endPose;
    const result = {
      ...card,
      propContinuity: continuity,
      refs: { ...card.refs, characters: characters.map(ch => ch.name), props: props.filter(prop => requiresPropAsset(registry, prop.name)).map((prop) => prop.name) },
      characterPresence: { candidates: card.world.characters.map(ch => ch.name), excluded: design.absentCharacters },
      world: { ...card.world, characters, props, sceneState: design.sceneState, lightingState: design.lightingState },
      event: { ...card.event, endPose },
      camera: { ...(card.planning ? card.camera : { ...card.camera, cameraZone: design.cameraZone, shotSize: design.shotSize, movement: design.movement ?? card.camera.movement }),
        ...(design.frameViews ? { frameViews: design.frameViews } : {}) },
      visual: { ...card.visual, keyLight: design.lightingState, colorTemp: design.colorTemp, overallTone: design.overallTone },
      causal: { ...card.causal, endState: endPose },
    };
    prior = result;
    return result;
  });
  assertShotBlocking(designed);
  return designed;
}

/** 只在同一场内衔接；换场不继承画面布局和在场人物。 */
export function linkDirectingStates(cards: ShotCard[]): ShotCard[] {
  return cards.map((card, index) => {
    const previous = cards[index - 1];
    const prior = !previous ? '本集开场（无前置）' : shotEndsInScene(previous, card)
      ? previous.causal.endState : `换场至${card.base.location}，按本镜开拍状态重新建立空间`;
    return { ...card, world: { ...card.world, priorCause: prior }, causal: { ...card.causal, priorNeeded: prior } };
  });
}
