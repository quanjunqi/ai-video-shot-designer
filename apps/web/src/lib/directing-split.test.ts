import { expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { reuseDirectingSplitPlan, splitDirectingShot } from './directing-split';
import { storyboardReferences } from './storyboard-generation';
import { buildProductionReferences } from './production-references';
import { videoAsset, videoEpisode } from './__fixtures__/video';
import { buildExecutableUnits } from '@/mocks/directing';

it('动作逐字覆盖、对白留在后镜、两端场景分开，原ID与旧图保留', () => {
  const before = videoCard({ id: 'inside', sceneId: 'in', base: { ...videoCard().base, location: '店内' } });
  const card = videoCard({ id: 'exit', sceneId: 'out', base: { ...videoCard().base, location: '店外' },
    event: { ...videoCard().event, steps: ['甲拿起钥匙，走到门外。', '甲把钥匙收进左袋。'] }, storyboardReview: { revisions: [] } });
  const original = structuredClone([before, card]);
  const result = splitDirectingShot([before, card], 'exit', 1, 'in');
  expect(result).toHaveLength(3);
  expect(result.slice(1).flatMap(c => c.event.steps)).toEqual(card.event.steps);
  expect(result.slice(1).flatMap(c => c.acting.dialog)).toEqual(card.acting.dialog);
  expect(result[1]).toMatchObject({ id: 'exit', sceneId: 'in', refs: { scene: '店内', endScene: '店外' } });
  expect(result[2]).toMatchObject({ id: 'exit-part-2', sceneId: 'out', refs: { scene: '店外' } });
  expect(result[1].storyboardReview?.revisions).toEqual(card.storyboardReview?.revisions);
  expect(result[1].propContinuity).toBeUndefined();
  expect(result[1].camera.cameraZone).toBe('');
  expect([before, card]).toEqual(original);
  expect(storyboardReferences(result[1], [], 'http://studio').missingReferences).toEqual(expect.arrayContaining(['店内', '店外']));
  expect(reuseDirectingSplitPlan([before, card], result)).toBe(result);
  const missing = structuredClone(result); missing[2].event.steps = [];
  expect(() => reuseDirectingSplitPlan([before, card], missing)).toThrow('完整覆盖');
  expect(() => reuseDirectingSplitPlan([before, card], [result[1], result[2], result[0]])).toThrow('顺序');
  expect(() => splitDirectingShot([before, card], 'exit', 0, 'in')).toThrow('边界');
  expect(() => splitDirectingShot([before, card], 'exit', 1, 'unknown')).toThrow('已有场景');
  const tampered = structuredClone(result); tampered[1].sourceSplit!.total++;
  expect(() => reuseDirectingSplitPlan([before, card], tampered)).toThrow('边界');
  const orphan = result.filter(item => item.id !== 'exit-part-2');
  orphan[1] = { ...orphan[1], event: card.event, acting: card.acting };
  expect(() => reuseDirectingSplitPlan([before, card], orphan)).toThrow('边界');
});

it('拆镜后的装箱与生产参考包含起终两个场景，缺终点图时拒绝', () => {
  const card = videoCard({ refs: { ...videoCard().refs, endScene: '街口' } });
  const episode = { ...videoEpisode(), directing: [card] };
  const unit = buildExecutableUnits(episode, episode.executionTarget)[0];
  expect(unit.assets.map(ref => ref.label)).toContain('街口');
  const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
  expect(() => buildProductionReferences({ unit, cards: [card], assets, origin: 'http://studio' })).toThrow('街口');
  assets.push(videoAsset('街口', 'scene'));
  expect(buildProductionReferences({ unit, cards: [card], assets, origin: 'http://studio' }).map(ref => ref.name)).toContain('街口');
});
