import { describe, expect, it } from 'vitest';
import { videoCard, videoEpisode, videoUnit } from './__fixtures__/video';
import { productionCoverage } from './production-coverage';
import { buildCoverageRemap, buildInterpretation } from '@/mocks/assets';

describe('真实镜头覆盖摘要', () => {
  it('未规划时不编造节拍、时长或道具交接', () => {
    expect(productionCoverage([], [])).toEqual({
      beats: [], units: [], totalSeconds: 0, faithfulMinSeconds: 0,
    });
    const episode = { ...videoEpisode(), directing: [], executableUnits: [] };
    expect(buildInterpretation(episode).coverage.beats).toEqual([]);
  });

  it('更换装箱保持镜头时长和真实尾态，不套用固定节拍', () => {
    const first = videoCard({ id: 'first', index: 1 });
    first.base.estSeconds = 24;
    const second = videoCard({ id: 'second', index: 2 });
    second.base.estSeconds = 4;
    const one = videoUnit('one', 'first');
    one.durationSeconds = 24;
    one.continuity.out = '钥匙完全在裤袋内';
    const two = videoUnit('two', 'second');
    two.durationSeconds = 4;
    two.continuity.out = '相片仍由周远持有';
    const before = structuredClone([second, first]);
    const coverage = productionCoverage([second, first], [one, two]);
    expect(coverage.beats.map(beat => [beat.id, beat.beatSeconds])).toEqual([['first', 24], ['second', 4]]);
    expect(coverage.units.map(unit => unit.exitState)).toEqual(['钥匙完全在裤袋内', '相片仍由周远持有']);
    expect(coverage.totalSeconds).toBe(28);
    const merged = { ...one, shotIds: ['first', 'second'], durationSeconds: 28, continuity: two.continuity };
    const remapped = productionCoverage([second, first], [merged]);
    expect(remapped.beats).toEqual(coverage.beats);
    expect(remapped.faithfulMinSeconds).toBe(28);
    expect(remapped.totalSeconds).toBe(28);
    expect([second, first]).toEqual(before);
    const episode = { ...videoEpisode(), directing: [second, first] };
    expect(buildCoverageRemap(episode, episode.executionTarget!, { units: [one, two] }).coverage).toEqual(coverage);
  });
});
