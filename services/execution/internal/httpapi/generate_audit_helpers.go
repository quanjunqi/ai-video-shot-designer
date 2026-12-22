package httpapi

import (
	"crypto/rand"
	"encoding/hex"
	"shotdesigner/services/execution/internal/catalog"
)

// genRequestID generates a unique request ID for audit tracing
// auditCostFor 从命中模型取权威成本（T0 价格校准）。
// 返回 (金额, 计费单位)：CostAmount=nil 表示该模型未校准 → (0, "")，即审计的"预估"口径
// （T2 报表据此区分已校准/预估，不参与预算拦截的强口径）。
func auditCostFor(m catalog.Model) (float64, string) {
	if m.CostAmount == nil {
		return 0, ""
	}
	return *m.CostAmount, m.CostUnit
}

func genRequestID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return "req_" + hex.EncodeToString(b)
}
