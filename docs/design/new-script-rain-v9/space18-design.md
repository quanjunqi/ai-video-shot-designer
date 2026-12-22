# SPACE18 字段职责收敛

本轮为非UI协议改造，继承已批准工作流，不改页面布局。

- 新细化输入根声明 `version: "source-schedule-v1"`。每组仍由模型设计screenAction、叙事意图与视觉重点，但时间安排只输出totalSeconds及beats的sourceRange/startSeconds/endSeconds，不输出durationSeconds、timingReason或beat.reason。
- 原文范围严格顺序覆盖；程序按声明协议展开ID、引用范围与重叠说明，并将totalSeconds赋给唯一持久化镜头时长。不是修正旧无效产物，不自动补范围、改变数字或删原文。
- 持久化ShotTimingPlan不换字段，旧结果仍可读取；正式新模型阶段强制新版协议，不能混入旧reason/估时字段。旧缓存不冒充新协议请求，未知任务仍不重发。
- 独立审阅继续读取完整原文、screenAction、原文ID、每拍真实时间及策略，检查对白长度、事件顺序、可并行性、遗漏/新增动作和拖长。自动编译理由不代表表演语义通过。
- 固定设施关系由同一个函数按矩形比较提供，含marker及边界/轴范围重叠，列出anchorId/name、相对x/y方位；按同一布景过滤。策略修订使用旧布局时提供依据，摄影与独立复核用实际候选/实际相机位置依据。保留模型摄影文字并复核，不自动改正确文字或伪造可拍性。
- 验收对应R18A–D；用SPACE17真实失败剧本重新调用。若独立复核或人工核对仍失败，保留原件和未过项，不发媒体。
