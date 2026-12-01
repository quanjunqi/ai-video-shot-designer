// 目标模型提示词契约：同一个单元/镜头，投给不同视频模型要按各自的官方文档格式写。
// 之前所有模型共用一份「场景：… 人物：… 动作：… 镜头：…」的字段拼接，
// 那是给人看的摘要，不是任何一家的官方输入格式，模型也读不懂这些标签。
//
// 这里按官方口径给三套：
// - MiniMax H3：官方分「基础模式（integrated_multimodal_description / overall_soundscape / non_diegetic_music）」
//   与「全参考模式 Ref2VA（六段：subject_definitions / summary / retention_analysis / detailed_description /
//   overall_soundscape / non_diegetic_music）」。我们每单元都带角色四视图，走六段式；台词按 <d>[Chinese]原文</d>。
// - Seedance 2.5：中文【】结构，时间轴按秒，多镜头每镜固定字段。
// - 其它/未知模型：不猜格式，退回官方通用公式的自然语言（主体 + 动作 + 场景 + 镜头 + 光影 + 声音）。
//
// 文案内容沿用剧本语言（中文）：本工程没有离线翻译，硬写英文只会把台词改坏；
// 结构、字段名、时间码、标签才是「按官方格式」的部分，这些必须对。
import type { ShotCard } from '@/types';
import { cameraEnglish, describeCamera } from '@/lib/shot-camera';

export type PromptContractId = 'minimax-h3' | 'seedance-2.5' | 'generic';

export interface PromptContract {
  id: PromptContractId;
  name: string;
  /** 一句话说明这套格式的依据 */
  basis: string;
  /** 官方字段顺序 */
  fields: string[];
}

const CONTRACTS: Record<PromptContractId, PromptContract> = {
  'minimax-h3': {
    id: 'minimax-h3',
    name: 'MiniMax H3 · 参考生视频六段式',
    basis: '官方 Ref2VA 六段：subject_definitions / summary / retention_analysis / detailed_description / overall_soundscape / non_diegetic_music',
    fields: ['subject_definitions', 'summary', 'retention_analysis', 'detailed_description', 'overall_soundscape', 'non_diegetic_music'],
  },
  'seedance-2.5': {
    id: 'seedance-2.5',
    name: 'Seedance 2.5 · 中文分镜契约',
    basis: '官方中文结构：全局声音约束 / 素材说明 / 一句话概述 / 全局视觉设定 / 详细情节（按秒）/ 连续性收尾',
    fields: ['全局声音与字幕约束', '素材说明', '一句话概述', '全局视觉设定', '详细情节', '全局连续性与结尾约束'],
  },
  generic: {
    id: 'generic',
    name: '通用自然语言',
    basis: '海螺/多数视频模型的通用公式：主体 + 动作 + 场景 + 镜头运动 + 光影氛围（不写字段标签）',
    fields: ['主体与场景', '动作（按时序）', '镜头语言', '光影与氛围', '对白与声音', '收尾画面'],
  },
};

/** 按模型名/模型码判断该用哪套契约。认不出就退回通用自然语言，不硬套别家的格式。 */
export function resolvePromptContract(model?: string): PromptContract {
  const name = (model ?? '').toLowerCase();
  if (name.includes('minimax') || name.includes('hailuo') || /\bh3\b/.test(name)) return CONTRACTS['minimax-h3'];
  if (name.includes('seedance')) return CONTRACTS['seedance-2.5'];
  return CONTRACTS.generic;
}

export interface PromptBuildOptions {
  /** 单元时长（秒），用于时间码与 summary */
  durationSeconds?: number;
  /** 画幅，如 16:9 */
  aspectRatio?: string;
  /** 是否带参考图（角色四视图）。带参考图时 MiniMax 走六段式而非三段式 */
  hasReferenceImages?: boolean;
  /** 进入本单元前的状态（用于连续性段落） */
  enteringState?: string;
}

interface CardLine {
  card: ShotCard;
  start: number;
  end: number;
}

function timelineOf(cards: ShotCard[], totalSeconds: number): CardLine[] {
  const lines: CardLine[] = [];
  let cursor = 0;
  cards.forEach((card) => {
    const seconds = Math.max(1, Math.round(card.base.estSeconds) || 1);
    lines.push({ card, start: cursor, end: cursor + seconds });
    cursor += seconds;
  });
  // 镜头估时之和与单元时长不一致时，以单元时长收尾，避免时间码超出实际长度
  const drift = totalSeconds - cursor;
  if (lines.length > 0 && drift !== 0) lines[lines.length - 1].end += drift;
  return lines;
}

function tc(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function charactersOf(card: ShotCard): string[] {
  return card.world.characters.map((c) => c.name).filter(Boolean);
}

function dialogueLine(card: ShotCard): string {
  return card.acting.dialog
    .filter((d) => d.line?.trim())
    .map((d) => `${d.speaker} 说：<d>[Chinese]${d.line.trim()}</d>`)
    .join(' ');
}

function visualLine(card: ShotCard): string {
  const light = [card.visual.keyLight, card.visual.colorTemp, card.visual.quality].filter(Boolean).join('，');
  return [light, card.visual.overallTone].filter(Boolean).join('，');
}

// ---------------- MiniMax H3 ----------------

function buildMinimaxPrompt(cards: ShotCard[], opts: PromptBuildOptions): string {
  const seconds = Math.max(1, Math.round(opts.durationSeconds ?? cards.reduce((s, c) => s + (c.base.estSeconds || 0), 0)));
  const timeline = timelineOf(cards, seconds);
  const chars = [...new Set(cards.flatMap(charactersOf))];
  const hasRefs = opts.hasReferenceImages ?? chars.length > 0;
  const location = [...new Set(cards.map((c) => c.base.location).filter(Boolean))].join(' / ') || '场景';

  const description = timeline
    .map(({ card, start, end }, i) => {
      const who = charactersOf(card).join('、') || '空镜';
      const dialog = dialogueLine(card);
      return `[Shot ${i + 1}] ${tc(start)}–${tc(end)}。${cameraEnglish(card.camera)}，${card.base.location}。${who}：${card.event.main}。${visualLine(card)}${dialog ? `。${dialog}` : ''}`;
    })
    .join('\n');

  const soundscape = [
    [...new Set(cards.map((c) => c.audio.ambient).filter(Boolean))].join('；'),
    [...new Set(cards.map((c) => c.audio.sfx).filter(Boolean))].join('；'),
  ]
    .filter(Boolean)
    .join('；');

  const endState = cards[cards.length - 1]?.causal.endState ?? '';

  const header = `写实电影质感，单段连续生成，共 ${seconds} 秒、${cards.length} 个镜头${opts.aspectRatio ? `、${opts.aspectRatio}` : ''}。`;
  const body = `${header}\n${description}${endState ? `\n画面最后停在：${endState}。` : ''}`;

  if (!hasRefs) {
    // 官方基础模式：三段
    return [
      'integrated_multimodal_description:',
      body,
      '',
      'overall_soundscape:',
      soundscape || 'N/A',
      '',
      'non_diegetic_music:',
      'N/A',
    ].join('\n');
  }

  const subjectLines = chars
    .map((name, i) => `<Subject ${i + 1}> 是 <Picture ${i + 1}> 中的${name}，保留面部、发型、服装配色与体型比例；<Picture ${i + 1}> 是角色设定图，只用于身份参考。`)
    .join('\n');
  const retention = [
    ...chars.map((name, i) => `<Subject ${i + 1}>（${name}，[Shot 1]–[Shot ${cards.length}]）：fully_preserved — 面部、发型、服装配色、体型比例。`),
    ...chars.map((_, i) => `<Picture ${i + 1}>：reference — 角色四视图，不作构图与背景参考。`),
  ].join('\n');

  return [
    'subject_definitions:',
    subjectLines,
    '',
    'summary:',
    `参考生视频（Ref2VA）。生成 ${seconds} 秒、${cards.length} 个镜头的连续片段，场景「${location}」；用 <Picture N> 保持角色身份，对白按原文逐字保留。${opts.enteringState ? `起始状态：${opts.enteringState}。` : ''}`,
    '',
    'retention_analysis:',
    retention,
    '',
    'detailed_description:',
    body,
    '',
    'overall_soundscape:',
    soundscape || 'N/A',
    '',
    'non_diegetic_music:',
    'N/A',
  ].join('\n');
}

// ---------------- Seedance 2.5 ----------------

function buildSeedancePrompt(cards: ShotCard[], opts: PromptBuildOptions): string {
  const seconds = Math.max(1, Math.round(opts.durationSeconds ?? cards.reduce((s, c) => s + (c.base.estSeconds || 0), 0)));
  const timeline = timelineOf(cards, seconds);
  const chars = [...new Set(cards.flatMap(charactersOf))];
  const location = [...new Set(cards.map((c) => c.base.location).filter(Boolean))].join(' / ') || '场景';
  const first = cards[0];
  const last = cards[cards.length - 1];

  const timelineText = timeline
    .map(({ card, start, end }, i) => {
      const dialog = dialogueLine(card).replace(/<d>\[Chinese\](.+?)<\/d>/g, '$1');
      return [
        `${start}-${end}秒｜镜头${i + 1}`,
        `画面动作概述：${card.event.main}`,
        `画面构图：${[card.camera.shotSize, card.camera.composition].filter(Boolean).join('，')}`,
        `机位：${describeCamera(card.camera)}`,
        `动作/表演：${[card.acting.emotion, card.acting.intensity].filter(Boolean).join('，') || '保持基线'}`,
        `对白：${dialog || '无'}`,
        `声音：${[card.audio.ambient, card.audio.sfx].filter(Boolean).join('；') || '环境底噪'}`,
        `转场：${i === timeline.length - 1 ? '无（单元结束）' : '连续动作接续，无明显硬切'}`,
      ].join('\n');
    })
    .join('\n');

  return [
    '【全局声音与字幕约束】不要 BGM、不要字幕，只保留音效与同期对白。',
    `【素材说明】${chars.map((_, i) => `@图片${i + 1} 只参考角色身份与服装，不参考其构图与纯白背景`).join('；') || '本单元无素材引用'}。`,
    `【一句话概述】${location}，${chars.join('、') || '空镜'}：${first?.event.main ?? ''}，共 ${seconds} 秒${opts.aspectRatio ? `、${opts.aspectRatio}` : ''}。`,
    `【全局视觉设定】写实电影质感；${[...new Set(cards.map((c) => c.visual.overallTone).filter(Boolean))].join('；') || '冷色调'}；光线以${[...new Set(cards.map((c) => c.visual.keyLight).filter(Boolean))].join('、') || '环境光'}为主。`,
    '【详细情节】',
    timelineText,
    `【全局连续性与结尾约束】人物、空间、道具状态全程保持；结束画面停在：${last?.causal.endState ?? '动作完成姿态'}。`,
  ].join('\n');
}

// ---------------- 通用自然语言 ----------------

function buildGenericPrompt(cards: ShotCard[], opts: PromptBuildOptions): string {
  const seconds = Math.max(1, Math.round(opts.durationSeconds ?? cards.reduce((s, c) => s + (c.base.estSeconds || 0), 0)));
  const chars = [...new Set(cards.flatMap(charactersOf))];
  const location = [...new Set(cards.map((c) => c.base.location).filter(Boolean))].join(' / ') || '场景';
  const actions = cards.map((c) => c.event.main).filter(Boolean).join('，随后');
  const cameras = [...new Set(cards.map((c) => describeCamera(c.camera)))].join('；');
  const light = [...new Set(cards.map((c) => c.visual.keyLight).filter(Boolean))].join('、');
  const tone = [...new Set(cards.map((c) => c.visual.overallTone).filter(Boolean))].join('，');
  const dialogue = cards
    .flatMap((c) => c.acting.dialog.filter((d) => d.line?.trim()).map((d) => `${d.speaker}说「${d.line.trim()}」`))
    .join('，');
  const sound = [...new Set(cards.flatMap((c) => [c.audio.ambient, c.audio.sfx]).filter(Boolean))].join('，');
  const end = cards[cards.length - 1]?.causal.endState;

  return [
    `${location}，${chars.join('、') || '空镜'}。`,
    `${actions}。`,
    `镜头${cameras}。`,
    [light && `光线：${light}`, tone].filter(Boolean).join('，') + '。',
    dialogue ? `${dialogue}。` : '',
    sound ? `声音：${sound}。` : '',
    end ? `画面最后停在${end}。` : '',
    `总时长约 ${seconds} 秒${opts.aspectRatio ? `，${opts.aspectRatio}` : ''}。`,
  ]
    .filter(Boolean)
    .join('');
}

/** 唯一入口：按契约把若干镜头卡拼成投给视频模型的提示词 */
export function buildContractPrompt(contract: PromptContract, cards: ShotCard[], opts: PromptBuildOptions = {}): string {
  if (cards.length === 0) return '';
  if (contract.id === 'minimax-h3') return buildMinimaxPrompt(cards, opts);
  if (contract.id === 'seedance-2.5') return buildSeedancePrompt(cards, opts);
  return buildGenericPrompt(cards, opts);
}
