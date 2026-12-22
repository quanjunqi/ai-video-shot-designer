# SPACE75 当前渠道可控编辑能力核实

2026-12-10。本轮只读核查，模型收费调用0，未修改产品代码/模型配置，也未替换正式分镜。

## 确定结论

当前正在使用的模型配置b3b2de6c-32f2-4e8b-b276-12f8bfd25cd5为gpt-image-2、asynchronous、reference_max=16、edit=true、mask=false。上一轮实际是input.reference_image_urls，经适配器转换成上游images到POST /v1/images/edits，不是命名蒙版或ControlNet输入。URL传输改善了上传链路，没有改变图像控制能力。

重新读取供应商[当前gpt-image-2编辑文档](https://pearapi.apifox.cn/api-533519596.md)及[文档索引](https://pearapi.apifox.cn/llms.txt)，抓取索引列出的24份图片编辑接口，保存原文和逐份请求字段/摘要。没有找到mask/蒙版/遮罩声明，或controlnet/control_image/pose_image/depth_image/bounding_box字段。此结论只限已读取的PearAPI公开协议，不表示其他渠道或模型原厂一定没有这些能力，也不表示提示词不能偶尔完成正确编辑。

网关当前对异步Mask配置明确拒绝；SubmitAsync也会拒绝MaskFile。同步适配器虽然有multipart mask代码，但“代码会发这个字段”不是当前Pear渠道支持的证据，切换成同步或直接打开mask不能构成修复。供应商的参考编辑协议也没有保证蒙版外像素不变或精确二维位置。

## 新路线及真实缺口

供应商的[image-layered](https://pearapi.apifox.cn/api-533519649.md)明确描述：单张输入，输出包含PSD的ZIP；并非多张透明PNG。当前模型中心尚未配置该模型，现有deliverImages调用decodeImage，只处理可解码图片，ZIP会变成INVALID_IMAGE_FILE。不能仅填个模型名就收费测试。

[rmbg-2.0](https://pearapi.apifox.cn/api-533519653.md)声明输出透明背景PNG，但没有提供指定哪一个人物、保留哪件道具的分割协议。不能假设它会拆开两个人、伞和包。常规去背景与叙事实体分层不同。

程序对已合格RGBA图层的平移、缩放可以严格执行目标包络；这不保证图层边缘、遮挡补全、透视、人物比例、接触阴影与摄影上合理。分层结果仍是模型产物，须独立检查，不能把几何确定性扩张为画面质量保证。

## 可执行实施顺序

1. **先定义独立分层输出协议。** 输入1张固定资产及SHA；输出原ZIP固定资产及SHA、PSD元数据、图层目录和派生RGBA关系。沿用唯一意图/审计/原任务查询；未知不重发。与当前image/video解码路径分开，不放宽现有图片格式校验。
2. **先用本地PSD/ZIP夹具完成交付验证。** 保留原包；校验文件数量、总解压/像素预算、路径和压缩安全；派生图层保留透明度、画布位置、顺序与来源。不能默认为每个图层就是一个人物，不能丢掉解析失败层或用合成预览冒充分层完成。
3. **再经正式网关做一次真实分层验证。** 接入项保持独立，沿用当前渠道凭据授权范围，不复制密钥；先查计费/模型可用性，测试成功前不发布。用SPACE74较好中间图检查是否得到顾遥、唐叔、唯一伞/包及可补全背景，缺失/混合/身份变化即不通过。
4. **合格图层再做确定性合成。** 原计划目标包络驱动人物图层变换，人物与已附着物作为绑定组；包和伞不按独立参考数量复制。先对齐整个组，再复核遮挡、地面接触、固定门/长凳关系、朝向和原文开拍。图层不可用就停止，不以软件移动切片冒充摄影解算。
5. **静帧通过才验证视频。** 保留首尾帧/身份/道具证据和原素材，不因合成命中矩形就宣称视频可连续表演。

本轮完成的是接入前能力核实与实施设计，没有实现或验证分层生产链路。不再把向通用参考提示词增加“精确位置”当作已具备硬控制。

## 顺带发现，单独处理

当前配置qualities=[1K,2K,4K]、resolutions=[]，而现行文档将清晰度放在resolution，quality是low/medium/high/auto等画质字段。前面试图未传quality/resolution，不能把这项配置问题认定为构图失败原因。后续应新增修正配置并经过现有基础验证流程，不篡改已发布配置或在途快照。本轮未改。

证据：space75/active-config.json、capability-conclusion.json、image-edit-capability-scan.json，以及24份官方页面原文；本地代码核对D:/ai-worker/internal/contracts/image.go、internal/adapters/openaiimage/image.go、internal/execution/image.go。
