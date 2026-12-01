# ADR：角色立绘没有设定就不生成

- 日期：2026-12-01
- 状态：已实施
- 影响：`apps/web/src/features/comic/CharacterStage.tsx`、`apps/web/src/lib/character-profile-extract.ts`、`apps/web/src/features/comic/ProjectCharacterLibrary.tsx`

## 背景

用户反馈「生成的角色资产和剧本、角色资产库的逻辑完全不一样」。

查 execution 库的 `intent_payload.runtime.prompt`，五条任务的提示词是：

```
手机，角色立绘设定图, 四视图身份资产：正面全身、90度侧面全身、背面全身、正面胸部以上脸部特写, …
```

只有名字，没有任何外形、年龄、服装。`buildCharacterPrompt` 的逻辑本来是「按角色档案组装」，档案空着就只剩名字 + 模板。于是模型只能自己编一张脸，和剧本里这个人没有任何关系。

三层原因：

1. **档案是空的**：零点订单项目 `project_characters` 里一条记录都没有，剧本里明写了「林小满」「沈焦叔」「白衬衫男人」的外形与职业，但没人去抽。
2. **空档案被当成「已引用角色库」**：自动派生时会给每个新角色写一条只有 `name` 的 `project_characters` 记录，界面上看起来「已绑定档案」，其实是空壳。
3. **空档案照样出图**：`runGenerate` 不检查档案有没有可用字段，直接拿模板提示词提交，钱花了、图是废的。

## 决定

1. **没有可用设定的角色，不提交生成**。`runGenerate` 先检查档案至少有一个外形字段（性别/年龄/身份/发型/瞳色/面部特征/体型/上装/下装/鞋/服装风格/特殊标记）。没有就先尝试补，补不到就拦下并说明原因。
2. **补设定走剧本**：新增 `lib/character-profile-extract.ts`，用网关文本模型（`chat.text` → `/api/v1/tasks/run` 的 messages 分支）按 `CHARACTER_EXTRACTION_RULE` 从本集剧本原文抽角色设定，写进项目角色库。项目角色库页面与单集角色资产共用这一套 prompt 与解析，避免两处漂移。
3. **不再登记空档案**：自动派生只建资产、不再写空 `project_characters`；档案只由「从剧本提取」或用户手填产生。
4. **存量数据处理**：进角色阶段时，若已有资产但档案为空，自动补一次；补到设定后把已经画过的图标记 `stale`（提示按新设定重出），不自动删除用户图片。
5. **界面说清状态**：角色阶段顶部显示「N 个角色还没有外形设定」+「从剧本补全设定」按钮；卡片生成中的 0% 圆环改为转圈 +「已提交，等待模型回图」。

## 边界

- 文本模型调用是真实付费调用，成本极低但确实发生；失败时明确报错，不退化成「先画一张再说」。
- 抽取只认剧本原文写出来的内容，字段留空由用户补；不把模型编造的设定当成剧本事实。
- 只补空字段，不覆盖用户手填的档案内容。
- 自动补设定只在进入该集角色阶段时触发一次（`profilesFilledFor` ref 守卫），避免反复调用。

## 验证

- `character-profile-extract.test.ts`：JSON 数组/```json 包裹/前后废话/无名字条目/非数组/只有名字不算设定。
- `gate`（typecheck + eslint `--max-warnings 0` + quality-gate）全绿；`src/lib src/stores src/features/comic src/hooks/task-results.test.ts src/config/script` 76 条全绿。
- 未代用户发起真实图片生成；文本抽取链路的端到端结果由用户在页面上首次触发后核对。
