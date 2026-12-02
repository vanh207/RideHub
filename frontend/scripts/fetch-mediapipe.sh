#!/usr/bin/env bash
# Tải MediaPipe Tasks Vision + model FaceLandmarker đã ghim phiên bản.
# Không commit WASM/model; chỉ commit manifest, LICENSE và NOTICE.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/vendor/mediapipe"
VERSION="${MEDIAPIPE_TASKS_VISION_VERSION:-1.2.3}"
PACKAGE_URL="https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-${VERSION}.tgz"
PACKAGE_SHA256_EXPECTED="469602650dab70256df387983ea44e85fa66020335bae85a54fa8fda062ca0a0"
MODEL_URL="https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
MODEL_SHA256_EXPECTED="64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"

mkdir -p "$ROOT/wasm" "$ROOT/models"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

sha256() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    sha256sum "$1" | awk '{print $1}'
  fi
}

check_expected() {
  local file="$1"
  local expected="$2"
  local label="$3"
  if [[ -n "$expected" && "$expected" != "null" ]]; then
    local actual
    actual="$(sha256 "$file")"
    if [[ "$actual" != "$expected" ]]; then
      echo "SHA-256 không khớp cho $label" >&2
      echo "  mong đợi: $expected" >&2
      echo "  thực tế:   $actual" >&2
      exit 1
    fi
  fi
}

echo "Đang tải @mediapipe/tasks-vision@${VERSION}..."
curl -fsSL "$PACKAGE_URL" -o "$TMP/tasks-vision.tgz"
check_expected "$TMP/tasks-vision.tgz" "$PACKAGE_SHA256_EXPECTED" "gói MediaPipe"
PACKAGE_SHA="$(sha256 "$TMP/tasks-vision.tgz")"
tar -xzf "$TMP/tasks-vision.tgz" -C "$TMP"
PACKAGE_DIR="$TMP/package"
if [[ ! -d "$PACKAGE_DIR/wasm" ]]; then
  echo "Gói MediaPipe thiếu thư mục wasm." >&2
  exit 1
fi

cp -f "$PACKAGE_DIR"/wasm/* "$ROOT/wasm/"
if [[ -f "$PACKAGE_DIR/vision_bundle.mjs" ]]; then
  cp -f "$PACKAGE_DIR/vision_bundle.mjs" "$ROOT/vision_bundle.mjs"
else
  echo "Gói MediaPipe thiếu vision_bundle.mjs." >&2
  exit 1
fi
if [[ -f "$PACKAGE_DIR/LICENSE" ]]; then
  cp -f "$PACKAGE_DIR/LICENSE" "$ROOT/LICENSE-mediapipe.txt"
elif [[ ! -f "$ROOT/LICENSE-mediapipe.txt" ]]; then
  curl -fsSL "https://www.apache.org/licenses/LICENSE-2.0.txt" -o "$ROOT/LICENSE-mediapipe.txt"
fi

echo "Đang tải model FaceLandmarker..."
curl -fsSL "$MODEL_URL" -o "$TMP/face_landmarker.task"
MODEL_SHA="$(sha256 "$TMP/face_landmarker.task")"
if [[ "$MODEL_SHA" != "$MODEL_SHA256_EXPECTED" ]]; then
  echo "SHA-256 model không khớp." >&2
  echo "  mong đợi: $MODEL_SHA256_EXPECTED" >&2
  echo "  thực tế:   $MODEL_SHA" >&2
  exit 1
fi
cp -f "$TMP/face_landmarker.task" "$ROOT/models/face_landmarker.task"

python3 - "$ROOT" "$VERSION" "$PACKAGE_URL" "$PACKAGE_SHA" "$MODEL_URL" "$MODEL_SHA" <<'PY'
import hashlib
import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
version, package_url, package_sha, model_url, model_sha = sys.argv[2:7]

def digest(path: pathlib.Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()

files = {}
total = 0
bundle = root / "vision_bundle.mjs"
if bundle.is_file():
    files["vision_bundle.mjs"] = digest(bundle)
for path in sorted((root / "wasm").glob("*")):
    if path.is_file():
        files[f"wasm/{path.name}"] = digest(path)
        total += path.stat().st_size

manifest = {
    "package": {
        "name": "@mediapipe/tasks-vision",
        "version": version,
        "license": "Apache-2.0",
        "tarball": package_url,
        "sha256": package_sha,
        "unpacked_bytes": 31398574,
        "wasm_bytes": total,
    },
    "model": {
        "name": "face_landmarker",
        "url": model_url,
        "sha256": model_sha,
        "bytes": (root / "models" / "face_landmarker.task").stat().st_size,
        "license": "Apache-2.0",
    },
    "files": files,
}
(root / "manifest.json").write_text(
    json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
print(f"Manifest created: {root / 'manifest.json'}")
PY

echo "Xong. WASM/model nằm trong $ROOT và đã được .gitignore bỏ qua."
