// EXPORTS: resolutionForAspect, clampVideoDuration, absoluteMediaUrl, buildVideoReferences,
//          referenceUrlsForUnit, buildVideoGeneratePayload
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
  if (!unit) return [];
  const urls: string[] = [];
  for (const ref of unit.assets) {
    const bound = assets.find((a) => ref.label.includes(a.name) || a.name.includes(ref.label));
    if (!bound) continue;
    const url = bound.kind === 'character' ? bound.variantImageUrl || bound.imageUrl : bound.imageUrl;
    if (url) urls.push(url);
  }
  return urls;
}

export interface VideoPayloadInput {
  modelCode: string;
  prompt: string;
  durationSeconds: number;
  aspect?: string;
  referenceImageUrls: string[];
  seed?: number;
}

/** 组装 `/api/v1/generate` 的视频请求体（纯函数，便于单测与复用）。 */
export function buildVideoGeneratePayload(input: VideoPayloadInput) {
  return {
    modelId: input.modelCode,
    modality: 'video' as const,
    mode: 'image-to-video' as const,
    input: {
      prompt: input.prompt,
      duration: clampVideoDuration(input.durationSeconds),
      resolution: resolutionForAspect(input.aspect),
      reference_image_urls: input.referenceImageUrls,
      ...(input.seed === undefined ? {} : { seed: input.seed }),
    },
  };
}
