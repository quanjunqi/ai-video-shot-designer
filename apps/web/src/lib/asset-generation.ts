import type { Asset, AssetVersion, Episode } from '@/types';
import type { ServerTask } from '@/lib/api/client';
import type { PropIdentity } from '@/types/prop-continuity';
import { isClassifiedPropRegistry } from './prop-registry';

export function assetPreparationRole(asset: Asset, episode: Episode): PropIdentity['assetRole'] | undefined {
  if (asset.kind !== 'prop') return undefined;
  const registry = episode.directing?.flatMap(card => [card.storyboardReview?.designDraft?.registry, card.propContinuity?.registry])
    .find(registry => registry && isClassifiedPropRegistry(registry));
  return registry?.props.find(prop => prop.name === asset.name || prop.aliases.includes(asset.name))?.assetRole;
}

export function assetPreparationNote(asset: Asset, episode: Episode): string {
  const role = assetPreparationRole(asset, episode);
  return role === 'scene' ? '随场景基准准备，无需单独出图' : role === 'wardrobe' ? '随人物基准准备，无需单独出图' : '尚未生成图片';
}

export type AssetGeneration = NonNullable<AssetVersion['generation']>;
export const assetGenerationOf = (asset: Asset) => [...asset.versions].reverse().find(v => v.generation && ['submitting', 'unknown', 'running'].includes(v.generation.status))?.generation ?? asset.versions.find(v => v.version === asset.currentVersion)?.generation;
export const assetGenerationPending = (asset: Asset) => ['submitting', 'unknown', 'running'].includes(assetGenerationOf(asset)?.status ?? '');

export function assetBatchBlock(asset: Asset, task: ServerTask | undefined, remake: boolean, role?: PropIdentity['assetRole']): string | undefined {
  if (assetGenerationPending(asset)) return assetGenerationOf(asset)?.status === 'unknown' ? '提交未知，仅查询原任务' : '原任务进行中';
  if (task && ['queued', 'running'].includes(task.status)) return '原任务进行中';
  if (asset.kind === 'prop' && role && role !== 'prop') return role === 'scene' ? '已归入场景基准，无需独立出图' : '已归入人物服装，无需独立出图';
  const image = asset.versions.find(v => v.version === asset.currentVersion)?.imageUrl || asset.imageUrl;
  if (image && !remake) return asset.status === 'USER_APPROVED' ? '已有基准，默认跳过' : '已有候选，先审核或勾选重制';
  if (!asset.prompt.trim()) return '缺少外形描述';
  return undefined;
}

export function assetRequestId(task: ServerTask): unknown {
  try {
    const payload = typeof task.intent_payload === 'string' ? JSON.parse(task.intent_payload) : task.intent_payload;
    return payload?.metadata?.asset_request_id;
  } catch { return undefined; }
}
