// 目标模型提示词契约：同一个单元/镜头，投给不同视频模型要按各自的官方文档格式写。
// 之前所有模型共用一份「场景：… 人物：… 动作：… 镜头：…」的字段拼接，
// 那是给人看的摘要，不是任何一家的官方输入格式，模型也读不懂这些标签。
//
// 这里按官方口径给三套：
// - MiniMax H3：官方分「基础模式（integrated_multimodal_description / overall_soundscape / non_diegetic_music）」
//   与「全参考模式 Ref2VA（六段：subject_definitions / summary / retention_analysis / detailed_description /
//   overall_soundscape / non_diegetic_music）」。正式请求按实际传输模式分流；台词按 <d>[Chinese]原文</d>。
// - Seedance 2.5：中文【】结构，时间轴按秒，多镜头每镜固定字段。
// - 其它/未知模型：不猜格式，退回官方通用公式的自然语言（主体 + 动作 + 场景 + 镜头 + 光影 + 声音）。
//
// H3预览保留源事实；正式提交经显式云端英文转写，中文对白在本地保护并逐字恢复。
import type { ShotCard } from '@/types';
import { buildH3Prompt } from '@/lib/h3-prompt';
import { describeCamera } from '@/lib/shot-camera';
import type { VideoReference } from '@/lib/shot-video';
import { cleanVideoSound, VIDEO_SPEECH_RULES, videoDialogue, videoReferenceDescription } from '@/lib/video-prompt-rules';
import { describeShotAction, describeShotBlocking } from '@/lib/shot-blocking';
import { describeCharacterEntry } from '@/lib/character-presence';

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
  if (name === 'h3-video-frames') return { ...CONTRACTS['minimax-h3'], name: 'MiniMax H3 · 首尾帧三段式',
    basis: '官方 FL2VA：首尾时点对齐首行 + integrated_multimodal_description / overall_soundscape / non_diegetic_music',
    fields: ['integrated_multimodal_description', 'overall_soundscape', 'non_diegetic_music'] };
  if (name.includes('minimax') || name.includes('hailuo') || /\bh3\b/.test(name)) return CONTRACTS['minimax-h3'];
  if (name.includes('seedance')) return CONTRACTS['seedance-2.5'];
  return CONTRACTS.generic;
}

export interface PromptBuildOptions {
  frameCast?: import('./frame-cast').FrameCastActor[];
  /** Only an explicitly confirmed, source-checked state-preserving segment. */
  staticHold?: boolean;
  /** Actual transport mode; keyframe URLs are not full-reference inputs. */
  h3InputMode?: 'T2VA' | 'I2VA' | 'FL2VA' | 'L2VA' | 'Ref2VA';
  projectVisualStyle?: string;
  /** 单元时长（秒），用于时间码与 summary */
  durationSeconds?: number;
  /** 画幅，如 16:9 */
  aspectRatio?: string;
  /** 兼容草稿预览；正式请求以h3InputMode和实际素材槽为准。 */
  hasReferenceImages?: boolean;
  /** 进入本单元前的状态（用于连续性段落） */
  enteringState?: string;
  /** 实际请求经过过滤、去重和限额后的同序素材；未传入时不得猜 Picture 编号。 */
  references?: VideoReference[];
  /** 已确认角色资产的文字身份；只有当前在场主体才会引用。 */
  identityDescriptions?: Record<string, string>;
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

function charactersOf(card: ShotCard): string[] {
  return card.world.characters.map((c) => c.name).filter(Boolean);
}

// ---------------- MiniMax H3 ----------------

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
      const dialog = videoDialogue(card);
      return [
        `${start}-${end}秒｜镜头${i + 1}`,
        `画面动作概述：${describeShotAction(card)}`,
        `开拍调度：${describeShotBlocking(card)}`,
        describeCharacterEntry(card) && `入画时点：${describeCharacterEntry(card)}`,
        `画面构图：${[card.camera.shotSize, card.camera.composition].filter(Boolean).join('，')}`,
        `机位：${describeCamera(card.camera)}；摄影机位置：${card.camera.cameraZone}；运镜目的：${card.camera.movePurpose}`,
        `动作/表演：${[card.acting.emotion, card.acting.intensity].filter(Boolean).join('，') || '保持基线'}`,
        `对白：${dialog || '无'}`,
        `声音：${[card.audio.ambient, card.audio.sfx].map(cleanVideoSound).filter(Boolean).join('；') || '环境底噪'}`,
        `转场：${i === timeline.length - 1 ? '无（单元结束）' : '连续动作接续，无明显硬切'}`,
      ].join('\n');
    })
    .join('\n');

  return [
    `【全局声音与字幕约束】不要 BGM。\n${VIDEO_SPEECH_RULES}`,
    `【素材说明】${videoReferenceDescription(opts.references ?? []) || '素材编号在拍摄时按实际传入图片绑定，不预设角色图编号'}。`,
    `【一句话概述】${location}，${chars.join('、') || '空镜'}：${first?.event.main ?? ''}，共 ${seconds} 秒${opts.aspectRatio ? `、${opts.aspectRatio}` : ''}。`,
    `【全局视觉设定】写实电影质感；角色参考图只锁身份与服装，姿态和视线按各镜调度；${[...new Set(cards.map((c) => c.visual.overallTone).filter(Boolean))].join('；') || '冷色调'}；光线以${[...new Set(cards.map((c) => c.visual.keyLight).filter(Boolean))].join('、') || '环境光'}为主。`,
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
  const actions = timelineOf(cards, seconds).map(({ card, start, end }, i) =>
    `镜头${i + 1}（${start}–${end}秒），${describeCamera(card.camera)}；机位：${card.camera.cameraZone}；构图：${card.camera.composition}。\n开拍调度：${describeShotBlocking(card)}\n${describeCharacterEntry(card)}\n${describeShotAction(card)}\n${videoDialogue(card)}`,
  ).join('\n');
  const cameras = [...new Set(cards.map((c) => describeCamera(c.camera)))].join('；');
  const light = [...new Set(cards.map((c) => c.visual.keyLight).filter(Boolean))].join('、');
  const tone = [...new Set(cards.map((c) => c.visual.overallTone).filter(Boolean))].join('，');
  const sound = [...new Set(cards.flatMap((c) => [c.audio.ambient, c.audio.sfx]).map(cleanVideoSound).filter(Boolean))].join('，');
  const end = cards[cards.length - 1]?.causal.endState;

  return [
    VIDEO_SPEECH_RULES,
    videoReferenceDescription(opts.references ?? []),
    '角色参考图只锁身份与服装，姿态和视线按各镜调度，不复制立绘站姿。',
    `${location}，${chars.join('、') || '空镜'}。`,
    `${actions}。`,
    `镜头${cameras}。`,
    [light && `光线：${light}`, tone].filter(Boolean).join('，') + '。',
    sound ? `声音：${sound}。` : '',
    end ? `画面最后停在${end}。` : '',
    `总时长约 ${seconds} 秒${opts.aspectRatio ? `，${opts.aspectRatio}` : ''}。`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** 唯一入口：按契约把若干镜头卡拼成投给视频模型的提示词 */
export function buildContractPrompt(contract: PromptContract, cards: ShotCard[], opts: PromptBuildOptions = {}): string {
  if (cards.length === 0) return '';
  if (contract.id === 'minimax-h3') return buildH3Prompt(cards, opts);
  if (contract.id === 'seedance-2.5') return buildSeedancePrompt(cards, opts);
  return buildGenericPrompt(cards, opts);
}
