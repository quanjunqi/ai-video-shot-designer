# SPACE41：智谱官方免费文本模型接入验证

- 已经管理API建立加密凭据、独立智谱官方渠道和 GLM-4.7-Flash 候选；上游使用公网官方接口，不运行本地模型。没有修改旧模型、发布配置或业务Key范围。
- 首次验证普通请求收到上游HTTP429。明确failed且execution_uncertain=false后，间隔约3分钟新增一次验证，没有盲重发未知任务。
- 第二次普通文本成功，provider_reported输入14、输出13 token；随后紧接的SSE验证上游HTTP429。原生验证整体失败，未绕过成功验证门禁发布。
- 两次429均由runtime安全诊断确认Stage=response_status、HTTPStatus=429。网关适配器丢弃上游错误正文，无法据此区分智谱的频率/并发/账户限制子码；不能声称账户额度已用尽，也不能把紧邻请求直接当作已证明的根因。
- 已请用户核对智谱控制台该模型的并发/速率及开通要求。暂停新增验证，保留已有操作ID，后续按明确额度安排请求。
- 尚未通过业务execution短文本调用，也未进行新剧本规划、摄影协议实际试验、采纳或媒体生产。未消耗DeepSeek新增调用。

证据：space41/validation-operations.jsonl、space41/validation-requests.jsonl、space41/setup-state.json。原始凭据不写入文档或调用记录。本轮仅接入配置/验证脚本与证据，没有修改产品代码，未新增或重复全量产品测试。

## 截图后的验证链路修正

SPACE41截图确认GLM-4.7-Flash并发1；新增两个验证探测间3秒可取消间隔（失败即停，无请求重试），Go build/test ./... -race/vet退出0，3项新增等待取消/不提前测试通过；交叉编译/runtime镜像更新健康。静置约7分钟后新增验证1dda3cf0普通阶段即上游429，未触发SSE，因此不能证明探测间隔解决限流。未发布或修改业务Key/剧本/旧模型，停止继续验证。

上述“没有修改产品代码”为此前接入时点；本次更新D:/ai-worker/internal/execution/system.go并新增validation_pacing.go及测试。仅管理候选探测加间隔，非全局并发调度。集成测试未在本轮运行；本地单测不能证明供应商可用。实际新请求仍未通过，业务规划与媒体验收未启动。
