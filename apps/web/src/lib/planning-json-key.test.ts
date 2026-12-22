import { describe, expect, it } from 'vitest';
import { planningJsonKey, samePlanningJsonKey } from './planning-json-key';

describe('规划版本JSONB回读', () => {
  it('递归忽略对象字段顺序，兼容已存旧签名', () => {
    const original = ['v1', { b: 2, a: { z: 3, x: 1 } }, [{ scene: 1, text: '原文' }]];
    const reordered = ['v1', { a: { x: 1, z: 3 }, b: 2 }, [{ text: '原文', scene: 1 }]];
    expect(samePlanningJsonKey(JSON.stringify(original), planningJsonKey(reordered))).toBe(true);
  });
  it('实际值、数组次序或无效签名仍拒绝', () => {
    const key = planningJsonKey(['v1', { text: '原文' }, [1, 2]]);
    expect(samePlanningJsonKey(key, planningJsonKey(['v1', { text: '改写' }, [1, 2]]))).toBe(false);
    expect(samePlanningJsonKey(key, planningJsonKey(['v1', { text: '原文' }, [2, 1]]))).toBe(false);
    expect(samePlanningJsonKey(undefined, key)).toBe(false);
    expect(samePlanningJsonKey('invalid', key)).toBe(false);
  });
});
