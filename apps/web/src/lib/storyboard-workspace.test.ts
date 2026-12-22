import { describe, expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { compositionToken, cutReviewToken, shotReviewToken } from './storyboard-review';
import { adjacentShot, workspaceReview, storyboardTaskLabel, storyboardRailFrame, generationStatus } from './storyboard-workspace';
import type { ShotCard } from '@/types';
function approved(next?: ShotCard) {
  const card = videoCard();
  const frame = { assetId: 'a', url: '/a', sha256: 'a', name: '图' };
  card.storyboardReview = { revisions: [{ id: 'v1', createdAt: 0, reason: '测试', shotToken: shotReviewToken(card, '原文'), start: frame, end: frame }] };
  card.storyboardReview.facts = { token: shotReviewToken(card, '原文'), approvedAt: 0 };
  card.storyboardReview.composition = { token: compositionToken(card, '原文'), approvedAt: 0 };
  if (next) card.storyboardReview.outgoingCut = { token: cutReviewToken(card, next, '原文')!, approvedAt: 0 };
  return card;
}
describe('分镜工作台进度与真实审核', () => {
  it('未发布任务显示真实状态，ready为待提交，不能冒充已完成或已审核', () => {
    const card=approved();
    card.storyboardReview!.generation={id:'g',createdAt:1,shotToken:shotReviewToken(card,'原文'),modelCode:'cloud',aspectRatio:'16:9',style:'2D',reason:'test',references:[],missingReferences:[],start:{requestId:'s',prompt:'',status:'succeeded',frame:card.storyboardReview!.revisions[0].start},end:{requestId:'e',prompt:'',status:'running'}};
    const g=card.storyboardReview!.generation!;
    for(const [state,label] of [['running','生成中'],['submitting','提交中'],['unknown','提交未知'],['failed','生成失败'],['ready','待继续生成'],['succeeded','待保存版本']] as const){g.end.status=state;expect(storyboardTaskLabel(card,'原文')).toBe(label);expect(workspaceReview(card,undefined,'原文',()=>true).approved).toBe(false);}
    expect(generationStatus.ready).toBe('待提交');
    g.published=true;expect(storyboardTaskLabel(card,'原文')).toBeUndefined();expect(workspaceReview(card,undefined,'原文',()=>true).approved).toBe(true);
  });
  it('已有旧版仍显示旧缩略图，无旧版可展示已交付start；失效任务不显示新start', () => {
    const card=approved();const frame=card.storyboardReview!.revisions[0].start;
    card.storyboardReview!.generation={id:'g',createdAt:1,shotToken:shotReviewToken(card,'原文'),modelCode:'cloud',aspectRatio:'16:9',style:'2D',reason:'test',references:[],missingReferences:[],start:{requestId:'s',prompt:'',status:'succeeded',frame:{...frame,assetId:'new'}},end:{requestId:'e',prompt:'',status:'running'}};
    expect(storyboardRailFrame(card,'原文')).toEqual(frame);
    card.storyboardReview!.revisions=[];expect(storyboardRailFrame(card,'原文')?.assetId).toBe('new');
    expect(storyboardRailFrame(card,'新原文')).toBeUndefined();expect(storyboardTaskLabel(card,'新原文')).toBe('旧任务待核对');
  });
  it('跨空间终点与紧邻后镜起点相同也要核对切点，不能按开拍场次跳过', () => {
    const card = videoCard({ refs: { ...videoCard().refs, endScene: '街口' } });
    const next = videoCard({ id: 'next', sceneId: 'street', refs: { ...videoCard().refs, scene: '街口' } });
    expect(adjacentShot([card, next], card)).toBe(next);
    expect(cutReviewToken(card, next, '原文')).toBeTruthy();
    expect(workspaceReview(card, next, '原文', () => true).cutReady).toBe(false);
    next.refs.scene = '另一场';
    expect(adjacentShot([card, next], card)).toBeUndefined();
  });
  it('旧USER_APPROVED且无图不计入画面通过', () => {
    const card = videoCard({ status: 'USER_APPROVED' });
    expect(workspaceReview(card, undefined, '原文', () => true).approved).toBe(false);
  });
  it('场尾完整核对可通过，未设计调度不能通过', () => {
    const card = approved();
    expect(workspaceReview(card, undefined, '原文', () => true).approved).toBe(true);
    card.world.characters[0].facing = '';
    expect(workspaceReview(card, undefined, '原文', () => true).approved).toBe(false);
  });
  it('缺结束图、图过期、源文变更、缺原文均不可通过', () => {
    const card = approved();
    expect(workspaceReview(card, undefined, '原文', () => false).approved).toBe(false);
    expect(workspaceReview(card, undefined, '新原文', () => true).approved).toBe(false);
    expect(workspaceReview(card, undefined, '', () => true).approved).toBe(false);
    card.storyboardReview!.revisions[0].end = undefined;
    expect(workspaceReview(card, undefined, '原文', () => true).frameReady).toBe(false);
  });
  it('同场下一镜缺图或过期不能放行切点；更新下一镜会使旧切点失效', () => {
    const next = approved(); next.id = 'next';
    const card = approved(next);
    expect(workspaceReview(card, next, '原文', () => true).approved).toBe(true);
    expect(workspaceReview(card, next, '原文', item => item.id !== 'next').approved).toBe(false);
    next.storyboardReview!.revisions[0].id = 'v2';
    expect(workspaceReview(card, next, '原文', () => true).approved).toBe(false);
    next.storyboardReview!.revisions = [];
    expect(workspaceReview(card, next, '原文', () => true).cutReady).toBe(false);
  });
  it('退回项保持可见且不计入通过', () => {
    const card = approved();
    card.storyboardReview!.facts = { ...card.storyboardReview!.facts!, status: 'rejected', reason: '动作不对' };
    expect(workspaceReview(card, undefined, '原文', () => true)).toMatchObject({ approved: false, label: '待修改' });
  });
  it('按剪辑顺序判断场尾，禁止跳过换场找同场镜', () => {
    const first = videoCard({ id: 'first' });
    const other = videoCard({ id: 'other', sceneId: 'other' });
    const last = videoCard({ id: 'last' });
    expect(adjacentShot([first, other, last], first)).toBeUndefined();
    expect(adjacentShot([first, last], first)?.id).toBe('last');
    expect(adjacentShot([first, last], last)).toBeUndefined();
  });
});
