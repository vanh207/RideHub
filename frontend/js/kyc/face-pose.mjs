export const STEP = Object.freeze({
  CENTER: "CENTER",
  TURN_LEFT: "TURN_LEFT",
  TURN_RIGHT: "TURN_RIGHT",
  LOOK_UP: "LOOK_UP",
  BLINK: "BLINK",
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
  const center = {
    x: (leftCheek.x + rightCheek.x + forehead.x + chin.x) / 4,
    y: (leftCheek.y + rightCheek.y + forehead.y + chin.y) / 4,
  };

  if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || !Number.isFinite(faceWidth)) {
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
    facePresent: faceWidth > 0.12 && faceHeight > 0.12,
  };
}

export function gestureSatisfied(step, metrics) {
  if (!metrics?.facePresent) return false;
  switch (step) {
    case STEP.CENTER:
      return Math.abs(metrics.yaw) <= 0.16 && Math.abs(metrics.roll) <= 0.12;
    case STEP.TURN_LEFT:
      return metrics.yaw <= -0.14;
    case STEP.TURN_RIGHT:
      return metrics.yaw >= 0.14;
    case STEP.LOOK_UP:
      return metrics.pitch <= 0.3 && Math.abs(metrics.yaw) <= 0.22;
    case STEP.BLINK:
      return Number.isFinite(metrics.eyeOpenness) && metrics.eyeOpenness <= 0.16;
    default:
      return false;
  }
}

export function stepHoldMs(step) {
  return step === STEP.BLINK ? 90 : 420;
}

export function overallGesture(step, metrics) {
  if (!metrics?.facePresent) return "no_face";
  if (gestureSatisfied(step, metrics)) return "satisfied";
  if (Math.abs(metrics.roll) > 0.18) return "tilted";
  switch (step) {
    case STEP.TURN_LEFT:
      return metrics.yaw > 0.14 ? "wrong_direction" : "not_enough";
    case STEP.TURN_RIGHT:
      return metrics.yaw < -0.14 ? "wrong_direction" : "not_enough";
    case STEP.LOOK_UP:
      return "not_enough";
    case STEP.BLINK:
      return "not_enough";
    default:
      return "not_centered";
  }
}
