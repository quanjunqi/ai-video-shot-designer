package episode

import (
	"encoding/json"
	"fmt"
)

// mergeProduction 按单元 id 合并生产数据，避免「持旧副本的页面整段回写」抹掉别的会话写入的产物字段。
//
// 为什么需要：production 是整段 JSON，前端保存时会把内存里的整个数组写回。若某个页面在静帧/成片
// 写入之前打开（本地副本里没有 keyframeUrl），它之后任何一次保存（自动装箱重算、状态切换）都会
// 把服务端已有的静帧、Take 覆盖掉——真实发生过：静帧落库 2 分钟后被旧页面回写清空。
//
// 规则（缺省即保留，显式 null 才是清除）：
//   - 单元 id 在两边都存在：incoming 里没有的键，从库里补回；
//   - incoming 里值为 null 的键：删除（前端「重新生成/取消确认」用 null 表达清除）；
//   - incoming 里不存在的单元：按客户端为准删除（单元被重新装箱时整段替换的语义不变）；
//   - 任一侧不是「对象数组」形态时不做合并，按 incoming 原样写入。
func mergeProduction(existing, incoming json.RawMessage) (json.RawMessage, error) {
	if len(incoming) == 0 || len(existing) == 0 {
		return incoming, nil
	}
	var oldUnits, newUnits []map[string]any
	if err := json.Unmarshal(existing, &oldUnits); err != nil {
		return incoming, nil
	}
	if err := json.Unmarshal(incoming, &newUnits); err != nil {
		// 不是对象数组（例如 null 或旧格式），保持原样，不做猜测
		return incoming, nil
	}
	byID := make(map[string]map[string]any, len(oldUnits))
	for _, u := range oldUnits {
		if id, ok := u["id"].(string); ok && id != "" {
			byID[id] = u
		}
	}
	for _, u := range newUnits {
		// 显式 null = 清除该字段（见上方规则）；先记下要清哪些键，免得下面又被补回
		cleared := make(map[string]bool, len(u))
		for k, v := range u {
			if v == nil {
				cleared[k] = true
				delete(u, k)
			}
		}
		id, _ := u["id"].(string)
		old, ok := byID[id]
		if !ok || id == "" {
			continue
		}
		for k, v := range old {
			if cleared[k] {
				continue
			}
			if _, sent := u[k]; !sent {
				u[k] = v
			}
		}
	}
	merged, err := json.Marshal(newUnits)
	if err != nil {
		return nil, fmt.Errorf("merge production: %w", err)
	}
	return merged, nil
}
