import { assertStoryboardRegion } from './storyboard-edit';
import type { StoryboardRegion } from '@/types/storyboard-review';

/** 坐标相对于真实图像；只导出视觉标注副本，不声称是mask输入。 */
export async function storyboardAnnotation(image: HTMLImageElement, region: StoryboardRegion, color: string): Promise<File> {
  assertStoryboardRegion(region);
  if (!CSS.supports('color', color)) throw new Error('标注颜色无效，请重新打开修订');
  if (!image.complete || !image.naturalWidth || !image.naturalHeight) throw new Error('原图尚未加载完成');
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器无法创建标注图');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const rect = [region.x * canvas.width, region.y * canvas.height, region.width * canvas.width, region.height * canvas.height] as const;
  ctx.fillStyle = color; ctx.globalAlpha = .4; ctx.fillRect(...rect);
  ctx.globalAlpha = 1; ctx.strokeStyle = color; ctx.lineWidth = Math.max(2, canvas.width / 600); ctx.strokeRect(...rect);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('标注图导出失败')), 'image/png'));
  return new File([blob], 'storyboard-region.png', { type: 'image/png' });
}
