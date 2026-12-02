import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  classifyFrameQuality,
  STEP,
  computeFaceMetrics,
  createGestureStabilizer,
  gestureColor,
  gestureSatisfied,
  overallGesture,
  resolveFaceScanThresholds,
} from "../js/kyc/face-pose.mjs";
import {
  STEP_LABELS,
  guidanceText,
  progressLabel,
  stepInstruction,
} from "../js/kyc/face-messages.mjs";
import { captureSize, normalizeSteps, startGuidedScan } from "../js/kyc/face-scanner.mjs";
import { createGuidedFaceScanController } from "../js/kyc/face-scan-ui.mjs";
import {
  createManualGuidedFrame,
  manualGuidedScanComplete,
} from "../js/kyc/manual-face-capture.mjs";

function landmarks(overrides = {}) {
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (index, x, y) => {
    points[index] = { x, y };
  };
  set(1, 0.5, 0.55);
  set(10, 0.5, 0.25);
  set(152, 0.5, 0.8);
  set(234, 0.35, 0.5);
  set(454, 0.65, 0.5);
  set(33, 0.4, 0.4);
  set(133, 0.47, 0.4);
  set(263, 0.6, 0.4);
  set(362, 0.53, 0.4);
  set(159, 0.435, 0.38);
  set(145, 0.435, 0.42);
  set(386, 0.565, 0.38);
  set(374, 0.565, 0.42);
  for (const [index, value] of Object.entries(overrides)) {
    set(Number(index), value.x, value.y);
  }
  return points;
}

function transformLandmarks(points, scale, offsetX = 0, offsetY = 0) {
  return points.map(({ x, y }) => ({
    x: (x - 0.5) * scale + 0.5 + offsetX,
    y: (y - 0.5) * scale + 0.5 + offsetY,
  }));
}

test("metrics nhận diện các hướng cơ bản", () => {
  const center = computeFaceMetrics(landmarks());
  assert.ok(center.facePresent);
  assert.equal(gestureSatisfied(STEP.CENTER, center), true);

  const left = computeFaceMetrics(landmarks({ 1: { x: 0.42, y: 0.55 } }));
  assert.equal(gestureSatisfied(STEP.TURN_LEFT, left), true);
  assert.equal(overallGesture(STEP.TURN_RIGHT, left), "wrong_direction");

  const right = computeFaceMetrics(landmarks({ 1: { x: 0.58, y: 0.55 } }));
  assert.equal(gestureSatisfied(STEP.TURN_RIGHT, right), true);

  const up = computeFaceMetrics(landmarks({ 1: { x: 0.5, y: 0.45 } }));
  assert.equal(gestureSatisfied(STEP.LOOK_UP, up), true);

  const blink = computeFaceMetrics(
    landmarks({
      159: { x: 0.435, y: 0.4 },
      145: { x: 0.435, y: 0.405 },
      386: { x: 0.565, y: 0.4 },
      374: { x: 0.565, y: 0.405 },
    }),
  );
  assert.equal(gestureSatisfied(STEP.BLINK, blink), true);
});

test("chất lượng khung phân biệt thiếu sáng, nhiều mặt, kích thước và ngoài khung", () => {
  const normal = computeFaceMetrics(landmarks());
  assert.equal(classifyFrameQuality({ faceCount: 1, metrics: normal, brightness: 20 }), "too_dark");
  assert.equal(classifyFrameQuality({ faceCount: 1, metrics: normal, brightness: 240 }), "too_bright");
  assert.equal(classifyFrameQuality({ faceCount: 2, metrics: normal, brightness: 120 }), "multiple_faces");

  const small = computeFaceMetrics(transformLandmarks(landmarks(), 0.3));
  assert.equal(classifyFrameQuality({ faceCount: 1, metrics: small, brightness: 120 }), "face_too_small");

  const large = computeFaceMetrics(transformLandmarks(landmarks(), 2));
  assert.equal(classifyFrameQuality({ faceCount: 1, metrics: large, brightness: 120 }), "face_too_large");

  const outside = computeFaceMetrics(transformLandmarks(landmarks(), 1, 0.45));
  assert.equal(classifyFrameQuality({ faceCount: 1, metrics: outside, brightness: 120 }), "out_of_frame");
  assert.equal(classifyFrameQuality({ faceCount: 0, metrics: null, brightness: 120 }), "no_face");
});

test("ngưỡng được ghi đè có kiểm tra và ảnh hưởng trực tiếp tới pose", () => {
  const thresholds = resolveFaceScanThresholds({ centerYaw: 0.2 });
  assert.equal(
    gestureSatisfied(STEP.CENTER, { facePresent: true, yaw: 0.18, roll: 0 }, thresholds),
    true,
  );
  assert.throws(() => resolveFaceScanThresholds({ centerYaw: Number.NaN }), /số hữu hạn/);
  assert.throws(() => resolveFaceScanThresholds({ unknownThreshold: 0.1 }), /không được hỗ trợ/);
});

test("màu trạng thái và ổn định tránh nhấp nháy quanh ngưỡng", () => {
  assert.equal(gestureColor("satisfied"), "#22c55e");
  assert.equal(gestureColor("wrong_direction"), "#f59e0b");
  assert.equal(gestureColor("too_dark"), "#ef4444");

  let seed = 0x12345678;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const stabilizer = createGestureStabilizer({
    confirmFrames: 5,
    initialGesture: "satisfied",
  });
  let previous = stabilizer.current;
  let changes = 0;
  for (let frame = 0; frame < 30; frame += 1) {
    const yaw = 0.145 + random() * 0.03;
    const raw = overallGesture(STEP.CENTER, {
      facePresent: true,
      yaw,
      roll: 0,
    });
    const current = stabilizer.update(raw);
    if (current !== previous) changes += 1;
    previous = current;
  }
  assert.ok(changes <= 2, `state/color transitions=${changes}`);
});

test("thiếu mặt trả trạng thái no_face", () => {
  assert.equal(computeFaceMetrics([]), null);
  assert.equal(overallGesture(STEP.CENTER, null), "no_face");
  assert.equal(guidanceText("no_face", STEP.CENTER).includes("khuôn mặt"), true);
});

test("thông điệp hướng dẫn có nhãn tiếng Việt", () => {
  assert.equal(STEP_LABELS[STEP.TURN_LEFT], "Quay mặt sang trái");
  assert.match(stepInstruction(STEP.BLINK), /Chớp mắt/);
  assert.equal(progressLabel(1, 4), "Bước 2/4");
});

test("kích thước khung đủ lớn và không vượt quá 1000px", () => {
  assert.deepEqual(captureSize(1920, 1080), { width: 1000, height: 563 });
  assert.deepEqual(captureSize(320, 240), { width: 640, height: 480 });
});

test("chuỗi bước phải bắt đầu CENTER và không lặp", () => {
  assert.deepEqual(normalizeSteps(["CENTER", "TURN_LEFT", "BLINK"]), [
    "CENTER",
    "TURN_LEFT",
    "BLINK",
  ]);
  assert.deepEqual(normalizeSteps(["TURN_LEFT", "CENTER"]), []);
  assert.deepEqual(normalizeSteps(["CENTER", "BLINK", "BLINK"]), []);
  assert.deepEqual(normalizeSteps(["CENTER", "UNKNOWN"]), []);
});

test("chụp thủ công vẫn giữ thứ tự server và khoảng cách thời gian tối thiểu", () => {
  const steps = [STEP.CENTER, STEP.TURN_LEFT];
  const first = createManualGuidedFrame({
    steps,
    frames: [],
    blob: new Blob(["center"]),
    capturedAt: 1000,
  });
  assert.equal(first.step, STEP.CENTER);
  assert.equal(manualGuidedScanComplete(steps, [first]), false);
  assert.throws(
    () =>
      createManualGuidedFrame({
        steps,
        frames: [first],
        blob: new Blob(["left"]),
        capturedAt: 1200,
      }),
    /Chờ ít nhất 250 ms/,
  );
  const second = createManualGuidedFrame({
    steps,
    frames: [first],
    blob: new Blob(["left"]),
    capturedAt: 1300,
  });
  assert.equal(second.step, STEP.TURN_LEFT);
  assert.equal(manualGuidedScanComplete(steps, [first, second]), true);
});

test("profile dùng endpoint guided và module quét mặt", () => {
  const source = readFileSync(new URL("../profile.html", import.meta.url), "utf8");
  assert.match(source, /\/liveness-frames/);
  assert.match(source, /js\/kyc\/face-scan-ui\.mjs/);
  assert.match(source, /btnStartGuidedScan/);
  assert.match(source, /id="guidedFacePrompt"[\s\S]*?aria-live="polite"/);
  assert.match(source, /id="btnCancelGuidedScan"[\s\S]*?disabled/);
  assert.match(source, /id="btnUseLegacyFaceScan"/);
  assert.match(source, /RideHubManualFaceCapture/);
});

function fakeScannerDependencies({ detectForVideo = () => ({ faceLandmarks: [] }) } = {}) {
  let nextFrameId = 0;
  const scheduledFrames = new Map();
  const tracks = [
    { stopped: 0, stop() { this.stopped += 1; } },
    { stopped: 0, stop() { this.stopped += 1; } },
  ];
  const landmarker = {
    closed: 0,
    detectForVideo,
    close() { this.closed += 1; },
  };
  const canvasContext = {
    drawImage() {},
    getImageData(_x, _y, width, height) {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let index = 0; index < data.length; index += 4) {
        data[index] = data[index + 1] = data[index + 2] = 120;
        data[index + 3] = 255;
      }
      return { data };
    },
  };
  const video = {
    videoWidth: 640,
    videoHeight: 480,
    srcObject: null,
    async play() {},
  };
  const overlay = {
    width: 640,
    height: 480,
    getContext: () => ({
      clearRect() {},
      beginPath() {},
      ellipse() {},
      stroke() {},
      fill() {},
    }),
  };
  return {
    video,
    overlay,
    tracks,
    landmarker,
    scheduledFrames,
    startOptions: {
      video,
      overlay,
      steps: [STEP.CENTER, STEP.TURN_LEFT],
      dependencies: {
        loadLandmarker: async () => landmarker,
        getUserMedia: async () => ({ getTracks: () => tracks }),
        requestAnimationFrame(callback) {
          const id = ++nextFrameId;
          scheduledFrames.set(id, callback);
          return id;
        },
        cancelAnimationFrame(id) {
          scheduledFrames.delete(id);
        },
        createCanvas: () => ({
          width: 0,
          height: 0,
          getContext: () => canvasContext,
          toBlob(callback) { callback(new Blob(["frame"], { type: "image/jpeg" })); },
        }),
        performanceNow: () => 100,
      },
    },
  };
}

test("stop dừng mọi track, giải phóng model và hủy vòng lặp RAF", async () => {
  const fake = fakeScannerDependencies();
  const controller = await startGuidedScan(fake.startOptions);
  assert.equal(fake.scheduledFrames.size, 1);
  controller.stop();
  assert.equal(fake.tracks[0].stopped, 1);
  assert.equal(fake.tracks[1].stopped, 1);
  assert.equal(fake.landmarker.closed, 1);
  assert.equal(fake.video.srcObject, null);
  assert.equal(fake.scheduledFrames.size, 0);
});

test("lỗi detect phát callback và dừng track, model cùng vòng lặp", async () => {
  const fake = fakeScannerDependencies({
    detectForVideo() {
      throw new Error("landmarker failed");
    },
  });
  const errors = [];
  fake.startOptions.onError = (error) => errors.push(error);
  await startGuidedScan(fake.startOptions);
  const [id, callback] = fake.scheduledFrames.entries().next().value;
  fake.scheduledFrames.delete(id);
  callback();
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /landmarker failed/);
  assert.equal(fake.tracks[0].stopped, 1);
  assert.equal(fake.tracks[1].stopped, 1);
  assert.equal(fake.landmarker.closed, 1);
  assert.equal(fake.scheduledFrames.size, 0);
});

test("hủy trong lúc xin camera dừng controller khi khởi tạo hoàn tất", async () => {
  let resolveStart;
  let controllerStops = 0;
  const stage = {
    hidden: true,
    classList: {
      add() {},
      remove() {},
    },
  };
  const elements = new Map([
    ["guidedFaceVideo", {}],
    ["guidedFaceOverlay", {}],
    ["guidedFaceStage", stage],
  ]);
  const scanUi = createGuidedFaceScanController({
    getElement: (id) => elements.get(id) || null,
    startScan: () =>
      new Promise((resolve) => {
        resolveStart = resolve;
      }),
  });
  const pendingStart = scanUi.start({ steps: [STEP.CENTER, STEP.TURN_LEFT] });
  scanUi.stop();
  resolveStart({ stop() { controllerStops += 1; } });
  assert.equal(await pendingStart, null);
  assert.equal(controllerStops, 1);
  assert.equal(scanUi.isRunning(), false);
});
