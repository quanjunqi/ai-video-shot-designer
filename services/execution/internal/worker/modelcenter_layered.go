package worker

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"

	"shotdesigner/services/execution/internal/modelcenter"
)

func mcCheckLayeredFile(format string, file modelcenter.ImageFile, data []byte, contentType string) error {
	ct, _, _ := mime.ParseMediaType(contentType)
	if format != "psd_zip" {
		if ct == "application/zip" || file.Mime == "application/zip" {
			return errors.New("ZIP output missing explicit layered format")
		}
		return nil
	}
	if ct != "application/zip" || file.Mime != ct || file.Bytes != int64(len(data)) ||
		len(data) < 4 || !bytes.Equal(data[:4], []byte{'P', 'K', 3, 4}) {
		return errors.New("layered package type or length mismatch")
	}
	sum := sha256.Sum256(data)
	if len(file.SHA256) != 64 || file.SHA256 != hex.EncodeToString(sum[:]) {
		return errors.New("layered package digest mismatch")
	}
	return nil
}

func mcLayeredResult(result map[string]any, index int, file modelcenter.ImageFile, assetID, configID string) {
	prefix := fmt.Sprintf("output.layered_packages.%d.", index)
	result[prefix+"asset_id"] = assetID
	result[prefix+"sha256"] = file.SHA256
	result[prefix+"bytes"] = file.Bytes
	result[prefix+"gateway_file_id"] = file.FileID
	result[prefix+"config_id"] = configID
	result[prefix+"status"] = "package_candidate"
	result[prefix+"approved"] = false
}
