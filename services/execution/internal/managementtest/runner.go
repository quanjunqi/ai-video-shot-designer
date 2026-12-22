// Package managementtest runs explicit operator diagnostics through the local
// gateway's authenticated management API, separately from production routing.
package managementtest

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
)

type Intent struct {
	OperationID string `json:"operation_id"`
	WorkspaceID string `json:"workspace_id"`
	ProjectID   string `json:"project_id"`
	ModelCode   string `json:"model_code"`
	ConfigID    string `json:"config_id"`
	AssetID     string `json:"asset_id"`
	SourceSHA   string `json:"source_sha256"`
}

type File struct {
	ID     string `json:"file_id"`
	SHA256 string `json:"sha256"`
	Bytes  int64  `json:"bytes"`
	MIME   string `json:"mime"`
}

type Result struct {
	TaskID       string `json:"task_id"`
	ConfigID     string `json:"config_id"`
	State        string `json:"state"`
	OutputFormat string `json:"output_format,omitempty"`
	Files        []File `json:"files,omitempty"`
	Reason       string `json:"reason,omitempty"`
	ErrorCode    string `json:"error_code,omitempty"`
}

type Journal interface {
	Reserve(context.Context, Intent, string, json.RawMessage) (bool, error)
	Finish(context.Context, string, Result) error
}

type Gateway interface {
	Identity() string
	ValidateConfig(context.Context, Intent) error
	Submit(context.Context, Intent, string) (Result, error)
	Find(context.Context, Intent) (Result, error)
}

type Source interface {
	Reference(context.Context, Intent) (string, error)
}

var uuid = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
var digest = regexp.MustCompile(`^[a-f0-9]{64}$`)
var modelCode = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,100}$`)

func Run(ctx context.Context, j Journal, g Gateway, s Source, i Intent) (Result, error) {
	if !uuid.MatchString(i.OperationID) || !uuid.MatchString(i.ConfigID) ||
		!digest.MatchString(i.SourceSHA) || !modelCode.MatchString(i.ModelCode) ||
		i.WorkspaceID == "" || i.ProjectID == "" || i.AssetID == "" || g.Identity() == "" {
		return Result{}, errors.New("invalid management test intent")
	}
	payload, err := json.Marshal(struct {
		Intent
		Identity string `json:"gateway_operator"`
		Mode     string `json:"contract"`
	}{i, g.Identity(), "single-reference-psd-zip-v1"})
	if err != nil {
		return Result{}, err
	}
	fresh, err := j.Reserve(ctx, i, g.Identity(), payload)
	if err != nil {
		return Result{}, fmt.Errorf("reserve audit: %w", err)
	}
	var r Result
	if fresh {
		// Only the process that inserted the immutable audit may submit, once.
		if err = g.ValidateConfig(ctx, i); err == nil {
			var ref string
			ref, err = s.Reference(ctx, i)
			if err == nil {
				r, err = g.Submit(ctx, i, ref)
			}
		}
	} else {
		r, err = g.Find(ctx, i)
	}
	if err != nil {
		r = Result{State: "unknown", Reason: "query_original_operation_only"}
	}
	r = validateResult(r, i)
	if saveErr := j.Finish(ctx, i.OperationID, r); saveErr != nil {
		return r, fmt.Errorf("save audit result; query original operation only: %w", saveErr)
	}
	if err != nil {
		return r, errors.New("management request unresolved; query original operation only")
	}
	return r, nil
}

func validateResult(r Result, i Intent) Result {
	if r.State == "" || (r.State != "unknown" && r.TaskID == "") || (r.TaskID != "" && r.ConfigID != i.ConfigID) {
		r = Result{State: "unknown", Reason: "missing_task_or_config_mismatch"}
	}
	switch r.State {
	case "queued", "processing", "unknown", "failed", "succeeded":
	default:
		r = Result{State: "unknown", Reason: "unrecognized_task_state"}
	}
	if len(r.ErrorCode) > 100 || (r.ErrorCode != "" && !regexp.MustCompile(`^[A-Z0-9_]+$`).MatchString(r.ErrorCode)) {
		r.ErrorCode = "REDACTED_ERROR_CODE"
	}
	if r.State == "succeeded" && (r.OutputFormat != "psd_zip" || len(r.Files) != 1 ||
		!digest.MatchString(r.Files[0].SHA256) || r.Files[0].Bytes <= 0 ||
		r.Files[0].Bytes > 64<<20 || r.Files[0].MIME != "application/zip") {
		r = Result{TaskID: r.TaskID, ConfigID: r.ConfigID, State: "unknown", Reason: "invalid_layered_delivery"}
	}
	return r
}

func SHA(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
