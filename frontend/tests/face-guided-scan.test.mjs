import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  STEP,
  computeFaceMetrics,
  gestureSatisfied,
  overallGesture,
} from "../js/kyc/face-pose.mjs";
import {
  STEP_LABELS,
  guidanceText,
  progressLabel,
  stepInstruction,
} from "../js/kyc/face-messages.mjs";
import { captureSize, normalizeSteps } from "../js/kyc/face-scanner.mjs";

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

test("profile dùng endpoint guided và module quét mặt", () => {
  const source = readFileSync(new URL("../profile.html", import.meta.url), "utf8");
  assert.match(source, /\/liveness-frames/);
  assert.match(source, /js\/kyc\/face-scan-ui\.mjs/);
  assert.match(source, /btnStartGuidedScan/);
});
