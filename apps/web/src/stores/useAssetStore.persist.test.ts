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

/**
 * 回归（2026-12-01）：approveAsset / rejectAsset 曾经在 set 的 updater 里再套一层 set，
 * 外层没有 return → zustand 把整个 state 写成 undefined，随后 TopBar 读 s.assets、
 * 角色页读 s.assets 全部 TypeError，整页"页面出错了"，刷新也一样。
 */
describe('asset store 状态不能被清空', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  const pendingAsset = (id: string) => ({
    id,
    projectId: 'p1',
    episodeId: 'e1',
    kind: 'character' as const,
    name: '陈默',
    description: '',
    scope: 'episode' as const,
    sourceScene: '',
    currentVersion: 1,
    versions: [
      {
        version: 1,
        prompt: 'p',
        negativePrompt: '',
        imageUrl: 'http://localhost:4300/api/v1/assets/a/content',
        sha256: 's',
        status: 'AWAITING_USER' as const,
        createdAt: 1,
      },
    ],
    prompt: 'p',
    negativePrompt: '',
    status: 'AWAITING_USER' as const,
    model: 'gpt-image-2',
    stale: false,
    createdAt: 1,
    source: 'local' as const,
  });

  it('approveAsset 之后 state 仍然存在且资产被批准', async () => {
    const mod = await import('./useAssetStore');
    mod.useAssetStore.setState({ assets: [pendingAsset('a1')] });
    mod.useAssetStore.getState().approveAsset('a1', '确认用于本集');
    const state = mod.useAssetStore.getState();
    expect(state).toBeTruthy();
    expect(Array.isArray(state.assets)).toBe(true);
    expect(state.assets[0]?.status).toBe('USER_APPROVED');
  });

  it('rejectAsset 之后 state 仍然存在且资产被退回', async () => {
    const mod = await import('./useAssetStore');
    mod.useAssetStore.setState({ assets: [pendingAsset('a2')] });
    mod.useAssetStore.getState().rejectAsset('a2', '不符合预期');
    const state = mod.useAssetStore.getState();
    expect(state).toBeTruthy();
    expect(Array.isArray(state.assets)).toBe(true);
    expect(state.assets[0]?.status).toBe('USER_REJECTED');
  });

  // 批准不是终局：误批一张画错的图，要能退回待审核再判断
  it('revokeApproval 之后退回待审核并留审计', async () => {
    const mod = await import('./useAssetStore');
    mod.useAssetStore.setState({ assets: [pendingAsset('a4')], auditLog: [] });
    mod.useAssetStore.getState().approveAsset('a4', '确认用于本集');
    expect(mod.useAssetStore.getState().assets[0]?.status).toBe('USER_APPROVED');
    mod.useAssetStore.getState().revokeApproval('a4', '撤销批准 v1');
    const state = mod.useAssetStore.getState();
    expect(state.assets[0]?.status).toBe('AWAITING_USER');
    expect(state.assets[0]?.versions[0]?.status).toBe('AWAITING_USER');
    expect(state.auditLog[0]?.action).toBe('REVOKE');
  });

  // 「生成完成即待审」：新版本必须直接落成 AWAITING_USER，
  // 不能再是 DRAFT（那样图回来了还得再点一道确认才进待审队列）。
  it('addAssetVersion 之后新版本直接是待审', async () => {
    const mod = await import('./useAssetStore');
    mod.useAssetStore.setState({ assets: [pendingAsset('a3')] });
    mod.useAssetStore.getState().addAssetVersion('a3', {
      prompt: 'p2',
      negativePrompt: '',
      imageUrl: 'http://localhost:4300/api/v1/assets/a3/content?v=2',
    });
    const asset = mod.useAssetStore.getState().assets[0];
    expect(asset?.status).toBe('AWAITING_USER');
    expect(asset?.currentVersion).toBe(2);
    const latest = asset?.versions.find((v) => v.version === 2);
    expect(latest?.status).toBe('AWAITING_USER');
    expect(asset?.versions.find((v) => v.version === 1)?.status).toBe('SUPERSEDED');
  });

  // 版本必须绑住"生成时的档案"：否则改了设定，v3/v4 谁按哪份设定画的永远说不清。
  it('addAssetVersion 记录本次生成用的档案快照', async () => {
    const mod = await import('./useAssetStore');
    mod.useAssetStore.setState({ assets: [pendingAsset('a5')] });
    mod.useAssetStore.getState().addAssetVersion('a5', {
      prompt: 'p3',
      negativePrompt: '',
      imageUrl: 'http://localhost:4300/api/v1/assets/a5/content?v=2',
      profileSnapshot: { gender: '女', top: '红风衣' },
    });
    const latest = mod.useAssetStore.getState().assets[0]?.versions.find((v) => v.version === 2);
    expect(latest?.profileSnapshot).toEqual({ gender: '女', top: '红风衣' });
  });
});
