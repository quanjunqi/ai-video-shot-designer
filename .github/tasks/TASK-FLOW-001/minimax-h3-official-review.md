# MiniMax H3 官方文档与现有接入复核

复核日期：2026-12-03。此次只阅读公开文档、代码和现有请求，新增付费生成 0 次。

## 结论

此前实拍只证明当前 AutoDL 工作流和提示词组合尚未通过验收，不足以判断 MiniMax H3 的能力上限。官方指南与当前实现存在可验证的差异，应先纠正这些差异，再做受控实验。不能据成功作品反推任一渠道、精度、步数、提示词都等价。

## 一手来源

- [MiniMax 官方视频生成指南](https://platform.minimax.io/docs/guides/video-generation)
- [MiniMax 官方 V2 创建接口](https://platform.minimax.io/docs/api-reference/video-generation-v2-create)
- [MiniMax 官方 H3-Context-IR](https://platform.minimax.io/docs/api-reference/video-generation-v2-h3-context-ir)
- [MiniMax 官方仓库说明](https://github.com/MiniMax-AI/MiniMax-H3)
- [MiniMax 官方基础模式提示词指南](https://github.com/MiniMax-AI/MiniMax-H3/blob/199b7d0e1fd95e7b3eafa8c15eca692534142427/skills/h3-prompt-writing/references/base-en.txt)
- [MiniMax 官方全参考模式提示词指南](https://github.com/MiniMax-AI/MiniMax-H3/blob/199b7d0e1fd95e7b3eafa8c15eca692534142427/skills/h3-prompt-writing/references/ref-en.txt)

相关工作流实现方资料（与 MiniMax 一手指南分开）：

- [ComfyUI H3 总览](https://docs.comfy.org/tutorials/video/minimax/minimax-h3)
- [ComfyUI H3 提示词指南](https://docs.comfy.org/tutorials/video/minimax/minimax-h3-prompt-guide)
- [ComfyUI H3 多帧时间锚点](https://docs.comfy.org/tutorials/video/minimax/minimax-h3-multiframe)

官方 GitHub main 查询到 SHA `199b7d0e1fd95e7b3eafa8c15eca692534142427`。原文快照位于 `C:/Users/Administrator/.codex/tmp/new-script-flow/minimax-official/`。Hugging Face 直连超时后，读取了官方 GitHub 仓库所附同类指南；未声称成功读取超时页面。浏览器初始化失败，使用公开 HTTP 文档原文核对。

## 对照发现

| 维度 | 文档说明 | 当前实现 / 证据 | 判断 |
|---|---|---|---|
| 模式 | FL2VA 为首尾帧；Ref2VA 为多素材参考，使用不同模型分支。官方 V2 的首尾帧角色与参考素材角色互斥 | 当前 `h3-video-ref` 对应 AutoDL `minimax_h3_zm_u24`；适配器只发送 `ref_image_N`，没有 `first_frame/last_frame` 或帧索引 | 文字声明“首尾帧”不等于实际时间锚点；当前不具备已验证的硬边界控制 |
| 正文语言 | Ref2VA 明确要求六段英文；仅对白、歌词和画面文字保留原语言 | 当前六段名为英文，正文多为中文结构字段 | 确认偏差；此前“有六段即符合官方格式”的判断不充分 |
| 说话人 | 视觉身份 `<Subject N>` 与声音身份 `(Sx)` 分离；按目标视频实际发声顺序分配并在镜头间复用 | 当前绑定 `<Subject N>`，没有 `(Sx)`，也缺稳定音高、音色、语速等描述 | 确认偏差；仅 Subject 绑定不能视为完整语音绑定 |
| 切镜 | 首镜 `[Shot 1]` 无时间戳，后续 `[Shot N] At MM:SS.mmm, the camera cuts to...` | 当前 `[Shot 1] 00:00–00:08` 等范围写法 | 确认偏差；时间段不等同官方切镜语法 |
| 参考声明 | 独立使用的 Picture/Video/Audio 在定义中说明；retention 各条使用固定英文保留标记 | 当前定义主要是人物；Picture 说明集中塞进 retention，未完整使用标记及各镜引用 | 确认不完整，不能只验证图片编号就称契约完整 |
| 旁白/电话 | 稳定声音描述及 `(Sx)`；`says in an off-screen voiceover`，对白后描述现场人物闭口 | 当前中文设备声源说明，无声音 ID | 应按官方语法编译；保留周岚画外、不新增走廊人物的事实 |
| 字幕与对白 | 可见文字用英文双引号，发声用 `<d>`；ComfyUI 指南提示无 negative branch，避免堆禁令 | 当前有多层“禁止字幕/禁止朗读/不新增”清单；外层引号虽已剥离，字幕仍存在 | 禁令可能增加概念干扰，尚不能认定它是字幕唯一根因；应转为正向画面及声源描述对照 |
| 声场 | ambience/物理音效写 soundscape，完整对白只在当前镜头 `<d>` 中 | 历史项目 ambient 混入“引号内四句”等全剧控制文本；走廊 v2 已清理 | 已有实测改善：4v2不再识别额外“没有回答”；字幕问题仍未解决 |
| 上下文预处理 | 官方 README 强调 Context-IR 对最终质量重要，建议接入或按指南自建预处理 | 当前是确定性字段拼接；没有证据证明 AutoDL 工作流内部使用 Context-IR | 不能把当前输出等同完整官方工作流；也不能断言 AutoDL 一定没有预处理 |
| 质量配置 | 官方开放基础模型为768短边；ComfyUI 说明480是草稿分辨率，加速步数可能牺牲语音/动作/参考一致性 | 当前实测864×480；网关未暴露权重精度、steps、sampler、Turbo/LoRA等 | 已知分辨率差异，其他配置待供应商核对；不能直接归因于量化或低步数 |
| 音频参考 | Ref2VA支持 `<Audio N>`，区分 `reference/fully_copy/partially_copy/weak_reference` | 网关适配器支持 `ref_audio_N`，当前业务请求未使用 | 可在同一模型体系继续验证声音控制，尚无必要直接认定必须换模型 |

## 下一轮验证顺序

1. 先按官方指南补齐英文编译、独立声音ID、切镜语法、参考定义及保留关系；中文原文对白逐字保留。不要用字符串替换冒充语义翻译，也不要在编译阶段悄悄新增收费调用。
2. 核对 AutoDL 的实际工作流：FL2VA/Ref2VA、权重版本与精度、步数、采样器、Turbo/LoRA、是否有Context-IR、是否开放原生首尾帧或Add Guide。只知工作流名称不足以证明这些配置。
3. 先用一个单镜、一个发声者、一个动作建立基线。对照当前中文拼接与官方格式英文，在相同素材、时长、分辨率和可固定seed下比较；固定seed仅帮助比较，不是跨硬件确定性保证。
4. 用原生768档做质量验证，再独立检查参考音频。每次只改一个变量；分辨率会同时影响音画生成，不能只视为成片清晰度开关。
5. 根据镜头需要选模式：静帧起拍/连续边界优先核对FL2VA能力；人物、多素材和声音参考使用Ref2VA。需要多图且精确帧锚点时，检查是否有实际Add Guide工作流，不靠图片顺序假定存在该能力。
6. 单镜通过后再恢复双人交互与真实尾帧衔接。保留现有1 accepted、2/3/4 rejected，不以文档修订或本地测试替代真实视频验收。

本次没有更改代码、模型绑定或供应商工作流，没有新增生成。上述项是待实施和待验证的方案，不能称问题已修复。
