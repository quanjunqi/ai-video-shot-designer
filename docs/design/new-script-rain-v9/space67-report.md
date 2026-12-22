# SPACE67 原请求恢复边界与新批次真实验证

## 查明的链路事实

原SPACE65第2镜请求`39689ec738002afcd6694677c80b08e4`仍为unknown、execution_uncertain=true，usage不可用。其parameters记录execution_timeout_ms=600000及body_availability=not_stored。

实际模型中心源代码在`D:/ai-worker/internal/execution/text_budget.go`对stream固定10分钟预算，`service.go`以该预算建立context并持久化参数；`stream.go`将中断转成502 UPSTREAM_ERROR且保留执行未知。原请求599.96秒中断与预算相吻合。它不是仍在排队、可续取正文的异步任务，模型中心没有保存正文，不能靠反复查询补回结果。不能由此推断供应商未执行或未计费。

本轮没有修改这个旧请求或旧session，没有重发原52条审阅。没有提高网关预算或设置输出token上限。诊断依据在`space67/prior-request-diagnosis.json`。

## 独立新协议验证

依用户此前允许真实测试的范围，先新建1次v43批次协议验证。它只输出S2首批24条，而旧未知请求要求52条；提示词和意图均不同，不将新结果写成旧任务恢复。正式parser、原文/方案摘要及原session未变检查均启用。

首批40.511秒返回stop，供应商报告input35109/output3120。24条格式完整、无unsupported，六类通过、issues为空。但这不是S2剩余28条或全方案通过。

首批完成后，新建独立completion-intent，仅允许其余4个正式批次依次提交，每批完整保存原响应。任一无正文/格式失败或未知立即停止，不自动再发。此前SPACE65 S1对伞柄/伞尖可辨、唐叔全程入画的两项视觉问题另行保存，不能被本轮不同结论抹去。

## 验证边界

本轮没有修改产品代码，没有重启服务、提交或远程部署；沿用SPACE66已通过的871测试/gate/build版本。所有调用仍走4300→BFF→execution→模型中心→8788并保留审计。分批会重复输入完整上下文，不承诺总token或费用下降；一轮成功也不证明长期稳定。

### 已停止的最终结果

共3次新调用返回：S2首批24条40.511秒，input35109/output3120；S1首批24条443.064秒，input35074/output23474；S1次批21条60.025秒，input35553/output4514。前两份通过正式parser，S1首批仍判visibility失败，伞柄/伞尖外露可辨缺少视觉依据。相同声明数量未保证相近延迟，未证明总费用下降。

S1次批指出claims95–97实际是scene2.performanceRhythm，却由程序分给跨场收尾的S1；issues引用scene2原文被parser拒绝。人工复核确认是程序责任归属错误，不能当格式错误换引用重试。余两批未提交，没有追加格式恢复。`completion-result.json`中的returnedBatchCount=1仅指completion脚本已解析列表，不含独立smoke和已返回但拒绝的响应。

业务审计1241/1242/1243均为success，见`space67/audit-summary.json`；它们代表调用返回，不代表应用审阅通过。原未知请求仍保留。本轮无完整审阅通过、候选未采纳、媒体0。归属缺陷后续由SPACE68修复，未改本轮模型原响应。
