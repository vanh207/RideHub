import {
  STEP,
  classifyFrameQuality,
  computeFaceMetrics,
  createGestureStabilizer,
  gestureColor,
  overallGesture,
  resolveFaceScanThresholds,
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
    numFaces: 2,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
  });
}

function captureBlob(video, createCanvas) {
  const size = captureSize(video.videoWidth, video.videoHeight);
  if (!size.width || !size.height) {
    return Promise.reject(new Error("Camera chưa sẵn sàng."));
  }
  const canvas = createCanvas();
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

function frameBrightness(video, canvas, context) {
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let total = 0;
  for (let index = 0; index < data.length; index += 4) {
    total += data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
  }
  return total / (data.length / 4);
}

function drawOverlay(canvas, gesture) {
  if (!canvas) return;
  const width = canvas.width || 0;
  const height = canvas.height || 0;
  if (!width || !height) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);
  const color = gestureColor(gesture);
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
  thresholds: thresholdOverrides = globalThis.RIDEHUB_FACE_SCAN_THRESHOLDS || {},
  dependencies = {},
}) {
  const normalized = normalizeSteps(steps);
  if (!normalized.length) throw new Error("Chuỗi động tác không hợp lệ.");
  if (!video || !overlay) throw new Error("Thiếu vùng camera.");

  const thresholds = resolveFaceScanThresholds(thresholdOverrides);
  const createLandmarker = dependencies.loadLandmarker || loadLandmarker;
  const getUserMedia =
    dependencies.getUserMedia ||
    ((constraints) => globalThis.navigator?.mediaDevices?.getUserMedia(constraints));
  const requestFrame =
    dependencies.requestAnimationFrame || globalThis.requestAnimationFrame?.bind(globalThis);
  const cancelFrame =
    dependencies.cancelAnimationFrame || globalThis.cancelAnimationFrame?.bind(globalThis);
  const createCanvas =
    dependencies.createCanvas || (() => globalThis.document.createElement("canvas"));
  const performanceNow = dependencies.performanceNow || (() => globalThis.performance.now());
  if (typeof getUserMedia !== "function") {
    throw new Error("Trình duyệt không hỗ trợ camera. Hãy dùng HTTPS và trình duyệt mới.");
  }
  if (typeof requestFrame !== "function" || typeof cancelFrame !== "function") {
    throw new Error("Trình duyệt không hỗ trợ vòng lặp camera.");
  }

  const landmarker = await createLandmarker();
  let stream;
  try {
    stream = await getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 960 },
      },
    });
  } catch (error) {
    landmarker.close?.();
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
    if (raf) cancelFrame(raf);
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        continue;
      }
    }
    video.srcObject = null;
    landmarker.close?.();
  };

  let brightnessCanvas;
  let brightnessContext;
  try {
    brightnessCanvas = createCanvas();
    brightnessCanvas.width = 32;
    brightnessCanvas.height = 24;
    brightnessContext = brightnessCanvas.getContext("2d", { willReadFrequently: true });
    if (!brightnessContext) {
      throw new Error("Trình duyệt không thể kiểm tra độ sáng camera.");
    }
  } catch (error) {
    cleanup();
    throw error;
  }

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
  const stabilizer = createGestureStabilizer({ confirmFrames: 5 });

  const fail = (error) => {
    cleanup();
    onError?.(error);
  };

  const tick = () => {
    if (stopped) return;
    try {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) {
        raf = requestFrame(tick);
        return;
      }
      if (overlay.width !== width || overlay.height !== height) {
        overlay.width = width;
        overlay.height = height;
      }

      const step = normalized[index];
      const result = landmarker.detectForVideo(video, performanceNow());
      const faceLandmarks = result?.faceLandmarks || [];
      const faceCount = faceLandmarks.length;
      const metrics = faceCount === 1 ? computeFaceMetrics(faceLandmarks[0]) : null;
      const brightness = frameBrightness(video, brightnessCanvas, brightnessContext);
      const quality = classifyFrameQuality({ faceCount, metrics, brightness }, thresholds);
      const rawGesture = overallGesture(step, metrics, quality, thresholds);
      const gesture = stabilizer.update(rawGesture);

      drawOverlay(overlay, gesture);
      onState?.({
        step,
        metrics,
        gesture,
        rawGesture,
        faceCount,
        brightness,
        index,
        total: normalized.length,
      });
      if (progressEl) {
        progressEl.textContent = `${progressLabel(index, normalized.length)} • ${STEP_ICONS[step] || ""} ${STEP_LABELS[step] || step}`;
      }
      setPrompt(`${STEP_LABELS[step] || step}: ${guidanceText(gesture, step)}`);

      if (gesture === "satisfied" && !capturing) {
        if (!satisfiedSince) satisfiedSince = now();
        if (now() - satisfiedSince >= stepHoldMs(step)) {
          capturing = true;
          captureBlob(video, createCanvas)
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
              stabilizer.reset("no_face");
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
              fail(error);
            });
        }
      } else if (gesture !== "satisfied") {
        satisfiedSince = 0;
      }

      if (!stopped) raf = requestFrame(tick);
    } catch (error) {
      fail(error);
    }
  };

  setPrompt(stepInstruction(normalized[0]));
  raf = requestFrame(tick);
  return controller;
}
