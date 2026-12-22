import { describe, expect, it } from 'vitest';
import { buildVideoReferencePlan } from './shot-video';
import { buildContractPrompt, resolvePromptContract } from './prompt-contract';
import { buildKeyframePrompt } from './keyframe-prompt';
import { videoCard } from './__fixtures__/video';

describe('画面质感参考的用途', () => {
  it('同图兼任开拍构图及质感，去重和限额后仍保留两种用途', () => {
    const plan = buildVideoReferencePlan({ firstFrameUrl: '/same.png', assets: [{ url: '/same.png', kind: 'style', name: '洗衣店基准' }], origin: 'http://studio', limit: 1 });
    expect(plan).toEqual([{ url: 'http://studio/same.png', kind: 'first_frame', name: '本片段起始画面', styleReferenceName: '洗衣店基准' }]);
  });

  it('质感图在前、场景图在后时也保留双用途', () => {
    const plan = buildVideoReferencePlan({ assets: [{ url: '/same.png', kind: 'style', name: '洗衣店基准' }, { url: '/same.png', kind: 'scene', name: '洗衣店' }], origin: 'http://studio' });
    expect(plan).toEqual([{ url: 'http://studio/same.png', kind: 'scene', name: '洗衣店', styleReferenceName: '洗衣店基准' }]);
  });

  it.each(['h3-video-ref', 'seedance-2.5', 'generic'])('%s 专用质感图不变成道具或现场主体', (model) => {
    const text = buildContractPrompt(resolvePromptContract(model), [videoCard()], { references: [{ url: '/look.png', kind: 'style', name: '洗衣店基准' }] });
    expect(text).not.toContain('an object appearance reference: 洗衣店基准');
    if (model === 'h3-video-ref') {
      expect(text).toContain('exposure, contrast, saturation, texture');
      expect(text).toContain('light sources and material colors follow the current shot card');
      expect(text).not.toContain('live-action cinematic style');
      expect(text).toContain('attribute_transfer');
    } else {
      expect(text).toContain('曝光、明暗对比、饱和度、纹理');
      expect(text).toContain('本镜光源和材质本色');
    }
  });

  it('双用途参考只有一个Picture，同时说明开拍与质感，静帧同样保留', () => {
    const references = buildVideoReferencePlan({ firstFrameUrl: '/same.png', assets: [{ url: '/same.png', kind: 'style', name: '洗衣店基准' }], origin: 'http://studio' });
    const text = buildContractPrompt(resolvePromptContract('h3-video-ref'), [videoCard()], { references });
    expect(text).toContain('planned opening composition reference');
    expect(text).toContain('exposure, contrast, saturation, texture');
    expect(text).not.toContain('<Picture 2>');
    const keyframe = buildKeyframePrompt([videoCard()], '', references.map((ref, index) => ({ ...ref, index: index + 1 })));
    expect(keyframe).toContain('洗衣店基准');
    expect(keyframe).toContain('只约束曝光');
  });
});
