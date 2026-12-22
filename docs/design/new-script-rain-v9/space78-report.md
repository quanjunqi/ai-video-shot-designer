# SPACE78 标注颜色失真修复与对照验证

2026-12-10。仅本地web更新，无commit/push/远程部署。

## 实际发现

放大比较SPACE74成功修订、SPACE77基底/标注/失败产物：SPACE77真实上传标注是黑色半透明矩形，并非预期橙色。其位置覆盖主要包状残留，矩形也触及相邻袖子；旧SPACE74是不透明粉色多边形，且单标注参考、替换为背景的提示词均不同。不能仅凭这两轮断言参考数量、颜色或透明度是模型失败的单一原因。

代码错误已证实：把完整主题色再包进hsl。4300根元素实际值为#f0780f，构造hsl(#f0780f)后CSS不支持，Canvas沿用默认黑色。原代码读取根元素也忽略了局部继承主题色。这是确定的上传标注失真原因；不等于已证明包残留全部根因。

## 修复

读取基底图片实际继承的完整--primary色值；Canvas导出前校验有效颜色，无效则报错阻止生成，避免黑色静默兜底。框选坐标、透明度、两参考分工及提示词均保留。

真实浏览器：有效色hsl(28 88% 50%)，标注边缘像素[240,120,15,255]；非法旧包装被拒绝。见space78/color-regression.json、annotation-comparison.png。视觉标注仍不是蒙版API，框外像素不变无保证。

## 1次真实对照调用

原图、region、提示词均与SPACE77成功交付但清包失败的调用逐项相等，仅标注颜色修正。通过工作台实际入口保存意图→BFF→execution→模型中心；原始2个参考URL实读SHA保序匹配。唯一任务job_df2adfcc51ce7439ad38d987，模型中心719d0a60-f2a5-4eca-944e-b334c7dbe980，审计1258 failed。

上游已受理且有任务号，模型中心在polling阶段报UPSTREAM_TASK_FAILED，没有交付图。数据库upstream_state仍是running；这不足以确认供应商最终生成/计费情况，不据此重发。原任务与意图均保留，当前仍选space77-base，无新增候选、无作品采纳、视频0。审计默认cost_amount=0不代表免费。

本次无法判断清包质量是否改善，也没有证明局部修订已稳定。下一步应先查明该原上游任务的终态与交付可能性，再完成相同输入的图像对照；不能拿颜色修复替代成图验收。此前SPACE74局部清包较好图仍保留。

## 检查与本地交付

29项相关回归通过；gate 0 error / 0 warning；build通过，保留现有>500kB构建提示。仅本地web重建，4300实际bundle /assets/index-CpF4FL9b.js与dist匹配；320/736/1440真实弹窗无横向溢出，浏览器错误0。回退镜像aigc-stack/web:space78-before。未改execution或网关。

证据：space78/{color-bug,color-regression,submission,transport-verification,modelcenter-status,audit,runtime-verification}.json；实际标注fixed-annotation.png。
