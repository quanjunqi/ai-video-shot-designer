# 提示词按目标模型的官方文档格式生成

- 日期：2026-12-01
- 状态：已实施（本地验证通过，未发起新的付费生成）

## 问题

用户在现场截出两处问题：

1. 分镜右栏「连续性」里，S02 的前置因果写着「承接镜 1 收尾状态」并被判 ⚠ 不匹配。
2. 「视频提示词」预览是一整段 `场景：… 人物：… 动作：… 镜头：… 表演：… 光线：… 对白：… 收尾状态：…` 的字段拼接。

第 2 条是实质问题：那是给人看的摘要，不是任何一家视频模型的官方输入格式。模型收到的是一串带中文标签的拼接文本，官方文档里的结构（MiniMax H3 的分段、Seedance 的中文分镜结构）完全没被使用。更早的 `usePromptRuleStore` 里其实已经内置了三套「环节提示词规则」文案，但只被拿去展示，从未参与生成。

## 依据（2026-12-01 联网核实）

- MiniMax 开放平台视频生成文档：prompt ≤ 2000 字符；Director 系模型支持 `[左移]/[推进]/[固定]` 等方括号运镜指令，建议组合不超过 3 个。
- MiniMax H3 官方提示词：
  - 基础模式（T2VA / I2VA / FL2VA / L2VA）三段：`integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`。
  - 全参考模式 Ref2VA 六段：`subject_definitions` / `summary` / `retention_analysis` / `detailed_description` / `overall_soundscape` / `non_diegetic_music`；标签 `<Subject N>` `<Picture N>`；台词 `<d>[Language]原文</d>`；切镜写「At 00:SS」。
- 海螺/MiniMax 通用公式：表现物 + 场景空间 + 运动/变化 +（精确版）镜头运动 + 美感氛围。

## 修法

新增 `apps/web/src/lib/prompt-contract.ts`：

- `resolvePromptContract(model)` 按模型码/名分流：`minimax|hailuo|h3 → minimax-h3`、`seedance → seedance-2.5`、其余 → `generic`。认不出就退回通用自然语言，不硬套别家格式。
- `buildContractPrompt(contract, cards, opts)` 出正文：
  - H3 带参考图（每单元都有角色四视图）走 Ref2VA 六段，无参考图退基础模式三段；时间码按镜头估时连续累加，`<Subject N>` 与 `<Picture N>` 一一对应，台词逐字进 `<d>[Chinese]…</d>`。
  - Seedance 走中文【】结构 + `0-6秒｜镜头1` 式时间轴。
  - 通用格式回到「主体 + 动作 + 场景 + 镜头 + 光影 + 声音」的自然语言，不再出现字段标签。
- `lib/shot-prompt.ts` 改为薄封装：`buildShotPrompt(card, { model, aspectRatio, hasReferenceImages })`。
- `lib/shot-camera.ts` 增 `cameraEnglish()`，给 H3 段落提供 `medium shot / static camera / rule of thirds` 这类官方示例里的英文机位词。

接线：

- `mocks/directing.ts` 的 `buildExecutableUnits` 按执行目标模型生成 `unit.prompt.text`。
- `features/comic/ProductionStage.tsx` 提交前按「这次真正要投的模型」重新组装提示词（单元里存的可能是别的模型格式），并在提示词卡片显示当前契约名。
- `features/comic/BlockingStage.tsx` 右栏预览改为按目标模型契约生成，不再调用无参版本。
- `features/comic/UnitsStage.tsx` 在「目标模型 Prompt」旁显示契约名。

顺带修连续性判定：`world.priorCause` 与 `causal.priorNeeded` 改为上一镜 `causal.endState` 的原文（原来填的是「承接镜 N 收尾状态」这种占位句，与上镜原文必然不相等，于是永远判不匹配）；`causal.outcome` 去掉 `substring(0, 20)` 截断，不再出现「他拧紧最后一颗螺丝，抬手在小满的车把上拍…完成」这种断句。

## 验证

- `npm run gate`：typecheck + eslint（0 warning）+ quality-gate 全绿。
- `npx vitest run src/lib src/stores src/features/comic src/hooks/task-results.test.ts src/config/script`：66 条全绿，其中 `shot-prompt.test.ts` 7 条覆盖：模型分流、H3 六段顺序、无参考图退三段、`<d>[Chinese]谁？</d>` 逐字保留、Seedance 中文结构、通用格式无字段标签、多镜时间码连续。
- 抽了一段 H3 六段式样例人工核对字段顺序与标签，符合官方 Ref2VA 段名。

## 未做 / 边界

- 未发起新的真实付费生成；`unit.prompt.text` 是本地重算，不计费。
- 库里已存的旧单元与旧镜头卡不会自动改。需在前端点一次「重新生成分镜」/「重算单元」，派生数据才会用新契约重建。
- 文案语言沿用剧本中文：本工程没有离线翻译，硬写英文会把台词改坏；「按官方格式」在这里指结构、字段名、时间码、标签正确，不指整段翻成英文。
- 换模型只切契约，不保证该模型在网关侧已启用；未启用的模型提交仍会失败。


## 2026-12-06 修正：按实际输入模式选择，不能以“有图”判定全参考

显式首尾帧接入后，旧的“带图即Ref2VA”条件未同步调整，导致真实FL2VA仍输出六段；首尾同图又被通用参考去重，提示词仅剩Picture 1。这是实现偏差，旧验证只覆盖段名，不能证明模式匹配。

- 正式命名首尾字段 → FL2VA：官方首行声明Picture 1=0.00秒、Picture 2=实际请求时长，基础三段；两端同URL仍保留两个语义槽。
- 正式通用参考数组 → Ref2VA六段；帧锚点用keyframe completion、身份/环境等参考用reference generation，可组合。
- T2VA/I2VA/L2VA编译器格式有单元覆盖，不表示正式生产API已接入所有模式；当前真实路径只验证Ref2VA与FL2VA。
- 英文整理前后核对实际payload、字段顺序及首行时间；持久化缓存也须通过当前契约。空间审计JSON/site ID和立绘背景不直接进入可见拍摄描述，保留实际站位、朝向、动作和道具事实。
- 官方来源及blob版本保存在docs/design/continuous-execution-v8/h3-official/。模板合规不等于实片合格，错误人声、闭口、动作与衔接仍独立验收。
