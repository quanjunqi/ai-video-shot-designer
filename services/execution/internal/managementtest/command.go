package managementtest

import (
	"context"
	"encoding/json"
	"errors"
	"os"
)

// Execute writes only sanitized metadata and a digest-verified original package.
// The intent file is reusable; changing its operation ID means a new paid test.
func Execute(ctx context.Context, journal Journal, gateway *Client, source Source, intentPath, outputPath string) (Result, error) {
	return ExecuteRecovery(ctx, journal, gateway, source, intentPath, outputPath, "")
}

func ExecuteRecovery(ctx context.Context, journal Journal, gateway *Client, source Source, intentPath, outputPath, recoveryOperation string) (Result, error) {
	data, err := os.ReadFile(intentPath)
	if err != nil {
		return Result{}, errors.New("read intent failed")
	}
	var intent Intent
	if err := json.Unmarshal(data, &intent); err != nil {
		return Result{}, errors.New("invalid intent JSON")
	}
	var r Result
	if recoveryOperation == "" {
		r, err = Run(ctx, journal, gateway, source, intent)
	} else {
		r, err = RecoverOriginal(ctx, journal, gateway, intent, recoveryOperation)
	}
	if err != nil || r.State != "succeeded" || outputPath == "" {
		return r, err
	}
	if data, err := os.ReadFile(outputPath); err == nil {
		if SHA(data) == r.Files[0].SHA256 {
			return r, nil
		}
		return r, errors.New("existing package differs; refusing overwrite")
	} else if !errors.Is(err, os.ErrNotExist) {
		return r, err
	}
	pkg, err := gateway.Download(ctx, r.Files[0])
	if err != nil {
		return r, err
	}
	f, err := os.OpenFile(outputPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return r, err
	}
	_, writeErr := f.Write(pkg)
	closeErr := f.Close()
	return r, errors.Join(writeErr, closeErr)
}
