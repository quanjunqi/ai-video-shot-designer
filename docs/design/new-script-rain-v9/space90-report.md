# SPACE90 分层交付与隔离验证

## 当前结论

应用 execution 与本地模型网关已实现显式 `psd_zip` 候选交付。
这是工程链路验证，尚未取得真实模型分层包，不能证明肩侧佩戴或人物与道具关系改善。
正式验收保持 15/22，选版 v5 及六版历史未改，新增模型/视频调用均为 0。

## 实现

- 分层类型来自不可变配置，不由模型名称猜测；限制异步、单参考、单输出，不接受尺寸、蒙版或编辑操作。
- 上游请求只发送分层协议字段；原 ZIP 独立存储和核 SHA，不冒充普通图片。
- 应用保存 `package_candidate`、`approved: false`、原任务及配置来源；恢复只查原任务。
- 网关只检查有界 ZIP 目录；PSD 在无网络、只读根、非特权、内存/CPU/进程及时限受限的独立容器中解析。
- 导出保留原 ZIP/PSD、图层顺序、坐标、可见性、opacity 与 PNG 摘要；不自动认定哪个图层对应人物或道具。

## 验证证据

- 应用 execution、网关：build、全量 `go test ./... -race`、vet 通过。
  使用本机 `GOTOOLCHAIN=local` Go 1.27；Go 1.26 下载失败，未宣称在 1.26 上验证。
- 新增超大下载回归通过，超过 64 MiB 明确拒绝，不截断交付。
- Python 30 项通过；真实 Docker 正常包解析、路径穿越拒绝、超时容器清理通过：
  `space90/docker-verification.json` 及各目录 `isolation.json`。
- 宿主复算原 ZIP、PSD、两张 PNG 摘要通过：`space90/host-digest-verification.json`。
- 合成 ZIP 经应用资产接口保存为 `other`，下载回读摘要一致：
  `space90/asset-verification.json`。这只验证真实资产存储，不是模型调用。
- `space88-verify.cjs` 再次确认既有输入、实图、审计、v5 与六版历史。
- 四个本地服务部署后均健康，二进制 SHA 与本次构建一致，原 Compose 环境未变：
  `space90/deployment-verification.json`。
- 已保存并回读未启用候选 `image-layered-candidate`，显式声明 `psd_zip`：
  `space90/config-verification.json`。未替换现有生产模型或执行基础测试。
- sqlc 下载受校验服务网络故障阻断；仅同步 `queries.sql` 对应的生成查询字段与 Scan，
  相关构建/测试通过，没有数据库结构变更。

## 尚未通过

真实分层模型需先完成网关基础测试才能启用；该管理测试尚未接入应用 execution 审计。
本轮不绕过启用条件、不伪造成功测试或补造调用记录。下一阶段先补齐这条受审计的验证入口，
再对既有人物候选执行一次分层调用，检查真实 PSD 是否支持、人物和包是否分层，以及层间遮挡能否编辑。

隔离解析器当前仅支持平面、normal blend、8-bit RGB 像素层；复杂 PSD 会拒绝。
输出绑定目录无独立磁盘配额，来源资产与摘要仍由调用者核对绑定，尚未接生产 UI。
这些限制未被计作已解决，人物与道具关系、场景传递及实片验收继续待验。
