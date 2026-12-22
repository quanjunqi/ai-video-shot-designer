# SPACE44：GLM-5.3真实长文本验证与网关预算修正

## 结果

本轮通过业务execution向现有本地网关GLM-5.3新增1次《借一场雨》策略请求，输入50454字符，尚未取得策略正文。请求在240秒返回504/UPSTREAM_TIMEOUT，网关记录unknown、execution_uncertain=true；应用审计1188记failed。应用失败不等于已确认上游未执行/未计费。未重发、未生成新分镜候选、未采纳或生产媒体，不能判断影片效果是否改善。

## 查明的工程缺口及修正

运行中观察到请求在150秒后先被维护任务标PROCESS_RESULT_UNKNOWN，而实际文本执行预算为240秒。根因是Maintain硬编码150秒，未跟随TEXT_RESPONSE_TIMEOUT配置。

现在invoke和beginRequest共用textRequestBudget，实际预算保存在request.parameters.execution_timeout_ms；维护按该请求预算加30秒清理。流式仍10分钟加1分钟。缺失、异常或越界旧预算保守按最大10分钟加30秒；不会按另一个实例当前配置提前清理在途请求。无表结构迁移，未修改既有原请求/重试规则。

同次部署包括SPACE42已测试但尚未部署的安全429子码诊断：读取最多8192字节，只有1302/1305白名单数字进入私有诊断，其他错误正文不保存，不改变公共错误/unknown语义。未据此新增官方Key调用。

这项修正只解决提前状态误判；真实策略请求确实在240秒未返回可用响应，它的长耗时原因未证明。不能声称修正已让完整分镜流程通过。后续先查现有网关的原请求处理状态/延迟与输入负担，未核实前不重发原未知请求。

## 验证与部署

- go build ./...、go test ./... -race、go vet ./... 均退出0；本轮未运行完整integration build-tag套件。
- 在真实PostgreSQL用临时requests表和事务回滚运行生产清理SQL，15项通过：120/240/600秒、流式、150秒之后仍在合法预算内、精确过期边界、旧/非法预算。未写业务持久表。
- gateway-runtime已更新并healthy，容器二进制与宿主构建SHA256一致：01c27fb97ecc5cea4729604a5b0f1fec3d0392a6e5f6a941d6dc70c1a934cf92。
- 未重新发起长请求来冒充修复后供应商验证。

## 测试脚本元数据问题

初版从旧试验复制input时残留modelCode=deepseek-v4-pro，而真实HTTP请求、请求意图及网关审计均为glm-5-3。这个脚本标签疏漏已修正，实际未调用DeepSeek；原input/session及未知记录保留，未通过改标签重发原请求。详见model-identity-diagnosis.json。旧space13-harness不变，SPACE44使用独立GLM调用器且请求摘要含模型身份。

证据在space44/：input.json、strategy-*-intent.json、strategy-*-response.json、session.json、audit.jsonl、gateway-request.jsonl、upstream-diagnosis.log、stale-budget-fixture.sql/.log、verification.json。产品前端未改，旧剧本/候选/图片/视频未写入或替换。
