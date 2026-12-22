import { expect, it } from 'vitest';
import { videoAsset, videoCard, videoUnit } from './__fixtures__/video';
import { RELATED_SCENE_KEY, relatedSceneCurrent, selectRelatedScene } from './asset-scene-reference';
import { storyboardReferences } from './storyboard-generation';
import { buildProductionReferences } from './production-references';

it('关联场景仅选择本集有效版本，损坏或未定义来源不伪称有效', () => {
  const target = videoAsset('门外', 'scene'), linked = videoAsset('高架桥下', 'scene');
  const raw = JSON.stringify(selectRelatedScene(target, [target, linked], linked.id));
  expect(relatedSceneCurrent(raw, target, [target, linked])).toBe(true);
  expect(relatedSceneCurrent(undefined, target, [])).toBe(true);
  for (const invalid of ['', '{}', 'null']) expect(relatedSceneCurrent(invalid, target, [target, linked])).toBe(false);
  expect(() => selectRelatedScene(target, [target], target.id)).toThrow();
  expect(() => selectRelatedScene(target, [target, { ...linked, stale: true }], linked.id)).toThrow();
});

it('已出图后关联场景改版，旧场景不能继续冒充有效分镜或生产参考', () => {
  const target = videoAsset('高架桥下', 'scene'), linked = videoAsset('门外', 'scene');
  target.versions[0].profileSnapshot = { [RELATED_SCENE_KEY]: JSON.stringify(selectRelatedScene(target, [target, linked], linked.id)) };
  const assets = [target, linked, videoAsset('林小满'), videoAsset('焦叔')];
  expect(storyboardReferences(videoCard(), assets, 'http://studio').missingReferences).toEqual([]);
  linked.currentVersion++;
  expect(storyboardReferences(videoCard(), assets, 'http://studio').missingReferences).toContain('高架桥下');
  expect(() => buildProductionReferences({ unit: videoUnit('u1', 'c1'), cards: [videoCard()], assets, origin: 'http://studio' })).toThrow('关联场景参考已变化');
});
