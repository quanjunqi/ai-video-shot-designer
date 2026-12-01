import type { Asset } from '@/types';

/**
 * 资产「可用」判定。
 *
 * 为什么单独抽出来：原来的阶段门槛要求**每个资产都点过「通过」**才能进下一阶段，
 * 一集 4 个角色 + 若干道具/场景就是十几次点击，纯仪式。
 * 现在门槛只问三件事：有没有出图、有没有被退回、有没有过期。批准变成可选的标记，
 * 不满意的单张再退回即可。
 */

/** 当前版本上的图（资产本身 imageUrl 可能只在历史版本里）。 */
export function versionImage(asset: Asset): string | undefined {
  const current = asset.versions?.find((v) => v.version === asset.currentVersion);
  return current?.imageUrl || asset.imageUrl || asset.variantImageUrl || undefined;
}

export function hasImage(asset: Asset): boolean {
  return Boolean(versionImage(asset));
}

/** 有图、没被退回、没过期 —— 阶段可以推进。 */
export function isAssetReady(asset: Asset): boolean {
  return asset.status !== 'USER_REJECTED' && !asset.stale && hasImage(asset);
}

/** 已出图但还没点过任何结论（可一键通过）。 */
export function isAssetPendingReview(asset: Asset): boolean {
  return asset.status === 'AWAITING_USER' && hasImage(asset);
}

export interface AssetSummary {
  total: number;
  ready: number;
  pendingReview: number;
  failed: number;
  missingImage: number;
}

export function summarizeAssets(list: Asset[]): AssetSummary {
  const summary: AssetSummary = { total: list.length, ready: 0, pendingReview: 0, failed: 0, missingImage: 0 };
  for (const asset of list) {
    if (isAssetReady(asset)) summary.ready += 1;
    if (isAssetPendingReview(asset)) summary.pendingReview += 1;
    if (asset.status === 'USER_REJECTED') summary.failed += 1;
    if (!hasImage(asset)) summary.missingImage += 1;
  }
  return summary;
}
