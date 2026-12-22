import { describe, expect, it } from 'vitest';
import { buildProductionReferences, referenceSource } from './production-references';
import { videoAsset, videoCard, videoUnit } from './__fixtures__/video';
import { buildExecutableUnits } from '@/mocks/directing';
import { videoEpisode } from './__fixtures__/video';

function setup() {
  const card = videoCard();
  card.world.props = [{ name: '送洗收据', holder: '林小满', position: '手中', state: '正面朝上', intact: '褶皱' }];
  return { unit: videoUnit('u1', 'c1'), cards: [card], assets: [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene'), videoAsset('送洗收据', 'prop')], origin: 'http://studio' };
}

describe('生产参考来源预检', () => {
  it('实际装箱产物直接使用精确资产名，旧包装标签仍精确解析', () => {
    const episode = videoEpisode();
    const unit = buildExecutableUnits(episode, episode.executionTarget)[0];
    expect(unit.assets.map(ref => ref.label)).toEqual(['林小满', '焦叔', '高架桥下']);
    const assets = [videoAsset('林小满'), videoAsset('焦叔'), videoAsset('高架桥下', 'scene')];
    expect(buildProductionReferences({ unit, cards: [episode.directing![0]], assets, origin: 'http://studio' })).toHaveLength(3);
    unit.assets[0].label = '角色四视图「林小满」';
    unit.assets[1].label = '角色四视图「焦叔」';
    unit.assets[2].label = '场景母版「高架桥下」';
    expect(buildProductionReferences({ unit, cards: [episode.directing![0]], assets, origin: 'http://studio' })).toHaveLength(3);
    unit.assets[0].label = '角色四视图「林小满」副本';
    expect(() => buildProductionReferences({ unit, cards: [episode.directing![0]], assets, origin: 'http://studio' })).toThrow('缺少精确匹配');
  });
  it('本镜收据未装入单元时仍校验，缺图不以人物/场景图替代', () => {
    const input = setup();
    input.assets.pop();
    expect(() => buildProductionReferences(input)).toThrow('送洗收据');
    input.assets.push(videoAsset('送洗收据', 'prop', ''));
    expect(() => buildProductionReferences(input)).toThrow('参考图');
  });
  it('精确匹配，不把蓝色原件或新回执当收据，同名多项拒绝', () => {
    const input = setup();
    input.assets[3].name = '送洗收据副本';
    expect(() => buildProductionReferences(input)).toThrow('送洗收据');
    input.assets[3].name = '送洗收据';
    input.assets.push({ ...input.assets[3], id: 'duplicate' });
    expect(() => buildProductionReferences(input)).toThrow('多个');
  });
  it('草案、过期、版本缺失、占位参考均在提交前拒绝', () => {
    for (const change of [
      (input: ReturnType<typeof setup>) => { input.assets[3].status = 'DRAFT'; },
      (input: ReturnType<typeof setup>) => { input.assets[3].stale = true; },
      (input: ReturnType<typeof setup>) => { input.assets[3].versions = []; },
      (input: ReturnType<typeof setup>) => { input.assets[3].versions[0].imageUrl = '/placeholders/p03.jpg'; },
      (input: ReturnType<typeof setup>) => { input.assets[3].versions[0].imageUrl = '/placeholders/p03.jpg?cached=1'; },
    ]) {
      const input = setup();
      change(input);
      expect(() => buildProductionReferences(input)).toThrow();
    }
  });
  it('显式资产身份可消除同名歧义，悬空绑定不能退回名称猜测', () => {
    const input = setup();
    input.assets.push({ ...input.assets[3], id: 'duplicate' });
    input.unit.assets.push({ id: 'ref', assetId: input.assets[3].id, label: '送洗收据', detail: '', status: 'USER_APPROVED' });
    expect(buildProductionReferences(input).at(-1)?.assetId).toBe(input.assets[3].id);
    input.unit.assets.at(-1)!.assetId = 'missing';
    expect(() => buildProductionReferences(input)).toThrow('送洗收据');
  });
  it('来源包括版本/版本摘要/URL；快捷URL不能绕过版本，改变摘要能识别', () => {
    const input = setup();
    const first = buildProductionReferences(input);
    input.assets[3].imageUrl = '/other.png';
    expect(buildProductionReferences(input)).toEqual(first);
    input.assets[3].versions[0].sha256 = 'changed';
    expect(referenceSource(buildProductionReferences(input))).not.toBe(referenceSource(first));
  });
  it('超过图数限额时指出丢失参考，不静默裁掉道具', () => {
    const input = setup();
    expect(() => buildProductionReferences({ ...input, limit: 3 })).toThrow('送洗收据');
  });
});
