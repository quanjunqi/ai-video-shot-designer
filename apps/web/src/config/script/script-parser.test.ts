import { describe, expect, it } from 'vitest';
import { parseScript } from '@/config/script/script-parser';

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
