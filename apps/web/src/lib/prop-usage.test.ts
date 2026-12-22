import { describe, expect, it } from 'vitest';
import { applyPropRegistry, requiresPropAsset } from './prop-registry';

describe('同实体跨用途', () => {
  it.each(['红围巾', '围裙(蓝色)'])('肯定摘下增加独立道具用途，保留身份：%s', name => {
    const source = `阿青摘下${name}。`;
    const registry = applyPropRegistry(source, 'h', JSON.stringify({ props: [{ name, assetRole: 'wardrobe', aliases: [], appearanceFacts: [], evidence: [source] }] }));
    expect(registry.props).toHaveLength(1);
    expect(registry.props[0].usageRoles).toEqual(['wardrobe', 'prop']);
    expect(requiresPropAsset(registry, name)).toBe(true);
  });
  it('否定摘下不升级', () => {
    const source = '阿青没有摘下蓝围巾。';
    const registry = applyPropRegistry(source, 'h', JSON.stringify({ props: [{ name: '蓝围巾', assetRole: 'wardrobe', aliases: [], appearanceFacts: [], evidence: [source] }] }));
    expect(requiresPropAsset(registry, '蓝围巾')).toBe(false);
  });
});
