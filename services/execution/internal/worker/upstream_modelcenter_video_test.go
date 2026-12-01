package worker

import (
	"strings"
	"testing"
)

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
