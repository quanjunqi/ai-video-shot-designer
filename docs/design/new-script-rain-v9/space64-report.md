# SPACE64 收尾光轴定向修订

本轮针对SPACE63发现的第2镜收尾人物贴右边缘，只修终向及必要联动说明。基线为SPACE62，未采纳旧图或生成媒体。

## 实现

显式“仅调整第N镜的收尾光轴”进入严格`end-axis-patch-v1`协议。模型返回终向及唯一逐字before/after文本补丁，程序组合cameraIntent、endingView和派生策略说明；错镜号、额外字段、不唯一或重叠补丁直接拒绝。保持已有source-bound人物、布局及时间，重新走正式摄影校验、共同诊断和独立审阅。未知请求不重发。

## 已返回修订与条件核对

模型将第2镜终向从西南改为西偏南，联动movement、cameraZone、screenAction及frame.note，删除失效的旧11.9mm全身上限。第1镜全等，人物/布局/实际cameraPath不变，开拍西北、24mm中景、机高1.5米以及12/13秒逐拍时间均保留。详见`space64/preservation.json`。

按原显式水平光轴、36mm传感器和人体矩形条件重新计算，顾遥收尾右侧余量从1.5147%增至32.7235%，独立三角计算一致。新终向全身焦距上限约13.76mm，24mm中景仍不承担全身职责。这不是要求改成超广角，而是如实说明中景裁切。详见`space64/endpoint-verification.json`。

手部、伞杆可辨性、伞面与雨棚干涉、门扇及连续摇转没有得到动态或实片证明；文本审阅通过也不能替代这些验收。

## 工程验证

48项定向回归通过。全量51 Node + 819 Vitest = 870通过，gate为0 error/0 warning，build完成。真实请求结束前未重启web。未commit/push或远程部署。

独立审阅c65f6a5ffd9878a2e109f478c697653b在465秒后返回503，具体应用消息为模型达到输出上限，并非已证实网络故障。模型中心succeeded、供应商报告input40244/output48000，业务审计1238 failed；请求未传max_output_tokens，不能由输出量断定限制配置在哪一层。无可用审阅正文，不格式恢复/不重发，不写通过candidate；保留原session unknown历史及review-failure.json分层说明。待审稿review-candidate-snapshot.json未采纳，媒体0。策略patch审计1237 success。真实调用结束后本地web已更新，HTTP index和/assets/index-DKLgvq3k.js与build字节一致。870测试/gate0/0/build通过。下一步治理审阅重复表达与推理膨胀，保持逐项核验，不盲重发长请求。
