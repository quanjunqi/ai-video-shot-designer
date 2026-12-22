# SPACE59：同步文本调用的分层超时修复

## 已实现并本地部署

SPACE58约300秒中断时，模型中心流式预算是600秒，但execution路由/chat客户端、BFF路由/HTTP客户端以及nginx均只有300秒。多个外层可先取消；不能仅凭这些相同预算断言当时最先触发的是哪一层。

新增shared/taskrun统一策略。默认模型中心600秒、execution630秒、BFF660秒、nginx精确任务入口720秒。execution和BFF通过TASK_RUN_TIMEOUT读取执行预算（默认10m30s），BFF另加30秒；非法值启动拒绝。普通接口保持300秒，原调用方取消/更短deadline保留。长任务复制HTTP客户端配置并共享transport，不改变其他请求。未修改模型中心600秒保护或输出token参数。

仅精确POST /api/v1/tasks/run（execution内部对应路径）放宽。配置与本地stack同步，二进制SHA/env、nginx -t、服务健康及普通任务列表200均核对。没有前端源码变更、远程部署、commit或push。

## 工程检查

execution 494项、BFF134项、shared20项race测试通过且没有skip，三个模块build/vet通过，变更Go文件gofmt干净。包括真实代理延迟超过普通client预算仍成功、普通client不变、路由预算覆盖模型中心、调用方较短deadline/取消、非法配置启动拒绝。日志及摘要放space59目录。

## 真实模型实验的实际结果

新实验e2695896fadaab3991fb268192fb2078经4300网页代理，完整原文及94项声明不变，输出token参数null、模型中心预算600000毫秒。约304.7秒客户端fetch failed，nginx记录499，模型中心unknown/uncertain=true，业务审计1221 failed。没有可用正文或usage，没有重复提交此请求；SPACE58旧未知也未重发。

这次可确认是客户端断开，Node内置fetch默认约300秒的headers等待与症状吻合，但旧工具未保留causeCode，不能声称拿到了原始UND_ERR_HEADERS_TIMEOUT异常码。测试工具改为显式Undici Agent，headers/body/总时限780秒；transport错误只记安全枚举，仍不重发未知请求。

## 免费延迟夹具

space59-transport-fixture.cjs只创建本机固定响应HTTP服务，不连接模型中心或供应商，模型调用0。310秒后返回固定文本，以核验新的测试客户端真正越过300秒边界。验收成功：310044毫秒后正常返回LOCAL_FIXTURE_READY，越过原300秒边界；模型调用0。证据见space59/transport-fixture/verification.json。不能将此夹具当成模型或业务作品验收。

取消人为token预算仍有效；完整模型审阅/语义/实片未验收，旧候选未采纳，旧空间关系和可辨性问题仍保留，无新图片/视频。

运维说明：docs/how-to/task-run-timeouts.md。
