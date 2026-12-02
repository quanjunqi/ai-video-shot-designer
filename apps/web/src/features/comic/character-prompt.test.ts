import { describe, expect, it } from 'vitest';
import { buildCharacterPrompt, buildProfileSnapshot, missingKeyFields, missingSuggestedFields, promptHasProfile, snapshotSummary } from './character-prompt';

/**
 * 回归：四个角色生成出来的立绘长得一模一样。
 * 原因是 prompt 只有「名字 + 四视图模板」，去掉名字后完全一致。
 * 现在要求：档案里有什么就写什么；档案为空也必须带"必须与其他角色不同"的约束。
 */
describe('buildCharacterPrompt', () => {
  it('档案齐全时把外貌与服装写进 prompt', () => {
    const { prompt, hasAppearance } = buildCharacterPrompt('老周', {
      gender: '男',
      age: '68',
      identity: '拾荒老人',
      hairstyle: '稀疏白发贴头',
      facialFeatures: '深法令纹、眼窝深',
      top: '洗白旧夹克',
      bodyType: '佝偻瘦小',
    });
    expect(hasAppearance).toBe(true);
    expect(prompt).toContain('老周');
    expect(prompt).toContain('68岁');
    expect(prompt).toContain('拾荒老人');
    expect(prompt).toContain('稀疏白发贴头');
    expect(prompt).toContain('洗白旧夹克');
    expect(prompt).toContain('禁止复用同一张脸');
  });

  it('档案为空时也要有区分度约束，不能只给名字', () => {
    const { prompt, hasAppearance } = buildCharacterPrompt('跟班甲');
    expect(hasAppearance).toBe(false);
    expect(prompt.length).toBeGreaterThan('跟班甲，角色立绘设定图'.length);
    expect(prompt).toContain('有辨识度');
    expect(prompt).toContain('通用路人脸');
  });

  it('两个不同角色的 prompt 不能只差名字', () => {
    const a = buildCharacterPrompt('跟班甲', { gender: '男', age: '30', bodyType: '壮硕', hairstyle: '寸头' });
    const b = buildCharacterPrompt('跟班乙', { gender: '男', age: '26', bodyType: '瘦高', hairstyle: '低马尾' });
    const stripA = a.prompt.replace('跟班甲', '');
    const stripB = b.prompt.replace('跟班乙', '');
    expect(stripA).not.toEqual(stripB);
    expect(a.prompt).toContain('壮硕');
    expect(b.prompt).toContain('瘦高');
  });

  it('负面词包含反同脸约束', () => {
    const { negativePrompt } = buildCharacterPrompt('陈默');
    expect(negativePrompt).toContain('same face as other characters');
    expect(negativePrompt).toContain('identical character design');
  });

  it('性别写进第一句与主体约束，档案写女就不能画出男的', () => {
    const { prompt } = buildCharacterPrompt('沈雾', {
      gender: '女',
      hairstyle: '长发',
      top: '红风衣',
      clothingStyle: '成熟艳丽都市风',
    });
    expect(prompt).toContain('沈雾（女）');
    expect(prompt).toContain('画面主体是一名女性');
    expect(prompt).toContain('红风衣');
  });

  it('纯数字年龄自动补「岁」，已带单位的原样保留', () => {
    expect(buildCharacterPrompt('甲', { age: '30' }).prompt).toContain('30岁');
    expect(buildCharacterPrompt('乙', { age: '中年' }).prompt).toContain('中年');
  });

  // 「设定是输入」这件事要能被界面问出来：缺哪几项，就直接点名。
  // 必填只留性别/发型/上装——拦太多会让「有设定却点不动生成」变成新的阻塞点。
  it('缺必填字段逐项点名，建议字段只提示不拦', () => {
    expect(missingKeyFields({ gender: '女', hairstyle: '长发' })).toEqual(['上装']);
    expect(missingKeyFields({ gender: '女', hairstyle: '长发', top: '红风衣' })).toEqual([]);
    expect(missingKeyFields(undefined)).toEqual(['性别', '发型', '上装']);

    expect(missingSuggestedFields({ gender: '女', hairstyle: '长发', top: '红风衣' })).toEqual(['年龄', '身份', '体型']);
    expect(missingSuggestedFields(undefined)).toEqual([]);
  });

  // 版本绑快照：改设定前出的图，事后要能证明它是按哪份设定画的。
  it('档案快照只收非空字段，并能给出版本摘要', () => {
    const snapshot = buildProfileSnapshot({ gender: '女', age: '28', top: '红风衣', bottom: '', shoes: '红色高跟鞋' });
    expect(snapshot).toEqual({ gender: '女', age: '28', top: '红风衣', shoes: '红色高跟鞋' });
    expect(snapshotSummary(snapshot)).toBe('女 · 28 · 红风衣 · 红色高跟鞋');
    expect(snapshotSummary(undefined)).toBe('');
  });
});


// 空档案时代生成的版本没有「外貌设定」这一段，画出来是模型编的脸。
// 界面要能据此把这版标成「旧档案」，否则用户会以为设定改了链路没生效。
describe('promptHasProfile', () => {
  it('带外貌设定的是按档案画的', () => {
    expect(promptHasProfile(buildCharacterPrompt('焦叔', { gender: '男', hairstyle: '花白短发', top: '修车服' }).prompt)).toBe(true);
  });

  it('旧模板（只有名字和四视图）判为未带档案', () => {
    expect(promptHasProfile('焦叔，角色立绘设定图, 四视图身份资产：正面全身、90度侧面全身')).toBe(false);
    expect(promptHasProfile('')).toBe(false);
    expect(promptHasProfile(undefined)).toBe(false);
  });
});
