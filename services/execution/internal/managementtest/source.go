package managementtest

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

type Uploader interface {
	Put(context.Context, string, []byte, string) (string, error)
}

type AssetSource struct {
	BaseURL  string
	Uploader Uploader
}

var assetID = regexp.MustCompile(`^ast_[a-f0-9]+$`)

func (s AssetSource) Reference(ctx context.Context, i Intent) (string, error) {
	if !assetID.MatchString(i.AssetID) || s.Uploader == nil {
		return "", errors.New("asset source or object store unavailable")
	}
	req, err := http.NewRequestWithContext(ctx, "GET",
		strings.TrimRight(s.BaseURL, "/")+"/api/v1/assets/"+i.AssetID+"/content", nil)
	if err != nil {
		return "", errors.New("asset source configuration invalid")
	}
	req.Header.Set("X-Workspace-Id", i.WorkspaceID)
	client := &http.Client{
		Timeout:       30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", errors.New("asset read failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("asset HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (16<<20)+1))
	if err != nil || len(data) > 16<<20 || SHA(data) != i.SourceSHA {
		return "", errors.New("asset source length or digest mismatch")
	}
	mime := http.DetectContentType(data)
	if mime != "image/png" && mime != "image/jpeg" {
		return "", errors.New("source must be PNG or JPEG")
	}
	return s.Uploader.Put(ctx, i.OperationID+"/"+i.SourceSHA, data, mime)
}
