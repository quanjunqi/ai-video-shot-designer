package worker

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"strings"

	"shotdesigner/services/execution/internal/modelcenter"
)

// mcPrepareImageReferences leaves editing/masks and the default transport on
// private gateway files. URL mode uploads bytes to OSS before model submission.
func mcPrepareImageReferences(ctx context.Context, mc ModelCenterOptions, client *modelcenter.Client, runtime map[string]interface{}, modelCode, jobID string) (source, mask string, files, urls []string, err error) {
	refs := mcURLList(runtime, "reference_images")
	if mc.ImageReferenceMode != "url" || len(refs) == 0 {
		source, mask, files, err = mcUploadImages(ctx, mc, client, runtime, modelCode)
		return
	}
	sourceRaw, _ := runtime["source_image"].(string)
	maskRaw, _ := runtime["mask_image"].(string)
	if strings.TrimSpace(sourceRaw) != "" || strings.TrimSpace(maskRaw) != "" {
		return "", "", nil, nil, errors.New("URL参考图不能与原图或蒙版混用")
	}
	if mc.ImageRefs == nil {
		return "", "", nil, nil, errors.New("图片URL模式未配置OSS上传器，未提交模型")
	}
	var total int64
	for i, raw := range refs {
		data, mime, readErr := mcFetchImage(ctx, mc.Downloader, raw, mc.MaxImageBytes(), mc.PublicBaseURL, mc.InternalBaseURL)
		if readErr != nil {
			return "", "", nil, nil, fmt.Errorf("读取参考图[%d]失败", i+1)
		}
		total += int64(len(data))
		if total > 20<<20 {
			return "", "", nil, nil, errors.New("参考图合计超过20MB，未提交模型")
		}
		mime, err = imageReferenceMIME(data)
		if err != nil {
			return "", "", nil, nil, fmt.Errorf("参考图[%d]内容不符合PNG/JPEG或像素限制", i+1)
		}
		name := fmt.Sprintf("%s/%d-%s%s", jobID, i+1, shortHash(data), imageExt(mime))
		u, uploadErr := mc.ImageRefs.Put(ctx, name, data, mime)
		if uploadErr != nil {
			return "", "", nil, nil, fmt.Errorf("上传参考图[%d]失败", i+1)
		}
		if !strings.HasPrefix(u, "https://") || mcRequirePublicURL(u) != nil {
			return "", "", nil, nil, fmt.Errorf("参考图[%d]签名地址无效", i+1)
		}
		urls = append(urls, u)
		Logger.Info("modelcenter: image reference uploaded", "job_id", jobID, "index", i+1, "bytes", len(data))
	}
	return
}

// Keep the private-file path's media limits when moving uploads out of the gateway.
func imageReferenceMIME(data []byte) (string, error) {
	info, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || info.Width <= 0 || info.Height <= 0 || info.Width > 8192 || info.Height > 8192 || int64(info.Width)*int64(info.Height) > 25000000 {
		return "", errors.New("invalid image dimensions")
	}
	if format != "png" && format != "jpeg" {
		return "", errors.New("unsupported image format")
	}
	if _, _, err := image.Decode(bytes.NewReader(data)); err != nil {
		return "", errors.New("corrupted image")
	}
	return "image/" + format, nil
}
