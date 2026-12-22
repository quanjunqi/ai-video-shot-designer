# 本地素材存储卷容量

SeaweedFS 的素材服务 object-store 使用 ASSET_STORE_MAX_VOLUMES（默认128）控制可分配卷槽，每卷保持64MB的本地测试配置。原默认16个槽会被默认集合和assets集合分别占用；assets卷写满后，即使磁盘仍有空余，也可能因没有可分配卷槽而返回上传500。

这是卷槽上限，不是立即预分配全部空间，也不是无限存储。128×64MB约8GiB名义卷容量由各集合共享；真实可用量还受元数据、卷利用率和磁盘容量限制。应同时查看master的/dir/status中Max、Free、assets.writables以及磁盘余量。Free=0不单独表示已不可写，仍需检查相应集合writables。

调整后仅重建object-store服务，保留sd-objectstore-data数据卷；不要删除卷或素材来恢复容量。重建有短暂读写中断，应在无进行中生产任务时操作。验证旧素材SHA不变，并以实际上传→提交→读取SHA闭环确认可写。gateway-object-store独立配置，本次不改。

2026-12-10真实故障及修复证据：docs/design/new-script-rain-v9/space79/。原16槽全部占用，assets.writables为空；扩至128后原16卷保留、112槽可分配，原素材SHA一致。
