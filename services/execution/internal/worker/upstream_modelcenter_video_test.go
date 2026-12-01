package worker

import (
	"context"
	"strings"
	"testing"
)

// 参考图出公网：已公网的原样透传；本机资产地址需要对象存储，没配就明确失败。
func TestMCPublishReferenceImages(t *testing.T) {
	public := []string{"https://cdn.example.com/a.png"}
	out, err := mcPublishReferenceImages(context.Background(), ModelCenterOptions{}, "job-1", "ws_dev", public)
	if err != nil || len(out) != 1 || out[0] != public[0] {
		t.Fatalf("公网地址应原样透传: out=%v err=%v", out, err)
	}

	// 本机资产地址 + 未配置对象存储 ⇒ 明确失败，不提交注定失败的任务。
	_, err = mcPublishReferenceImages(context.Background(), ModelCenterOptions{}, "job-1", "ws_dev",
		[]string{"http://127.0.0.1:8081/api/v1/assets/ast_123/content"})
	if err == nil || !strings.Contains(err.Error(), "对象存储") {
		t.Fatalf("应提示未配置对象存储，实际 %v", err)
	}

	// 既不是公网、也不是资产地址 ⇒ 直接拒绝，不猜。
	_, err = mcPublishReferenceImages(context.Background(), ModelCenterOptions{}, "job-1", "ws_dev",
		[]string{"http://127.0.0.1:9000/foo/bar.png"})
	if err == nil || !strings.Contains(err.Error(), "可转存") {
		t.Fatalf("应拒绝无法转存的地址，实际 %v", err)
	}
}

func TestAssetIDFromURL(t *testing.T) {
	cases := map[string]string{
		"http://127.0.0.1:8081/api/v1/assets/ast_abc/content":     "ast_abc",
		"http://asset:18084/internal/v1/assets/ast_xyz/content":   "ast_xyz",
		"https://cdn.example.com/a.png":                           "",
		"":                                                        "",
	}
	for in, want := range cases {
		if got := assetIDFromURL(in); got != want {
			t.Fatalf("assetIDFromURL(%q)=%q want %q", in, got, want)
		}
	}
}

func TestImageExt(t *testing.T) {
	if imageExt("image/png") != ".png" || imageExt("image/jpeg") != ".jpg" || imageExt("image/webp") != ".webp" {
		t.Fatalf("扩展名映射不对: %q %q %q", imageExt("image/png"), imageExt("image/jpeg"), imageExt("image/webp"))
	}
}

// 视频参考图必须公网可达：本地/内网地址在 AutoDL 上取不到，提交只会白排队一次。
func TestMCRequirePublicURL(t *testing.T) {
	cases := []struct {
		url  string
		ok   bool
		want string
	}{
		{"https://cdn.example.com/a.png", true, ""},
		{"http://8.8.8.8/a.png", true, ""},
		{"http://localhost:4300/api/v1/assets/x/content", false, "本地地址"},
		{"http://127.0.0.1:4300/a.png", false, "内网/本机"},
		{"http://192.168.1.10/a.png", false, "内网/本机"},
		{"http://10.0.0.5/a.png", false, "内网/本机"},
		{"http://[::1]/a.png", false, "内网/本机"},
		{"ftp://cdn.example.com/a.png", false, "HTTP(S)"},
		{"", false, "为空"},
	}
	for _, c := range cases {
		err := mcRequirePublicURL(c.url)
		if c.ok {
			if err != nil {
				t.Fatalf("%s 应通过，实际 %v", c.url, err)
			}
			continue
		}
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Fatalf("%s 应被拒并说明 %q，实际 %v", c.url, c.want, err)
		}
	}
}

// runtime 里给了什么就只传什么，不补平台默认值。
func TestMCVideoInput(t *testing.T) {
	in := mcVideoInput(map[string]interface{}{
		"duration":   float64(5),
		"resolution": "480p横",
		"seed":       float64(42),
	}, "推镜", []string{"https://cdn.example.com/a.png"}, nil)

	if in.Prompt != "推镜" || in.Duration != 5 || in.Resolution != "480p横" || in.Seed != 42 {
		t.Fatalf("字段未透传: %+v", in)
	}
	if len(in.ReferenceImageURLs) != 1 || len(in.ReferenceAudioURLs) != 0 {
		t.Fatalf("参考素材不对: %+v", in)
	}

	empty := mcVideoInput(map[string]interface{}{}, "推镜", []string{"https://cdn.example.com/a.png"}, nil)
	if empty.Duration != 0 || empty.Resolution != "" || empty.Seed != 0 {
		t.Fatalf("未给的字段不应补默认值: %+v", empty)
	}
}
