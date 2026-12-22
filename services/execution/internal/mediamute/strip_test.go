package mediamute

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSilentVideoCopiesPicturesAndChecksAudio(t *testing.T) {
	calls := 0
	var workspace string
	out, err := strip(context.Background(), []byte("original"), func(ctx context.Context, binary string, args ...string) ([]byte, error) {
		calls++
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("processing must have a deadline")
		}
		if binary == "ffmpeg" {
			joined := strings.Join(args, " ")
			if !strings.Contains(joined, "-map 0:v:0 -c:v copy -an") || !strings.Contains(joined, "-protocol_whitelist file,pipe") {
				t.Fatal("must stream-copy pictures and restrict input protocols")
			}
			workspace = filepath.Dir(args[len(args)-1])
			return nil, os.WriteFile(args[len(args)-1], []byte("pictures-only"), 0600)
		}
		if binary != "ffprobe" || !strings.Contains(strings.Join(args, " "), "-select_streams a") {
			t.Fatal("audio absence must be verified")
		}
		return nil, nil
	})
	if err != nil || string(out) != "pictures-only" || calls != 2 {
		t.Fatal(out, err, calls)
	}
	if _, err := os.Stat(workspace); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("temporary source must be cleaned up")
	}
}

func TestProcessingOrAudioVerificationFailureDoesNotDeliver(t *testing.T) {
	for _, failure := range []string{"process", "probe", "audio"} {
		t.Run(failure, func(t *testing.T) {
			out, err := strip(context.Background(), []byte("original"), func(_ context.Context, binary string, args ...string) ([]byte, error) {
				if binary == "ffmpeg" {
					if failure == "process" {
						return nil, errors.New("failed")
					}
					return nil, os.WriteFile(args[len(args)-1], []byte("video"), 0600)
				}
				if failure == "probe" {
					return nil, errors.New("failed")
				}
				return []byte("1\n"), nil
			})
			if err == nil || out != nil {
				t.Fatal("unverified content must not be delivered")
			}
		})
	}
}
