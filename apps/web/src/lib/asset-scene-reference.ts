import { z } from 'zod';
import type { Asset } from '@/types';
import type { ServerEpisodeAsset } from './api/client';
import { assetGenerationPending } from './asset-generation';

const schema = z.object({ assetId: z.string().min(1), name: z.string().min(1), version: z.number().int().positive(), revision: z.string().min(1), url: z.string().min(1) });
export type AssetSceneReference = z.infer<typeof schema>;
export const RELATED_SCENE_KEY = 'related_scene_reference';

export function selectRelatedScene(target: Asset, assets: Asset[], id?: string): AssetSceneReference | undefined {
  if (!id) return undefined;
  const matches = assets.filter(item => item.id === id && item.id !== target.id && item.kind === 'scene'
    && item.projectId === target.projectId && item.episodeId === target.episodeId);
  const asset = matches[0];
  const version = asset?.versions.find(v => v.version === asset.currentVersion);
  if (target.kind !== 'scene' || matches.length !== 1 || asset.stale || assetGenerationPending(asset) || !version?.imageUrl || !version.sha256
    || /\/placeholders\//.test(version.imageUrl)) throw new Error('关联场景缺少可用图片、已过期或正在生成，请先核对版本');
  return { assetId: asset.id, name: asset.name, version: version.version, revision: version.sha256, url: version.imageUrl };
}

/** 缺省表示旧请求没有关联图；存在但损坏的快照不能当作有效来源。 */
export function relatedSceneCurrent(raw: string | undefined, target: Asset, assets: Asset[]): boolean {
  if (raw === undefined) return true;
  try {
    const snapshot = schema.parse(JSON.parse(raw));
    const current = selectRelatedScene(target, assets, snapshot.assetId);
    return Boolean(current && Object.keys(snapshot).every(key => snapshot[key as keyof AssetSceneReference] === current[key as keyof AssetSceneReference]));
  } catch { return false; }
}

export function relatedSceneServerCurrent(raw: string | undefined, assets: ServerEpisodeAsset[]): boolean {
  if (raw === undefined) return true;
  try {
    const snapshot = schema.parse(JSON.parse(raw));
    const matches = assets.filter(asset => asset.id === snapshot.assetId && asset.kind === 'scene');
    const asset = matches[0], version = asset?.versions?.find(v => v.version === asset.current_version);
    return matches.length === 1 && !asset.stale && asset.name === snapshot.name && asset.current_version === snapshot.version
      && version?.sha256 === snapshot.revision && version.image_url === snapshot.url
      && !asset.versions.some(v => v.generation && ['submitting', 'unknown', 'running'].includes(v.generation.status));
  } catch { return false; }
}
