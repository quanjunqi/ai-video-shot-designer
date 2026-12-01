import { describe, expect, it } from 'vitest';
import {
  buildCharacterDesignPrompt,
  buildCharacterExtractionPrompt,
  hasUsableProfile,
  parseExtractedProfiles,
} from './character-profile-extract';

describe('parseExtractedProfiles', () => {
  it('解析数组并收敛成档案字段', () => {
    const raw = JSON.stringify([
      {
        name: '林小满',
        gender: '男',
        age: '28',
        top: '深蓝冲锋衣',
        personality: '嘴贫',
        typicalExpression: '笑',
      },
    ]);
    const [profile] = parseExtractedProfiles(raw);
    expect(profile.name).toBe('林小满');
    expect(profile.gender).toBe('男');
    expect(profile.top).toBe('深蓝冲锋衣');
    // 性格/表情/行为合并进 performance，档案只有一个表演字段
    expect(profile.performance).toBe('嘴贫；笑');
    expect(profile.imageStatus).toBe('not_generated');
  });

  it('容忍 ```json 包裹和前后废话', () => {
    const raw = '好的，结果如下：\n```json\n[{"name":"焦叔","identity":"修车摊老板"}]\n```\n以上。';
    const list = parseExtractedProfiles(raw);
    expect(list).toHaveLength(1);
    expect(list[0].identity).toBe('修车摊老板');
  });

  it('没名字的条目丢掉，非数组返回空', () => {
    expect(parseExtractedProfiles('[{"gender":"男"}]')).toEqual([]);
    expect(parseExtractedProfiles('{"name":"陈默"}')).toEqual([]);
    expect(parseExtractedProfiles('不是 JSON')).toEqual([]);
  });
});

describe('hasUsableProfile', () => {  it('只有名字不算有设定', () => {
    expect(hasUsableProfile(undefined)).toBe(false);
    expect(hasUsableProfile({ name: '手机' } as never)).toBe(false);
  });

  it('任一外形字段有内容就算可用', () => {
    expect(hasUsableProfile({ name: '林小满', top: '冲锋衣' } as never)).toBe(true);
  });
});

describe('buildCharacterDesignPrompt', () => {
  it('带角色清单、已有角色和风格约束', () => {
    const prompt = buildCharacterDesignPrompt({
      scriptText: '第1集\n跟班乙：老大，人跑了。',
      names: ['跟班乙', '白衬衫男人'],
      existingProfiles: [{ name: '陈默', gender: '男', hairstyle: '黑色乱发', top: '黑白机能外套' } as never],
      styleHint: '现代都市写实，冷色调',
    });
    expect(prompt).toContain('跟班乙、白衬衫男人');
    // 撞脸是这个功能最大的风险：必须把同片其他角色喂进去当负向约束
    expect(prompt).toContain('陈默');
    expect(prompt).toContain('黑白机能外套');
    expect(prompt).toContain('现代都市写实，冷色调');
    expect(prompt).toContain('"designReason"');
  });

  it('和抽取提示词的规则相反：抽取不许编，设计必须给满', () => {
    expect(buildCharacterExtractionPrompt('剧本')).toContain('不要编造');
    expect(buildCharacterDesignPrompt({ scriptText: '剧本', names: ['甲'] })).toContain('不得为空');
  });

  it('没有其他角色时给占位，不出现空字符串拼接', () => {
    const prompt = buildCharacterDesignPrompt({ scriptText: '剧本', names: ['甲'] });
    expect(prompt).toContain('（暂无其他角色设定）');
    expect(prompt).toContain('现代都市写实');
  });
});
