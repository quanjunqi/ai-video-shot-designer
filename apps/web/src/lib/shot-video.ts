// EXPORTS: resolutionForAspect, clampVideoDuration, absoluteMediaUrl, buildVideoReferences,
//          referenceUrlsForUnit, buildShotFrameReferences, buildVideoGeneratePayload
//
// 生产阶段真正的「拍摄」请求：把执行单元编译成一条视频生成请求（模型中心视频契约）。
//
// 边界（都来自网关视频契约，不在前端猜）：
//   - 视频只认 prompt / duration / resolution / reference_image_urls / seed；
//     不收宽高、张数、编辑、蒙版 —— 传了会被 422 拒掉（见 execution gatewayVideoRuntime）。
//   - reference_image_urls 必须至少 1 张、最多 9 张。
//   - duration 1–15 秒；resolution 只有 6 档固定值，按项目画幅挑一档。
//   - 参考图必须是图片地址：本地资产的相对地址要补成绝对地址，占位图/data: 不能当参考图。
import type { Asset, UnitItem } from '@/types';

/** 与实际 reference_image_urls 同序；编号只能在过滤、去重和截断后生成。 */
export interface VideoReference {
  url: string;
  kind: string;
  name: string;
  /** 同一URL兼任其他用途时保留质感分工，不重复上传或虚增编号。 */
  styleReferenceName?: string;
}

/** 网关视频模型支持的画幅档位（不是自由宽高）。 */
export const VIDEO_RESOLUTIONS = ['480p横', '480p竖', '768p横', '768p竖', '480p(1:1)', '768p(1:1)'] as const;
export type VideoResolution = (typeof VIDEO_RESOLUTIONS)[number];

/** 项目画幅 → 视频分辨率档位。未知画幅按横屏处理（与竖屏相比更容易被误判成"对了"）。 */
export function resolutionForAspect(aspect?: string): VideoResolution {
  const a = (aspect ?? '').replace(/\s+/g, '');
  if (a === '9:16') return '480p竖';
  if (a === '1:1') return '480p(1:1)';
  return '480p横';
}

/** 单元时长 → 上游可接受的秒数：整数、1–15。超出就夹住，不静默变成 0 或负数。 */
export function clampVideoDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return 1;
  return Math.min(15, Math.max(1, Math.round(seconds)));
}

/** 相对地址补成绝对地址；已有协议的原样返回。 */
export function absoluteMediaUrl(url: string, origin: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // 协议相对地址（//host/path）按 https 补全，别拼成 http://origin//host/path。
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/') && origin) return `${origin.replace(/\/$/, '')}${trimmed}`;
  return '';
}

function isUsableReference(url: string): boolean {
  // 占位图（/placeholders/pXX.jpg）不是真实素材，拿去生成只会污染画面。
  if (/\/placeholders\/p\d+\.jpg$/i.test(url)) return false;
  return /^https?:\/\//i.test(url);
}

/**
 * 参考图列表：补绝对地址 → 剔除占位图与非图片地址 → 去重 → 截到上限。
 * 返回顺序即上游 `ref_image_0..n` 的顺序，所以保持「角色 → 场景 → 道具」的传入顺序。
 */
export function buildVideoReferences(urls: (string | undefined)[], origin: string, limit = 9): string[] {
  const out: string[] = [];
  for (const raw of urls) {
    if (!raw) continue;
    const abs = absoluteMediaUrl(raw, origin);
    if (!abs || !isUsableReference(abs) || out.includes(abs)) continue;
    out.push(abs);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * 单元声明的资产引用 → 本集资产的实际图片地址（角色优先用本集变体立绘，没有才用标准立绘）。
 * 解析不到版本的跳过：宁可少一张参考图，也不拿别的资产顶替。
 */
export function referenceUrlsForUnit(unit: UnitItem | undefined, assets: Asset[]): string[] {
  return referenceAssetsForUnit(unit, assets).map((a) => a.url);
}

/**
 * 同 referenceUrlsForUnit，但保留每张图属于哪个资产（kind + name）。
 * 网关图片契约只有 reference_image_urls，没有 role 字段——模型不知道第几张是人物立绘、
 * 第几张是场景图，于是会自己分配。要在提示词里点名绑定，就必须在同序数组里带上身份。
 */
export function referenceAssetsForUnit(
  unit: UnitItem | undefined,
  assets: Asset[],
): { url: string; kind: string; name: string }[] {
  if (!unit) return [];
  const out: { url: string; kind: string; name: string }[] = [];
  for (const ref of unit.assets) {
    const bound = assets.find((a) => ref.label.includes(a.name) || a.name.includes(ref.label));
    if (!bound) continue;
    const url = bound.kind === 'character' ? bound.variantImageUrl || bound.imageUrl : bound.imageUrl;
    if (url) out.push({ url, kind: bound.kind, name: bound.name });
  }
  return out;
}

/**
 * 提示词方向自检：视频模型不看分镜卡，只读这一串字。
 * 只写「发生了什么」不写「镜头在哪一侧、人往哪边走、首尾画面什么样」时，
 * 上游会自己选机位——同一次「推门进店」可能被渲染成「推门出去」（2026-12-01 实测踩过）。
 * 这里只做提示，不阻断提交：提示词是否合格由导演判断，不由正则决定。
 */
export function checkVideoPromptDirection(prompt: string): { ok: boolean; missing: string[] } {
  const text = (prompt ?? '').trim();
  if (!text) return { ok: false, missing: ['提示词'] };
  const missing: string[] = [];
  const 机位 = /机位|镜头位于|镜头在|摄影机|相机|视角|正对|朝向镜头|俯拍|仰拍|camera|medium shot|close-up|wide shot|full shot|long shot|over-the-shoulder/i;
  const 方向 = /走进|走入|走出|进入|离开|靠近|远离|冲进|冲入|退回|转身|面向|背对|朝镜头|背向|迎面/i;
  const 首尾 = /首帧|起始画面|开头|结尾|末帧|结束时|最后一帧|画面收在|停在/i;
  if (!机位.test(text)) missing.push('机位（镜头在门内还是门外）');
  if (!方向.test(text)) missing.push('人物运动方向（走进还是走出）');
  if (!首尾.test(text)) missing.push('首尾帧状态');
  return { ok: missing.length === 0, missing };
}

export interface ShotFrameReferencesInput {
  /** 起始构图参考；通用参考图接口不保证硬性锁帧。 */
  firstFrameUrl?: string;
  /** 尾帧：下一片段的静帧（开启首尾帧时） */
  lastFrameUrl?: string;
  /** 角色/场景/道具等参考图（顺序沿用「角色 → 场景 → 道具」） */
  assetUrls: (string | undefined)[];
  origin: string;
  limit?: number;
}

/**
 * 开启首尾帧时的参考图顺序：**首帧 → 尾帧 → 角色/场景参考图**。
 *
 * 网关只收 reference_image_urls，没有独立 first_frame/last_frame 字段。
 * 位置本身不构成硬性锁帧；必须把每张图的用途同步写进提示词。
 */
export function buildShotFrameReferences(input: ShotFrameReferencesInput): string[] {
  return buildVideoReferencePlan({
    ...input,
    assets: input.assetUrls.filter((url): url is string => Boolean(url)).map((url) => ({ url, kind: 'other', name: '辅助素材' })),
  }).map((ref) => ref.url);
}

export function buildVideoReferencePlan(input: Omit<ShotFrameReferencesInput, 'assetUrls'> & { assets: VideoReference[] }): VideoReference[] {
  const out: VideoReference[] = [];
  const limit = Math.max(0, Math.min(9, Math.floor(input.limit ?? 9)));
  const push = (url: string | undefined, kind: string, name: string, styleReferenceName?: string) => {
    if (!url) return;
    const abs = absoluteMediaUrl(url, input.origin);
    if (!abs || !isUsableReference(abs)) return;
    const existing = out.find((ref) => ref.url === abs);
    if (existing) {
      if (existing.kind === 'style' && kind !== 'style') {
        existing.styleReferenceName = existing.name;
        existing.kind = kind;
        existing.name = name;
      }
      if (kind === 'style' || styleReferenceName) existing.styleReferenceName = styleReferenceName ?? name;
      return;
    }
    if (out.length >= limit) return;
    out.push({ url: abs, kind, name, ...(styleReferenceName ? { styleReferenceName } : {}) });
  };
  push(input.firstFrameUrl, 'first_frame', '本片段起始画面');
  push(input.lastFrameUrl, 'last_frame', '本片段收尾画面');
  for (const ref of input.assets) push(ref.url, ref.kind, ref.name, ref.styleReferenceName);
  return out;
}

/** Two temporal roles remain distinct even when both endpoints use the same asset. */
export function buildNativeFrameReferences(first: string, last: string, origin: string): VideoReference[] {
  const refs = [
    { url: absoluteMediaUrl(first, origin), kind: 'first_frame', name: '本片段起始画面' },
    { url: absoluteMediaUrl(last, origin), kind: 'last_frame', name: '本片段收尾画面' },
  ];
  if (refs.some(ref => !ref.url || !isUsableReference(ref.url))) throw new Error('显式首尾帧地址不可用，视频尚未提交');
  return refs;
}

export interface VideoPayloadInput {
  modelCode: string;
  prompt: string;
  durationSeconds: number;
  aspect?: string;
  referenceImageUrls: string[];
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  audioPolicy?: 'silent' | 'preserve';
  seed?: number;
  /** 产物归属：不带给执行服务，产物就没有项目/剧集可落盘（上游会白跑一趟）。 */
  metadata?: { product: string; project_id: string; episode_id: string; shot_id?: string; physical_shot_id?: string; execution_split_id?: string; execution_part_index?: number };
}

/** 组装 `/api/v1/generate` 的视频请求体（纯函数，便于单测与复用）。 */
export function buildVideoGeneratePayload(input: VideoPayloadInput) {
  if (Boolean(input.firstFrameUrl) !== Boolean(input.lastFrameUrl)) throw new Error('显式首尾帧必须成对提供');
  if (input.firstFrameUrl && input.referenceImageUrls.length) throw new Error('显式首尾帧不能混传普通参考图');
  const media: { reference_image_urls?: string[]; first_frame_url?: string; last_frame_url?: string } = input.firstFrameUrl ? { first_frame_url: input.firstFrameUrl, last_frame_url: input.lastFrameUrl! } : { reference_image_urls: input.referenceImageUrls };
  return {
    modelId: input.modelCode,
    modality: 'video' as const,
    mode: 'image-to-video' as const,
    input: {
      prompt: input.prompt,
      duration: clampVideoDuration(input.durationSeconds),
      resolution: resolutionForAspect(input.aspect),
      ...media,
      ...(input.audioPolicy ? { audio_policy: input.audioPolicy } : {}),
      ...(input.seed === undefined ? {} : { seed: input.seed }),
    },
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
  };
}
