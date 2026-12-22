package worker

import (
	"context"
	"encoding/json"
	"fmt"

	"shotdesigner/services/execution/internal/artifact"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/services/execution/internal/mediamute"
)

// The provider video is persisted first. Processing never calls the provider.
func mcSilentVideo(ctx context.Context, mc ModelCenterOptions, j job.Job, index int, source []byte) (string, error) {
	process := mc.SilentVideo
	if process == nil {
		process = mediamute.Strip
	}
	body, err := process(ctx, source)
	if err != nil {
		return "", fmt.Errorf("silent derivative: %w", err)
	}
	res, err := mc.Artifacts.PersistContent(ctx, artifact.PersistOptions{
		WorkspaceID: j.WorkspaceID, ActorID: "system:execution", ProjectID: j.ProjectID,
		EpisodeID: j.EpisodeID, Kind: "video", Name: fmt.Sprintf("%s-%d-silent", j.ID, index+1),
	}, body, "video/mp4")
	if err != nil {
		return "", fmt.Errorf("persist silent derivative: %w", err)
	}
	return mcPublicURL(mc.PublicBaseURL, res.AssetID)
}

// Failed delivery retains the raw-asset association, without publishing raw as a silent result.
func mcSilentFailure(ctx context.Context, s mcStore, j job.Job, runtime map[string]interface{}, result map[string]any, cause error) {
	msg := "modelcenter: 静默音轨处理未通过，原片已保留；上游已完成，请恢复交付，勿重拍: " + cause.Error()
	raw, err := json.Marshal(mcResultPayload{Runtime: runtime, Result: result})
	if err != nil {
		mcFail(ctx, s, j, msg)
		return
	}
	wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), mcWriteTimeout)
	defer cancel()
	if err := s.Complete(wctx, j.ID, false, raw, msg); err != nil {
		Logger.Warn("modelcenter: silent delivery failure write failed", "job_id", j.ID)
	}
}
