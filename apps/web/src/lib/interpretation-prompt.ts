// EXPORTS: buildInterpretationPrompt
import { assertScriptReady } from '@/config/script/script-preflight';
import type { Project } from '@/types';
import { projectLookPrompt } from './project-look';

/** 解读页面与业务走查共用契约，原剧本事实层不使用测试预期替代。 */
export function buildInterpretationPrompt(scriptText: string, directorRule?: { content: string }, project?: Pick<Project, 'projectLook'>): string {
  const ir = assertScriptReady(scriptText);
  const roleSystem =
    '你是「漫剧导演工作台」的导演解读专家。职责边界：' +
    '1) 只做本集导演解读与创作规划，不生成任何图片/视频/资产；' +
    '2) 不得改变剧情因果、人物动机、关键动作与台词原文；剧本未提供的事实只能作为假设并显式标注；' +
    '3) 不评判剧本或成片质量（质量由用户评审，你只负责解读与制片规划）；' +
    '4) 必须严格按照下方 JSON Schema 输出，只输出 JSON，不要任何解释文字、Markdown 代码块标记或前后缀。';
  const activeRule = directorRule
    ? `\n\n【本集生效的导演规则（必须落实为视点、信息揭示、连续表演与切镜条件，不能只影响文案深度）】\n${directorRule.content}`
    : '';
  const look = projectLookPrompt(project);
  const activeLook = look
    ? `\n\n【已保存的项目美术设定】\n${look}\nvisualTone及各场光线建议必须在此设定内应用，不另建冲突的全局画风，不用导演规则覆盖项目设定。剧本明确的时间、内外景与物体本色仍须保留；若与设定冲突，显式指出冲突，不静默改写原文。`
    : '';
  // 剧本事实层（解析产出 · 确定性提取，只可引用与组织，不可改写/编造）
  const factLayer = ir && (ir.evs.length > 0 || ir.dlg.length > 0 || ir.locks.length > 0)
    ? [
        `场次清单：${ir.scenes.map((s) => `${s.label}${s.location ? `（${s.location}${s.time ? `/${s.time}` : ''}）` : ''}`).join('；') || '（未识别场次标记）'}`,
        `EV 事件：${ir.evs.slice(0, 8).join('；') || '（无动作事件行）'}`,
        `DLG 对白：${ir.dlg.slice(0, 8).join('；') || '（无对白行）'}`,
        `LOCK 连续性：${ir.locks.map((l) => l.text).join('；') || '（无状态线索）'}`,
        `人物身份与在场：${ir.scenes.map(s => `${s.id} 名单[${s.cast.join('、')}]；画面候选[${s.characters.join('、')}]`).join('；')}。出场表含仅发声角色，不得全部放入画面；逐镜在场仍须按动作与出入场复核。`,
        `声音事件：${ir.scenes.flatMap(s => s.lines.filter(l => l.kind === 'sound').map(l => `${s.id}：${l.text}`)).join('；') || '（无）'}`,
        `后期字幕（不得烧入模型画面或朗读）：${ir.subtitles.join('；') || '（无）'}`,
        `技术标记（独立于字幕及人物动作）：${ir.scenes.flatMap(s => s.lines.filter(l => l.kind === 'technical').map(l => `${s.id}：${l.text}`)).join('；') || '（无）'}`,
        `未解析行（必须先核对，禁止当成事实自动执行）：${ir.unparsed.join('；') || '（无）'}`,
      ].join('\n')
    : '（剧本事实层未解析到内容，请先核对剧本格式）';
  const jsonSchema = `{
  "directorNote": "一句话本集解读总结（50字以内）",
  "directorInterpretation": {
"themeAndConflict": { "theme": "核心主题", "coreConflict": "核心冲突", "subtext": "潜台词/隐喻（可选）" },
"characterArc": [
  { "character": "主要人物", "startingState": "开场状态", "endingState": "结尾状态", "motivation": "核心动机", "keyDecision": "关键决策/转变点（可选）" }
],
"emotionalArc": {
  "overallMood": "整体情绪基调",
  "climax": "高潮位置（可选）",
  "beats": [{ "label": "节点名称", "emotion": "情绪", "intensity": 5 }]
},
"visualTone": { "colorPalette": "色彩方案", "lighting": "光线风格", "atmosphere": "氛围", "keyVisualMotif": "核心视觉母题（可选）", "colorNarrative": "色彩叙事：色彩随情绪/剧情如何转变（可选）", "lightingNarrative": "光线叙事：关键场景光线如何变化（可选）" },
"rhythmDesign": { "overallPace": "整体节奏", "fastScenes": ["快节奏场次"], "slowScenes": ["慢节奏/停顿场次"] },
"keySceneFocus": [
  { "scene": "场次", "directorIntent": "导演意图", "performanceNote": "表演要求（可选）", "cameraSuggestion": "镜头建议（可选）" }
],
"narrativeStructure": {
  "actBreakdown": [{ "act": "起/承/转/合或第一幕/第二幕/第三幕", "scenes": "对应场次范围", "description": "本段叙事功能" }],
  "keyNodes": [{ "type": "激励事件/第一转折/中点/第二转折/高潮/结局", "location": "场次位置", "description": "节点说明" }],
  "storylines": [{ "name": "故事线名称", "progression": "本集进展（可选）" }]
},
"scenePriorityAndTransitions": {
  "keyScenes": [{ "scene": "关键场次", "reason": "为什么必须精心设计" }],
  "transitionScenes": ["过渡/可简化场次（可选）"],
  "transitions": [{ "from": "出场次", "to": "入场次", "method": "硬切/叠化/声音桥/匹配剪辑" }]
},
"performanceDirection": {
  "characterTone": [{ "character": "角色", "tone": "表演基调（内敛/外放/克制/爆发等）", "keyMoment": "关键表演时刻（可选）" }],
  "interactionNotes": ["角色互动方式/对手戏张力方向（可选）"]
},
"soundDesign": { "ambient": "环境声", "keySoundEffects": ["关键音效（可选）"], "musicMood": "音乐情绪（可选）", "silenceMoments": ["静默时刻（可选）"] }
  }
}`;
  const outputContract =
    '\n\n【输出格式（严格输出以下 JSON，不要任何其他文字）】\n' +
    jsonSchema +
    '\n\n【解读深度必须匹配剧本信息量（优先于"填满字段"）】\n' +
    '1. 剧本有效内容少于 200 字时，只输出最小决策集：主题与核心冲突（各不超过 30 字）、1–2 个有事实依据的人物弧光、3–5 个情绪节点、一段视觉基调、实际存在的场次；' +
    'narrativeStructure、scenePriorityAndTransitions、performanceDirection、soundDesign 可整体省略或给空数组。\n' +
    '2. 不得为了填满 Schema 新增剧本没有的场次、人物、故事线或节拍；场次数量必须等于剧本事实层里的场次数，beats 不超过场次数×3（至少 3 条）。\n' +
    '3. 可选字段没有事实支撑就不写，宁缺不编；任何文本字段不超过 60 字，directorNote 不超过 50 字。\n' +
    '\n\n【导演决策原则】\n' +
    '1. 遇到剧本模糊点（如呈现方式、视觉细节、角色状态），直接做出合理决策并写入对应板块，不要列"待确认项"\n' +
    '2. 视觉呈现问题写入 visualTone；场景处理问题写入 keySceneFocus；节奏问题写入 rhythmDesign\n' +
    '3. 所有决策必须基于剧本事实层，不得编造剧本未提供的剧情事实\n' +
    '4. 人物关系、亲属、债务归属、递物/拆封/开锁的执行人属于事实，不是可自由创作的解释；原文未出现的亲属不得补写。每次提到动作主体须回查原句，不能把见证者改成执行人。\n' +
    '5. 原文物体的颜色、材质、数量和不可逆状态必须逐字遵守。衣服颜色不能借给封条或其他道具；不得为配色方案改写道具身份。整体视觉基调应保留材料本色与局部光域，不给所有场景统一套青蓝或橙黄滤镜；不同场次的内外景、时间和光源分别处理。\n' +
    '6. 输出前逐项核对characterArc、keyNodes、colorNarrative中每个事实性断言；没有原句支持就删去该断言。禁止用动机推断代替原文事实。\n' +
    '7. VO/电话/录音/门内声为独立声源，不给现场人物代说或分配口型；OS为该角色内心独白，角色可以仍在画面，但嘴唇不随这句台词运动。声音先入而后出现的人物按动作时点入画，不可全场删除。字幕留给后期，集尾标记不是动作。\n' +
    '8. 原件、副本、新开具回执是不同实体，新旧替换容器与不同人物的同类衣物也不能混同。原件留档后不得让它继续随主角离开；后续纸件不继承原件颜色、材质或身份。没有外形描述的柜体等物件可提出美术设计，但必须明确是设计建议，不能当原文事实。事件先后不等于因果，不凭相邻动作声称按键造成断电。\n' +
    '\n\n【下游镜头规划将执行这些导演决策】\n' +
    'themeAndConflict明确观众需要理解的核心问题；emotionalArc.beats按原文顺序标明信息揭示和反应转折；keySceneFocus.directorIntent指出该场必须让观众看清的证据与人物反应，cameraSuggestion解释采用该视点的叙事理由；rhythmDesign明确动作、对白、停顿的相对节奏；scenePriorityAndTransitions选择有理由的切点，避免无必要跨空间长镜头。这些字段将完整传入镜头规划，不能只写紧张、电影感等抽象形容词。\n' +
    '剧本事实有歧义时，明确区分原句与导演呈现选择，不静默改写动作主体、朝向或剧情。视觉基调是对项目美术设定的场次应用建议，不能另建互相冲突的全局画风。\n' +
    '情绪节拍不是切镜点。连续观察可在同一物理镜头容纳问答、沉默和多个动作；导演规则须说明何时需要改变视点，而非把每句对白各配一个镜头。克制不等于把所有动作机械放慢。\n' +
    '描述物品关系时仅说原文明确的放下、合上、推动、拿起与收入口袋；不得把物品并置自动解释为交换、归还或确认所有权。推测可用于创作思考，但不得进入事实性表述。\n' +
    '\n\n【剧本事实层（解析产出 · 只可引用与组织，不可改写/增删/编造）】\n' +
    factLayer +
    '\n\n【单集剧本】\n' +
    (scriptText || '（剧本缺失）');
  return roleSystem + activeRule + activeLook + outputContract;
}
