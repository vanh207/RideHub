"""Bộ chấm điểm khuôn mặt chạy cục bộ, không gọi mạng."""
from __future__ import annotations

import hashlib
import math
import re
import secrets
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Protocol, Sequence

from app.services.kyc_file_store import KycFileStore
from app.services.kyc_provider import (
    FaceComparisonResult,
    FaceDetectionResult,
    FaceVerificationProvider,
    LivenessResult,
)

FLAG_LOCAL_CONFIG_INVALID = "local_config_invalid"
FLAG_LOCAL_DEPENDENCY_MISSING = "local_dependency_missing"
FLAG_LOCAL_DETECTOR_MISSING = "local_detector_missing"
FLAG_LOCAL_DETECT_UNAVAILABLE = "local_detect_unavailable"
FLAG_LOCAL_LIVENESS_NOT_SUPPORTED = "local_liveness_not_supported"
FLAG_LOCAL_MODEL_HASH_MISMATCH = "local_model_hash_mismatch"
FLAG_LOCAL_MODEL_INVALID = "local_model_invalid"
FLAG_LOCAL_MODEL_MISSING = "local_model_missing"
FLAG_LOCAL_MULTIPLE_FACES = "local_multiple_faces"
FLAG_LOCAL_NO_FACE = "local_no_face"
FLAG_LOCAL_NO_SCORE = "local_no_score"
FLAG_LOCAL_SCORE_UNCALIBRATED = "local_score_uncalibrated"
FLAG_LOCAL_SCORER_ERROR = "local_scorer_error"

_SAFE_LOCAL_FLAG = re.compile(r"^[a-z0-9_]{1,40}$")
_SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")


class LocalScorerUnavailable(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class LocalFaceScore:
    score: Optional[float] = None
    quality_flags: tuple[str, ...] = ()
    trace_id: Optional[str] = None
    face_count: Optional[int] = None


class LocalFaceScorer(Protocol):
    def match(self, id_face: bytes, selfie: bytes) -> LocalFaceScore: ...

    def detect(self, image: bytes) -> Optional[int]: ...


class LocalFaceProvider(FaceVerificationProvider):
    name = "local_ml"

    def __init__(
        self,
        scorer: LocalFaceScorer,
        file_store: KycFileStore,
        *,
        model_name: str = "",
        model_sha256: str = "",
        simulated: bool = False,
    ) -> None:
        self.scorer = scorer
        self.file_store = file_store
        self.model_name = model_name.strip() or "local"
        self.model_sha256 = model_sha256.strip().lower()
        self.simulated = bool(simulated)

    @staticmethod
    def _clean_flags(values: Sequence[str]) -> list[str]:
        return sorted(
            {
                value
                for value in values
                if isinstance(value, str) and _SAFE_LOCAL_FLAG.fullmatch(value)
            }
        )

    @staticmethod
    def _trace_id() -> str:
        return secrets.token_hex(8)

    @staticmethod
    def _valid_score(value: object) -> Optional[float]:
        if value is None:
            return None
        try:
            score = float(value)
        except (TypeError, ValueError):
            return None
        if not math.isfinite(score) or not 0 <= score <= 1:
            return None
        return score

    def _read(self, path: Optional[str]) -> bytes:
        if not path:
            raise ValueError("missing image path")
        return self.file_store.read(path)

    def compare(self, id_photo_path: str, selfie_path: str) -> FaceComparisonResult:
        trace_id = self._trace_id()
        try:
            result = self.scorer.match(
                self._read(id_photo_path), self._read(selfie_path)
            )
            trace_id = result.trace_id or trace_id
            score = self._valid_score(result.score)
            flags = ["manual_review_required", *self._clean_flags(result.quality_flags)]
            if score is None:
                flags.append(FLAG_LOCAL_NO_SCORE)
            return FaceComparisonResult(
                score=score,
                flags=sorted(set(flags)),
                provider=self.name if score is not None else "manual",
                vendor_trace_id=trace_id,
                simulated=self.simulated,
                fallback_reason=None if score is not None else FLAG_LOCAL_NO_SCORE,
            )
        except Exception:
            return FaceComparisonResult(
                score=None,
                flags=sorted({"manual_review_required", FLAG_LOCAL_SCORER_ERROR}),
                provider="manual",
                vendor_trace_id=trace_id,
                simulated=self.simulated,
                fallback_reason=FLAG_LOCAL_SCORER_ERROR,
            )

    def detect_face(self, image_path: str) -> FaceDetectionResult:
        try:
            detect = getattr(self.scorer, "detect", None)
            if not callable(detect):
                raise TypeError("detector unavailable")
            raw = self._read(image_path)
            detected = detect(raw)
            face_count = None
            if detected is not None:
                count = int(detected)
                face_count = count if count >= 0 else None
            flags = ["manual_review_required"]
            if face_count is None:
                flags.append(FLAG_LOCAL_DETECT_UNAVAILABLE)
            return FaceDetectionResult(face_count=face_count, flags=sorted(set(flags)))
        except Exception:
            return FaceDetectionResult(
                face_count=None,
                flags=sorted({"manual_review_required", FLAG_LOCAL_DETECT_UNAVAILABLE}),
            )

    def check_liveness(self, frame_paths: list[str], challenge: str) -> LivenessResult:
        return LivenessResult(
            result="manual_review",
            flags=sorted(
                {"manual_review_required", FLAG_LOCAL_LIVENESS_NOT_SUPPORTED}
            ),
            vendor_trace_id=self._trace_id(),
            simulated=self.simulated,
        )

    def status(self) -> dict[str, object]:
        return {
            "backend": str(getattr(self.scorer, "backend", "local")),
            "model_name": self.model_name,
            "model_sha256": self.model_sha256[:12] or None,
            "simulated": self.simulated,
        }


class OnnxLocalScorer:
    backend = "onnx"

    def __init__(
        self,
        model_path: str,
        expected_sha256: str,
        *,
        input_layout: str = "nchw",
        input_range: str = "minus1_1",
        input_size: int = 112,
    ) -> None:
        layout = input_layout.strip().lower()
        value_range = input_range.strip().lower()
        size = int(input_size)
        if layout not in {"nchw", "nhwc"}:
            raise LocalScorerUnavailable(FLAG_LOCAL_CONFIG_INVALID)
        if value_range not in {"0_1", "minus1_1", "raw"}:
            raise LocalScorerUnavailable(FLAG_LOCAL_CONFIG_INVALID)
        if size < 32 or size > 512:
            raise LocalScorerUnavailable(FLAG_LOCAL_CONFIG_INVALID)
        digest = expected_sha256.strip().lower()
        if not _SHA256_PATTERN.fullmatch(digest):
            raise LocalScorerUnavailable(FLAG_LOCAL_CONFIG_INVALID)

        try:
            import cv2
            import numpy as np
            import onnxruntime as ort
        except ImportError as exc:
            raise LocalScorerUnavailable(FLAG_LOCAL_DEPENDENCY_MISSING) from exc

        path = Path(model_path).expanduser()
        if not path.is_file():
            raise LocalScorerUnavailable(FLAG_LOCAL_MODEL_MISSING)
        if self._sha256_file(path) != digest:
            raise LocalScorerUnavailable(FLAG_LOCAL_MODEL_HASH_MISMATCH)

        cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
        cascade = cv2.CascadeClassifier(str(cascade_path))
        if cascade.empty():
            raise LocalScorerUnavailable(FLAG_LOCAL_DETECTOR_MISSING)

        try:
            options = ort.SessionOptions()
            options.log_severity_level = 3
            session = ort.InferenceSession(
                str(path),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
        except Exception as exc:
            raise LocalScorerUnavailable(FLAG_LOCAL_MODEL_INVALID) from exc

        inputs = session.get_inputs()
        if not inputs:
            raise LocalScorerUnavailable(FLAG_LOCAL_MODEL_INVALID)

        self._cv2 = cv2
        self._np = np
        self._session = session
        self._cascade = cascade
        self._input_name = inputs[0].name
        self._input_layout = layout
        self._input_range = value_range
        self._input_size = size

    @staticmethod
    def _sha256_file(path: Path) -> str:
        digest = hashlib.sha256()
        with path.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()

    def _decode(self, image: bytes):
        buffer = self._np.frombuffer(image, dtype=self._np.uint8)
        decoded = self._cv2.imdecode(buffer, self._cv2.IMREAD_COLOR)
        if decoded is None:
            raise ValueError("invalid image")
        return decoded

    def _faces(self, image):
        gray = self._cv2.cvtColor(image, self._cv2.COLOR_BGR2GRAY)
        faces = self._cascade.detectMultiScale(
            gray,
            scaleFactor=1.1,
            minNeighbors=4,
            minSize=(30, 30),
        )
        if len(faces) == 0:
            return None, 0
        x, y, width, height = max(faces, key=lambda rect: int(rect[2]) * int(rect[3]))
        return (int(x), int(y), int(width), int(height)), len(faces)

    def _preprocess(self, image, box):
        x, y, width, height = box
        margin = int(max(width, height) * 0.2)
        left = max(0, x - margin)
        top = max(0, y - margin)
        right = min(image.shape[1], x + width + margin)
        bottom = min(image.shape[0], y + height + margin)
        crop = image[top:bottom, left:right]
        if crop.size == 0:
            crop = image
        blob = self._cv2.resize(
            crop,
            (self._input_size, self._input_size),
            interpolation=self._cv2.INTER_AREA,
        )
        rgb = self._cv2.cvtColor(blob, self._cv2.COLOR_BGR2RGB).astype(self._np.float32)
        rgb /= 255.0
        if self._input_range == "minus1_1":
            rgb = (rgb - 0.5) * 2.0
        elif self._input_range == "raw":
            rgb *= 255.0
        if self._input_layout == "nchw":
            rgb = self._np.transpose(rgb, (2, 0, 1))
        return self._np.expand_dims(rgb.astype(self._np.float32), axis=0)

    def _embedding(self, image):
        outputs = self._session.run(None, {self._input_name: image})
        if not outputs:
            raise ValueError("model returned no output")
        vector = self._np.asarray(outputs[0]).reshape(-1).astype(self._np.float32)
        norm = self._np.linalg.norm(vector)
        if vector.size == 0 or not self._np.isfinite(norm) or norm == 0:
            raise ValueError("invalid embedding")
        return vector / norm

    def match(self, id_face: bytes, selfie: bytes) -> LocalFaceScore:
        trace_id = secrets.token_hex(8)
        try:
            id_image = self._decode(id_face)
            selfie_image = self._decode(selfie)
            id_box, id_count = self._faces(id_image)
            selfie_box, selfie_count = self._faces(selfie_image)
            if id_box is None or selfie_box is None:
                return LocalFaceScore(
                    score=None,
                    quality_flags=(FLAG_LOCAL_NO_FACE,),
                    trace_id=trace_id,
                    face_count=max(id_count, selfie_count),
                )
            first = self._embedding(self._preprocess(id_image, id_box))
            second = self._embedding(self._preprocess(selfie_image, selfie_box))
            similarity = float(self._np.dot(first, second))
            if not math.isfinite(similarity):
                raise ValueError("invalid score")
            score = max(0.0, min(1.0, similarity))
            flags = [FLAG_LOCAL_SCORE_UNCALIBRATED]
            if id_count > 1 or selfie_count > 1:
                flags.append(FLAG_LOCAL_MULTIPLE_FACES)
            return LocalFaceScore(
                score=score,
                quality_flags=tuple(flags),
                trace_id=trace_id,
                face_count=1,
            )
        except Exception:
            return LocalFaceScore(
                score=None,
                quality_flags=(FLAG_LOCAL_SCORER_ERROR,),
                trace_id=trace_id,
                face_count=None,
            )

    def detect(self, image: bytes) -> Optional[int]:
        try:
            _, count = self._faces(self._decode(image))
            return count
        except Exception:
            return None
