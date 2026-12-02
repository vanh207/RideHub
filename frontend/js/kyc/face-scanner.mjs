import {
  STEP,
  computeFaceMetrics,
  gestureSatisfied,
  overallGesture,
  stepHoldMs,
} from "./face-pose.mjs";
import {
  STEP_ICONS,
  STEP_LABELS,
  completionText,
  guidanceText,
  progressLabel,
  stepInstruction,
} from "./face-messages.mjs";

const WASM_DIR = `${new URL("../../vendor/mediapipe/wasm", import.meta.url).href}/`;
const MODEL_URL = new URL("../../vendor/mediapipe/models/face_landmarker.task", import.meta.url)
  .href;

const JPEG_QUALITY = 0.86;
const MIN_CAPTURE_TIMESTAMP_GAP_MS = 300;

export function captureSize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  let scale = Math.min(1, 1000 / Math.max(width, height));
  if (Math.min(width, height) * scale < 480) {
    scale = 480 / Math.min(width, height);
  }
  return {
    width: Math.max(480, Math.round(width * scale)),
    height: Math.max(480, Math.round(height * scale)),
  };
}

export function normalizeSteps(steps) {
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > 4) return [];
  const clean = steps.map((step) => String(step || "").trim().toUpperCase());
  if (clean[0] !== STEP.CENTER) return [];
  if (new Set(clean).size !== clean.length) return [];
  const allowed = new Set(Object.values(STEP));
  if (clean.some((step) => !allowed.has(step))) return [];
  return clean;
}

async function loadLandmarker() {
  const module = await import("../../vendor/mediapipe/vision_bundle.mjs");
  const { FaceLandmarker, FilesetResolver } = module;
  if (!FaceLandmarker || !FilesetResolver) {
    throw new Error("MediaPipe FaceLandmarker không khả dụng.");
  }
  const vision = await FilesetResolver.forVisionTasks(WASM_DIR);
  return FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: MODEL_URL,
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
  });
}

function captureBlob(video) {
  const size = captureSize(video.videoWidth, video.videoHeight);
  if (!size.width || !size.height) {
    return Promise.reject(new Error("Camera chưa sẵn sàng."));
  }
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("Trình duyệt không xử lý được ảnh camera."));
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Không thể tạo khung ảnh."));
      },
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
}

function drawOverlay(canvas, metrics, step) {
  if (!canvas) return;
  const width = canvas.width || 0;
  const height = canvas.height || 0;
  if (!width || !height) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);
  const gesture = overallGesture(step, metrics);
  const color =
    gesture === "satisfied" ? "#22c55e" : gesture === "no_face" ? "#ef4444" : "#f59e0b";
  const radiusX = width * 0.28;
  const radiusY = height * 0.4;
  context.beginPath();
  context.ellipse(width / 2, height / 2, radiusX, radiusY, 0, 0, Math.PI * 2);
  context.lineWidth = Math.max(6, Math.round(width / 140));
  context.strokeStyle = color;
  context.stroke();
  context.fillStyle = `${color}18`;
  context.fill();
}

export async function startGuidedScan({
  video,
  overlay,
  promptEl,
  progressEl,
  steps,
  onFrame,
  onState,
  onError,
  now = () => Date.now(),
}) {
  const normalized = normalizeSteps(steps);
  if (!normalized.length) throw new Error("Chuỗi động tác không hợp lệ.");
  if (!video || !overlay) throw new Error("Thiếu vùng camera.");
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Trình duyệt không hỗ trợ camera. Hãy dùng HTTPS và trình duyệt mới.");
  }

  const landmarker = await loadLandmarker();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 960 },
      },
    });
  } catch (error) {
    try {
      landmarker.close?.();
    } catch (_) {}
    throw error;
  }

  let stopped = false;
  let raf = 0;
  let index = 0;
  let satisfiedSince = 0;
  let capturing = false;
  let lastCapturedAt = 0;
  let lastPrompt = "";
  const frames = [];

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    try {
      landmarker.close?.();
    } catch (_) {}
  };

  const setPrompt = (text) => {
    if (promptEl && text !== lastPrompt) {
      promptEl.textContent = text;
      lastPrompt = text;
    }
  };

  try {
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
  } catch (error) {
    cleanup();
    throw error;
  }

  const controller = {
    stop: cleanup,
    get frames() {
      return frames.slice();
    },
  };

  const tick = () => {
    if (stopped) return;
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      raf = requestAnimationFrame(tick);
      return;
    }
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
    }

    const step = normalized[index];
    let metrics = null;
    try {
      const result = landmarker.detectForVideo(video, performance.now());
      metrics = computeFaceMetrics(result?.faceLandmarks?.[0]);
    } catch (error) {
      cleanup();
      onError?.(error);
      return;
    }

    drawOverlay(overlay, metrics, step);
    const gesture = overallGesture(step, metrics);
    onState?.({ step, metrics, gesture, index, total: normalized.length });
    if (progressEl) {
      progressEl.textContent = `${progressLabel(index, normalized.length)} • ${STEP_ICONS[step] || ""} ${STEP_LABELS[step] || step}`;
    }
    setPrompt(`${STEP_LABELS[step] || step}: ${guidanceText(gesture, step)}`);

    if (gesture === "satisfied" && !capturing) {
      if (!satisfiedSince) satisfiedSince = now();
      if (now() - satisfiedSince >= stepHoldMs(step)) {
        capturing = true;
        captureBlob(video)
          .then((blob) => {
            if (stopped) return;
            const capturedAt = Math.max(now(), lastCapturedAt + MIN_CAPTURE_TIMESTAMP_GAP_MS);
            lastCapturedAt = capturedAt;
            const frame = { blob, step, capturedAt, filename: `frame-${index}-${step}.jpg` };
            frames.push(frame);
            onFrame?.(frame, index);
            index += 1;
            satisfiedSince = 0;
            capturing = false;
            if (index >= normalized.length) {
              setPrompt(completionText(frames.length));
              if (progressEl) progressEl.textContent = `Hoàn tất ${frames.length}/${normalized.length} khung`;
              cleanup();
              onState?.({ step: null, gesture: "complete", index, total: normalized.length });
            }
          })
          .catch((error) => {
            capturing = false;
            if (stopped) return;
            cleanup();
            onError?.(error);
          });
      }
    } else if (gesture !== "satisfied") {
      satisfiedSince = 0;
    }

    raf = requestAnimationFrame(tick);
  };

  setPrompt(stepInstruction(normalized[0]));
  raf = requestAnimationFrame(tick);
  return controller;
}
