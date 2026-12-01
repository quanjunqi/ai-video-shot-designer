import { describe, expect, it } from 'vitest';
import { isAssetReady, isAssetPendingReview, summarizeAssets } from '@/lib/asset-readiness';
import type { Asset } from '@/types';

function asset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'a1',
    episodeId: 'ep',
    projectId: 'p',
    kind: 'character',
    name: '陈默',
    description: '',
    prompt: 'x',
    negativePrompt: '',
    imageUrl: 'https://x/a.png',
    status: 'AWAITING_USER',
    scope: 'episode',
    model: 'gpt-image-2',
    currentVersion: 1,
    versions: [],
    stale: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Asset;
}

describe('asset-readiness', () => {
  it('有图且没被退回即可推进，不要求点过通过', () => {
    expect(isAssetReady(asset({ status: 'AWAITING_USER' }))).toBe(true);
    expect(isAssetReady(asset({ status: 'DRAFT' }))).toBe(true);
    expect(isAssetReady(asset({ status: 'USER_APPROVED' }))).toBe(true);
  });

  it('被退回、过期、没图都不算就绪', () => {
    expect(isAssetReady(asset({ status: 'USER_REJECTED' }))).toBe(false);
    expect(isAssetReady(asset({ stale: true }))).toBe(false);
    expect(isAssetReady(asset({ imageUrl: '' }))).toBe(false);
  });

  it('图只在历史版本里也算有图', () => {
    const a = asset({
      imageUrl: '',
      currentVersion: 2,
      versions: [
        { version: 1, prompt: 'p1', negativePrompt: '', imageUrl: 'https://x/v1.png', sha256: 'h1', status: 'USER_APPROVED', createdAt: 0 },
        { version: 2, prompt: 'p2', negativePrompt: '', imageUrl: 'https://x/v2.png', sha256: 'h2', status: 'AWAITING_USER', createdAt: 0 },
      ],
    });
    expect(isAssetReady(a)).toBe(true);
  });

  it('待审 = 已出图但还没结论，批量通过只挑这些', () => {
    expect(isAssetPendingReview(asset({ status: 'AWAITING_USER' }))).toBe(true);
    expect(isAssetPendingReview(asset({ status: 'USER_APPROVED' }))).toBe(false);
    expect(isAssetPendingReview(asset({ status: 'AWAITING_USER', imageUrl: '' }))).toBe(false);
  });

  it('汇总能数出就绪/缺图/被退回', () => {
    const list = [
      asset({ id: 'a' }),
      asset({ id: 'b', imageUrl: '' }),
      asset({ id: 'c', status: 'USER_REJECTED' }),
    ];
    expect(summarizeAssets(list)).toEqual({ total: 3, ready: 1, pendingReview: 1, failed: 1, missingImage: 1 });
  });
});
