import { describe, expect, it } from 'vitest';
import { assertCameraIntentEndpoints, assertOpeningView, assertEndingView, endingViewEvidence, explicitCameraPosition, openingViewEvidence, assertEndpointViewText, assertEndpointComposition, endpointCompositionEvidence, endpointCompositionText } from './shot-camera-contract';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

const layout: SceneSpatialLayout = { spaces: [{ id: 'lobby', name: '联合布景', sceneIds: ['s1', 's2'] }], anchors: [], assumptions: ['设计坐标'] };
function route(): ShotSpatialRoute {
  return { cameraPath: [{ x: 45, y: 65 }], lookAtAnchorIds: [], note: '连续摇转', actors: [
    { name: '顾遥', presence: 'onsite', openingSiteId: 'site-50-65', endingSiteId: 'site-50-45', sourceIds: ['f1'], note: '出门' },
    { name: '唐叔', presence: 'onsite', openingSiteId: 'site-50-75', endingSiteId: 'site-50-75', sourceIds: ['f1'], note: '原地' },
  ] };
}
describe('开拍时点与策略坐标契约', () => {
  it('明确两端均朝的文字同时核对双端，不只看最后标记', () => {
    const view = { direction: '北' as const, visibleCharacters: [] };
    expect(() => assertEndpointViewText({ cameraZone: '开拍和收尾镜头均朝北' }, view, view)).not.toThrow();
    expect(() => assertEndpointViewText({ cameraZone: '开拍和收尾镜头均朝北' }, { ...view, direction: '南' }, view)).toThrow('openingView');
    expect(() => assertEndpointViewText({ cameraZone: '开拍和收尾镜头均朝北' }, view, { ...view, direction: '南' })).toThrow('endingView');
  });

  it('真实C11摇转开拍唐叔前景偏右与东北轴相反，按瞬时点拒绝且不改模型输出', () => {
    const r = route(); r.cameraPath = [{ x: 40, y: 60 }];
    const opening = { direction: '东北' as const, visibleCharacters: ['顾遥', '唐叔'] }, ending = { direction: '东南' as const, visibleCharacters: ['顾遥'] };
    const fields = { composition: '开拍双人交接关系：唐叔在前景偏右，顾遥在唐叔南侧偏左；收尾顾遥在画面右侧。' }, before = JSON.stringify(fields);
    expect(() => assertEndpointComposition(layout, r, fields, opening, ending)).toThrow('开拍时点构图矛盾');
    expect(JSON.stringify(fields)).toBe(before);
    fields.composition = '开拍双人交接关系：唐叔在前景偏左，顾遥在画面右侧；收尾顾遥在画面右侧。';
    expect(() => assertEndpointComposition(layout, r, fields, opening, ending)).not.toThrow();
    const e = endpointCompositionEvidence(layout, r, opening, 'opening', fields);
    expect(e.evidence.targets.find(t => t.name === '唐叔')!.right[0]).toBeCloseTo(-3.5355339);
    fields.composition = '开拍唐叔在前景偏左，顾遥在画面右侧；收尾顾遥在画面左侧。';
    expect(() => assertEndpointComposition(layout, r, fields, opening, ending)).toThrow('收尾时点构图矛盾');
  });
  it('两端分别取相机首末点，不把过程、世界方位、相对人物或镜中画面强判为端点左右', () => {
    const r = route(); r.cameraPath = [{ x: 40, y: 60 }, { x: 60, y: 40 }];
    const opening = { direction: '东北' as const, visibleCharacters: ['顾遥'] }, ending = { direction: '西北' as const, visibleCharacters: ['顾遥'] };
    expect(() => assertEndpointComposition(layout, r, { composition: '开拍顾遥在画面右侧；收尾顾遥在画面左侧。' }, opening, ending)).not.toThrow();
    for (const composition of ['唐叔在画面右侧。', '开拍顾遥在唐叔南侧偏左。', '开拍顾遥在东北侧。', '开拍镜中唐叔在画面右侧。', '开拍构图建立，随后唐叔在画面右侧。']) {
      expect(() => assertEndpointComposition(layout, r, { composition }, opening)).not.toThrow();
    }
    for (const cameraZone of ['倒置摄影', '鱼眼', '垂直顶拍', '镜中反射']) {
      const fields = { composition: '开拍顾遥在画面左侧。', cameraZone };
      expect(() => assertEndpointComposition(layout, r, fields, opening)).not.toThrow();
      expect(endpointCompositionEvidence(layout, r, opening, 'opening', fields).evidence.direction.status).toBe('unsupported');
    }
    expect(endpointCompositionText('开拍甲在画面左侧，乙在画面右侧。随后甲在画面右侧；收尾乙在画面左侧。', 'opening')).toBe('开拍甲在画面左侧，乙在画面右侧');
    expect(() => assertEndpointComposition(layout, r, { composition: '开拍顾遥在画面左侧。' })).not.toThrow(); // Legacy lacks endpoints.
  });
  it('真实收尾西北/西偏北冲突在摄影阶段被拒绝，未自动替换模型文字', () => {
    const fields = { cameraZone: '镜头朝西北；收尾随顾遥南行连续摇向西偏北', note: '开拍光轴朝西北' };
    const view = { direction: '西北' as const, visibleCharacters: ['顾遥'] }, before = JSON.stringify(fields);
    expect(() => assertEndpointViewText(fields, view, view)).toThrow('endingView.西北');
    expect(JSON.stringify(fields)).toBe(before);
    expect(() => assertEndpointViewText({ cameraZone: '开拍镜头朝正西北；收尾光轴朝西偏北' }, view, { ...view, direction: '西偏北' })).not.toThrow();
  });
  it('逐字段检查明确时点，不把人物朝向/中间摇转/否定方向当端点轴', () => {
    const view = { direction: '东' as const, visibleCharacters: [] };
    expect(() => assertEndpointViewText({ composition: '起始镜头朝西' }, view, view)).toThrow('openingView');
    expect(() => assertEndpointViewText({ note: '结束时光轴朝西' }, view, view)).toThrow('endingView');
    expect(() => assertEndpointViewText({ note: '收尾顾遥朝西；中间镜头朝西；收尾不是镜头朝西；开拍镜头朝东，随后摇向西，再回东' }, view, view)).not.toThrow();
    expect(() => assertEndpointViewText({ note: '收尾镜头朝东略偏北' }, view, view)).not.toThrow(); // Unrecognized prose is not geometry evidence.
    expect(() => assertEndpointViewText({ note: '收尾镜头朝西' })).not.toThrow(); // Legacy has no endpoint contract.
  });
  it('收尾按相机末点与人物终点，不借开拍或其他相机点洗白；前半平面不冒充FOV通过', () => {
    const r = route(); r.cameraPath = [{ x: 60, y: 45 }, { x: 30, y: 20 }];
    r.actors![0].endingSiteId = 'site-50-15';
    const before = JSON.stringify(r);
    expect(() => assertEndingView(layout, r, { direction: '北', visibleCharacters: ['顾遥'] })).toThrow('收尾时点');
    expect(() => assertEndingView(layout, r, { direction: '北偏东', visibleCharacters: ['顾遥'] })).not.toThrow();
    const evidence = endingViewEvidence(layout, r, { direction: '北偏东', visibleCharacters: ['顾遥'] });
    expect(evidence.cameraPath).toEqual([{ x: 30, y: 20 }]);
    expect(evidence.targets.find(t => t.name === '顾遥')!.points).toEqual([{ x: 50, y: 15 }, { x: 50, y: 15 }]);
    expect(JSON.stringify(r)).toBe(before);
    r.actors![0].presence = 'leaves'; delete r.actors![0].endingSiteId;
    expect(() => assertEndingView(layout, r, { direction: '东', visibleCharacters: ['顾遥'] })).toThrow('已离场');
  });
  it('真实反例：东南光轴后方唐叔不能开拍入画，改东只通过前半平面且不改坐标', () => {
    const r = route(), before = JSON.stringify(r), opening = { direction: '东南' as const, visibleCharacters: ['顾遥', '唐叔'] };
    const evidence = openingViewEvidence(layout, r, opening);
    expect(evidence.targets.find(t => t.name === '唐叔')!.forward[1]).toBeCloseTo(-3.5355339);
    expect(() => assertOpeningView(layout, r, opening)).toThrow('开拍时点取景矛盾');
    expect(() => assertOpeningView(layout, r, { ...opening, direction: '东' })).not.toThrow();
    expect(JSON.stringify(r)).toBe(before);
  });
  it('开拍只用相机首点和人物起点，末点进入光轴不能洗白开拍背面', () => {
    const r = route(); r.cameraPath.push({ x: 80, y: 20 }); r.actors![1].endingSiteId = 'site-50-40';
    expect(() => assertOpeningView(layout, r, { direction: '东南', visibleCharacters: ['唐叔'] })).toThrow('唐叔');
    expect(() => assertOpeningView(layout, r, { direction: '东南', visibleCharacters: ['顾遥'] })).not.toThrow();
    r.actors![0].presence = 'enters'; delete r.actors![0].openingSiteId;
    expect(() => assertOpeningView(layout, r, { direction: '东南', visibleCharacters: ['顾遥'] })).toThrow('尚未入场');
    expect(() => assertOpeningView(layout, r, { direction: '东南', visibleCharacters: [] })).not.toThrow();
  });
  it('策略明确起止与实际点逐项比较，拒绝真实C5漂移且不自动移回', () => {
    const group = { sourceIds: ['f1'], cutInReason: '切入', cameraStart: '取坐标x=30,y=20，光轴朝东北，人物x=50,y=45', cameraEnd: '机位保持x=30,y=20', route: '固定', occlusion: '待复核' };
    const path = [{ x: 30, y: 10 }], before = JSON.stringify(path);
    expect(() => assertCameraIntentEndpoints(group, path, 2)).toThrow('strategy_conflict');
    expect(JSON.stringify(path)).toBe(before);
    expect(() => assertCameraIntentEndpoints(group, [{ x: 30, y: 20 }], 2)).not.toThrow();
    expect(() => assertCameraIntentEndpoints({ ...group, cameraStart: '西南侧' }, [{ x: 0, y: 0 }, { x: 30, y: 20 }], 2)).not.toThrow();
    expect(() => assertCameraIntentEndpoints({ ...group, cameraStart: '机位坐标(0,0)' }, [{ x: 0, y: 0 }, { x: 30, y: 10 }], 2)).toThrow('cameraEnd');
  });
  it('只识别带标签明确数字，不从朝向、焦段、任意文字猜坐标', () => {
    expect(explicitCameraPosition('取坐标x=45,y=65')).toEqual({ x: 45, y: 65 });
    expect(explicitCameraPosition('相机坐标（-0.5，20.25）')).toEqual({ x: -0.5, y: 20.25 });
    expect(explicitCameraPosition('机位(40,60)，唐叔(50,75)')).toEqual({ x: 40, y: 60 });
    for (const text of ['35mm，朝东北', '西南侧', '顾遥x=50,y=65', '大约坐标东30北20']) expect(explicitCameraPosition(text)).toBeUndefined();
  });
});
