# 第二轮业务问题搜集

产品冻结；只记录问题，不修复、不手改输出、不纠错重试。

统计：{"scripts":8,"episodes":12,"scenes":25,"formatChecks":80,"formatPassed":45,"automaticPassed":3,"modelRequests":36,"issues":11}。36次真实文本调用，不代表36次实际计费。

报告：http://127.0.0.1:18765/stress-collection.html

问题登记见 issues.json，逐稿人工意见亦在其中。C01为P0编辑丢失/跨集错切，C02为短集串稿；门禁有效拦截与审阅漏检分别记录。11类包含旧问题复现及兼容/配置观察，不是11个全新独立bug。

主要证据：format-matrix.json、各稿result/原始response、edit-check.json与before/after快照、browser-check.json、data-check.json、projection-check.json、integrity.json、product-before/after.json、report-check.json。data-check描述编辑测试之前状态；雨线之外现保留故障现场。

下游只做纯函数镜头卡与未调度门禁检查，未做真实调度或媒体。3个旧对象不变。源码未变，不沿用上轮测试数冒充本轮修复验证。
