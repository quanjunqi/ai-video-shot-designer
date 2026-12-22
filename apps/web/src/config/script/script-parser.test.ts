import { describe, expect, it } from 'vitest';
import { parseScript } from '@/config/script/script-parser';
import { readFileSync } from 'node:fs';

const SCRIPT = `# 第1集 雨夜铜钱

场次：1
地点：旧城区·青石街
时间：夜/外·暴雨
人物：陈默、老周
△暴雨砸在青石板上，陈默拎着半袋剩菜从便利店出来，鞋底打滑。
陈默（低声）：周叔，这么大雨还不收摊？

场次：2
地点：陈默出租屋·单间
时间：夜/内
人物：陈默、铜钱
△屋里只有一盏台灯，墙皮往下掉渣。
`;

describe('parseScript 场次切分', () => {
  it('中文拍摄剧本场头识别地点/时间/内外景，正文中的编号不误切场', () => {
    const source = '第1集\n1-1 钟表修理铺前厅 傍晚 内\n人物：林乔、何叔\n△钥匙编号1-2，不是场头。\n何叔：拿好。\n1-2 修理铺外连廊 夜 外\n人物：林乔\n赵衡（电话声）：别关灯。';
    const ir = parseScript(source);
    expect(ir.scenes.map((scene) => [scene.id, scene.location, scene.time, scene.characters]))
      .toEqual([['1-1', '钟表修理铺前厅', '傍晚/内', ['林乔', '何叔']], ['1-2', '修理铺外连廊', '夜/外', ['林乔']]]);
    expect(ir.dlg).toEqual(['何叔：拿好。', '赵衡（电话声）：别关灯。']);
  });
  it('章节行 + 空行不会产出幽灵场次', () => {
    const ir = parseScript(SCRIPT);
    expect(ir.scenes).toHaveLength(2);
    // 第一个场次必须是剧本真正的场次 1，不是空壳
    expect(ir.scenes[0].id).toBe('1');
    expect(ir.scenes[0].location).toBe('旧城区·青石街');
    expect(ir.scenes[0].characters).toEqual(['陈默', '老周']);
    expect(ir.scenes[0].lines.length).toBeGreaterThan(0);
  });

  it('每个场次都有地点与人物，不留空场次', () => {
    const ir = parseScript(SCRIPT);
    for (const scene of ir.scenes) {
      expect(scene.location).toBeTruthy();
      expect(scene.lines.length).toBeGreaterThan(0);
    }
  });

  it('首个场次之前的散文（非空行）仍保留为无标题场次', () => {
    const ir = parseScript('一段没有场次标题的开场白。\n△动作行。\n\n场次：1\n地点：街上\n△走。');
    expect(ir.scenes).toHaveLength(2);
    expect(ir.scenes[0].id).toBe('s1');
    expect(ir.scenes[0].lines).toHaveLength(2);
    expect(ir.scenes[1].id).toBe('1');
  });
});

describe('停表之后专业格式原稿', () => {
  const source = readFileSync('../../docs/analysis/停表之后-专业短剧测试剧本-2026-12-03.txt', 'utf8');
  it('六场正确分离，29句对白不丢，电话/录音角色不进入场次现场名单', () => {
    const ir = parseScript(source);
    expect(ir.scenes.map((scene) => scene.id)).toEqual(['1-1', '1-2', '1-3', '2-1', '2-2', '2-3']);
    expect(ir.scenes.map((scene) => scene.location)).toEqual(['钟表修理铺前厅', '修理铺外连廊', '后院档案间', '后院档案间', '修理铺外连廊', '钟表修理铺前厅']);
    expect(ir.scenes[1].characters).toEqual(['林乔', '顾棠']);
    expect(ir.scenes.flatMap((scene) => scene.characters)).not.toContain('林正');
    expect(ir.dlg).toHaveLength(29);
    expect(ir.sourceText).toBe(source);
  });
});

describe('末班灯真实剧本', () => {
  const source = readFileSync('../../.github/tasks/TASK-FLOW-001/新剧本-末班灯.txt', 'utf8');
  it('全局人物定义不是场次；标题地点、时间与普通动作完整提取', () => {
    const ir = parseScript(source);
    expect(ir.scenes).toHaveLength(2);
    expect(ir.scenes.map((scene) => scene.location)).toEqual(['旧车站候车室', '车站走廊']);
    expect(ir.scenes.map((scene) => scene.time)).toEqual(['夜/室内', '夜/室内']);
    expect(ir.scenes[0].characters).toEqual(['周岚', '许宁']);
    expect(ir.scenes[1].characters).toEqual(['许宁']);
    expect(ir.evs.some((event) => event.includes('侧背朝向镜头'))).toBe(true);
    expect(ir.sourceText).toBe(source);
  });
  it('恰好四句对白，电话媒介独立，声音说明不会变成说话者', () => {
    const ir = parseScript(source);
    expect(ir.dlg).toHaveLength(4);
    expect(ir.scenes.flatMap((scene) => scene.lines).filter((line) => line.kind === 'dialogue').map((line) => [line.speaker, line.tone]))
      .toEqual([['周岚', undefined], ['许宁', undefined], ['周岚', '电话声，画外'], ['许宁', undefined]]);
    expect(ir.dlg.some((line) => line.startsWith('声音'))).toBe(false);
  });
});

describe('仅声音角色的投稿前言', () => {
  it('人物表与仅手机语音人物介绍不产生幽灵场次，保留原文与跨度', () => {
    const text = readFileSync('../../docs/design/new-script-rain-v9/script.txt', 'utf8');
    const ir = parseScript(text);
    expect(ir.scenes.map(scene => scene.id)).toEqual(['1-1', '1-2']);
    expect(ir.scenes.map(scene => scene.characters)).toEqual([['顾遥', '唐叔'], ['顾遥']]);
    expect(ir.dlg).toHaveLength(4);
    expect(ir.sourceText).toBe(text);
    for (const line of ir.scenes.flatMap(scene => scene.lines)) expect(text.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
  });
  const source = readFileSync('../../docs/design/director-comparison-v1/transfer-v1/script.txt', 'utf8');
  it('未接来电保持真实两场、四句对白，类型和人物介绍不进入分镜事实源', () => {
    const ir = parseScript(source);
    expect(ir.scenes.map(s => s.id)).toEqual(['1-1', '1-2']);
    expect(ir.dlg).toEqual(['母亲（VO，手机免提）：乔乔，先别开门。', '林乔：你刚才不是说，外面没人吗？', '小周（低声）：有人在数数。', '母亲（VO，手机免提）：别看信封背面。']);
    expect(ir.scenes.flatMap(s => s.characters)).not.toContain('母亲');
    expect(ir.sourceText).toBe(source);
    for (const line of ir.scenes.flatMap(s => s.lines)) expect(source.slice(line.sourceSpan.start, line.sourceSpan.end)).toBe(line.raw);
  });
  it.each(['仅手机声音。', '仅电话声。', '只以画外音出现。', '仅录音声音。'])('人物表支持 %s', definition => {
    const text = `《来电》\n人物：\n母亲：${definition}\n1-1 内 房间 夜\n人物：林乔\n母亲（VO）：等一下。`;
    expect(parseScript(text).scenes.map(s => s.id)).toEqual(['1-1']);
    expect(parseScript(text).dlg).toEqual(['母亲（VO）：等一下。']);
  });
  it('前言和正文中的真实对白、未识别说明都不吞掉', () => {
    for (const line of ['母亲：别开门。', '母亲：只要你还在。', '△门外响了。', '母亲：特殊角色说明。']) {
      const text = `《来电》\n人物：\n${line}\n1-1 内 房间 夜\n人物：林乔\n母亲：仅手机声音。`;
      const ir = parseScript(text);
      expect(ir.scenes).toHaveLength(2);
      expect(ir.scenes[0].lines.some(l => l.raw === line)).toBe(true);
      expect(ir.scenes[1].lines.some(l => l.raw === '母亲：仅手机声音。')).toBe(true);
    }
  });
});
