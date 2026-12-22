package managementtest

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/url"
	"os"
	"slices"
)

type RasterReference struct {
	AssetID string `json:"asset_id"`
	SHA256  string `json:"sha256"`
}

type RasterIntent struct {
	Intent
	Prompt     string            `json:"prompt"`
	Ratio      string            `json:"aspect_ratio"`
	References []RasterReference `json:"references"`
}

// RunRaster submits only after an immutable execution audit is reserved.
// A repeated operation queries its original receipt, including after a lost response.
func RunRaster(ctx context.Context, j Journal, g *Client, s Source, i RasterIntent) (Result, error) {
	if !uuid.MatchString(i.OperationID) || !uuid.MatchString(i.ConfigID) ||
		!digest.MatchString(i.SourceSHA) || !modelCode.MatchString(i.ModelCode) ||
		i.WorkspaceID == "" || i.ProjectID == "" || i.AssetID == "" ||
		i.Prompt == "" || len(i.Prompt) > 20000 || len(i.References) < 1 || len(i.References) > 14 {
		return Result{}, errors.New("invalid raster diagnostic intent")
	}
	for _, ref := range i.References {
		if !assetID.MatchString(ref.AssetID) || !digest.MatchString(ref.SHA256) {
			return Result{}, errors.New("invalid raster reference")
		}
	}
	payload, err := json.Marshal(struct {
		RasterIntent
		Identity string `json:"gateway_operator"`
		Contract string `json:"contract"`
	}{i, g.Identity(), "multi-reference-raster-v1"})
	if err != nil {
		return Result{}, err
	}
	fresh, err := j.Reserve(ctx, i.Intent, g.Identity(), payload)
	if err != nil {
		return Result{}, err
	}
	var result Result
	if fresh {
		err = g.validateRaster(ctx, i)
		refs := make([]string, 0, len(i.References))
		for _, ref := range i.References {
			if err != nil {
				break
			}
			sourceIntent := i.Intent
			sourceIntent.AssetID, sourceIntent.SourceSHA = ref.AssetID, ref.SHA256
			var remote string
			remote, err = s.Reference(ctx, sourceIntent)
			u, parseErr := url.Parse(remote)
			if err == nil && (parseErr != nil || u.Scheme != "https" || u.Host == "" || u.User != nil) {
				err = errors.New("public HTTPS reference required")
			}
			refs = append(refs, remote)
		}
		if err == nil {
			err = g.json(ctx, "POST", "/admin/v1/image-models/"+i.ModelCode+"/tests", map[string]any{
				"operation_id": i.OperationID, "config_id": i.ConfigID, "confirmed": true, "operation": "generate",
				"input": map[string]any{"prompt": i.Prompt, "aspect_ratio": i.Ratio, "count": 1, "reference_image_urls": refs},
			}, &result)
		}
	} else {
		result, err = g.Find(ctx, i.Intent)
	}
	if err != nil {
		result = Result{State: "unknown", Reason: "query_original_operation_only"}
	}
	result = validateRasterResult(result, i.ConfigID)
	if saveErr := j.Finish(ctx, i.OperationID, result); saveErr != nil {
		return result, saveErr
	}
	return result, err
}

func (c *Client) validateRaster(ctx context.Context, i RasterIntent) error {
	var out struct {
		ID     string `json:"config_id"`
		Config struct {
			Format string   `json:"output_format"`
			Mode   string   `json:"upstream_execution_mode"`
			Ratios []string `json:"aspect_ratios"`
			Max    int      `json:"reference_max"`
		} `json:"config"`
	}
	if err := c.json(ctx, "GET", "/admin/v1/image-models/"+i.ModelCode, nil, &out); err != nil {
		return err
	}
	if out.ID != i.ConfigID || out.Config.Format != "" || out.Config.Mode != "asynchronous" ||
		out.Config.Max < len(i.References) || !slices.Contains(out.Config.Ratios, i.Ratio) {
		return errors.New("raster configuration changed or does not support request")
	}
	return nil
}

func validateRasterResult(r Result, config string) Result {
	if r.State == "" || (r.State != "unknown" && !uuid.MatchString(r.TaskID)) ||
		(r.TaskID != "" && r.ConfigID != config) {
		return Result{State: "unknown", Reason: "missing_task_or_config_mismatch"}
	}
	switch r.State {
	case "queued", "processing", "unknown", "failed", "succeeded":
	default:
		return Result{State: "unknown", Reason: "unrecognized_task_state"}
	}
	if r.State == "succeeded" && (len(r.Files) != 1 ||
		!digest.MatchString(r.Files[0].SHA256) || r.Files[0].Bytes <= 0 ||
		r.Files[0].Bytes > 64<<20 || (r.Files[0].MIME != "image/png" && r.Files[0].MIME != "image/jpeg")) {
		return Result{TaskID: r.TaskID, ConfigID: config, State: "unknown", Reason: "invalid_raster_delivery"}
	}
	if r.ErrorCode != "" && !modelCode.MatchString(r.ErrorCode) {
		r.ErrorCode = "REDACTED_ERROR_CODE"
	}
	return r
}

func ExecuteRaster(ctx context.Context, j Journal, g *Client, s Source, intentPath, output string) (Result, error) {
	data, err := os.ReadFile(intentPath)
	if err != nil {
		return Result{}, errors.New("read raster intent failed")
	}
	var i RasterIntent
	if err := json.Unmarshal(data, &i); err != nil {
		return Result{}, errors.New("invalid raster intent JSON")
	}
	result, err := RunRaster(ctx, j, g, s, i)
	if err != nil || result.State != "succeeded" || output == "" {
		return result, err
	}
	if data, err := os.ReadFile(output); err == nil {
		if SHA(data) == result.Files[0].SHA256 {
			return result, nil
		}
		return result, errors.New("existing raster differs; refusing overwrite")
	} else if !errors.Is(err, os.ErrNotExist) {
		return result, err
	}
	data, err = g.Download(ctx, result.Files[0])
	if err != nil {
		return result, err
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > 64<<20 {
		return result, errors.New("invalid raster image")
	}
	file, err := os.OpenFile(output, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return result, err
	}
	_, writeErr := file.Write(data)
	return result, errors.Join(writeErr, file.Close())
}
