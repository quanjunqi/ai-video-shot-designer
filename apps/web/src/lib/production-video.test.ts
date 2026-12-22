import { describe, expect, it } from 'vitest';
import { buildProductionReferences, referenceSource } from './production-references';
import { buildKeyframePrompt } from '@/lib/keyframe-prompt';
import { buildProductionVideoRequest, resolveShotBoundaryFrames } from './production-video';
import { videoAsset, videoCard, videoEpisode } from './__fixtures__/video';
import { buildExecutableUnits } from '@/mocks/directing';

function options(episode = videoEpisode()) {
  return { episode, shotId: 'u2', modelCode: 'h3-video-ref', aspectRatio: '9:16',
    assets: [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')],
    origin: 'http://studio', defaultTransitionMode: 'first_last_frame' as const };
}

describe('生产提交编译回归', () => {
  it('显式帧模式旧Take缺人物快照或核对已改时不得继承其尾帧', () => {
    const input = options(); input.episode.executionTarget!.modelCode = 'h3-video-frames';
    const previous = input.episode.production![0];
    expect(resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin).previousTail).toBeUndefined();
    previous.frameCastReview = { basis: 'first-end-current', actors: [], confirmedAt: 1 };
    previous.takeFrameCastReview = structuredClone(previous.frameCastReview);
    expect(resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin).previousTail).toBe('/tail1.png');
    previous.frameCastReview.basis = 'new-review';
    expect(resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin).previousTail).toBeUndefined();
  });
  it('未接入736p的B99不能误用普通分辨率提交', () => {
    expect(() => buildProductionVideoRequest({ ...options(), modelCode: 'h3-video-frames-b99' })).toThrow('736p');
  });
  it('参考版本变化后旧静帧拒绝；重生静帧不能洗白旧Take尾帧', () => {
    const input = options();
    input.assets[0].versions[0].sha256 = 'new-revision';
    expect(() => buildProductionVideoRequest(input)).toThrow('静帧参考版本');
    const source = referenceSource(buildProductionReferences({ unit: input.episode.executableUnits![1], cards: [input.episode.directing![1]], assets: input.assets, origin: input.origin }));
    input.episode.production![1].keyframeReferenceSource = source;
    const frames = resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin);
    expect(frames.previousTail).toBeUndefined();
    expect(frames.lastFrameUrl).toBeUndefined();
    expect(() => buildProductionVideoRequest(input)).toThrow('生成并确认片段 3');
    input.episode.production![2].keyframeReferenceSource = source;
    expect(buildProductionVideoRequest(input).input.reference_image_urls[0]).toBe('http://studio/kf2.png');
  });

  it('无参考来源记录的旧图拒绝，不能仅重新确认冒充新版', () => {
    const input = options();
    delete input.episode.production![1].keyframeReferenceSource;
    expect(() => buildProductionVideoRequest(input)).toThrow('缺少来源记录');
  });

  it('首尾帧占用限额后也不能悄悄丢掉最后一张道具图', () => {
    const input = options();
    for (let index = 0; index < 5; index += 1) {
      const asset = videoAsset(`道具${index}`, 'prop');
      input.assets.push(asset);
      input.episode.executableUnits![1].assets.push({ id: asset.id, label: asset.name, status: 'USER_APPROVED', detail: '' });
    }
    input.episode.production![1].keyframeReferenceSource = referenceSource(buildProductionReferences({ unit: input.episode.executableUnits![1], cards: [input.episode.directing![1]], assets: input.assets, origin: input.origin }));
    expect(() => buildProductionVideoRequest(input)).toThrow('道具4');
  });
  it('装箱保留24秒镜头估时，不把复杂动作静默裁成15秒', () => {
    const episode = videoEpisode();
    episode.directing = [videoCard({ base: { ...videoCard().base, estSeconds: 24 } })];
    expect(buildExecutableUnits(episode, episode.executionTarget)[0].durationSeconds).toBe(24);
  });

  it('旧单元已裁时仍从镜头估时发现超长；单元超长也拒绝拍摄', () => {
    const input = options();
    input.episode.directing![1].base.estSeconds = 24;
    expect(() => buildProductionVideoRequest(input)).toThrow('请先规划长镜连续分段');
    input.episode.directing![1].base.estSeconds = 8;
    input.episode.executableUnits![1].durationSeconds = 24;
    expect(() => buildProductionVideoRequest(input)).toThrow('请先规划长镜连续分段');
  });

  it('真实视频请求拒绝未设计调度，不因静帧已确认而绕过', () => {
    const input = options();
    input.episode.directing![1].world.characters[0].gaze = '';
    expect(() => buildProductionVideoRequest(input)).toThrow('调度尚未设计');
  });

  it('改人物朝向后旧静帧不能继续拍，旧图无来源记录时也要求重生成', () => {
    const input = options();
    input.episode.directing![1].world.characters[0].facing = '背向摄影机，朝车轮';
    expect(() => buildProductionVideoRequest(input)).toThrow('重新生成并确认静帧');
    input.episode.production![1].keyframeSourcePrompt = buildKeyframePrompt([input.episode.directing![1]], '');
    expect(() => buildProductionVideoRequest(input)).not.toThrow();
    delete input.episode.production![1].keyframeSourcePrompt;
    expect(() => buildProductionVideoRequest(input)).toThrow('缺少镜头卡来源记录');
  });

  it('前段调度已改或后段图过期时不继承旧尾帧/收尾图，重生静帧也不能洗白旧Take', () => {
    const input = options();
    input.episode.directing![0].world.characters[0].gaze = '车筐内手机';
    input.episode.production![0].keyframeSourcePrompt = buildKeyframePrompt([input.episode.directing![0]], '');
    input.episode.directing![2].camera.cameraZone = '车筐上方俯拍';
    const frames = resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin);
    expect(frames.previousTail).toBeUndefined();
    expect(frames.lastFrameUrl).toBeUndefined();
    expect(() => buildProductionVideoRequest(input)).toThrow('生成并确认片段 3');
  });
  it('同场承接真实末帧，保留身份参考且对白绑定到对应Subject', () => {
    const payload = buildProductionVideoRequest(options());
    expect(payload.input.reference_image_urls).toEqual(['http://studio/tail1.png', 'http://studio/kf3.png', 'http://studio/林小满.png', 'http://studio/焦叔.png', 'http://studio/高架桥下.png']);
    expect(payload.input.prompt).toContain('<Subject 1> is 林小满 from <Picture 3>');
    expect(payload.input.prompt).toContain('<Subject 2> is 焦叔 from <Picture 4>');
    expect(payload.input.prompt).toContain('<Subject 2> (焦叔) (S1)');
    expect(payload.input.prompt).toContain('Already completed actions remain completed');
    expect(payload.input.prompt).toContain('<Picture 1> is the planned opening composition reference');
    expect(payload.input.prompt).toContain('<Picture 2> is the planned ending composition reference');
    expect(payload.input.prompt).not.toContain('过期缓存提示词');
    expect(payload.input.resolution).toBe('480p竖');
    expect(payload.metadata).toEqual({ product: 'comic', project_id: 'p', episode_id: 'e', shot_id: 'u2' });
    expect(Object.keys(payload.input).sort()).toEqual(['audio_policy', 'duration', 'prompt', 'reference_image_urls', 'resolution']);
  });

  it('商场段不继承桥下双人尾帧，不带下一场小店尾图，并保留正确电话对白', () => {
    const input = options();
    const source = videoCard();
    const mall = videoCard({ id: 'c2', index: 2, sceneId: 'mall', base: { ...source.base, location: '废弃商场外' },
      world: { ...source.world, characters: [{ ...source.world.characters[0], position: '商场门外', facing: '朝向入口', headFacing: '低头看手机', gaze: '手机屏幕', bodyState: '持手机站立' }] },
      event: { ...source.event, main: '她掀开警戒带钻进去，手电光扫过满地碎瓷砖。' },
      acting: { ...source.acting, dialog: [
        { speaker: '林小满（对着手机）', line: '喂？我到楼下了，你在几层？', tone: '' },
        { speaker: '手机（沙哑男声）', line: '地下一层，最里面那家店，门开着。', tone: '' },
      ] } });
    input.episode.directing![1] = mall;
    input.episode.production![1].keyframeSourcePrompt = buildKeyframePrompt([mall], '');
    input.episode.directing![2].sceneId = 'shop';
    input.episode.directing![2].base.location = '商场地下一层';
    input.episode.executableUnits![1].assets = [{ id: '小满', label: '林小满', detail: '', status: 'USER_APPROVED' }];
    input.episode.production![1].keyframeReferenceSource = referenceSource(buildProductionReferences({ unit: input.episode.executableUnits![1], cards: [mall], assets: input.assets, origin: input.origin }));
    input.episode.production![2].keyframeUrl = undefined;
    input.episode.production![2].keyframeStatus = 'none';
    const payload = buildProductionVideoRequest(input);
    expect(payload.input.reference_image_urls).toEqual(['http://studio/kf2.png', 'http://studio/林小满.png']);
    expect(payload.input.prompt).toContain('Visible subjects: <Subject 1> (林小满)');
    expect(payload.input.prompt).not.toContain('焦叔');
    expect(payload.input.prompt).not.toContain('上一片段计划尾态');
    expect(payload.input.prompt).toContain('says in an off-screen voiceover');
    const lines = [...payload.input.prompt.matchAll(/<d>\[Chinese\]([\s\S]*?)<\/d>/g)].map((match) => match[1]);
    expect(lines).toEqual(mall.acting.dialog.map((dialog) => dialog.line));
  });

  it('none 模式不继承上一段、不强求下一段静帧，单元覆盖优先于全局', () => {
    const input = options();
    input.episode.executableUnits![1].transitionMode = 'none';
    input.episode.production![2].keyframeStatus = 'none';
    const frames = resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin);
    expect(frames.previousTail).toBeUndefined();
    expect(frames.needsLastFrame).toBe(false);
    expect(buildProductionVideoRequest(input).input.reference_image_urls[0]).toBe('http://studio/kf2.png');
  });

  it('在场人物变化时不把上一镜额外人物带入，即使场景 id 相同', () => {
    const input = options();
    input.episode.directing![1].world.characters = [input.episode.directing![1].world.characters[0]];
    const frames = resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin);
    expect(frames.previousTail).toBeUndefined();
    expect(frames.firstFrameUrl).toBe('/kf2.png');
    expect(frames.lastFrameUrl).toBeUndefined();
  });

  it('同场下一段静帧未确认时拒绝提交；不能用 ready 充当 confirmed', () => {
    const input = options();
    input.episode.production![2].keyframeStatus = 'ready';
    expect(() => buildProductionVideoRequest(input)).toThrow('生成并确认片段 3');
  });

  it('缺少镜头卡时拒绝照发旧单元提示词，保留结构化导演编辑', () => {
    const input = options();
    input.episode.directing![1].acting.dialog[1].line = '我会小心。';
    expect(buildProductionVideoRequest(input).input.prompt).toContain('<d>[Chinese]我会小心。</d>');
    input.episode.directing = [];
    expect(() => buildProductionVideoRequest(input)).toThrow('缺少关联镜头卡');
  });

  it('去重截断后不引用不存在的素材编号，也不把起始图绑定为角色身份图', () => {
    const input = options();
    input.episode.production![0].takeStatus = 'candidate';
    input.assets[0].versions[0].imageUrl = '/kf2.png';
    for (const shot of input.episode.production!) shot.keyframeReferenceSource = referenceSource(buildProductionReferences({ unit: input.episode.executableUnits![1], cards: [input.episode.directing![1]], assets: input.assets, origin: input.origin }));
    const payload = buildProductionVideoRequest(input);
    expect(payload.input.reference_image_urls).toHaveLength(4);
    expect(payload.input.prompt).toContain('<Subject 1> is 林小满, identified by the opening composition');
    expect(payload.input.prompt).toContain('<Subject 2> is 焦叔 from <Picture 3>');
    expect(payload.input.prompt).not.toContain('<Picture 5>');
  });

  it('同场缺可信末帧时仍带身份/场景素材，不用计划状态冒充真实连续性', () => {
    const input = options();
    input.episode.production![0].tailFrameUrl = null;
    const payload = buildProductionVideoRequest(input);
    expect(payload.input.reference_image_urls).toEqual(['http://studio/kf2.png', 'http://studio/kf3.png', 'http://studio/林小满.png', 'http://studio/焦叔.png', 'http://studio/高架桥下.png']);
    expect(payload.input.prompt).toContain('<Subject 1> is 林小满 from <Picture 3>');
    expect(payload.input.prompt).not.toContain('Already completed actions remain completed');
  });

  it('角色资产文字身份随实际在场Subject提交，不带无关人物描述', () => {
    const input = options();
    input.assets[0].description = '年轻女性，灰外套';
    input.assets[1].description = '中年男性，蓝工装';
    input.assets.push({ ...videoAsset('路人'), description: '不在本镜的红衣人物' });
    const text = buildProductionVideoRequest(input).input.prompt;
    expect(text).toContain('林小满 (年轻女性，灰外套)');
    expect(text).toContain('焦叔 (中年男性，蓝工装)');
    expect(text).not.toContain('不在本镜的红衣人物');
  });

  it('未知场次、未采纳或缺尾帧都不猜上一段连续性', () => {
    const input = options();
    input.episode.directing![1].sceneId = '';
    expect(resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin).previousTail).toBeUndefined();
    input.episode.directing![1].sceneId = 'bridge';
    input.episode.production![0].takeStatus = 'candidate';
    expect(resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin).previousTail).toBeUndefined();
    input.episode.production![0].takeStatus = 'accepted';
    input.episode.production![0].tailFrameUrl = null;
    expect(resolveShotBoundaryFrames(input.episode, 'u2', 'first_last_frame', input.assets, input.origin).firstFrameUrl).toBe('/kf2.png');
  });

  it('末片段没有下一段依赖，首片段没有前段尾帧，空镜头 id 不越界', () => {
    const input = options();
    expect(resolveShotBoundaryFrames(input.episode, 'u1', 'first_last_frame', input.assets, input.origin).previousTail).toBeUndefined();
    expect(resolveShotBoundaryFrames(input.episode, 'u3', 'first_last_frame', input.assets, input.origin).needsLastFrame).toBe(false);
    expect(resolveShotBoundaryFrames(input.episode, 'missing', 'first_last_frame', input.assets, input.origin).firstFrameUrl).toBeUndefined();
    expect(() => buildProductionVideoRequest({ ...input, shotId: 'missing' })).toThrow('确认该片段');
  });
});


