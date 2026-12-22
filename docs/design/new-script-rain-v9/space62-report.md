# SPACE62：策略遮挡说明定向修订

本轮承接SPACE61唯一未过的S2“正对机位/左前侧”矛盾。

## 改造

显式独立短句“仅修订第N镜的策略遮挡说明”启用严格`strategy-occlusion-patch-v1`，模型只输出指定groupIndex及完整occlusion。程序组合既有策略，不请求重写其他字段，更不恢复被拒模型字段。错镜号、未知字段或缺少可重核基线拒绝。与摄影字段scope同时出现拒绝。

人物、摄影、动作和逐拍时间沿用source-bound旧方案并重新解析校验，仍执行共同诊断与完整独立复核。任何未知阻止新请求。新规划/普通修订仍按原协议执行。revision comparison增加策略遮挡文字差异供复核。

## 真实验证

- 按SPACE61已返回审阅稿及正式摄影响应重建待修基线，原始出处见`space62/baseline-provenance.json`，不沿用旧审阅凭据。
- 模型将S2说明首句改为：顾遥面向南，机位(70,20)在她东南方，自正南向东偏38.66度，属于左前侧。其他段落保留。
- `space62/preservation.json`确认仅`strategy.coveragePlan.1.occlusion`变化，shots全部深度全等，包括12/13秒和逐拍时间；布局、人物和摄影均未变化。
- 真实调用仅策略文字patch＋独立review；仍走4300/BFF/execution/模型中心/8788，无输出token上限。完整审阅经一次格式恢复后通过，96项actionChecks、六类checks通过、issues为空。未采纳/媒体0。

## 测试

47定向通过；51 Node + 818 Vitest = 869全量通过；gate 0 error/0 warning；build完成。日志在本目录`space62-{focused,tests,gate,build}.log`。

未把二维方位计算当成动态遮挡、FOV或实片验收。完整结果与人工核对见下；没有commit/push或远程部署。


## 完整结果及限制

真实调用3次：策略patch 7562a1e6e8f12207b22c69ad9ba85733；首次审阅46b752099d654cb7f8b8dc6d4eb37b75；格式恢复5af6a88ce77a498e31a5d6146b549a0d。三条均succeeded，业务审计1234–1236 success；无max_output_tokens参数，最终unknown0。详见space62/calls.json、gateway-status.txt及business-audit.txt。

首次审阅返回actionRows中多余逗号，被正式parser拒绝；没有手动删逗号后当成功。首次自动恢复的本地callback在派发前解析重复证据失败，造成一个并未发送的本地unknown标记；核对只有原review意图、且call()尚未执行后，留存local-before-submit-failure.json并仅恢复未派发的格式请求。未重发上游未知或策略patch。

恢复后文本审阅通过，但原格式失败响应曾提出合拢伞外露/竖直伞杆可辨性问题，恢复响应未再提出；候选没有因此改动，说明审阅有波动。这两项人工保留到视觉验证，不以最后一次自动通过抹去风险。manual-review.json列明交接、门扇、撑伞/雨棚、柱角与切点待验项。

代码已本地更新，HTTP index及新bundle与build字节一致，final-verification.json留证。文字方案已有下一步可用候选，尚未生产媒体/采纳旧素材；下一步应按这些具体疑点进行视觉预演，避免继续以文字审阅替代画面验收。
