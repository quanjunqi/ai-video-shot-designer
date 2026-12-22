# 图片参考图经 OSS URL 提交

2026-12-03。PearAPI [gpt-image-2 图片编辑接口](https://pearapi.apifox.cn/api-533519596) 明确支持 `images` URL/Base64/multipart，异步 JSON 示例也使用 URL。

在已配置 OSS 的 execution 上显式设置 `MODEL_GATEWAY_IMAGE_REFERENCE_MODE=url`：参考图先由受控下载器读取并上传 OSS，使用原生桶地址的一小时 GET 签名，经模型中心 `input.reference_image_urls` 传给异步适配器。上游 `images` 按原顺序包含 URL，生成请求不再内嵌图片。转存不压缩、不修改原图。签名地址支持私有桶；不会修改现有桶 ACL，原本公共读的对象不会因为加签自动变私有。

URL 模式只支持异步参考生成，不能混用 `reference_file_ids/source_file_id/mask_file_id`；网关检查 HTTPS、地址形态、数量及重复。同步/编辑/蒙版仍使用原文件链路。默认空值或 `file` 保持兼容，其他模式值启动失败。未配 OSS、下载/上传失败均不会提交模型；URL 失败不自动回退 base64。

OSS 密钥沿用 execution 内存配置，不复制到网关。签名和密钥不记普通日志；网关持久化任务输入以支持原任务查询，读取继续受正文权限保护。保持生成 POST 无隐式重试，unknown 先核实原任务。签名有效期覆盖正常排队/读取；若超过一小时，需要明确创建新的验证请求，不能重发旧 unknown。

统一栈 `compose.yaml` 已通过 `MODEL_GATEWAY_IMAGE_REFERENCE_MODE` 环境变量配置此模式，默认值为 `url`。启用前须确认已部署的网关镜像支持 URL 参考协议且 execution 已配置 OSS；网关无需增加存储密钥。本机按日期命名镜像的覆盖文件不属于可移植部署配置。回滚旧网关镜像时，同时将 execution 模式显式设为 `file`。
