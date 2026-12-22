// Package objstore 把「本机/内网的参考图」放到公网可读的对象存储上。
//
// 为什么需要它：视频上游（AutoDL ComfyUI）只接受公网 HTTP(S) 参考图，它自己来拉；
// 工作台资产在本机（127.0.0.1:8081 的 asset 服务），上游根本取不到。
// 因此在提交视频前把参考图转存到对象存储，再把对象存储地址交给上游。
//
// 边界：
//   - 只做 Put，不做删除/列举：转存的对象是上游一次性的输入，清理交给桶的生命周期规则。
//   - 默认 Put 保持视频的公共地址兼容；Signed() 用于图片参考，返回一小时 GET 签名，支持私有桶。
package objstore

import (
	"bytes"
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/aliyun/aliyun-oss-go-sdk/oss"
)

// OSS 是阿里云 OSS 的最小上传实现。
type OSS struct {
	bucket     *oss.Bucket
	publicBase string
	prefix     string
	signed     bool
}

// OSSOptions 是装配参数（来自部署配置，密钥只进内存）。
type OSSOptions struct {
	Endpoint        string // 如 oss-cn-hangzhou.aliyuncs.com
	Bucket          string
	AccessKeyID     string
	AccessKeySecret string
	// PublicBase 是该桶的**公网**访问根地址：自定义域名（https://cdn.example.com）
	// 或不带签名的桶域名（https://bucket.oss-cn-hangzhou.aliyuncs.com）。为空则按桶域名拼。
	PublicBase string
	// Prefix 是对象键前缀，默认 video-refs。
	Prefix string
}

// NewOSS 构造上传器；缺任何一项都返回错误（宁可明确不可用，也不要提交注定失败的任务）。
func NewOSS(o OSSOptions) (*OSS, error) {
	endpoint := strings.TrimSpace(o.Endpoint)
	if endpoint != "" && !strings.Contains(endpoint, "://") {
		endpoint = "https://" + endpoint
	}
	bucketName := strings.TrimSpace(o.Bucket)
	if endpoint == "" || bucketName == "" || strings.TrimSpace(o.AccessKeyID) == "" || strings.TrimSpace(o.AccessKeySecret) == "" {
		return nil, fmt.Errorf("objstore: endpoint/bucket/access key 不完整")
	}
	client, err := oss.New(endpoint, o.AccessKeyID, o.AccessKeySecret)
	if err != nil {
		return nil, fmt.Errorf("objstore: init client: %w", err)
	}
	bucket, err := client.Bucket(bucketName)
	if err != nil {
		return nil, fmt.Errorf("objstore: open bucket: %w", err)
	}
	base := strings.TrimRight(strings.TrimSpace(o.PublicBase), "/")
	if base == "" {
		base = "https://" + bucketName + "." + strings.TrimPrefix(strings.TrimPrefix(endpoint, "https://"), "http://")
	}
	prefix := strings.Trim(strings.TrimSpace(o.Prefix), "/")
	if prefix == "" {
		prefix = "video-refs"
	}
	return &OSS{bucket: bucket, publicBase: base, prefix: prefix}, nil
}

// Put 上传一份内容并返回公网 URL。
func (s *OSS) Put(ctx context.Context, name string, data []byte, contentType string) (string, error) {
	if len(data) == 0 {
		return "", fmt.Errorf("objstore: empty content")
	}
	key := s.prefix + "/" + strings.TrimLeft(name, "/")
	opts := []oss.Option{oss.ContentType(contentType), oss.WithContext(ctx)}
	if err := s.bucket.PutObject(key, bytes.NewReader(data), opts...); err != nil {
		return "", fmt.Errorf("objstore: upload failed")
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if s.signed {
		u, err := s.bucket.SignURL(key, oss.HTTPGet, int64(time.Hour/time.Second))
		if err != nil {
			return "", fmt.Errorf("objstore: sign failed")
		}
		return u, nil
	}
	return s.publicBase + "/" + key, nil
}

// Signed returns an uploader using one-hour GET signatures on the native OSS
// endpoint. It also works with private buckets and does not depend on CDN ACLs.
func (s *OSS) Signed() *OSS {
	copy := *s
	copy.signed = true
	return &copy
}

// PublicBase 供测试与日志使用（不含密钥）。
func (s *OSS) PublicBase() string { return s.publicBase }
