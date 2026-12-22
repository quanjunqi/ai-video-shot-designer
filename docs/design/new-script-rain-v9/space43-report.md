# SPACE43：复用本地网关现有智谱文本模型

用户纠正后，实际目标为复用现有内网网关的文本模型。此前SPACE41/42的智谱官方Key接入暂停，不再新增其验证。

SPACE43完成：复用现有内网20128渠道/加密凭据，上游glm-cn/glm-5.3映射业务glm-5-3；普通/SSE验证通过，release15 active，业务Key版本8保留旧模型并增glm-5-3。业务短文本JSON动作顺序符合原文，审计1187 success；两个当前测试项目默认文本模型均PATCH/回读glm-5-3，stage_models均null无需改覆盖。没有继续用智谱官方Key，没有新增媒体或剧本规划质量验收。

- 原渠道：现有 `http://192.168.51.118:20128/v1`，复用其加密凭据；没有读取或回显原始Key。
- 实际上游：`glm-cn/glm-5.3`；业务标识：`glm-5-3`，显示名 `GLM-5.3（本地网关）`。本地网关转发不等于本地模型推理，也不代表免费或固定单价。
- 验证ID：fb726256-1596-4534-bb15-158d6a2c6b48。普通和SSE均成功，正式发布ID：1babb135-25c2-42cf-a231-19e2a0d47f1d，序号15。
- 业务接口：BFF → execution → 模型中心 → 现有网关。短文本返回 `actions=["把手机放回口袋","撑开雨伞"]`、`modelReady=true`，finish_reason=stop。审计1187 success，网关请求20d74a0bb4bdfb87bc2a4c8147b644eb succeeded。
- 项目《借一场雨·新稿真实流程V9》及当前打开的《SPACE27参考分工工程验证（非成片验收）》默认文本模型均保存并回读为glm-5-3；两集没有阶段模型覆盖。只改模型配置，未改原文/镜头/素材。浏览器模型清单有会话缓存，刷新后获取新模型及项目设置。
- 模型质量尚只经短文本测试；没有据此宣称完整拍摄策略、分镜或实片通过。此前SPACE40摄影协议新稿仍待下一轮真实验证；旧space13-harness.cjs仍硬编码DeepSeek，后续真实测试必须另行显式指定glm-5-3，不能误用旧脚本默认。

证据在space43/：gateway-discovery-response.json、validation-readback.json、release-readback.json、business-key-before.json、business-key-readback.json、business-model-list.json、business-test-response.json、business-test-verified.json、business-audit.jsonl、gateway-requests.jsonl、project-*-readback.json。

本轮接入只改配置/验证脚本；无新增产品代码部署。SPACE42的安全限流诊断本地改动已build/test-race/vet通过但尚未部署，用户纠正后没有据此再次调用官方渠道。没有提交/推送、未知重发或跨服务数据库写入；所有配置变更走管理/业务API。
