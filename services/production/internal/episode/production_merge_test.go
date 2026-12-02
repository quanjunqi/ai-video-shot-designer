package episode

import (
	"encoding/json"
	"testing"
)

// 事故回放：静帧已落库，另一个页面拿着「没有静帧字段」的旧副本整段回写，
// 服务端必须把 keyframeUrl/keyframeStatus 补回，而不是被清空。
func TestMergeProductionKeepsFieldsMissingFromStaleClient(t *testing.T) {
	existing := json.RawMessage(`[{"id":"u1","content":"c","keyframeUrl":"http://x/a.png","keyframeStatus":"ready","takeStatus":"none"}]`)
	incoming := json.RawMessage(`[{"id":"u1","content":"c","unitPrompt":"p","takeStatus":"none"}]`)

	merged, err := mergeProduction(existing, incoming)
	if err != nil {
		t.Fatalf("merge: %v", err)
	}
	var units []map[string]any
	if err := json.Unmarshal(merged, &units); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(units) != 1 {
		t.Fatalf("units=%d", len(units))
	}
	u := units[0]
	if u["keyframeUrl"] != "http://x/a.png" {
		t.Fatalf("静帧地址被旧副本抹掉了：%v", u["keyframeUrl"])
	}
	if u["keyframeStatus"] != "ready" {
		t.Fatalf("静帧状态被旧副本抹掉了：%v", u["keyframeStatus"])
	}
	if u["unitPrompt"] != "p" {
		t.Fatalf("客户端新写的字段没生效：%v", u["unitPrompt"])
	}
}

// 显式 null 表示清除：前端「退回静帧」要能用它把图去掉。
func TestMergeProductionExplicitNullClears(t *testing.T) {
	existing := json.RawMessage(`[{"id":"u1","keyframeUrl":"http://x/a.png","keyframeStatus":"ready"}]`)
	incoming := json.RawMessage(`[{"id":"u1","keyframeUrl":null,"keyframeStatus":"none"}]`)

	merged, err := mergeProduction(existing, incoming)
	if err != nil {
		t.Fatalf("merge: %v", err)
	}
	var units []map[string]any
	if err := json.Unmarshal(merged, &units); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if _, ok := units[0]["keyframeUrl"]; ok {
		t.Fatalf("null 应当删除字段，实际还在：%v", units[0]["keyframeUrl"])
	}
	if units[0]["keyframeStatus"] != "none" {
		t.Fatalf("status=%v", units[0]["keyframeStatus"])
	}
}

// 客户端带来的单元列表就是权威：不在列表里的单元按删除处理（重新装箱语义不变）。
func TestMergeProductionDropsUnitsAbsentFromClient(t *testing.T) {
	existing := json.RawMessage(`[{"id":"u1","a":1},{"id":"u2","a":2}]`)
	incoming := json.RawMessage(`[{"id":"u1","b":2}]`)

	merged, err := mergeProduction(existing, incoming)
	if err != nil {
		t.Fatalf("merge: %v", err)
	}
	var units []map[string]any
	if err := json.Unmarshal(merged, &units); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(units) != 1 || units[0]["id"] != "u1" {
		t.Fatalf("units=%v", units)
	}
	if units[0]["a"] != float64(1) || units[0]["b"] != float64(2) {
		t.Fatalf("合并结果=%v", units[0])
	}
}

// 不是对象数组（null / 旧格式）时不做猜测，按客户端原样写入。
func TestMergeProductionPassesThroughNonArray(t *testing.T) {
	existing := json.RawMessage(`[{"id":"u1","a":1}]`)
	incoming := json.RawMessage(`null`)
	merged, err := mergeProduction(existing, incoming)
	if err != nil {
		t.Fatalf("merge: %v", err)
	}
	if string(merged) != "null" {
		t.Fatalf("merged=%s", merged)
	}
}
