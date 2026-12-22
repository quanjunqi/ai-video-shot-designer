import { expect, it } from 'vitest';
import { applyPropRegistry, buildPropRegistryPrompt, isClassifiedPropRegistry, preservePropIdentities, requiresPropAsset } from './prop-registry';

it.each(['合拢的深绿色长柄伞', '撑开的深绿色长柄伞', '深绿色伞面展开', '展开的深绿色伞面', '收拢的伞面'])('拒绝把伞的时点状态锁成永久外形：%s', appearance => {
  const source = `△甲拿着${appearance}。`;
  const content = { props: [{ name: '伞', aliases: [], assetRole: 'prop', appearanceFacts: [appearance], evidenceLineIds: ['L1'] }] };
  expect(() => applyPropRegistry(source, 'h', JSON.stringify(content))).toThrow('外形混入剧情状态');
});

it('已分类旧身份表也重检外形状态；正常品类不受影响，原文开合事实仍保留', () => {
  const source = '△甲拿着合拢的深绿色折叠伞，随后撑开伞。';
  const registry = applyPropRegistry(source, 'h', JSON.stringify({ props: [{ name: '深绿色折叠伞', aliases: ['伞'], assetRole: 'prop', appearanceFacts: ['深绿色折叠伞'], evidenceLineIds: ['L1'] }] }));
  expect(isClassifiedPropRegistry(registry)).toBe(true);
  expect(registry.props[0].evidence).toContain(source);
  const old = { ...registry, props: [{ ...registry.props[0], appearance: '合拢的深绿色折叠伞', appearanceFacts: ['合拢的深绿色折叠伞'] }] };
  expect(isClassifiedPropRegistry(old)).toBe(false);
});

it('选择原文行号由程序回填引文，保留旧引文格式兼容；CRLF不会错号', () => {
  const source = '人物：甲\r\n\r\n△桌上有一只蓝色杯子。\r\n';
  const result = applyPropRegistry(source, 'hash', JSON.stringify({ props: [{ name: '蓝色杯子', aliases: ['杯子'], appearanceFacts: ['蓝色'], evidenceLineIds: ['L3'] }] }));
  expect(result.props[0].evidence).toContain('△桌上有一只蓝色杯子。');
  expect(buildPropRegistryPrompt(source)).toContain('"id":"L3"');
  expect(() => applyPropRegistry(source, 'hash', JSON.stringify({ props: [{ name: '蓝色杯子', aliases: [], appearanceFacts: [], evidenceLineIds: ['L99'] }] }))).toThrow('未知原文行');
});

it('分类必须明确，旧结果可读但不能作为新版缓存；归属不删实体证据', () => {
  const source = '甲从帆布包取出钥匙，放在工作台上；甲穿着夹克。';
  const content = { props: [
    { name: '帆布包', assetRole: 'prop', aliases: [], appearanceFacts: [], evidenceLineIds: ['L1'] },
    { name: '钥匙', assetRole: 'prop', aliases: [], appearanceFacts: [], evidenceLineIds: ['L1'] },
    { name: '工作台', assetRole: 'scene', aliases: [], appearanceFacts: [], evidenceLineIds: ['L1'] },
    { name: '夹克', assetRole: 'wardrobe', aliases: [], appearanceFacts: [], evidenceLineIds: ['L1'] },
  ] };
  const registry = applyPropRegistry(source, 'hash', JSON.stringify(content));
  expect(isClassifiedPropRegistry(registry)).toBe(true);
  expect(registry.props).toHaveLength(4);
  expect(registry.props.every(prop => prop.evidence.includes(source))).toBe(true);
  expect(registry.props.filter(prop => requiresPropAsset(registry, prop.id)).map(prop => prop.name)).toEqual(['帆布包', '钥匙']);
  const old = applyPropRegistry(source, 'hash', JSON.stringify({ props: [{ ...content.props[0], assetRole: undefined }] }));
  expect(isClassifiedPropRegistry(old)).toBe(false);
  expect(requiresPropAsset(old, '帆布包')).toBe(true);
  expect(() => requiresPropAsset(registry, '未登记')).toThrow('未登记');
  expect(() => applyPropRegistry(source, 'hash', JSON.stringify({ props: [{ ...content.props[0], assetRole: 'unknown' }] }))).toThrow();
});

it('重新识别沿用有逐字证据的旧身份，不通过模糊包含合并物体', () => {
  const source = '小号黄铜钥匙也叫黄铜钥匙，另有大号黄铜钥匙。';
  const parse = (name: string, aliases: string[]) => applyPropRegistry(source, 'hash', JSON.stringify({ props: [{ name, aliases, assetRole: 'prop', appearanceFacts: [], evidenceLineIds: ['L1'] }] }));
  const old = parse('小号黄铜钥匙', ['黄铜钥匙']);
  const next = parse('黄铜钥匙', []);
  const aligned = preservePropIdentities(next, old);
  expect(aligned.props[0]).toMatchObject({ id: 'prop:小号黄铜钥匙', name: '小号黄铜钥匙', assetRole: 'prop' });
  expect(aligned.props[0].aliases).toContain('黄铜钥匙');
  expect(preservePropIdentities(parse('大号黄铜钥匙', []), old).props[0].name).toBe('大号黄铜钥匙');
  expect(preservePropIdentities(next, { ...old, sourceHash: 'changed' })).toBe(next);
  const ambiguous = { ...old, props: [...old.props, { ...old.props[0], id: 'another', name: '大号黄铜钥匙' }] };
  expect(() => preservePropIdentities(next, ambiguous)).toThrow('多个旧身份');
  expect(() => preservePropIdentities({ ...next, props: [...next.props, { ...next.props[0], id: 'duplicate' }] }, old)).toThrow('多个身份');
});

it('一次反馈所有道具错误，不丢掉逐字与状态检查', () => {
  const source = '折好的蓝色毛巾。红色纸盒。';
  const content = { props: [
    { name: '蓝色毛巾', aliases: ['蓝毛巾'], appearanceFacts: ['折好的蓝色毛巾'], evidenceLineIds: ['L1'] },
    { name: '红色纸盒', aliases: ['新盒子'], appearanceFacts: [], evidenceLineIds: ['L1'] },
  ] };
  expect(() => applyPropRegistry(source, 'h', JSON.stringify(content))).toThrow(/蓝毛巾.*剧情状态.*新盒子/);
});
