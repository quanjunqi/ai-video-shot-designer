import { describe, expect, it } from 'vitest';
import { assertSpatialView, spatialViewDiagnostics, spatialViewEvidence, spatialViewOptions } from './scene-view';
import type { SceneSpatialLayout } from './scene-spatial';
import type { PlannedShot } from '@/types/shot-planning';

const layout = (): SceneSpatialLayout => ({ spaces: [{ id: 'shop', name: '店', sceneIds: ['s1'] }], anchors: [{ id: 'door', name: '南门洞', spaceId: 'shop', kind: 'portal', x: 40, y: 0, width: 20, height: 6, blocksSight: false, provenance: 'design', sourceIds: [], note: '设计' }], assumptions: ['设计尺度'] });
const shot = (): PlannedShot => ({ sourceIds: ['f1'], openingSceneId: 's1', endSceneId: 's1', narrativeBeat: '观察', purpose: '看人', audienceInfo: '人物反应', visualFocus: '面部', cutReason: '建立', durationSeconds: 4, timingReason: '动作', screenAction: '门洞在画面右上方入画。',
  camera: { shotSize: '中景', lens: '35mm', movement: '固定', composition: '人物与门洞', cameraZone: '桌侧，镜头朝北偏东', movePurpose: '观察' }, spatialRoute: { cameraPath: [{ x: 20, y: 50 }], actors: [], lookAtAnchorIds: [], note: '保持固定' } });

describe('世界坐标与镜头光轴的保守一致性', () => {
  it('明确镜头均朝与朝是同一固定方向，不缺失也不忽略相反方向', () => {
    const s = shot(); s.camera.cameraZone = '开拍和收尾镜头均朝北'; s.screenAction = '';
    expect(spatialViewEvidence(layout(), s).direction.status).toBe('explicit');
    s.camera.cameraZone += '；摄影机朝南';
    expect(spatialViewEvidence(layout(), s).direction.status).toBe('ambiguous');
  });

  it('明确画面省略谓语及中偏左右同样核对，不把左手当构图', () => {
    const s = shot(); s.camera.cameraZone = '镜头朝北'; s.screenAction = '';
    s.spatialRoute!.cameraPath = [{ x: 45, y: 5 }];
    s.spatialRoute!.actors = [{ name: '甲', presence: 'onsite', openingSiteId: 'site-50-45', endingSiteId: 'site-50-45', sourceIds: ['f1'], note: '站定' }];
    for (const description of ['甲画面左侧偏前景', '甲在画面中偏左', '甲在画面中心偏左']) {
      s.camera.composition = description;
      expect(() => assertSpatialView(layout(), s)).toThrow('左右声明');
      s.camera.composition = description.replace('左', '右');
      expect(() => assertSpatialView(layout(), s)).not.toThrow();
    }
    s.camera.composition = '甲左手持伞';
    expect(spatialViewEvidence(layout(), s).targets.find(t => t.name === '甲')?.sides).toEqual([]);
  });

  it('反向取景提供同点位方向及左右依据，不修改镜头；跨轴不伪造固定左右', () => {
    const s = shot(); s.camera.cameraZone = '镜头朝东北'; s.screenAction = '甲在画面右侧可见。';
    s.spatialRoute!.cameraPath = [{ x: 40, y: 60 }];
    s.spatialRoute!.actors = [{ name: '甲', presence: 'onsite', openingSiteId: 'site-50-45', endingSiteId: 'site-40-35', sourceIds: ['f1'], note: '走向南侧' }];
    const before = JSON.stringify(s), options = spatialViewOptions(layout(), s);
    expect(options.find(o => o.direction === '南')).toEqual({ direction: '南', targets: [{ name: '甲', side: '跨轴或轴上' }] });
    expect(options.find(o => o.direction === '东南')!.targets).toEqual([{ name: '甲', side: '右' }]);
    expect(options.some(o => o.direction === '东北')).toBe(false);
    expect(spatialViewDiagnostics(layout(), s).join('；')).toContain('同点位取景核对');
    expect(JSON.stringify(s)).toBe(before);
    s.spatialRoute!.actors[0].endingSiteId = 'site-40-85';
    s.spatialRoute!.actors[0].openingSiteId = 'site-40-35';
    expect(spatialViewOptions(layout(), s)).toEqual([]);
  });
  it('缺少方向/路径、旋转、反射不提供固定轴备选', () => {
    const s = shot();
    for (const movement of ['横摇', '环绕']) { s.camera.movement = movement; expect(spatialViewOptions(layout(), s)).toEqual([]); }
    s.camera.movement = '固定'; s.screenAction = '镜中门洞可见。'; expect(spatialViewOptions(layout(), s)).toEqual([]);
    s.screenAction = '门洞可见。'; s.camera.cameraZone = '门侧'; expect(spatialViewOptions(layout(), s)).toEqual([]);
    s.camera.cameraZone = '镜头朝北'; s.spatialRoute!.cameraPath = []; expect(spatialViewOptions(layout(), s)).toEqual([]);
  });
  it('相反两侧目标无共同全点前侧方向，反馈仍逐目标给依据，不宣称不可拍', () => {
    const s = shot(); s.camera.cameraZone = '镜头朝北'; s.screenAction = '甲可见。乙可见。';
    s.spatialRoute!.cameraPath = [{ x: 50, y: 50 }];
    s.spatialRoute!.actors = [25, 75].map((y, i) => ({ name: i ? '乙' : '甲', presence: 'onsite', openingSiteId: `site-50-${y}`, endingSiteId: `site-50-${y}`, sourceIds: ['f1'], note: '站定' }));
    expect(spatialViewOptions(layout(), s)).toEqual([]);
    expect(spatialViewOptions(layout(), s, ['甲']).map(o => o.direction)).toContain('南');
    expect(spatialViewOptions(layout(), s, ['乙']).map(o => o.direction)).toContain('北');
    const feedback = spatialViewDiagnostics(layout(), s).join('；');
    expect(feedback).toContain('perTarget'); expect(feedback).toContain('退回策略');
    expect(feedback).toContain('"name":"甲"'); expect(feedback).toContain('"name":"乙"');
  });
  it('较长人物名不错误指向名字子串对应的另一个人', () => {
    const s = shot(); s.camera.cameraZone = '镜头朝东'; s.screenAction = '林杉父亲面部可见。';
    s.spatialRoute!.cameraPath = [{ x: 50, y: 50 }];
    s.spatialRoute!.actors = ['林杉', '林杉父亲'].map((name, i) => ({ name, presence: 'onsite', openingSiteId: `site-${i ? 75 : 25}-50`, endingSiteId: `site-${i ? 75 : 25}-50`, sourceIds: ['f1'], note: '站立' }));
    expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
    expect(spatialViewEvidence(layout(), s).targets.find(t => t.name === '林杉')!.claimed).toBe(false);
  });
  it('明确向北拍身后南门拒绝，门洞唯一别名可用，改为画外或真实朝南可成立', () => {
    expect(() => assertSpatialView(layout(), shot())).toThrow('背面');
    const s = shot(); s.screenAction = '门洞不入画，人物可见。';
    expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
    s.screenAction = '门洞可见。'; s.camera.cameraZone = '镜头朝南';
    expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
  });
  it('向东拍西侧人物拒绝，人物真实移动后可进入前方则不倒推全程看不见', () => {
    const s = shot(); s.camera.cameraZone = '镜头朝东偏北'; s.screenAction = '甲面部可见。';
    s.spatialRoute!.cameraPath = [{ x: 50, y: 50 }];
    s.spatialRoute!.actors = [{ name: '甲', presence: 'onsite', openingSiteId: 'site-25-50', endingSiteId: 'site-25-50', sourceIds: ['f1'], note: '站立' }];
    expect(() => assertSpatialView(layout(), s)).toThrow('甲');
    const message = spatialViewDiagnostics(layout(), s).join('；');
    expect(message).toContain('相机路径坐标[{"x":50,"y":50}]');
    expect(message).toContain('世界方位["西"]');
    s.spatialRoute!.actors[0].endingSiteId = 'site-75-50';
    expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
  });
  it('画面左右按光轴投影，向南时世界东在画面左；同世界象限也可左右分开', () => {
    const s = shot(); s.camera.cameraZone = '镜头朝南'; s.screenAction = '甲在画面右侧可见。';
    s.spatialRoute!.cameraPath = [{ x: 50, y: 50 }];
    s.spatialRoute!.actors = [{ name: '甲', presence: 'onsite', openingSiteId: 'site-75-25', endingSiteId: 'site-75-25', sourceIds: ['f1'], note: '站立' }];
    expect(() => assertSpatialView(layout(), s)).toThrow('左右');
    s.screenAction = '甲在画面左侧可见。'; expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
    s.screenAction = '画面右侧为甲。'; expect(() => assertSpatialView(layout(), s)).toThrow('左右');
    s.screenAction = '画面左侧为甲。'; expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
    s.camera.cameraZone = '镜头朝东北'; s.screenAction = '甲可见。';
    s.spatialRoute!.actors[0].openingSiteId = 'site-60-90'; s.spatialRoute!.actors[0].endingSiteId = 'site-90-60';
    const e = spatialViewEvidence(layout(), s).targets.find(t => t.name === '甲')!;
    expect(e.right[0]).toBeLessThan(0); expect(e.right[1]).toBeGreaterThan(0);
  });
  it('未明示、转向、多义、顶拍及镜中呈现不装作已解算；人物朝向不冒充相机朝向', () => {
    for (const zone of ['桌南侧', '甲身体朝北', '镜头朝北，镜头朝南', '镜头朝北，垂直顶拍']) {
      const s = shot(); s.camera.cameraZone = zone;
      expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
      expect(spatialViewEvidence(layout(), s).direction.status).not.toBe('explicit');
    }
    const s = shot(); s.camera.movement = '横摇转向南门'; expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
    s.camera.movement = '固定'; s.screenAction = '镜中门洞可见。'; expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
    s.screenAction = '门洞可见。通过镜中倒影呈现。'; expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
    expect(spatialViewEvidence(layout(), s).direction.status).toBe('unsupported');
    s.screenAction = '无需让门洞入画。'; expect(spatialViewDiagnostics(layout(), s)).toEqual([]);
  });
  it('矩形部分跨前后半平面、正侧边界不判全在背后，重复门洞别名不猜实体', () => {
    const l = layout(), s = shot(); s.camera.cameraZone = '镜头朝北'; s.spatialRoute!.cameraPath = [{ x: 50, y: 3 }];
    expect(spatialViewDiagnostics(l, s)).toEqual([]);
    s.spatialRoute!.cameraPath = [{ x: 50, y: 6 }]; expect(spatialViewDiagnostics(l, s)).toEqual([]);
    l.anchors.push({ ...l.anchors[0], id: 'other', name: '北门洞', y: 80 }); s.spatialRoute!.cameraPath = [{ x: 50, y: 50 }];
    expect(spatialViewDiagnostics(l, s)).toEqual([]);
  });
});
