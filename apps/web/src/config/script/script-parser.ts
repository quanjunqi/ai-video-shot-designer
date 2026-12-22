// 剧本解析器（Script IR · 规则引擎）
// 分层原则：EV/DLG/LOCK/场次是「剧本里本来就有的机械可提取事实」——确定性解析、100% 可追溯，供用户核对；
// 视觉基调/情绪/节拍等创作决策由导演解读（文本模型）基于本层产出，本层不替模型编造语义。
// 提取不到的标记为 unparsed 如实展示，禁止伪造事实。
// 输入：单集剧本原文（支持草稿 / 源版本切片）；输出：结构化 Script IR。
import { isChapterHeading } from './chapter-heading';
import { parseSceneHeading } from './scene-heading';
import { parseBodyLine, type ScriptLineIR } from './script-body-line';
import { dialogueSource } from '@/lib/dialogue-source';
import { submissionBodyStart } from './submission-body';
export type { ScriptLineIR } from './script-body-line';

export interface ScriptSceneIR {
  id: string; // 场次序号（如 "1-1" / 无编号时为生成 id）
  label: string; // 展示标题（场次：1-1）
  location?: string; // 地点（如 王力出租屋 / 游戏内·召唤师峡谷）
  time?: string; // 时间/内外（如 夜/内）
  characters: string[]; // 人物列表
  cast: string[]; // 投稿出场表：包含仅发声身份，不能直接用作视觉在场
  lines: ScriptLineIR[]; // 动作/对白/字幕行（按原文顺序）
  raw: string; // 场次原文段落（可追溯）
}

export interface ScriptIR {
  scenes: ScriptSceneIR[];
  /** EV：画面动作事实；字幕/声音/技术标记独立保留。 */
  evs: string[];
  /** DLG：对白（角色 (语气): 台词） */
  dlg: string[];
  /** LOCK：连续性锁定（场景级确定性 + 跨场次重复道具线索；语义锁定由解读层补充） */
  locks: { label: string; text: string }[];
  subtitles: string[];
  /** 未能按格式解析的行（如实标注，不猜） */
  unparsed: string[];
  /** 源文本（切片范围） */
  sourceText: string;
}

// ---- 规则（与 split-policy 的场次识别口径一致，支持 # 前缀）----
const LOCATION_LINE = /^\s*(?:地点|场景地点|空间)\s*[:：]\s*(.+)$/;
const TIME_LINE = /^\s*时间\s*[:：]\s*(.+)$/;
const TIME_LOCATION_LINE = /^\s*时间地点\s*[:：]\s*(.+)$/; // 合并格式：时间地点：游戏内·召唤师峡谷  内  夜
const CHARACTER_LINE = /^\s*(?:出场人物|人物|角色)\s*[:：]\s*(.+)$/;

function characterEntries(text: string): { name: string; voiceOnly: boolean }[] {
  // 人物括注内的逗号不分人；旧版「姓名，年龄，衣着；姓名，年龄」仍按定义处理。
  const splitNames = (value: string) => {
    let depth = 0, start = 0;
    const parts: string[] = [];
    for (let index = 0; index < value.length; index++) {
      if (/[（(]/.test(value[index])) depth++;
      else if (/[）)]/.test(value[index])) depth = Math.max(0, depth - 1);
      else if (!depth && /[,，、]/.test(value[index])) { parts.push(value.slice(start, index)); start = index + 1; }
    }
    parts.push(value.slice(start));
    return parts;
  };
  const parts = /[；;]/.test(text) ? text.split(/[；;]/).map(part => splitNames(part)[0]) : splitNames(text);
  const names = !/[；;]/.test(text) && /^\s*\d+岁/.test(parts[1] ?? '') ? parts.slice(0, 1) : parts;
  return names.map(part => {
    const note = /[（(]([^）)]*)[）)]\s*[。.]?$/.exec(part.trim());
    const name = part.trim().replace(/[（(][^）)]*[）)]\s*[。.]?$/, '').replace(/[。.]$/, '').trim();
    return { name, voiceOnly: !!note && (dialogueSource('', note[1]) === 'offscreen' || /(?:仅|只)(?:以|通过)?手机(?:声|声音)/.test(note[1])) };
  }).filter(entry => !!entry.name);
}

function characterNames(text: string): string[] {
  return characterEntries(text).map(entry => entry.name);
}

/** 拆分场次：按「场次/场景」标题行切分；无标题时整体视为单场次 */
function splitScenes(text: string): { title: string; body: string; bodyStart: number }[] {
  const start = submissionBodyStart(text);
  const lines = text.slice(start).split('\n');
  const scenes: { title: string; body: string; bodyStart: number }[] = [];
  let current: string[] = [];
  let currentTitle = '';
  let bodyStart = start;
  let offset = start;
  // 有明确书名的投稿前言保留在 sourceText，不作为虚构的第一场。
  const flush = () => {
    const body = current.join('\n');
    // 首个场次标题之前若只有空行/章节行，不能当成一个"空场次"留下：
    // 那样会多出一个没有地点/人物/动作的幽灵场次，下游分镜只能给它编占位镜头（"场景内的动作（待导演补充）"）。
    const contentLines = current.filter(line => line.trim() && !isChapterHeading(line));
    const hasBody = contentLines.length > 0;
    const hasCharacterHeader = contentLines.some(line => /^(?:人物表\s*[:：]?|(?:人物|出场人物|角色)\s*[:：])\s*$/.test(line.trim()));
    const frontMatterOnly = contentLines.every(line => {
      const value = line.trim();
      // Voice-only cast descriptions are metadata only inside an explicit cast preamble.
      // Unknown text and actual dialogue still keep the preamble as a real scene.
      const voiceOnlyDefinition = hasCharacterHeader && /^[^：:\n]{1,12}[:：]\s*(?:[^，,。：:\n]{1,12}的(?:妹妹|姐姐|弟弟|哥哥|母亲|父亲)[，,]\s*)?(?:仅|只)(?:以|通过)?(?:手机|电话|画外|录音|广播)(?:声音|声|语音|音|发声)(?:出现)?(?:[，,]\s*不在现场)?[。.]?$/.test(value);
      return /^《[^》]+》$/.test(value) || /^人物表\s*[:：]?$/.test(value) || /^(?:类型|预计时长|人物)\s*[:：]/.test(value)
        || /^(?:出场人物|角色)\s*[:：]/.test(value) || voiceOnlyDefinition
        || /^.{1,12}[，,:：]\s*(?:男|女)[，,]/.test(value) || /^(?:-{3,}|\*{3,}|_{3,})$/.test(value);
    });
    const globalCharactersOnly = !currentTitle && (frontMatterOnly || contentLines.every((line) => CHARACTER_LINE.test(line.trim())));
    if ((hasBody && !globalCharactersOnly) || currentTitle) {
      scenes.push({ title: currentTitle, body, bodyStart });
      current = [];
      currentTitle = '';
    } else {
      current = [];
      currentTitle = '';
    }
  };
  for (const line of lines) {
    const m = parseSceneHeading(line);
    if (m) {
      flush();
      currentTitle = line.trim();
      bodyStart = offset + line.length + 1;
    } else {
      current.push(line);
    }
    offset += line.length + 1;
  }
  flush();
  if (scenes.length === 0) scenes.push({ title: '', body: text.slice(start), bodyStart: start });
  return scenes;
}

/** 解析单场次：属性行（地点/时间/人物）→ 行级（动作/对白/字幕） */
function parseScene(idx: number, title: string, body: string, bodyStart: number): ScriptSceneIR {
  const heading = parseSceneHeading(title);
  const scene: ScriptSceneIR = {
    id: heading?.id ?? `s${idx + 1}`,
    label: (title || `场次 ${idx + 1}`).replace(/^\s*#{0,3}\s*/, ''),
    characters: [],
    cast: [],
    lines: [],
    raw: (title ? title + '\n' : '') + body,
    location: heading?.location,
    time: heading?.time,
  };
  const lines = body.split('\n');
  let voiceOnlyNames = new Set<string>();
  const attrLines: string[] = [];
  const bodyLines: { raw: string; start: number }[] = [];
  let offset = bodyStart;
  for (const line of lines) {
    const t = line.trim();
    const start = offset;
    offset += line.length + 1;
    if (!t || isChapterHeading(t) || /^(?:-{3,}|\*{3,}|_{3,})$/.test(t)) continue;
    if (LOCATION_LINE.test(t) || TIME_LINE.test(t) || TIME_LOCATION_LINE.test(t) || CHARACTER_LINE.test(t)) {
      attrLines.push(t);
    } else {
      bodyLines.push({ raw: line, start });
    }
  }
  for (const a of attrLines) {
    const loc = LOCATION_LINE.exec(a);
    const time = TIME_LINE.exec(a);
    const tl = TIME_LOCATION_LINE.exec(a);
    const ch = CHARACTER_LINE.exec(a);
    if (loc) scene.location = loc[1].trim();
    else if (time) scene.time = time[1].trim();
    else if (tl) {
      // 合并格式「地点  内/外  时间」：以 2+ 空格切分（地点可能自身含「内」，如 游戏内·召唤师峡谷）
      const raw = tl[1].trim();
      const segs = raw.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean);
      if (segs.length >= 2 && /内|外/.test(segs[1] ?? '')) {
        scene.location = segs[0];
        scene.time = segs.slice(1).join(' ');
      } else {
        scene.location = segs[0];
        scene.time = raw;
      }
    } else if (ch) {
      const entries = characterEntries(ch[1]);
      scene.cast = entries.map(entry => entry.name);
      scene.characters = entries.filter(entry => !entry.voiceOnly).map(entry => entry.name);
      voiceOnlyNames = new Set(entries.filter(entry => entry.voiceOnly).map(entry => entry.name));
    }
  }
  for (const line of bodyLines) scene.lines.push(...parseBodyLine(line.raw, line.start));
  for (const line of scene.lines) {
    if (line.kind === 'dialogue' && voiceOnlyNames.has(line.speaker ?? '') && dialogueSource(line.speaker ?? '', line.tone) === 'onscreen') {
      line.tone = [line.tone, 'VO，人物表仅发声'].filter(Boolean).join('，');
    }
  }
  // 明确的现场名单优先；电话/画外说话者不能自动变为现场角色。
  const onsite = body.match(/现场只有([^。\n]+)/);
  if (onsite) scene.characters = characterNames(onsite[1]);
  else if (scene.characters.length) {
    scene.characters = scene.characters.filter(name => {
      const spoken = scene.lines.filter(line => line.kind === 'dialogue' && line.speaker === name);
      // 名单仅提供身份；全为画外发声、且没有具名画面动作证据时，不自动塞进现场。
      const visible = scene.lines.some(line => line.kind === 'action' && line.text.includes(name));
      return visible || !spoken.length || spoken.some(line => dialogueSource(line.speaker ?? '', line.tone) !== 'offscreen');
    });
  } else {
    scene.characters = [...new Set(scene.lines.filter((line) => line.kind === 'dialogue' && dialogueSource(line.speaker ?? '', line.tone) === 'onscreen')
      .map((line) => line.speaker).filter((name): name is string => !!name))];
  }
  return scene;
}

/** 跨场次重复道具线索（LOCK 的确定性部分）：在 ≥2 个场次的文本中重复出现的道具名词 */
function findRepeatedProps(scenes: ScriptSceneIR[]): string[] {
  const freq = new Map<string, number>();
  for (const s of scenes) {
    const seen = new Set<string>();
    for (const l of s.lines) {
      for (const m of l.text.matchAll(/([\u4e00-\u9fa5A-Za-z]{2,8}(?:手机|电脑|平板|外卖|餐盒|铜钱|怀表|票|板|信|终端|头盔|车|门|窗|灯|罐|盒子|奶茶|快递|枪|刀))/g)) {
        if (!seen.has(m[0])) {
          seen.add(m[0]);
          freq.set(m[0], (freq.get(m[0]) ?? 0) + 1);
        }
      }
    }
  }
  return [...freq.entries()].filter(([, n]) => n >= 2).map(([w]) => w);
}

/** 剧本解析主入口：确定性提取 EV/DLG/LOCK/场次/字幕 */
export function parseScript(text: string): ScriptIR {
  const scenes = splitScenes(text).map((s, i) => parseScene(i, s.title, s.body, s.bodyStart));
  const evs: string[] = [];
  const dlg: string[] = [];
  const subtitles: string[] = [];
  const unparsed: string[] = [];
  for (const s of scenes) {
    for (const l of s.lines) {
      if (l.kind === 'action') evs.push(`${l.text.replace(/^△\s*/, '')}（场次 ${s.id}）`);
      else if (l.kind === 'subtitle') subtitles.push(l.text.replace(/^【|】$/g, ''));
      else if (l.kind === 'dialogue') {
        dlg.push(`${l.speaker}${l.tone ? `（${l.tone}）` : ''}：${l.text}`);
      }
      else if (l.kind === 'unparsed') unparsed.push(l.text);
    }
  }
  const locks: { label: string; text: string }[] = [];
  // 场景级连续性锁定（确定性：每个场次的地点/时间/人物）
  scenes.forEach((s) => {
    const parts = [s.location && `地点「${s.location}」`, s.time && `时间「${s.time}」`, s.characters.length && `人物【${s.characters.join('、')}】`].filter(Boolean);
    if (parts.length) locks.push({ label: `场次 ${s.id} 场景连续性`, text: parts.join(' · ') });
  });
  // 跨场次重复道具 → 道具状态锁定候选（机械线索；语义锁定由解读层确认）
  const props = findRepeatedProps(scenes);
  if (props.length) locks.push({ label: '跨场次重复道具（候选锁定）', text: props.join('、') + '（规则层线索，解读层确认状态）' });
  return { scenes, evs, dlg, locks, subtitles, unparsed, sourceText: text };
}

/** 单集剧本文本获取（草稿优先，否则源版本切片）——供解析/解读共用 */
export function getEpisodeScriptText(episode: { scriptDraft?: string; sourceVersion?: number; sourceSpan: { start: number; end: number } }, sourceVersions: { version: number; text: string }[] | undefined, currentSourceVersion?: number): string {
  if (episode.scriptDraft !== undefined && episode.scriptDraft !== null) return episode.scriptDraft;
  const version = episode.sourceVersion ?? currentSourceVersion;
  const source = sourceVersions?.find(v => v.version === version);
  const { start, end } = episode.sourceSpan;
  if (!source || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > source.text.length) return '';
  return source.text.slice(start, end);
}
