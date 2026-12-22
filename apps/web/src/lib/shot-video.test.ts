import { describe, expect, it } from 'vitest';
import {
  absoluteMediaUrl,
  buildShotFrameReferences,
  buildVideoGeneratePayload,
  buildVideoReferences,
  buildVideoReferencePlan,
  checkVideoPromptDirection,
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

describe('buildShotFrameReferences', () => {
  it('过滤去重后的素材用途与 URL 同序，首帧不会被错标为角色', () => {
    const plan = buildVideoReferencePlan({ firstFrameUrl: '/start.png', lastFrameUrl: '/end.png', origin: 'http://o', assets: [
      { url: 'data:image/png;base64,xxx', kind: 'character', name: '坏图' },
      { url: '/start.png', kind: 'character', name: '重复角色' },
      { url: '/placeholders/p03.jpg', kind: 'scene', name: '占位场景' },
      { url: '/girl.png', kind: 'character', name: '林小满' },
      { url: '/scene.png', kind: 'scene', name: '高架桥下' },
    ] });
    expect(plan).toEqual([
      { url: 'http://o/start.png', kind: 'first_frame', name: '本片段起始画面' },
      { url: 'http://o/end.png', kind: 'last_frame', name: '本片段收尾画面' },
      { url: 'http://o/girl.png', kind: 'character', name: '林小满' },
      { url: 'http://o/scene.png', kind: 'scene', name: '高架桥下' },
    ]);
  });

  it('素材上限九张，空列表与限额零不产生虚假编号', () => {
    const assets = Array.from({ length: 12 }, (_, i) => ({ url: `/${i}.png`, kind: 'character', name: `角色${i}` }));
    expect(buildVideoReferencePlan({ assets, origin: 'http://o' })).toHaveLength(9);
    expect(buildVideoReferencePlan({ assets, origin: 'http://o', limit: 0 })).toEqual([]);
    expect(buildVideoReferencePlan({ assets: [], origin: 'http://o' })).toEqual([]);
  });

  it('首帧、尾帧排在资产参考图之前，顺序就是上游看到的顺序', () => {
    const refs = buildShotFrameReferences({
      firstFrameUrl: '/api/v1/assets/kf1/content',
      lastFrameUrl: '/api/v1/assets/kf2/content',
      assetUrls: ['/api/v1/assets/char/content', '/api/v1/assets/scene/content'],
      origin: 'http://localhost:4300',
    });
    expect(refs).toEqual([
      'http://localhost:4300/api/v1/assets/kf1/content',
      'http://localhost:4300/api/v1/assets/kf2/content',
      'http://localhost:4300/api/v1/assets/char/content',
      'http://localhost:4300/api/v1/assets/scene/content',
    ]);
  });

  it('没开首尾帧时只传资产参考图；首帧与资产重复时只保留一次', () => {
    const onlyAssets = buildShotFrameReferences({
      assetUrls: ['/api/v1/assets/char/content'],
      origin: 'http://o',
    });
    expect(onlyAssets).toEqual(['http://o/api/v1/assets/char/content']);

    const dedup = buildShotFrameReferences({
      firstFrameUrl: '/api/v1/assets/char/content',
      assetUrls: ['/api/v1/assets/char/content'],
      origin: 'http://o',
    });
    expect(dedup).toEqual(['http://o/api/v1/assets/char/content']);
  });
});

function asset(patch: Partial<Asset>): Asset {  return {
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

describe('checkVideoPromptDirection', () => {
  it('只有事件、没有机位/方向/首尾时三项都点名', () => {
    const r = checkVideoPromptDirection('雨夜便利店门口，中景缓慢推近，青年推开玻璃门走进店内，写实电影质感');
    expect(r.ok).toBe(false);
    expect(r.missing.join('|')).toContain('机位');
    expect(r.missing.join('|')).toContain('首尾帧');
  });

  it('写清机位侧、运动方向与首尾帧即通过', () => {
    const r = checkVideoPromptDirection(
      '机位在便利店门外正对店内，中景。青年从门外推门走进店内并朝镜头靠近。首帧他抬手握门把，末帧他站在店内地砖上，门在身后回弹。',
    );
    expect(r).toEqual({ ok: true, missing: [] });
  });

  it('契约格式（英文机位 + 画面最后停在）不再误报机位与首尾帧', () => {
    const r = checkVideoPromptDirection(
      '[Shot 1] 00:00–00:08。medium shot, static camera, rule of thirds，旧城区·青石街。陈默：暴雨砸在石板上。\n画面最后停在：陈默稳住身形，抬头看向巷口。',
    );
    expect(r.missing.join('|')).not.toContain('机位');
    expect(r.missing.join('|')).not.toContain('首尾帧');
  });

  it('空提示词不冒充合格', () => {
    expect(checkVideoPromptDirection('   ').ok).toBe(false);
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

  // 视频任务曾经因为没带归属，上游已生成成片、落盘时才 422（白花钱）。
  it('带 metadata 归属时原样透传，不带就不出现该键', () => {
    const withMeta = buildVideoGeneratePayload({
      modelCode: 'h3-video-ref',
      prompt: '中景，推门进入',
      durationSeconds: 8,
      aspect: '16:9',
      referenceImageUrls: ['https://cdn.example.com/a.png'],
      metadata: { product: 'comic', project_id: 'proj_1', episode_id: 'proj_1-ep-1', shot_id: 'u1' },
    });
    expect(withMeta.metadata).toEqual({
      product: 'comic',
      project_id: 'proj_1',
      episode_id: 'proj_1-ep-1',
      shot_id: 'u1',
    });

    const without = buildVideoGeneratePayload({
      modelCode: 'h3-video-ref',
      prompt: '中景，推门进入',
      durationSeconds: 8,
      aspect: '16:9',
      referenceImageUrls: ['https://cdn.example.com/a.png'],
    });
    expect(without).not.toHaveProperty('metadata');
  });
});
