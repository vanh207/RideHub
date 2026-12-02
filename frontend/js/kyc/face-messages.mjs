import { STEP } from "./face-pose.mjs";

export const STEP_LABELS = Object.freeze({
  [STEP.CENTER]: "Nhìn thẳng",
  [STEP.TURN_LEFT]: "Quay mặt sang trái",
  [STEP.TURN_RIGHT]: "Quay mặt sang phải",
  [STEP.LOOK_UP]: "Ngẩng nhẹ lên",
  [STEP.BLINK]: "Chớp mắt",
});

export const STEP_ICONS = Object.freeze({
  [STEP.CENTER]: "◎",
  [STEP.TURN_LEFT]: "←",
  [STEP.TURN_RIGHT]: "→",
  [STEP.LOOK_UP]: "↑",
  [STEP.BLINK]: "◉",
});

export function stepInstruction(step) {
  switch (step) {
    case STEP.CENTER:
      return "Đặt khuôn mặt vào giữa khung oval và nhìn thẳng.";
    case STEP.TURN_LEFT:
      return "Từ từ quay mặt sang trái, giữ đầu trong khung.";
    case STEP.TURN_RIGHT:
      return "Từ từ quay mặt sang phải, giữ đầu trong khung.";
    case STEP.LOOK_UP:
      return "Ngẩng nhẹ mặt lên, vẫn nhìn vào camera.";
    case STEP.BLINK:
      return "Chớp mắt tự nhiên một lần.";
    default:
      return "Giữ khuôn mặt trong khung.";
  }
}

export function progressLabel(index, total) {
  if (!Number.isFinite(index) || !Number.isFinite(total) || total <= 0) return "";
  return `Bước ${Math.min(index + 1, total)}/${total}`;
}

export function guidanceText(gesture, step) {
  if (gesture === "no_face") return "Chưa thấy khuôn mặt. Hãy đưa mặt vào khung.";
  if (gesture === "multiple_faces") return "Chỉ để một khuôn mặt trong khung hình.";
  if (gesture === "too_dark") return "Khung hình quá tối. Hãy bật đèn hoặc chuyển đến nơi sáng hơn.";
  if (gesture === "too_bright") return "Khung hình quá sáng. Tránh chiếu đèn trực tiếp vào camera.";
  if (gesture === "face_too_small") return "Đưa camera gần hơn để khuôn mặt đủ lớn trong khung.";
  if (gesture === "face_too_large") return "Đưa camera ra xa hơn để thấy toàn bộ khuôn mặt.";
  if (gesture === "out_of_frame") return "Đưa toàn bộ khuôn mặt vào trong khung hình.";
  if (gesture === "satisfied") return "Giữ yên...";
  if (gesture === "tilted") return "Giữ đầu thẳng, tránh nghiêng.";
  if (gesture === "wrong_direction") {
    return step === STEP.TURN_LEFT
      ? "Sai hướng. Hãy quay sang trái của bạn."
      : "Sai hướng. Hãy quay sang phải của bạn.";
  }
  if (gesture === "not_centered") return "Đưa khuôn mặt về giữa khung.";
  return stepInstruction(step);
}

export function completionText(count) {
  return `Đã ghi ${count} khung theo hướng dẫn. Bấm "Gửi xác thực eKYC" để hoàn tất.`;
}
