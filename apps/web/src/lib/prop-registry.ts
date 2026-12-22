import { assertScriptReady } from '@/config/script/script-preflight';
import { z } from 'zod';
import type { PropIdentity, PropRegistry } from '@/types/prop-continuity';

const text = z.string().trim().min(1).max(600);
const schema = z.object({ props: z.array(z.object({ name: text, assetRole: z.enum(['prop', 'scene', 'wardrobe']).optional(), aliases: z.array(text), appearanceFacts: z.array(text), evidence: z.array(text).default([]), evidenceLineIds: z.array(z.string().regex(/^L[1-9][0-9]*$/)).default([]), usageEvidence: z.array(z.object({ role: z.enum(['prop', 'scene', 'wardrobe']), sourceQuote: text })).default([]) })).max(100) });

// Explicit state phrases only; this is not a general semantic appearance judge.
const appearanceState = /之后|以后|随后|修复后|撕开后|装回后|取出|放回|播放|摆动|没有|卡住|没缝|未缝|洗好|对折|折好|开裂|合拢|撑开|收拢|展开的|展开状态|伞面展开|收起的|闭合的|打开的/;

export function isClassifiedPropRegistry(registry: PropRegistry): boolean {
  return registry.schemaVersion === 2 && registry.props.every(prop => ['prop', 'scene', 'wardrobe'].includes(prop.assetRole ?? '')
    && !(prop.appearanceFacts ?? [prop.appearance]).some(fact => appearanceState.test(fact)));
}

/** 分类只决定参考资产归属，不删除场景设施/服装的动作与状态证据。 */
export function requiresPropAsset(registry: PropRegistry | undefined, nameOrId: string): boolean {
  const identity = registry ? resolvePropIdentity(registry, nameOrId) : undefined;
  return identity?.assetRole === undefined || identity.assetRole === 'prop' || Boolean(identity.usageRoles?.includes('prop'));
}

/** 同源重新识别只通过明确别名对齐旧身份，避免模型换规范名使已制素材失联。 */
export function preservePropIdentities(registry: PropRegistry, previous?: PropRegistry): PropRegistry {
  if (!previous || previous.sourceHash !== registry.sourceHash) return registry;
  const claimed = new Set<string>();
  const props = registry.props.map(prop => {
    const names = new Set([prop.name, ...prop.aliases]);
    const exact = previous.props.filter(old => old.name === prop.name || old.id === prop.id);
    const matches = exact.length ? exact : previous.props.filter(old => [old.name, ...old.aliases].some(name => names.has(name)));
    if (matches.length > 1) throw new Error(`道具「${prop.name}」对应多个旧身份，请核对合并/拆分`);
    const old = matches[0];
    if (!old) return prop;
    if (claimed.has(old.id)) throw new Error(`旧道具「${old.name}」被拆成多个身份，请核对身份表`);
    claimed.add(old.id);
    if (!prop.evidence.some(quote => quote.includes(old.name))) throw new Error(`旧道具「${old.name}」缺少本次逐字证据，不能自动对齐`);
    const aliases = [...new Set([old.name, ...prop.aliases, prop.name, ...old.aliases.filter(alias => prop.evidence.some(quote => quote.includes(alias)))])];
    return { ...prop, id: old.id, name: old.name, aliases };
  });
  return { ...registry, props };
}

export async function scriptSourceHash(source: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function sourceLines(source: string) {
  return source.split(/\r?\n/).map((line, index) => ({ id: `L${index + 1}`, text: line.trim() })).filter(line => line.text);
}

export function buildPropRegistryPrompt(source: string): string {
  assertScriptReady(source);
  return `你是剧本制片拆解师。从全剧原文建立道具身份表，只输出JSON：{"props":[{"name":"原文中的固定规范名","assetRole":"prop","aliases":["原文中同一物体的其他称呼"],"appearanceFacts":["从原文逐字摘出的外形/材质/颜色/尺寸/辨识特征短语"],"evidenceLineIds":["L行号"]}]}。
appearanceFacts只能包含静态身份特征，不包含持有/位置/开关、缺件、卡住、撕开后、修复后、取出装回等剧情状态；不能把多个时刻写入同一张外形资产。原文没交代外形则为空数组，不能补全猜测。每个外观短语也必须逐字出现在evidence里。
雨伞合拢/撑开/收拢、伞面展开、物件收起/闭合/打开都是时点状态，不写进appearanceFacts。例如原文“合拢的深绿色长柄伞”只能摘“深绿色长柄伞”作身份外形；“折叠伞”作为品类可保留。状态仍在原文与后续逐镜账本保留，不删除动作或把展开前后另建两个道具。
同一实体可在佩戴与持拿等用途间变化，不得为每种用途复制实体；usageEvidence可返回[{"role":"prop","sourceQuote":"原文中脱下或交接的连续原句"}]，只引用已发生动作，否定、梦境与现实不得混为事实。普通别名允许被不同物件共用，后续绑定必须使用可区分规范名或实体ID；没有明确同一性证据不跨时态合并。
每个实体还必须返回assetRole，枚举为prop/scene/wardrobe。prop是独立剧情道具：被携带、交接、取放、拆装或作为剧情容器的物体；scene是固定空间设施或背景家具，普通接触/遮挡不使其成为独立道具；wardrobe是人物常规穿着，衣袋位置仍属于动作状态。衣物若被脱下交接、送洗、作为证物等独立操作，则为prop；被角色携带并取放物件的包也为prop。按全剧行为而非物品名分类，证据行须支持该归属。不因不需要单独出图而删除具有动作意义的设施/衣物实体，仍用固定ID记录状态。
证据字段只返回evidenceLineIds，选择下方原文行目录中真实存在的L行号；不要返回自由编写的evidence引文。系统按行号回填原句。规范名、别名、外形短语必须在所选行内逐字存在；不确定的别名不要输出，可为空数组。
输出前逐项机械核对：每条evidence是原文的连续子串，不能将姓名替换成她/他、不能润色；每个appearanceFacts也在该道具evidence内。不要只检查前几场，结尾的小道具和可拆装部件也必须检查。缺少可见摆锤是初始状态，不是挂钟永久外形。只输出JSON，不用代码围栏。
规范名和所有别名必须逐字出现在证据中，证据必须逐字出现在原文。每个名字只归一个物体；同一物体的开关、完好/缺件状态不另建身份。相似物体不能合并，背景物与剧情主道具不能混同。手机手电是手机模式，独立实体手电另建。钥匙、手机、纸张、容器、录音设备、可拆装部件及被操作的小道具都要检查；不为提及的抽象概念建物体。无道具则props为空。只从原文识别，不补写。
特别逐对检查：原件与后来新开具的回执、原件与副本、旧容器与更换后的新容器、不同人物各自的同类衣物均为不同实体，不共用ID或别名。纸张用途相似不能合并；旧物破损是旧实体状态，新替换物是另一实体。原件留档后，后续角色持有新回执不能把原件身份或颜色带过去。人物自己的雨衣与被送洗雨衣分别查验；用全剧前后引文核对而非只看前几场。
若存在蓝色回执和新回执，不把通用“回执”分配给其中一件；若存在新旧文件袋，不把通用“文件袋”作为任一实体的全剧别名。保留能唯一辨认的称呼，不确定的短词留待逐镜语境解析。洗好/未缝/对折/开裂等属于状态，不写appearanceFacts；抽象编号、用途、人物代词不是实体别名。
【全剧原文】\n${source}\n【原文行目录，证据只选择这里的ID】\n${JSON.stringify(sourceLines(source))}`;
}

export function buildPropRegistryCorrectionPrompt(prompt: string, content: string, reason: string): string {
  return `${prompt}\n【上次已返回但被拒绝的身份表】\n${content}\n【拒绝原因】${reason}\n请逐项核对原文，修正引文、别名与静态外形后返回完整身份表，不能删掉难处理的道具来绕过校验。`;
}

export function applyPropRegistry(source: string, sourceHash: string, content: string): PropRegistry {
  const parsed = schema.parse(JSON.parse(content.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')));
  const usedNames = new Set<string>();
  const issues: string[] = [];
  const props: PropIdentity[] = parsed.props.flatMap((prop): PropIdentity[] => {
    try {
    const lines = sourceLines(source);
    const cited = prop.evidenceLineIds.map(id => {
      const line = lines.find(item => item.id === id);
      if (!line) throw new Error(`道具「${prop.name}」引用未知原文行：${id}`);
      return line.text;
    });
    const evidence = [...new Set([...prop.evidence, ...cited])];
    if (!evidence.length) throw new Error(`道具「${prop.name}」没有原文证据`);
    const aliases = [...new Set([prop.name, ...prop.aliases])];
    const missingQuote = evidence.find((quote) => !source.includes(quote));
    const missingFacts = [...prop.aliases, ...prop.appearanceFacts].filter((fact) => !evidence.some((quote) => quote.includes(fact)));
    const stateFacts = prop.appearanceFacts.filter((fact) => appearanceState.test(fact));
    if (!source.includes(prop.name)) throw new Error(`道具「${prop.name}」规范名不在原文中`);
    const errors = [missingQuote || missingFacts.length ? `道具「${prop.name}」缺少逐字原文证据：${[missingQuote, ...missingFacts].filter(Boolean).join('、')}` : '', stateFacts.length ? `道具「${prop.name}」外形混入剧情状态：${stateFacts.join('、')}，请重新拆分身份与状态` : ''].filter(Boolean);
    if (errors.length) throw new Error(errors.join('；'));
    if (usedNames.has(prop.name)) throw new Error(`道具规范名「${prop.name}」不唯一，请用原文可区分名称或人工消歧`);
    usedNames.add(prop.name);
    for (const usage of prop.usageEvidence) {
      if (!source.includes(usage.sourceQuote) || !aliases.some(alias => usage.sourceQuote.includes(alias))) throw new Error(`道具「${prop.name}」用途缺少逐字身份依据`);
    }
    // Only literal, affirmative detachment/holding clauses add a prop use to
    // wardrobe. Negative actions (没有摘下) and generic touches do not qualify.
    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const operation = new RegExp(`(?:摘下|解下|脱下|取下|拿起|递出|接过|托着|拿着|提着)[^，。；！？]{0,6}${escape(prop.name)}`);
    const detached = prop.assetRole === 'wardrobe' ? source.split(/[，。；！？\n]/).find(clause => !/(?:没有|不要|不得|不能|禁止|未曾|并未|尚未|不曾|没|未|别)[^，。；！？]{0,8}(?:摘下|解下|脱下|取下|拿起|递出|接过|托着|拿着|提着)/.test(clause) && operation.test(clause)) : undefined;
    const usageEvidence = [...prop.usageEvidence, ...(detached ? [{ role: 'prop' as const, sourceQuote: detached.trim() }] : [])];
    const usageRoles = [...new Set([...(prop.assetRole ? [prop.assetRole] : []), ...usageEvidence.map(usage => usage.role)])];
    return [{ name: prop.name, evidence: [...new Set([prop.name, ...evidence])], evidenceLineIds: prop.evidenceLineIds, appearance: prop.appearanceFacts.join('；'), appearanceFacts: prop.appearanceFacts, id: `prop:${prop.name}`, aliases, usageEvidence, usageRoles, ...(prop.assetRole ? { assetRole: prop.assetRole } : {}) }];
    } catch (cause) { issues.push(cause instanceof Error ? cause.message : '道具内容校验失败'); return []; }
  });
  if (issues.length) throw new Error(issues.join('；'));
  return { sourceHash, props, ...(props.every(prop => prop.assetRole) ? { schemaVersion: 2 as const } : {}) };
}

/** 只作精确别名解析；不删颜色词、不做包含匹配来猜同一物体。 */
export function resolvePropIdentity(registry: PropRegistry, nameOrId: string, context?: { sourceQuote?: string; lineIds?: string[] }): PropIdentity {
  const raw = nameOrId.trim();
  const name = raw.startsWith('prop:') ? raw.slice(5) : raw;
  const canonical = registry.props.filter(prop => prop.id === raw || prop.name === name);
  let found = canonical.length ? canonical : registry.props.filter(prop => prop.aliases.includes(name));
  if (found.length > 1 && context) {
    const scoped = found.filter(prop => context.lineIds?.some(id => prop.evidenceLineIds?.includes(id))
      || (context.sourceQuote?.includes(prop.name) && prop.evidence.some(quote => quote.includes(context.sourceQuote!) || context.sourceQuote!.includes(quote))));
    if (scoped.length === 1) found = scoped;
  }
  if (found.length !== 1) throw new Error(`道具「${name}」未登记或身份歧义，请使用规范名/实体ID并核对原文：${found.map(prop => prop.name).join('、')}`);
  return found[0];
}
