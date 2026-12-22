import { describe, expect, it } from 'vitest';
import { planningMessages } from './planning-messages';

describe('规划长提示词的完整传输', () => {
  it('短提示保持一条，长原文/审阅证据完整保序且逐条符合长度契约', () => {
    expect(planningMessages('原文')).toEqual([{ role: 'user', content: '原文' }]);
    const prompt = '规则\n' + '原文证据。'.repeat(9000) + '\n【几何证据】结束';
    const messages = planningMessages(prompt);
    expect(messages.length).toBeGreaterThan(1);
    expect(messages.every(m => m.role === 'user' && m.content.length <= 30000)).toBe(true);
    expect(messages.map(m => m.content).join('')).toBe(prompt);
  });
  it('没有换行时不拆断Unicode代理对', () => {
    const prompt = '字'.repeat(29999) + '😀' + '证据'.repeat(4000);
    const messages = planningMessages(prompt);
    expect(messages[0].content).toHaveLength(29999);
    expect(messages[1].content.startsWith('😀')).toBe(true);
    expect(messages.map(m => m.content).join('')).toBe(prompt);
  });
  it('超过32条明确拒绝，不静默裁掉尾部证据', () => {
    expect(planningMessages('字'.repeat(30000 * 32))).toHaveLength(32);
    expect(() => planningMessages('字'.repeat(30000 * 32 + 1))).toThrow('未截断证据');
  });
});
