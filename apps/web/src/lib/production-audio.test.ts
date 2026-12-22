import { expect, it } from 'vitest';
import { productionAudioPolicy } from './production-audio';
import { buildH3Prompt } from './h3-prompt';
import { videoCard, videoUnit } from './__fixtures__/video';
import { splitFixture, splitSource } from './__fixtures__/execution-split';

function fixture(source = splitSource) {
  const { card, parts } = splitFixture(), unit = videoUnit('u', card.id);
  parts[0].sourceIds = [parts[0].sourceIds[0]];
  card.acting.dialog = []; card.audio = { ambient: '', sfx: '', sync: '' };
  unit.executionSlice = { plan: { id: 'plan', source, cardId: card.id, capacity: 15, basis: 'basis', parts }, partIndex: 0 };
  return { card, unit, source };
}
it('仅当前原文的无声静态动作分段可以去轨，旧卡和缺依据保留原音', () => {
  const { card, unit, source } = fixture();
  expect(productionAudioPolicy(unit, [card], source)).toBe('silent');
  expect(productionAudioPolicy(unit, [card])).toBe('preserve');
  expect(productionAudioPolicy(undefined, [card], source)).toBe('preserve');
  expect(productionAudioPolicy(unit, [], source)).toBe('preserve');
  unit.executionSlice!.plan.parts[0].sourceIds = ['missing'];
  expect(productionAudioPolicy(unit, [card], source)).toBe('preserve');
});
it.each(['现场', '电话VO', '内心OS'])('任何%s台词均保留音轨', mode => {
  const { card, unit, source } = fixture();
  card.acting.dialog = [{ speaker: `焦叔（${mode}）`, line: '先核对颜色。', tone: '' }];
  expect(productionAudioPolicy(unit, [card], source)).toBe('preserve');
});
it.each(['ambient', 'sfx'] as const)('明确%s不能被静音', key => {
  const { card, unit, source } = fixture(); card.audio[key] = '电话铃声';
  expect(productionAudioPolicy(unit, [card], source)).toBe('preserve');
});
it('对白原文、动作行内声音、动作姿态变化均保守保留', () => {
  const { card, unit, source } = fixture();
  unit.executionSlice!.plan.parts[0].sourceIds.push('s1-l2-p1');
  expect(productionAudioPolicy(unit, [card], source)).toBe('preserve');
  const sound = fixture(splitSource.replace('林小满看向焦叔', '林小满敲桌，传来响声'));
  expect(productionAudioPolicy(sound.unit, [sound.card], sound.source)).toBe('preserve');
  const moving = fixture(); moving.unit.executionSlice!.plan.parts[0].endCharacters[0].bodyState = '俯身';
  expect(productionAudioPolicy(moving.unit, [moving.card], moving.source)).toBe('preserve');
});
it('H3无对白要求全程闭口，有对白按中文原句，与画风无关', () => {
  const { card } = fixture();
  expect(buildH3Prompt([card], {})).toContain('keep their lips closed throughout');
  expect(buildH3Prompt([card], {})).toContain('No speech, narration, singing or human vocalization');
  expect(buildH3Prompt([videoCard()], {})).toContain('Only the exact tagged Chinese dialogue');
});
