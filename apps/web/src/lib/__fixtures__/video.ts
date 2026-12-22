import type { Asset, Episode, Shot, ShotCard, UnitItem } from '@/types';
import { buildProductionReferences, referenceSource } from '@/lib/production-references';
import { buildKeyframePrompt } from '@/lib/keyframe-prompt';

export function videoCard(patch: Partial<ShotCard> = {}): ShotCard {
  return {
    id: 'c1', index: 1, sceneId: 'bridge', sceneLabel: '高架桥下', status: 'USER_APPROVED',
    base: { storyTime: '夜', location: '高架桥下', weather: '雨', ratio: '9:16', estSeconds: 8 },
    refs: { characters: ['林小满', '焦叔'], scene: '高架桥下', props: [], style: '', other: [] },
    world: {
      characters: ['林小满', '焦叔'].map((name, index) => ({ id: name, name, position: index ? '车后轮右侧' : '车前轮左侧', facing: index ? '面向画左车轮' : '面向画右焦叔', headFacing: index ? '低头朝车轮' : '转头朝焦叔', gaze: index ? '后轮螺丝' : '焦叔', emotion: '', bodyState: index ? '蹲在车轮旁' : '扶住车把站立', costumeState: '' })),
      props: [], sceneState: '', timeState: '', weatherState: '', lightingState: '', priorCause: '',
    },
    event: { main: '他拧紧最后一颗螺丝，抬手在小满的车把上拍了拍。', trigger: '', steps: [], complete: '', endPose: '' },
    acting: { characterId: '焦叔', emotion: '', intensity: '', expression: '', breathing: '', gaze: '', dialog: [
      { speaker: '焦叔', line: '零点以后别往东边老商场跑，那边拆了一半，导航都绕。', tone: '' },
      { speaker: '林小满（笑）', line: '有单就跑，谁跟钱过不去。', tone: '' },
    ] },
    camera: { shotSize: '近景', composition: '三分', lens: '标准', movement: '固定机位', movePurpose: '', cameraZone: '车把前方' },
    visual: { keyLight: '灯光', quality: '柔光', colorTemp: '冷', overallTone: '雨夜', weatherFx: '' },
    audio: { ambient: '雨声', sfx: '动作音效（待导演补充）', sync: '' },
    causal: { priorNeeded: '', outcome: '', nextAffect: '', irreversible: [], endState: '人物停留在车旁' },
    checklist: [], ...patch,
  };
}

export function videoUnit(id: string, cardId: string): UnitItem {
  return { id, label: id, shotIds: [cardId], shotCount: 1, durationSeconds: 8, coverage: '',
    continuity: { in: '上一片段计划尾态', out: '' }, exitState: '',
    assets: ['林小满', '焦叔', '高架桥下'].map((name) => ({ id: name, label: name, detail: '', status: 'USER_APPROVED' })),
    prompt: { text: '过期缓存提示词', status: 'USER_APPROVED' } };
}

export function videoAsset(name: string, kind: Asset['kind'] = 'character', url = `/${name}.png`): Asset {
  return { id: name, projectId: 'p', episodeId: 'e', kind, name, description: '', scope: 'episode',
    currentVersion: 1, versions: [{ version: 1, imageUrl: url, sha256: 'fixture-revision-1', prompt: '', negativePrompt: '', status: 'USER_APPROVED', createdAt: 0 }], imageUrl: url, prompt: '', negativePrompt: '', status: 'USER_APPROVED',
    model: '', stale: false, createdAt: 0 };
}

export function videoEpisode(): Episode {
  const directing = [1, 2, 3].map((index) => videoCard({ id: `c${index}`, index }));
  const shots: Shot[] = [1, 2, 3].map((index) => ({ id: `u${index}`, index, sceneLabel: '', shotType: '', content: '', unitPrompt: '过期缓存提示词',
    takeStatus: index === 1 ? 'accepted' : 'none', keyframeStatus: 'confirmed', keyframeUrl: `/kf${index}.png`, tailFrameUrl: `/tail${index}.png`, keyframeSourcePrompt: buildKeyframePrompt([directing[index - 1]], ''), takeKeyframeSourcePrompt: buildKeyframePrompt([directing[index - 1]], '') }));
  const source = referenceSource(buildProductionReferences({ unit: videoUnit('u1', 'c1'), cards: [directing[0]], assets: [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')], origin: 'http://studio' }));
  for (const shot of shots) { shot.keyframeReferenceSource = source; shot.takeReferenceSource = source; }
  return { id: 'e', projectId: 'p', index: 1, title: '', summary: '', sourceSpan: { start: 0, end: 0 }, stage: 'production', status: 'in_work',
    counts: { scenes: 1, characters: 2, pendingReview: 0 }, createdAt: 0,
    production: shots,
    directing,
    executableUnits: [1, 2, 3].map((index) => videoUnit(`u${index}`, `c${index}`)),
    executionTarget: { model: 'H3', modelCode: 'h3-video-ref', confirmed: true, deliveryMethod: 'model', maxUnitSeconds: 15, transitionMode: 'first_last_frame' } };
}
