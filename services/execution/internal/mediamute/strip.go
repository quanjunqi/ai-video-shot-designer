// Package mediamute derives a silent video while preserving encoded picture packets.
package mediamute

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const maxBytes = 512 << 20

func Available() error {
	for _, binary := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(binary); err != nil {
			return errors.New("silent video processor is unavailable")
		}
	}
	return nil
}

type runner func(context.Context, string, ...string) ([]byte, error)

func Strip(ctx context.Context, source []byte) ([]byte, error) {
	return strip(ctx, source, func(ctx context.Context, binary string, args ...string) ([]byte, error) {
		return exec.CommandContext(ctx, binary, args...).Output()
	})
}

func strip(ctx context.Context, source []byte, run runner) ([]byte, error) {
	if len(source) == 0 || len(source) > maxBytes {
		return nil, errors.New("invalid source video size")
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	dir, err := os.MkdirTemp("", "shotdesigner-silent-")
	if err != nil {
		return nil, errors.New("cannot prepare silent video workspace")
	}
	defer func() { _ = os.RemoveAll(dir) }() // Best-effort cleanup of this private temporary directory only.
	in, out := filepath.Join(dir, "source.media"), filepath.Join(dir, "silent.mp4")
	if err := os.WriteFile(in, source, 0600); err != nil {
		return nil, errors.New("cannot stage source video")
	}
	// Only private local files; no shell or source-provided network protocols.
	if _, err := run(ctx, "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", in, "-map", "0:v:0", "-c:v", "copy", "-an", "-map_metadata", "-1", "-movflags", "+faststart", out); err != nil {
		return nil, errors.New("silent video processing failed; source retained")
	}
	probe, err := run(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", out)
	if err != nil || strings.TrimSpace(string(probe)) != "" {
		return nil, errors.New("silent video audio-track verification failed")
	}
	info, err := os.Stat(out)
	if err != nil || info.Size() <= 0 || info.Size() > maxBytes {
		return nil, errors.New("invalid silent video output size")
	}
	content, err := os.ReadFile(out)
	if err != nil {
		return nil, errors.New("cannot read silent video output")
	}
	return content, nil
}
