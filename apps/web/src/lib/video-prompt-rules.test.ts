import { describe, expect, it } from 'vitest';
import { buildContractPrompt, resolvePromptContract } from './prompt-contract';
import { videoCard } from './__fixtures__/video';
import { videoDialogue } from './video-prompt-rules';

describe('视频对白与视觉指令隔离', () => {
  it.each(['VO', 'V.O.', 'OS', '内心OS', '录音', '门内声'])('媒介在tone中=%s，即使同名人物在场也不分配现场口型', tone => {
    const card = videoCard();
    card.acting.dialog = [{ speaker: '林小满', tone, line: '等等。' }];
    expect(videoDialogue(card, ['林小满'])).not.toContain('仅该角色对这句口型');
    expect(videoDialogue(card, ['林小满'])).not.toContain('<Subject');
    const prompt = buildContractPrompt(resolvePromptContract('h3-video-ref'), [card]);
    expect(prompt).not.toContain('physically speaks with synchronized mouth movement');
    expect(prompt).toContain('keep their lips closed');
    expect(card.world.characters.some(c => c.name === '林小满')).toBe(true);
  });
  it.each([true, false])('MiniMax 参考模式=%s 时仅逐字保留合法台词，动作不得进入发声标签', (hasReferenceImages) => {
    const card = videoCard();
    const text = buildContractPrompt(resolvePromptContract('h3-video-ref'), [card], { hasReferenceImages });
    const spoken = [...text.matchAll(/<d>\[Chinese\]([\s\S]*?)<\/d>/g)].map((match) => match[1]);
    expect(spoken).toEqual(card.acting.dialog.map((dialog) => dialog.line));
    expect(text).not.toContain(`林小满、焦叔：${card.event.main}`);
    expect(text).toContain('Visible action and final state:');
    expect(text).toContain('(S1)');
    expect(text).not.toContain('禁止字幕');
    expect(text).not.toContain('待导演补充');
    expect(text).toContain('雨声');
  });

  it('无对白镜头只执行动作，订单内容不会变成新台词', () => {
    const original = videoCard();
    const card = videoCard({ acting: { ...original.acting, dialog: [] }, event: { ...original.event, main: '手机屏幕亮起新订单，取货地址东环路17号。' } });
    const text = buildContractPrompt(resolvePromptContract('h3-video-ref'), [card]);
    expect(text).toContain('All visible characters keep their lips closed throughout');
    expect([...text.matchAll(/<d>\[Chinese\]/g)]).toHaveLength(0);
    expect(text).toContain('手机屏幕亮起新订单');
  });

  it('区分小满对手机说话和手机另一端回复，不把电话声配给现场人物', () => {
    const card = videoCard();
    card.acting.dialog = [
      { speaker: '林小满（对着手机）', line: '喂？我到楼下了，你在几层？', tone: '' },
      { speaker: '手机（沙哑男声）', line: '地下一层，最里面那家店，门开着。', tone: '' },
    ];
    const lines = videoDialogue(card).split('\n');
    expect(lines[0]).toContain('现场角色发声，仅该角色');
    expect(lines[1]).toContain('设备传出的画外声');
    expect(lines[1]).toContain('现场人物全部闭口聆听');
    expect(lines[1]).toContain('<d>[Chinese]地下一层，最里面那家店，门开着。</d>');
  });

  it('不因命名角色画外声而增加其身体或让现场角色代说', () => {
    const card = videoCard();
    card.acting.dialog = [{ speaker: '焦叔（画外）', line: '等等。', tone: '' }];
    expect(videoDialogue(card)).toContain('画外声，不新增出镜人物');
    card.acting.dialog = [{ speaker: '白衬衫男人', line: '门开着。', tone: '' }];
    expect(videoDialogue(card)).toContain('画外声，不新增出镜人物');
  });

  it('H3显式绑定现场Subject，画外声不借用现场口型；移除对白外层引号但保留内部引用', () => {
    const card = videoCard();
    card.acting.dialog = [
      { speaker: '林小满', line: '“我来接你下班。”', tone: '' },
      { speaker: '焦叔（画外）', line: '「不要说“开门”。」', tone: '' },
    ];
    const lines = videoDialogue(card, ['林小满', '焦叔']).split('\n');
    expect(lines[0]).toContain('发声者=林小满（<Subject 1>）');
    expect(lines[0]).toContain('<d>[Chinese]我来接你下班。</d>');
    expect(lines[1]).not.toContain('<Subject');
    expect(lines[1]).toContain('<d>[Chinese]不要说“开门”。</d>');
  });

  it.each(['seedance-2.5', 'wan-video'])('%s 也按实际素材说明角色、并隔离画外声与动作', (model) => {
    const text = buildContractPrompt(resolvePromptContract(model), [videoCard()], {
      references: [{ url: '/start.png', kind: 'first_frame', name: '本片段起始画面' }, { url: '/char.png', kind: 'character', name: '林小满' }],
    });
    expect(text).toContain('<Picture 1> = 本片段起始画面');
    expect(text).toContain('<Picture 2> = 林小满');
    expect(text).toContain('只有 <d> 标签内的台词原文可以发声');
  });
});

