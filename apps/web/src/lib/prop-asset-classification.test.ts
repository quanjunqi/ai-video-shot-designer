import { expect, it } from 'vitest';
import { videoAsset, videoCard, videoUnit } from './__fixtures__/video';
import { applyPropRegistry } from './prop-registry';
import { storyboardReferences } from './storyboard-generation';
import { buildProductionReferences } from './production-references';
import { derivePropAssets, hasRequiredPropAssets, storyboardPropNames } from '@/features/comic/storyboard-props';
import { videoEpisode } from './__fixtures__/video';
import { applyDirectingDesign } from './directing-design';
import { assertShotBlocking } from './shot-blocking';

it('场景设施/普通服装保留状态，但不要求独立图；剧情包仍缺图即拒绝生产', () => {
  const card = videoCard();
  const names = ['工作台', '夹克', '帆布包'];
  const registry = applyPropRegistry(names.join('、'), 'hash', JSON.stringify({ props: names.map((name, i) => ({
    name, assetRole: ['scene', 'wardrobe', 'prop'][i], aliases: [], appearanceFacts: [], evidenceLineIds: ['L1'],
  })) }));
  card.propContinuity = { registry, before: [], after: [], changes: [], carried: [] };
  card.refs.props = names;
  card.world.props = names.map(name => ({ name, holder: '无人', position: '原位', state: '正常', intact: '完好' }));
  const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
  expect(storyboardPropNames([card])).toEqual(['帆布包']);
  expect(derivePropAssets(videoEpisode(), [card], []).map(asset => asset.name)).toEqual(['帆布包']);
  expect(hasRequiredPropAssets([card], assets, videoEpisode().id)).toBe(false);
  expect(storyboardReferences(card, assets, 'http://studio').missingReferences).toEqual(['帆布包']);
  const input = { unit: videoUnit('u1', 'c1'), cards: [card], assets, origin: 'http://studio' };
  expect(() => buildProductionReferences(input)).toThrow('帆布包');
  assets.push(videoAsset('帆布包', 'prop'));
  expect(buildProductionReferences(input).map(ref => ref.name)).toContain('帆布包');
  expect(storyboardReferences(card, assets, 'http://studio').missingReferences).toEqual([]);
  expect(card.world.props.map(prop => prop.name)).toEqual(names);
  const old = { ...videoAsset('工作台', 'prop'), prompt: '原人工设定' };
  expect(derivePropAssets(videoEpisode(), [card], [old]).map(asset => asset.name)).toEqual(['帆布包']);
  expect(old.prompt).toBe('原人工设定');
  const [designed] = applyDirectingDesign([card], JSON.stringify({ shots: [{
    shotId: card.id, characters: card.world.characters, absentCharacters: [],
    cameraZone: '工作台斜前方', shotSize: '中景', lightingState: '白色顶灯', colorTemp: '中性白光', overallTone: '自然材质', sceneState: '工作台在门左侧', endPose: '人物停留原位',
    continuity: { before: names.map((name, i) => ({ propId: 'prop:' + name,
      holder: i === 1 ? '林小满' : '无人', hand: 'none', placement: i === 1 ? 'worn' : 'surface',
      position: '本镜原位', activity: 'na', enclosure: 'na', integrity: 'intact', detail: '外形完整' })), changes: [] },
  }] }), registry);
  expect(designed.refs.props).toEqual(['帆布包']);
  expect(designed.world.props).toHaveLength(3);
  expect(() => assertShotBlocking([designed])).not.toThrow();
});
