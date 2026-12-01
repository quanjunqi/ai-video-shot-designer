import { describe, expect, it } from 'vitest';
import { hasUsableProfile, parseExtractedProfiles } from './character-profile-extract';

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

describe('hasUsableProfile', () => {
  it('只有名字不算有设定', () => {
    expect(hasUsableProfile(undefined)).toBe(false);
    expect(hasUsableProfile({ name: '手机' } as never)).toBe(false);
  });

  it('任一外形字段有内容就算可用', () => {
    expect(hasUsableProfile({ name: '林小满', top: '冲锋衣' } as never)).toBe(true);
  });
});
