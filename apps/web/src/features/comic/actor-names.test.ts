import { describe, expect, it } from 'vitest';
import { collectActorNames, isNonActorName, stripSpeakerNote } from './actor-names';
import type { ShotCard } from '@/types';

function shot(partial: { world?: string[]; dialog?: string[] }): ShotCard {
  return {
    id: 's1',
    index: 1,
    sceneId: 'sc1',
    sceneLabel: '场次 1-1',
    base: { storyTime: '', location: '', weather: '', ratio: '9:16', estSeconds: 3 },
    refs: { characters: [], scene: '', props: [], style: '', other: [] },
    world: {
      characters: (partial.world ?? []).map((name) => ({
        id: name, name, position: '', facing: '', headFacing: '', gaze: '', emotion: '正常', bodyState: '正常', costumeState: '正常',
      })),
      props: [],
      priorCause: '',
    },
    acting: { emotion: '正常', intensity: '', dialog: (partial.dialog ?? []).map((speaker) => ({ speaker, line: '……', tone: '' })) },
    camera: {},
    visual: {},
    status: 'USER_APPROVED',
  } as unknown as ShotCard;
}

describe('stripSpeakerNote', () => {
  it('去掉语气与媒介标注', () => {
    expect(stripSpeakerNote('铜钱（声音清晰）')).toBe('铜钱');
    expect(stripSpeakerNote('老周(叹气)')).toBe('老周');
    expect(stripSpeakerNote(' 陈默 ')).toBe('陈默');
  });
});

describe('isNonActorName', () => {
  it('旁白/系统提示不算角色', () => {
    expect(isNonActorName('旁白')).toBe(true);
    expect(isNonActorName('系统提示')).toBe(true);
    expect(isNonActorName('陈默')).toBe(false);
  });

  it('设备/媒介当说话人时不算角色', () => {
    // 「手机（沙哑男声）：……」= 电话另一头的人在说话，手机本身不是角色
    expect(isNonActorName('手机')).toBe(true);
    expect(isNonActorName('对讲机')).toBe(true);
    expect(isNonActorName('收音机')).toBe(true);
    expect(isNonActorName('林小满')).toBe(false);
  });
});

describe('collectActorNames', () => {
  it('仅电话/录音/门外声不建人像，明确在场者仍保留', () => {
    const card = shot({ world: ['林乔'], dialog: ['赵衡（电话声）', '林正', '门外人（门外声）', '林乔'] });
    card.acting.dialog[1].tone = '录音，画外音';
    expect(collectActorNames(card)).toEqual(['林乔']);
    card.world.characters.push({ ...card.world.characters[0], id: '赵衡', name: '赵衡' });
    expect(collectActorNames(card)).toEqual(['林乔', '赵衡']);
    expect(card.acting.dialog).toHaveLength(4);
  });
  it('在场者 ∪ 有台词的人，台词说话人带标注也能认出来', () => {
    expect(collectActorNames(shot({ world: ['陈默', '铜钱'], dialog: ['铜钱（声音清晰）', '老周（叹气）'] })))
      .toEqual(['陈默', '铜钱', '老周']);
  });

  it('手机等媒介有台词也不进角色表', () => {
    expect(collectActorNames(shot({ world: ['林小满'], dialog: ['手机（沙哑男声）', '林小满（对着手机）'] })))
      .toEqual(['林小满']);
  });

  it('已登记为道具的名字即使有台词也不当角色', () => {
    const isProp = (name: string) => name === '铜钱';
    expect(collectActorNames(shot({ world: ['陈默', '铜钱'], dialog: ['铜钱（声音清晰）'] }), () => false, isProp))
      .toEqual(['陈默']);
  });

  it('一镜里重复出现只算一次', () => {
    expect(collectActorNames(shot({ world: ['陈默'], dialog: ['陈默', '陈默（咬牙）'] }))).toEqual(['陈默']);
  });

  it('过滤旁白与群体角色', () => {
    const isGroup = (name: string) => name.includes('跟班');
    expect(collectActorNames(shot({ world: ['跟班甲'], dialog: ['旁白'] }), isGroup)).toEqual([]);
  });
});
