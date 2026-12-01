import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 回归：localStorage 里的畸形持久化数据不能把 store 的 assets 变成 null/undefined。
 *
 * 实测教训（2026-12-01）：某一版持久化数据把 assets 写成了 null，刷新后
 * merged.assets 原样保留 null，TopBar 的 assets.map 与角色页的 assets.filter
 * 立刻 TypeError，整页被 error boundary 打成"页面出错了"；表现为反复出现、
 * 刷新也不好。这里用动态 import + resetModules 逐个复现这些形态。
 */
const seed = (raw: string) => localStorage.setItem('mdp:assets', raw);

describe('asset store 持久化容错', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  const cases: Array<[string, string]> = [
    ['正常数据', JSON.stringify({ state: { assets: [], auditLog: [] }, version: 4 })],
    ['assets 为 null', JSON.stringify({ state: { assets: null, auditLog: null }, version: 4 })],
    ['state 为空对象', JSON.stringify({ state: {}, version: 4 })],
    ['state 为 null', JSON.stringify({ state: null, version: 4 })],
    ['旧版本 3', JSON.stringify({ state: { assets: [{ id: 'x' }], auditLog: [] }, version: 3 })],
    ['assets 里混入垃圾条目', JSON.stringify({ state: { assets: [null, 1, { name: '无 id' }, { id: 'a', name: '正常' }] }, version: 4 })],
    ['state 是字符串', JSON.stringify({ state: '{"assets":[]}', version: 4 })],
    ['version 是字符串', JSON.stringify({ state: { assets: [] }, version: '4' })],
    ['根本不是对象结构', JSON.stringify([1, 2, 3])],
  ];

  for (const [name, raw] of cases) {
    it(`用例：${name}`, async () => {
      seed(raw);
      const mod = await import('./useAssetStore');
      const state = mod.useAssetStore.getState();
      expect(state, `${name} -> getState 不能为空`).toBeTruthy();
      expect(Array.isArray(state.assets), `${name} -> assets 必须是数组`).toBe(true);
      expect(Array.isArray(state.auditLog), `${name} -> auditLog 必须是数组`).toBe(true);
      for (const asset of state.assets) {
        expect(typeof asset.id, `${name} -> 资产必须有 id`).toBe('string');
        expect(Array.isArray(asset.versions), `${name} -> versions 必须是数组`).toBe(true);
      }
    });
  }
});
