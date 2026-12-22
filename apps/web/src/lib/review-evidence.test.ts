import { describe, expect, it } from 'vitest';
import { encodeReviewEvidence, decodeReviewEvidence } from './review-evidence';

describe('可逆复核证据表格', () => {
  it('重复键及长说明可逆压缩，不改变字段、数字、数组顺序或原文空白', () => {
    const note = '设计条件不是实测，也不证明动态门扇、人体和伞面遮挡或细小道具可辨性，仍须预演。';
    const snapshot = { note, points: [{ x: 50, y: 45 }, { x: 50, y: 15 }], unknown: null };
    const value = { records: Array.from({ length: 20 }, (_, i) => ({ actor: '顾遥', depth: i / 10, note, state: [null, false, '保留  空格\n与换行😀'], basis: JSON.stringify(snapshot) })), snapshot, empty: {}, list: [] };
    const before = JSON.stringify(value), encoded = encodeReviewEvidence(value);
    expect(decodeReviewEvidence(encoded)).toEqual(value);
    expect(JSON.stringify(encoded).length).toBeLessThan(before.length * .7);
    expect(JSON.stringify(value)).toBe(before);
  });
  it('异形对象与协议标签同形原始对象不能被解释成压缩节点', () => {
    const value = [{ a: 1 }, { b: 2 }, { $text: 1 }, { $node: 1 }, { $json: [1] }, { $table: { columns: ['a'], rows: [[9]] } }, { $object: [['a', 3]] }];
    expect(decodeReviewEvidence(encodeReviewEvidence(value))).toEqual(value);
    expect(() => decodeReviewEvidence({ version: 'review-evidence-v1', strings: [], data: { $text: 1 } })).toThrow();
    expect(() => decodeReviewEvidence({ version: 'review-evidence-v1', strings: [], data: { $table: { columns: ['a'], rows: [[]] } } })).toThrow();
    expect(() => decodeReviewEvidence({ version: 'review-evidence-v1', strings: [], nodes: [{ $node: 1 }], data: { $node: 1 } })).toThrow();
  });
});
