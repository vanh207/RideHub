export const STEP = Object.freeze({
  CENTER: "CENTER",
  TURN_LEFT: "TURN_LEFT",
  TURN_RIGHT: "TURN_RIGHT",
  LOOK_UP: "LOOK_UP",
  BLINK: "BLINK",
});

export const DEFAULT_FACE_SCAN_THRESHOLDS = Object.freeze({
  centerYaw: 0.16,
  centerRoll: 0.12,
  turnYaw: 0.14,
  lookUpPitch: 0.3,
  lookUpYaw: 0.22,
  blinkOpenness: 0.16,
  tiltRoll: 0.18,
  minFaceWidth: 0.12,
  maxFaceWidth: 0.78,
  minFaceHeight: 0.16,
  maxFaceHeight: 0.9,
  frameMargin: 0.02,
  minBrightness: 45,
  maxBrightness: 225,
});

const LANDMARK = Object.freeze({
  NOSE_TIP: 1,
  FOREHEAD: 10,
  CHIN: 152,
  LEFT_CHEEK: 234,
  RIGHT_CHEEK: 454,
  LEFT_EYE_OUTER: 33,
  LEFT_EYE_INNER: 133,
  LEFT_EYE_UPPER: 159,
  LEFT_EYE_LOWER: 145,
  RIGHT_EYE_INNER: 362,
  RIGHT_EYE_OUTER: 263,
  RIGHT_EYE_UPPER: 386,
  RIGHT_EYE_LOWER: 374,
});

const point = (landmarks, index) => {
  const item = landmarks?.[index];
  if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.y)) return null;
  return { x: item.x, y: item.y };
};

const distance = (left, right) => {
  if (!left || !right) return null;
  return Math.hypot(left.x - right.x, left.y - right.y);
};

const ratio = (numerator, denominator) => {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
};

export function resolveFaceScanThresholds(overrides = {}) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new TypeError("Cấu hình ngưỡng quét mặt phải là một object.");
  }
  const thresholds = { ...DEFAULT_FACE_SCAN_THRESHOLDS };
  for (const [key, value] of Object.entries(overrides || {})) {
    if (!Object.hasOwn(DEFAULT_FACE_SCAN_THRESHOLDS, key)) {
      throw new TypeError(`Ngưỡng quét mặt không được hỗ trợ: ${key}`);
    }
    if (!Number.isFinite(value)) {
      throw new TypeError(`Ngưỡng quét mặt ${key} phải là số hữu hạn.`);
    }
    thresholds[key] = value;
  }
  if (
    thresholds.minFaceWidth <= 0 ||
    thresholds.maxFaceWidth <= thresholds.minFaceWidth ||
    thresholds.minFaceHeight <= 0 ||
    thresholds.maxFaceHeight <= thresholds.minFaceHeight ||
    thresholds.frameMargin < 0 ||
    thresholds.frameMargin >= 0.5 ||
    thresholds.minBrightness < 0 ||
    thresholds.maxBrightness > 255 ||
    thresholds.maxBrightness <= thresholds.minBrightness
  ) {
    throw new RangeError("Cấu hình ngưỡng chất lượng quét mặt không hợp lệ.");
  }
  const poseThresholds = [
    thresholds.centerYaw,
    thresholds.centerRoll,
    thresholds.turnYaw,
    thresholds.lookUpPitch,
    thresholds.lookUpYaw,
    thresholds.blinkOpenness,
    thresholds.tiltRoll,
  ];
  if (poseThresholds.some((value) => value < 0 || value > 1)) {
    throw new RangeError("Ngưỡng góc/cử chỉ phải nằm trong đoạn [0, 1].");
  }
  if (thresholds.maxFaceWidth > 1 || thresholds.maxFaceHeight > 1) {
    throw new RangeError("Kích thước khuôn mặt tối đa không được vượt quá 1.");
  }
  return Object.freeze(thresholds);
}

export function computeFaceMetrics(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 400) return null;
  const nose = point(landmarks, LANDMARK.NOSE_TIP);
  const forehead = point(landmarks, LANDMARK.FOREHEAD);
  const chin = point(landmarks, LANDMARK.CHIN);
  const leftCheek = point(landmarks, LANDMARK.LEFT_CHEEK);
  const rightCheek = point(landmarks, LANDMARK.RIGHT_CHEEK);
  const leftEyeOuter = point(landmarks, LANDMARK.LEFT_EYE_OUTER);
  const leftEyeInner = point(landmarks, LANDMARK.LEFT_EYE_INNER);
  const rightEyeOuter = point(landmarks, LANDMARK.RIGHT_EYE_OUTER);
  const rightEyeInner = point(landmarks, LANDMARK.RIGHT_EYE_INNER);
  const leftEyeUpper = point(landmarks, LANDMARK.LEFT_EYE_UPPER);
  const leftEyeLower = point(landmarks, LANDMARK.LEFT_EYE_LOWER);
  const rightEyeUpper = point(landmarks, LANDMARK.RIGHT_EYE_UPPER);
  const rightEyeLower = point(landmarks, LANDMARK.RIGHT_EYE_LOWER);
  if (
    !nose ||
    !forehead ||
    !chin ||
    !leftCheek ||
    !rightCheek ||
    !leftEyeOuter ||
    !leftEyeInner ||
    !rightEyeOuter ||
    !rightEyeInner ||
    !leftEyeUpper ||
    !leftEyeLower ||
    !rightEyeUpper ||
    !rightEyeLower
  ) {
    return null;
  }

  const faceWidth = distance(leftCheek, rightCheek);
  const faceHeight = distance(forehead, chin);
  const eyeMid = {
    x: (leftEyeOuter.x + rightEyeOuter.x) / 2,
    y: (leftEyeOuter.y + rightEyeOuter.y) / 2,
  };
  const yaw = ratio(nose.x - eyeMid.x, faceWidth);
  const pitch = ratio(nose.y - eyeMid.y, faceHeight);
  const roll = ratio(rightEyeOuter.y - leftEyeOuter.y, faceWidth);
  const leftEyeOpen = ratio(distance(leftEyeUpper, leftEyeLower), distance(leftEyeOuter, leftEyeInner));
  const rightEyeOpen = ratio(
    distance(rightEyeUpper, rightEyeLower),
    distance(rightEyeOuter, rightEyeInner),
  );
  const eyeOpenness =
    leftEyeOpen == null || rightEyeOpen == null ? null : (leftEyeOpen + rightEyeOpen) / 2;
  const bounds = {
    left: Math.min(leftCheek.x, rightCheek.x, forehead.x, chin.x),
    right: Math.max(leftCheek.x, rightCheek.x, forehead.x, chin.x),
    top: Math.min(leftCheek.y, rightCheek.y, forehead.y, chin.y),
    bottom: Math.max(leftCheek.y, rightCheek.y, forehead.y, chin.y),
  };
  const center = {
    x: (bounds.left + bounds.right) / 2,
    y: (bounds.top + bounds.bottom) / 2,
  };

  if (
    !Number.isFinite(yaw) ||
    !Number.isFinite(pitch) ||
    !Number.isFinite(roll) ||
    !Number.isFinite(faceWidth) ||
    !Number.isFinite(faceHeight)
  ) {
    return null;
  }

  return {
    yaw,
    pitch,
    roll,
    eyeOpenness,
    faceWidth,
    faceHeight,
    center,
    bounds,
    facePresent: faceWidth > 0.02 && faceHeight > 0.02,
  };
}

export function classifyFrameQuality({ faceCount = 0, metrics = null, brightness = null } = {}, thresholds = DEFAULT_FACE_SCAN_THRESHOLDS) {
  if (!Number.isInteger(faceCount) || faceCount < 0) return "no_face";
  if (Number.isFinite(brightness)) {
    if (brightness < thresholds.minBrightness) return "too_dark";
    if (brightness > thresholds.maxBrightness) return "too_bright";
  }
  if (faceCount > 1) return "multiple_faces";
  if (faceCount === 0 || !metrics?.facePresent) return "no_face";
  if (metrics.faceWidth < thresholds.minFaceWidth || metrics.faceHeight < thresholds.minFaceHeight) {
    return "face_too_small";
  }
  if (metrics.faceWidth > thresholds.maxFaceWidth || metrics.faceHeight > thresholds.maxFaceHeight) {
    return "face_too_large";
  }
  const { bounds } = metrics;
  if (
    !bounds ||
    bounds.left < thresholds.frameMargin ||
    bounds.top < thresholds.frameMargin ||
    bounds.right > 1 - thresholds.frameMargin ||
    bounds.bottom > 1 - thresholds.frameMargin
  ) {
    return "out_of_frame";
  }
  return "ok";
}

export function gestureSatisfied(step, metrics, thresholds = DEFAULT_FACE_SCAN_THRESHOLDS) {
  if (!metrics?.facePresent) return false;
  switch (step) {
    case STEP.CENTER:
      return Math.abs(metrics.yaw) <= thresholds.centerYaw && Math.abs(metrics.roll) <= thresholds.centerRoll;
    case STEP.TURN_LEFT:
      return metrics.yaw <= -thresholds.turnYaw;
    case STEP.TURN_RIGHT:
      return metrics.yaw >= thresholds.turnYaw;
    case STEP.LOOK_UP:
      return metrics.pitch <= thresholds.lookUpPitch && Math.abs(metrics.yaw) <= thresholds.lookUpYaw;
    case STEP.BLINK:
      return Number.isFinite(metrics.eyeOpenness) && metrics.eyeOpenness <= thresholds.blinkOpenness;
    default:
      return false;
  }
}

export function stepHoldMs(step) {
  return step === STEP.BLINK ? 90 : 420;
}

export function overallGesture(step, metrics, quality = "ok", thresholds = DEFAULT_FACE_SCAN_THRESHOLDS) {
  if (quality !== "ok") return quality;
  if (!metrics?.facePresent) return "no_face";
  if (gestureSatisfied(step, metrics, thresholds)) return "satisfied";
  if (Math.abs(metrics.roll) > thresholds.tiltRoll) return "tilted";
  switch (step) {
    case STEP.TURN_LEFT:
      return metrics.yaw > thresholds.turnYaw ? "wrong_direction" : "not_enough";
    case STEP.TURN_RIGHT:
      return metrics.yaw < -thresholds.turnYaw ? "wrong_direction" : "not_enough";
    case STEP.LOOK_UP:
    case STEP.BLINK:
      return "not_enough";
    default:
      return "not_centered";
  }
}

export function gestureColor(gesture) {
  if (gesture === "satisfied" || gesture === "complete") return "#22c55e";
  if (gesture === "not_enough" || gesture === "wrong_direction" || gesture === "tilted" || gesture === "not_centered") {
    return "#f59e0b";
  }
  return "#ef4444";
}

export function createGestureStabilizer({ confirmFrames = 5, initialGesture = "no_face" } = {}) {
  if (!Number.isInteger(confirmFrames) || confirmFrames < 1) {
    throw new RangeError("confirmFrames phải là số nguyên dương.");
  }
  let current = initialGesture;
  let candidate = null;
  let candidateFrames = 0;
  return {
    update(nextGesture) {
      if (typeof nextGesture !== "string" || !nextGesture) {
        throw new TypeError("Trạng thái cử chỉ phải là chuỗi không rỗng.");
      }
      if (nextGesture === current) {
        candidate = null;
        candidateFrames = 0;
        return current;
      }
      if (candidate !== nextGesture) {
        candidate = nextGesture;
        candidateFrames = 1;
      } else {
        candidateFrames += 1;
      }
      if (candidateFrames >= confirmFrames) {
        current = candidate;
        candidate = null;
        candidateFrames = 0;
      }
      return current;
    },
    reset(nextGesture = initialGesture) {
      current = nextGesture;
      candidate = null;
      candidateFrames = 0;
      return current;
    },
    get current() {
      return current;
    },
  };
}
