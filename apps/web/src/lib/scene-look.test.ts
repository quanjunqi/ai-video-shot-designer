import { describe, expect, it } from 'vitest';
import { buildProductionReferences, referenceSource } from './production-references';
import { buildProductionVideoRequest } from './production-video';
import { videoAsset, videoEpisode } from './__fixtures__/video';
import { sceneLookCandidates, sceneLookGroups } from './scene-look';
import type { SceneLookBinding } from '@/types';

export const look: SceneLookBinding = { sceneId: 'bridge', version: 1, enabled: true, name: '桥下基准', mediaAssetId: 'ast_look',
  url: '/api/v1/assets/ast_look/content', sha256: 'a'.repeat(64), confirmedAt: 1, source: { type: 'upload', id: 'ast_look', label: '上传质感图' } };

describe('场次质感实际引用', () => {
  it('质感进入实际视频URL和Picture；绑定变化使旧静帧拒用', () => {
    const episode = videoEpisode();
    const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
    episode.executionTarget!.sceneLooks = { bridge: look };
    const input = { episode, shotId: 'u2', modelCode: 'h3-video-ref', assets, origin: 'http://studio', defaultTransitionMode: 'none' as const };
    expect(() => buildProductionVideoRequest(input)).toThrow('静帧参考版本');
    for (const shot of episode.production!) {
      const unit = episode.executableUnits!.find(u => u.id === shot.id)!;
      const cards = episode.directing!.filter(c => unit.shotIds.includes(c.id));
      shot.keyframeReferenceSource = referenceSource(buildProductionReferences({ unit, cards, assets, origin: input.origin, sceneLooks: episode.executionTarget!.sceneLooks }), episode.executionTarget!.sceneLooks, cards);
    }
    const payload = buildProductionVideoRequest(input);
    expect(payload.input.reference_image_urls).toContain('http://studio/api/v1/assets/ast_look/content');
    expect(payload.input.prompt).toContain('visual treatment reference');
    expect(payload.input.prompt).not.toContain('live-action cinematic style');
    episode.executionTarget!.sceneLooks.bridge = { ...look, enabled: false, version: 2 };
    expect(() => buildProductionVideoRequest(input)).toThrow('静帧参考版本');
  });

  it('其他场次不带此基准；跨场单元明确要求拆分', () => {
    const episode = videoEpisode();
    const cards = episode.directing!;
    const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
    const unit = episode.executableUnits![0];
    expect(buildProductionReferences({ unit, cards: [cards[0]], assets, origin: 'http://studio', sceneLooks: { other: { ...look, sceneId: 'other' } } }).some(r => r.kind === 'style')).toBe(false);
    cards[1].sceneId = 'other';
    expect(() => buildProductionReferences({ unit, cards: cards.slice(0, 2), assets, origin: 'http://studio', sceneLooks: { bridge: look } })).toThrow('拆分');
  });

  it('无效媒体摘要/场次绑定不能放行', () => {
    const episode = videoEpisode();
    const input = { unit: episode.executableUnits![0], cards: [episode.directing![0]], assets: [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')], origin: 'http://studio' };
    expect(() => buildProductionReferences({ ...input, sceneLooks: { bridge: { ...look, sha256: '' } } })).toThrow('质感基准');
  });

  it('JSONB键重排不使来源漂移，也不把历史参考递归嵌入新快照', () => {
    const episode = videoEpisode(); const cards = [episode.directing![0]];
    const reversed = Object.fromEntries(Object.entries(look).reverse()) as unknown as SceneLookBinding;
    expect(referenceSource([], { bridge: look }, cards)).toBe(referenceSource([], { bridge: reversed }, cards));
    expect(referenceSource([], { bridge: { ...look, source: { ...look.source, referenceSource: 'old-source-marker' } } }, cards)).not.toContain('old-source-marker');
  });

  it('候选必须是已确认且来源有效的本场静帧；按场次显示真实覆盖', () => {
    const episode = videoEpisode();
    const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
    const media = { id: 'ast_look', project_id: 'p', content_type: 'image/png', sha256: 'a'.repeat(64) };
    episode.production![0].keyframeUrl = '/api/v1/assets/ast_look/content';
    expect(sceneLookGroups(episode)[0].shotIndexes).toEqual([1, 2, 3]);
    expect(sceneLookCandidates(episode, assets, [media], 'bridge', 'http://studio')).toHaveLength(1);
    episode.production![0].keyframeStatus = 'ready';
    expect(sceneLookCandidates(episode, assets, [media], 'bridge', 'http://studio')).toHaveLength(0);
  });
});
