import { describe, expect, it } from 'vitest';
import {
  absoluteMediaUrl,
  buildVideoGeneratePayload,
  buildVideoReferences,
  clampVideoDuration,
  referenceUrlsForUnit,
  resolutionForAspect,
} from './shot-video';
import type { Asset, UnitItem } from '@/types';

describe('resolutionForAspect', () => {
  it('按画幅挑档位，未知画幅按横屏', () => {
    expect(resolutionForAspect('9:16')).toBe('480p竖');
    expect(resolutionForAspect('1:1')).toBe('480p(1:1)');
    expect(resolutionForAspect('16:9')).toBe('480p横');
    expect(resolutionForAspect(undefined)).toBe('480p横');
  });
});

describe('clampVideoDuration', () => {
  it('夹到 1–15 的整数秒', () => {
    expect(clampVideoDuration(0)).toBe(1);
    expect(clampVideoDuration(-3)).toBe(1);
    expect(clampVideoDuration(15.4)).toBe(15);
    expect(clampVideoDuration(30)).toBe(15);
    expect(clampVideoDuration(Number.NaN)).toBe(1);
  });
});

describe('absoluteMediaUrl', () => {
  it('相对地址补 origin，占位与空值返回空串', () => {
    expect(absoluteMediaUrl('/api/v1/assets/ast_1/content', 'http://localhost:4300')).toBe(
      'http://localhost:4300/api/v1/assets/ast_1/content',
    );
    expect(absoluteMediaUrl('https://cdn.example.com/a.png', 'http://localhost:4300')).toBe('https://cdn.example.com/a.png');
    expect(absoluteMediaUrl('//cdn.example.com/a.png', 'http://localhost:4300')).toBe('https://cdn.example.com/a.png');
  });
});

describe('buildVideoReferences', () => {
  it('去重、剔占位图、补绝对地址、按上限截断', () => {
    const refs = buildVideoReferences(
      [
        '/api/v1/assets/a/content',
        '/api/v1/assets/a/content',
        '/placeholders/p03.jpg',
        undefined,
        'https://cdn.example.com/b.png',
      ],
      'http://localhost:4300',
    );
    expect(refs).toEqual(['http://localhost:4300/api/v1/assets/a/content', 'https://cdn.example.com/b.png']);
    expect(buildVideoReferences(Array.from({ length: 12 }, (_, i) => `/a/${i}.png`), 'http://x').length).toBe(9);
  });
});

function asset(patch: Partial<Asset>): Asset {
  return {
    id: 'a',
    projectId: 'p',
    episodeId: 'e',
    kind: 'character',
    name: '陈默',
    description: '',
    scope: 'episode',
    currentVersion: 1,
    versions: [],
    prompt: '',
    negativePrompt: '',
    status: 'USER_APPROVED',
    model: '',
    stale: false,
    createdAt: 0,
    ...patch,
  } as unknown as Asset;
}

function unit(label: string): UnitItem {
  return {
    id: 'u1',
    label: 'U1',
    durationSeconds: 15,
    coverage: '',
    shotCount: 1,
    shotIds: [],
    continuity: { in: '', out: '' },
    exitState: '',
    assets: [{ id: 'x', label, detail: '', status: 'USER_APPROVED' }],
    prompt: { text: '', status: 'USER_APPROVED' },
  } as UnitItem;
}

describe('referenceUrlsForUnit', () => {
  it('角色优先用本集变体立绘，未绑定资产则跳过', () => {
    const assets = [asset({ name: '陈默', imageUrl: '/std.png', variantImageUrl: '/variant.png' })];
    expect(referenceUrlsForUnit(unit('陈默'), assets)).toEqual(['/variant.png']);
    expect(referenceUrlsForUnit(unit('老周'), assets)).toEqual([]);
  });
});

describe('buildVideoGeneratePayload', () => {
  it('只带视频契约里的字段，不带宽高与张数', () => {
    const payload = buildVideoGeneratePayload({
      modelCode: 'h3-video-ref',
      prompt: '中景，推门进入',
      durationSeconds: 18,
      aspect: '16:9',
      referenceImageUrls: ['https://cdn.example.com/a.png'],
    });
    expect(payload).toEqual({
      modelId: 'h3-video-ref',
      modality: 'video',
      mode: 'image-to-video',
      input: {
        prompt: '中景，推门进入',
        duration: 15,
        resolution: '480p横',
        reference_image_urls: ['https://cdn.example.com/a.png'],
      },
    });
    expect(payload.input).not.toHaveProperty('width');
    expect(payload.input).not.toHaveProperty('count');
  });
});
