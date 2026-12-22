import { frameReferenceFixture } from '@/lib/__fixtures__/frame-reference';
import { strategyCameraWireFixture } from '@/lib/__fixtures__/strategy-camera';
import { bindStrategyLayout } from '@/lib/strategy-layout-reference';
import type { ShootingStrategy } from '@/types/shot-planning';
import { shotActionClaims } from '@/lib/shot-action-evidence';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { videoEpisode } from '@/lib/__fixtures__/video';
import { planningSources } from '@/lib/shot-planning';
import type { Episode } from '@/types';
import { StoryboardReadbackError } from '@/lib/storyboard-persistence';
const mocks = vi.hoisted(() => ({ run:vi.fn(), get:vi.fn(), persist:vi.fn(), load:vi.fn(), current:null as unknown }));
vi.mock('@/features/comic/useGatewayModels', () => ({ useStageModel: () => ({ code:'cloud' }) }));
vi.mock('@/lib/api/client', () => ({ api:{runModelTest:mocks.run, getEpisode:mocks.get} }));
vi.mock('@/lib/shot-planning-persistence', () => ({ persistShotPlanning:mocks.persist }));
vi.mock('@/stores/useEpisodeStore', () => ({useEpisodeStore:{getState:()=>({getEpisode:()=>mocks.current,loadFromServer:mocks.load})}}));
vi.mock('@/stores/useProjectStore', () => ({useProjectStore:{getState:()=>({getProject:()=>({aspectRatio:'16:9'})})}}));
import { useShotPlanning } from './useShotPlanning';
const source='第1集\n1-1 内 店铺 夜\n人物：甲\n△甲放下钥匙。\n甲：给你。';
const episode=()=>({...videoEpisode(),scriptDraft:source,interpretation:{...videoEpisode().interpretation!,directorInterpretation:{themeAndConflict:{theme:'试探',coreConflict:'递交物证'},keySceneFocus:[{scene:'1-1',directorIntent:'展示交付'}]}}});
const spatialLayout={geometryVersion:2 as const,siteSelection:'semantic-v5' as const,floorAreas:[{id:'floor',spaceId:'room',x:0,y:0,width:100,height:100,note:'设计地面'}],spaces:[{id:'room',name:'店铺',sceneIds:['ep-scene-1']}],anchors:[],assumptions:['空场景布局仅为草案']};
function response(){return {ok:true,run:{extracted:{'choices.0.message.content':JSON.stringify({shots:[{spatialRoute:{cameraSiteIds:['C5'],actors:[{name:'甲',presence:'onsite',openingSiteId:'A1',endingSiteId:'A1',sourceIds:[planningSources(source)[0].id],note:'原文放物'}],lookAtAnchorIds:[],note:'固定机位'},sourceIds:planningSources(source).map(s=>s.id),sourceLocations:planningSources(source).map(s=>({sourceId:s.id,sceneId:s.sceneId})),screenAction:'甲放下钥匙，然后说给你。',openingSceneId:'ep-scene-1',endSceneId:'ep-scene-1',narrativeBeat:'交付',purpose:'展示物证',audienceInfo:'甲交出钥匙',visualFocus:'手和钥匙',cutReason:'建立交付视点',durationSeconds:4,timingReason:'动作2秒对白2秒',camera:{shotSize:'近景',lens:'标准',movement:'固定',composition:'中心',cameraZone:'镜头朝东北',movePurpose:'看清落桌'}}]})}}};}
function actionChecks() {
 const body=JSON.parse(response().run.extracted['choices.0.message.content']);
 return shotActionClaims({...body,strategy:{coveragePlan:[{sourceIds:planningSources(source).map(s=>s.id),cutInReason:'建立视点',cameraStart:'桌侧',cameraEnd:'桌侧',route:'固定',occlusion:'手脸可见'}],scenes:[{sceneId:'ep-scene-1',viewpoint:'客观',informationOrder:'先放后说',performanceRhythm:'连续',coverage:'固定',cutPolicy:'必要才切'}]}}).map(c=>({claimId:c.id,verdict:'supported',sourceIds:c.allowedSourceIds.slice(0,1),reason:'手工核对的API夹具，非模型效果'}));
}
async function queueStages(strategy: unknown, review: unknown) {
 const shot=JSON.parse(response().run.extracted['choices.0.message.content']).shots[0];
 const blocking={groups:[{groupIndex:1,openingSceneId:shot.openingSceneId,endSceneId:shot.endSceneId,sourceLocations:shot.sourceLocations,actors:shot.spatialRoute.actors}]};
 const framing={groups:[{groupIndex:1,cameraSiteIds:shot.spatialRoute.cameraSiteIds,lookAtAnchorIds:shot.spatialRoute.lookAtAnchorIds,note:shot.spatialRoute.note,visibleCharacters:['甲'],openingView:{direction:'东北' as const,visibleCharacters:['甲']},endingView:{direction:'东北' as const,visibleCharacters:['甲']},camera:shot.camera}]};
 const {screenAction,narrativeBeat,purpose,audienceInfo,visualFocus,durationSeconds}=shot;
 const timingPlan={totalSeconds:durationSeconds,beats:[{sourceRange:[1,shot.sourceIds.length],startSeconds:0,endSeconds:durationSeconds}]};
 const details={version:'source-schedule-v1',groups:[{groupIndex:1,screenAction,narrativeBeat,purpose,audienceInfo,visualFocus,timingPlan}]};
 const withTiming = review as { actionChecks: unknown[] };
 withTiming.actionChecks.push({claimId:'shots.0.timingPlan.beats.0.reason:1',verdict:'supported',sourceIds:shot.sourceIds,reason:'测试夹具，按原文放物后说话'});
 const frameWire=JSON.parse(await frameReferenceFixture(source,strategy as ShootingStrategy,blocking,framing));
 const {siteSelection:_selection,...layout}=spatialLayout;
 const {spatialLayout:_layout,...wire}=strategyCameraWireFixture(strategy as ShootingStrategy,framing.groups);
 const layoutRef=(await bindStrategyLayout(spatialLayout)).reference;
 for(const value of [{version:'planning-layout-v1',spatialLayout:layout},{...wire,layoutRef},blocking,frameWire,details,withTiming])mocks.run.mockResolvedValueOnce({ok:true,run:{extracted:{'choices.0.message.content':JSON.stringify(value)}}});
}
beforeEach(()=>vi.resetAllMocks());
it('只生成1次候选，不替换镜头；并发点击去重，失败保存可复用已交付文本',async()=>{
 const ep=episode();mocks.current=ep;await queueStages({spatialLayout,coveragePlan:[{sourceIds:planningSources(source).map(s=>s.id),cutInReason:'建立视点',cameraStart:'桌侧',cameraEnd:'桌侧',route:'固定',occlusion:'手脸可见'}],scenes:[{sceneId:'ep-scene-1',viewpoint:'客观',informationOrder:'先放后说',performanceRhythm:'连续',coverage:'固定观察',cutPolicy:'只有视点变化才切'}]},{actionChecks:actionChecks(),shotChecks:[{shotIndex:1,sourceQuote:'甲放下钥匙。',expectedOpeningSceneId:'ep-scene-1',expectedEndSceneId:'ep-scene-1',cameraFeasible:true,stateConsistent:true,cutJustified:true,openingSpace:'店内',endingSpace:'店内',firstAction:'放钥匙',stateContinuity:'手到台面',cameraVisibility:'手脸可见',cutNecessity:'同镜'}],checks:['facts','orientation','props','sound','visibility','strategy'].map(category=>({category,passed:true,evidence:'S1手部动作与嘴部同时可见，连续不切'})),issues:[]});mocks.persist.mockRejectedValueOnce(new Error('回读未知')).mockResolvedValueOnce(undefined);
 const {result}=renderHook(()=>useShotPlanning(ep));
 await act(async()=>{await Promise.all([result.current.generate(),result.current.generate()]);});
 expect(mocks.run).toHaveBeenCalledTimes(6);expect(result.current.error).toContain('未知');
 await act(async()=>{await result.current.generate();});expect(mocks.run).toHaveBeenCalledTimes(6);
 expect(Object.keys(mocks.persist.mock.calls.at(-1)![1])).toEqual(['interpretation']);expect(result.current.error).toBe('');
});
it('提交保存未知后只回读恢复，不重复PATCH或模型调用',async()=>{
 const ep=episode(); mocks.current=ep;
 const strategy={spatialLayout,coveragePlan:[{sourceIds:planningSources(source).map(s=>s.id),cutInReason:'建立视点',cameraStart:'桌侧',cameraEnd:'桌侧',route:'固定',occlusion:'手脸可见'}],scenes:[{sceneId:'ep-scene-1',viewpoint:'客观',informationOrder:'先放后说',performanceRhythm:'连续',coverage:'固定',cutPolicy:'必要才切'}]};
 const review={actionChecks:actionChecks(),shotChecks:[{shotIndex:1,sourceQuote:'甲放下钥匙。',expectedOpeningSceneId:'ep-scene-1',expectedEndSceneId:'ep-scene-1',cameraFeasible:true,stateConsistent:true,cutJustified:true,openingSpace:'店内',endingSpace:'店内',firstAction:'放钥匙',stateContinuity:'留在台面',cameraVisibility:'无遮挡',cutNecessity:'开场'}],checks:['facts','orientation','props','sound','visibility','strategy'].map(category=>({category,passed:true,evidence:'S1核对动作后对白，手脸可见'})),issues:[]};
 await queueStages(strategy,review);
 mocks.persist.mockRejectedValueOnce(new StoryboardReadbackError('保存未知'));
 const {result}=renderHook(()=>useShotPlanning(ep));await act(async()=>{await result.current.generate();});expect(mocks.persist).toHaveBeenCalledTimes(1);
 mocks.get.mockResolvedValueOnce({interpretation:ep.interpretation});await act(async()=>{await result.current.generate();});expect(result.current.error).toContain('仅查询');
 mocks.get.mockResolvedValueOnce({interpretation:mocks.persist.mock.calls[0][1].interpretation});await act(async()=>{await result.current.generate();});expect(result.current.error).toBe('');expect(mocks.persist).toHaveBeenCalledTimes(1);expect(mocks.run).toHaveBeenCalledTimes(6);
});
it('无解读不收费；无效原文覆盖拒绝且不保存；网络失败不自动重发',async()=>{
 const ep:Episode={...episode(),interpretation:undefined};mocks.current=ep;
 const {result,rerender}=renderHook(({ep})=>useShotPlanning(ep),{initialProps:{ep}});
 await act(async()=>{await result.current.generate();});expect(mocks.run).not.toHaveBeenCalled();
 const next=episode();mocks.current=next;rerender({ep:next});mocks.run.mockResolvedValueOnce({ok:true,run:{extracted:{'choices.0.message.content':'{"shots":[]}'}}});
 await act(async()=>{await result.current.generate();});expect(mocks.persist).not.toHaveBeenCalled();
 mocks.run.mockRejectedValueOnce(new Error('提交未知'));await act(async()=>{await result.current.generate();});expect(mocks.run).toHaveBeenCalledTimes(2);
});



