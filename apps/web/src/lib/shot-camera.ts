// 分镜卡的镜头语言（景别/运镜/构图/焦段/运镜目的）→ 生成用文字。
// 背景：这几个字段此前只用于界面展示，从没进过任何 prompt，
// 所以"设了也不生效、不设也没差别"。这里给出唯一组装入口，
// 单元 prompt 与后续视频任务都从它取，避免再各写一套。
import type { ShotCard } from '@/types';

export type ShotCamera = ShotCard['camera'];

/** 单张卡的镜头语言，中文在前、英文标记在后（图片/视频模型对英文短词更稳）。 */
export function describeCamera(camera: ShotCamera): string {
  const parts = [camera.shotSize, camera.movement, camera.composition, camera.lens].filter(Boolean);
  const tokens = [shotSizeToken(camera.shotSize), movementToken(camera.movement), compositionToken(camera.composition)]
    .filter(Boolean);
  const purpose = camera.movePurpose ? `，${camera.movePurpose}` : '';
  return `${parts.join(' · ')}${purpose}${tokens.length ? `（${tokens.join(', ')}）` : ''}`;
}

/** 一个单元里多张卡的镜头语言汇总：相同组合合并，不同组合按出现顺序并列。 */
export function summarizeUnitCamera(cameras: Array<ShotCamera | undefined>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const camera of cameras) {
    if (!camera) continue;
    const key = [camera.shotSize, camera.movement, camera.composition].join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(describeCamera(camera));
  }
  return out.join('；');
}

/** 只要英文标记（官方提示词里写 standard English camera terms，中文留给导演看） */
export function cameraEnglish(camera: ShotCamera): string {
  const tokens = [
    shotSizeToken(camera.shotSize) || 'medium shot',
    movementToken(camera.movement) || 'static camera',
    compositionToken(camera.composition),
  ].filter(Boolean);
  return tokens.join(', ');
}

function shotSizeToken(size?: string): string {
  const map: Record<string, string> = {
    特写: 'close-up',
    近景: 'medium close-up',
    中景: 'medium shot',
    全景: 'full shot',
    远景: 'wide shot',
  };
  return size ? (map[size] ?? '') : '';
}

function movementToken(movement?: string): string {
  const m = movement ?? '';
  if (m.includes('固定')) return 'static camera';
  if (m.includes('推')) return 'slow push-in';
  if (m.includes('拉')) return 'pull-back';
  if (m.includes('摇')) return 'pan';
  if (m.includes('跟随')) return 'tracking shot';
  if (m.includes('手持')) return 'handheld camera';
  return '';
}

function compositionToken(composition?: string): string {
  const c = composition ?? '';
  if (c.includes('中心')) return 'centered composition';
  if (c.includes('三分')) return 'rule of thirds';
  if (c.includes('过肩')) return 'over-the-shoulder';
  if (c.includes('动势')) return 'dynamic composition';
  return '';
}
