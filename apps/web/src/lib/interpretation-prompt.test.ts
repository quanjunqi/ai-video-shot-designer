import { describe, expect, it } from 'vitest';
import { buildInterpretationPrompt } from './interpretation-prompt';

describe('导演解读共用输入契约', () => {
  it('专业格式事实与原文都进入实际prompt，规则按生效内容注入', () => {
    const source = '第1集\n1-1 修理铺 傍晚 内\n人物：林乔\n△她停步。\n赵衡（电话声）：别关灯。';
    const prompt = buildInterpretationPrompt(source, { content: '保留局部暖灯与材料本色' });
    expect(prompt).toContain('1-1 修理铺 傍晚 内（修理铺/傍晚/内）');
    expect(prompt).toContain('赵衡（电话声）：别关灯。');
    expect(prompt).toContain('保留局部暖灯与材料本色');
    expect(prompt.endsWith(source)).toBe(true);
  });
  it('空原文在模型调用之前拒绝，不填演示剧本', () => {
    expect(() => buildInterpretationPrompt('')).toThrow('剧本缺失');
  });
  it('传递项目已保存的画风版本和场次要求，导演建议不能另建冲突画风', () => {
    const source = '第一集\n1-1 店门口 傍晚 外\n出场人物：林夏\n△林夏站在门外。';
    const project = { projectLook: {
      name: '自然暖灰', revision: 2,
      template_id: 'anime', template_version: '1',
      prompt: '室外中性偏冷散射光，室内柔和暖白实用灯。',
      requirements: '同一门洞，局部暖光，不将整幅染橙。',
    } };
    const prompt = buildInterpretationPrompt(source, { content: '克制的生活流' }, project);
    expect(prompt).toContain('【项目画风 v2】');
    expect(prompt).toContain(project.projectLook.prompt);
    expect(prompt).toContain(project.projectLook.requirements);
    expect(prompt).toContain('不用导演规则覆盖项目设定');
    expect(prompt).toContain('显式指出冲突，不静默改写原文');
    expect(prompt.endsWith(source)).toBe(true);
  });
  it('无项目画风时保持旧项目兼容，不伪造已保存设定', () => {
    const source = '第一集\n1-1 店门口 傍晚 外\n出场人物：林夏\n△林夏站在门外。';
    expect(buildInterpretationPrompt(source, undefined, {})).not.toContain('【已保存的项目美术设定】');
  });
});
