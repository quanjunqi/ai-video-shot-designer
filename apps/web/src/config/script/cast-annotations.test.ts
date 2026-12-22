import { describe, expect, it } from 'vitest';
import { parseScript } from './script-parser';

describe('场次人物表的声音身份与姓名', () => {
  it('手机语音仅发声，普通现场人物拿手机仍保留现场对白', () => {
    const scene = parseScript('1-1 雨棚 夜 外\n人物：顾遥、小满（仅手机语音）\n△顾遥拿出手机。\n小满（手机语音）：我在路口。\n顾遥：我来了。').scenes[0];
    expect(scene.cast).toEqual(['顾遥', '小满']);
    expect(scene.characters).toEqual(['顾遥']);
    expect(scene.lines.filter(line => line.kind === 'dialogue').map(line => line.speaker)).toEqual(['小满', '顾遥']);
  });
  it.each(['陌生女人（仅电话声音）', '陌生女人(仅电话声音)', '陌生女人（VO，电话）'])('声音括注不变成姓名或现场角色：%s', entry => {
    const source = `第一集 来电\n1-1 客厅 夜 内\n出场人物：许宁、${entry}\n△许宁站在窗前。\n陌生女人（VO，电话）：别开门。`;
    const scene = parseScript(source).scenes[0];
    expect(scene.cast).toEqual(['许宁', '陌生女人']);
    expect(scene.characters).toEqual(['许宁']);
    expect(scene.lines.find(line => line.kind === 'dialogue')?.speaker).toBe('陌生女人');
    for (const line of scene.lines) expect(source.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
  });

  it('逗号分人但不拆括号内提示；显式仅发声者即使无台词也不入画', () => {
    const scene = parseScript('1-1 控制室 夜 内\n人物：姐姐（女，30岁），陆川（仅手机声音）\n△姐姐拿着手机。').scenes[0];
    expect(scene.cast).toEqual(['姐姐', '陆川']);
    expect(scene.characters).toEqual(['姐姐']);
  });

  it('内心独白角色与真实在场的画外发声角色仍可入画', () => {
    const scene = parseScript('1-1 房间 夜 内\n人物：许宁（OS）、母亲\n△许宁和母亲坐在桌边。\n许宁（OS）：她知道吗？\n母亲（VO）：等一下。').scenes[0];
    expect(scene.cast).toEqual(['许宁', '母亲']);
    expect(scene.characters).toEqual(['许宁', '母亲']);
  });

  it('保留旧版年龄定义、分号名单和普通人物表', () => {
    const scene = parseScript('1-1 房间 夜 内\n人物：许宁，29岁，蓝色外套；周岚，33岁，白色衬衫\n△许宁看向周岚。').scenes[0];
    expect(scene.cast).toEqual(['许宁', '周岚']);
    expect(scene.characters).toEqual(['许宁', '周岚']);
  });

  it('人物表明确仅电话声音时，省略重复VO括注也不分配现场发声', () => {
    const scene = parseScript('1-1 房间 夜 内\n人物：许宁、母亲（仅电话声音）\n△许宁看着门。\n母亲：先别开门。').scenes[0];
    expect(scene.characters).toEqual(['许宁']);
    expect(scene.lines.find(line => line.kind === 'dialogue')).toMatchObject({ speaker: '母亲', tone: 'VO，人物表仅发声' });
  });
});
