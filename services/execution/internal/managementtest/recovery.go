package managementtest

import (
	"context"
	"encoding/json"
	"errors"
)

type RecoveryGateway interface {
	Identity() string
	Find(context.Context, Intent) (Result, error)
	Recover(context.Context, string, string) error
}

// RecoverOriginal reserves a separate audit before reading a failed delivery.
// Repeating this operation only queries; it cannot reach a generation endpoint.
func RecoverOriginal(ctx context.Context, j Journal, g RecoveryGateway, i Intent, operation string) (Result, error) {
	if !uuid.MatchString(operation) || operation == i.OperationID ||
		!uuid.MatchString(i.OperationID) || !uuid.MatchString(i.ConfigID) ||
		!digest.MatchString(i.SourceSHA) || !modelCode.MatchString(i.ModelCode) ||
		i.WorkspaceID == "" || i.ProjectID == "" || i.AssetID == "" || g.Identity() == "" {
		return Result{}, errors.New("invalid recovery intent")
	}
	payload, err := json.Marshal(struct {
		Intent
		Identity string `json:"gateway_operator"`
		Contract string `json:"contract"`
		Original string `json:"original_operation_id"`
	}{i, g.Identity(), "original-layered-delivery-recovery-v1", i.OperationID})
	if err != nil {
		return Result{}, err
	}
	auditIntent := i
	auditIntent.OperationID = operation
	fresh, err := j.Reserve(ctx, auditIntent, g.Identity(), payload)
	if err != nil {
		return Result{}, err
	}
	r, err := g.Find(ctx, i)
	if err == nil && (r.ConfigID != i.ConfigID || !uuid.MatchString(r.TaskID)) {
		err = errors.New("original task binding mismatch")
	}
	if err == nil && fresh && r.State == "failed" && r.ErrorCode == "INVALID_LAYERED_PACKAGE" {
		err = g.Recover(ctx, r.TaskID, operation)
		if err == nil {
			r, err = g.Find(ctx, i)
		}
	}
	if err != nil || r.ConfigID != i.ConfigID || !uuid.MatchString(r.TaskID) {
		r = Result{State: "unknown", Reason: "query_original_operation_only"}
	}
	r = validateResult(r, i)
	if saveErr := j.Finish(ctx, operation, r); saveErr != nil {
		return r, saveErr
	}
	return r, err
}

func (c *Client) Recover(ctx context.Context, task, operation string) error {
	if !uuid.MatchString(task) || !uuid.MatchString(operation) {
		return errors.New("invalid original recovery identifiers")
	}
	var out json.RawMessage
	return c.json(ctx, "POST", "/admin/v1/image-tests/"+task+"/delivery-recovery",
		map[string]string{"operation_id": operation}, &out)
}
