// TASK-IA-001 v14：角色可见性过滤单测（把权限矩阵钉在测试里：谁改回「业务 tab 角色隐藏」都会红）
// v14 矩阵（导航级）：设置 6 区全员可见；敏感操作在页面内按角色细分。
// ADR-011（只保留漫剧导演工坊）：模型中心导航已整体删除，本文件不再覆盖它。
import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleSettingsNav } from '../src/features/settings/settings-navigation.ts';

const keys = (items: readonly { key: string }[]) => items.map((i) => i.key);

test('settings: all 6 sections visible to every role (operations gated in-page)', () => {
  for (const role of ['member', 'viewer', 'admin', 'owner']) {
    const k = keys(visibleSettingsNav(role));
    assert.equal(k.length, 6, `${role} 应可见全部 6 区系统设置（v14：敏感操作在页面内按角色细分）`);
    assert.ok(k.includes('appearance') && k.includes('notifications') && k.includes('about'));
  }
});

test('settings: unknown role treated as member (fail-safe: still sees all 6, no business tabs)', () => {
  const k = keys(visibleSettingsNav(''));
  assert.equal(k.length, 6, '未知角色按 member，系统设置 6 区可见（无业务配置 tab）');
});
