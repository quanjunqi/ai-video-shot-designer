import { describe, expect, it } from 'vitest';
import { applyDirectingDesign } from './directing-design';
import { buildKeyframePrompt } from './keyframe-prompt';
import { buildH3Prompt } from './h3-prompt';
import { buildContractPrompt, resolvePromptContract } from './prompt-contract';
import { resolveShotBoundaryFrames } from './production-video';
import { videoCard, videoEpisode } from './__fixtures__/video';

const source = '林小满站在店内门边。\n焦叔推开店门走进来。';
const entry = '焦叔推开店门走进来。';
function card() {
  const c = videoCard();
  c.event.steps = ['林小满站在店内门边。', entry];
  c.acting.dialog = [{ speaker: '林小满', line: '来了。', tone: '' }];
  return c;
}
function response(c = card()) {
  return { shots: [{ shotId: c.id, characters: c.world.characters.map(ch => ({ ...ch })), absentCharacters: [] as { name: string; sourceQuote: string }[],
    props: [], cameraZone: '店内朝店门', shotSize: '中景', lightingState: '窗光', colorTemp: '自然白', overallTone: '材料本色', sceneState: '店门紧闭', endPose: '焦叔走进门后停在林小满身旁' }] };
}

describe('逐镜开拍可见与中途入场', () => {
  it('明确VO说话者可重复声明不入画，但不能成为画面角色或借用其他台词证据', () => {
    const c = card();
    c.world.characters = [c.world.characters[0]];
    c.acting.dialog = [{ speaker: '陈伯', tone: 'VO，帘内', line: '别走错门。' }];
    const quote = '陈伯（VO，帘内）：别走错门。';
    const r = response(c);
    r.shots[0].absentCharacters = [{ name: '陈伯', sourceQuote: quote }];
    expect(applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, quote)[0].world.characters.map(ch => ch.name)).toEqual(['林小满']);
    r.shots[0].characters.push({ ...c.world.characters[0], name: '陈伯' });
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, quote)).toThrow('在场人物');
    r.shots[0].characters.pop();
    r.shots[0].absentCharacters[0].sourceQuote = '陈伯在帘内。';
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, '陈伯在帘内。')).toThrow('在场人物');
  });
  it('未来才出场者可据原文排除本镜，不再强迫全场候选同框', () => {
    const c = card(); c.event.steps = [c.event.steps[0]];
    const r = response(c); r.shots[0].characters = [r.shots[0].characters[0]];
    r.shots[0].absentCharacters = [{ name: '焦叔', sourceQuote: entry }];
    const [result] = applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source);
    expect(result.world.characters.map(ch => ch.name)).toEqual(['林小满']);
    expect(result.refs.characters).toEqual(['林小满']);
    expect(result.characterPresence?.excluded).toEqual(r.shots[0].absentCharacters);
    expect(c.world.characters).toHaveLength(2);
  });

  it('无证据删人、假证据、重复分区、现场对白说话人被删、增加电话角色均拒绝', () => {
    const c = card(); const r = response(c);
    r.shots[0].characters = [r.shots[0].characters[0]];
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source)).toThrow('在场人物');
    r.shots[0].absentCharacters = [{ name: '焦叔', sourceQuote: '焦叔飞走了。' }];
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source)).toThrow('原文证据');
    r.shots[0].absentCharacters = [{ name: '焦叔', sourceQuote: entry }, { name: '焦叔', sourceQuote: entry }];
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source)).toThrow('在场人物');
    r.shots[0].absentCharacters = [{ name: '焦叔', sourceQuote: entry }];
    c.acting.dialog = [{ speaker: '焦叔', line: '来了。', tone: '' }];
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source)).toThrow('现场对白');
    r.shots[0].characters.push({ ...c.world.characters[1], name: '电话中的周岚' });
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source)).toThrow('在场人物');
  });

  it('入画动作必须属于本镜，静帧不提前画人，视频保留身份与入场顺序', () => {
    const c = card(); const r = response(c);
    Object.assign(r.shots[0].characters[1], { visibility: 'enters_later', entryAction: entry, position: '店门外画外', bodyState: '尚未推门' });
    const [result] = applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source);
    const frame = buildKeyframePrompt([result], '');
    expect(frame.split('\n').find(l => l.startsWith('【主体】'))).not.toContain('焦叔');
    expect(frame).toContain('焦叔开拍不入画');
    result.world.props = [{ name: '黑色挎包', holder: '焦叔', position: '肩上', state: '闭合', intact: '完好' },
      { name: '透明文件袋', holder: '无人', position: '焦叔随身挎包内', state: '闭合', intact: '完好' }];
    result.refs.props = ['黑色挎包', '透明文件袋'];
    expect(buildKeyframePrompt([result], '').split('\n').find(l => l.startsWith('【开拍调度】'))).not.toMatch(/黑色挎包|透明文件袋/);
    expect(buildKeyframePrompt([result], '')).not.toContain('【道具】');
    const h3 = buildH3Prompt([result], { references: [{ kind: 'character', name: '焦叔', url: '/focus.png' }] });
    expect(h3).toContain('<Subject 2> is 焦叔 from <Picture 1>');
    expect(h3.split('\n').find(l => l.startsWith('Visible subjects:'))).not.toContain('焦叔');
    expect(h3).toContain('Entry timing:');
    expect(h3).toContain(entry);
    const generic = buildContractPrompt(resolvePromptContract('wan-video'), [result]);
    expect(generic).toContain('开拍不入画');
    c.event.steps = [c.event.steps[0]];
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, source)).toThrow('入画动作');
  });

  it('同场衔接按下一镜开拍可见集合判断，不能继承已经画出入场者的旧尾帧', () => {
    const ep = videoEpisode();
    Object.assign(ep.directing![1].world.characters[1], { visibility: 'enters_later', entryAction: entry });
    const boundary = resolveShotBoundaryFrames(ep, 'u2', 'first_last_frame');
    expect(boundary.sceneCut).toBe(true);
    expect(boundary.previousTail).toBeUndefined();
  });
  it('排除引文保留行内字幕，不能把去字幕的动作冒充原文引文', () => {
    const c = card(); c.event.steps = [c.event.steps[0]];
    const text = '△穿雨衣的焦叔【字幕：焦叔】推开店门。';
    const r = response(c); r.shots[0].characters = [r.shots[0].characters[0]];
    r.shots[0].absentCharacters = [{ name: '焦叔', sourceQuote: '△穿雨衣的焦叔推开店门。' }];
    expect(() => applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, text)).toThrow('原文证据');
    r.shots[0].absentCharacters[0].sourceQuote = text;
    expect(applyDirectingDesign([c], JSON.stringify(r), undefined, undefined, text)[0].world.characters).toHaveLength(1);
  });
});
