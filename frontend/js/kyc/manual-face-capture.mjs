export function createManualGuidedFrame({
  steps,
  frames,
  blob,
  capturedAt,
  minimumGapMs = 250,
}) {
  if (!Array.isArray(steps) || steps.length === 0 || !Array.isArray(frames)) {
    throw new TypeError("Thiếu chuỗi bước quét hoặc danh sách khung.");
  }
  if (frames.length >= steps.length) {
    throw new RangeError("Đã chụp đủ số khung theo chuỗi hướng dẫn.");
  }
  if (!blob) throw new TypeError("Thiếu dữ liệu khung ảnh.");
  if (!Number.isFinite(capturedAt) || capturedAt < 0) {
    throw new TypeError("Thời điểm chụp không hợp lệ.");
  }
  if (!Number.isFinite(minimumGapMs) || minimumGapMs < 0) {
    throw new RangeError("Khoảng cách tối thiểu giữa các khung không hợp lệ.");
  }
  const previous = frames.at(-1)?.capturedAt;
  if (Number.isFinite(previous) && capturedAt - previous < minimumGapMs) {
    throw new RangeError(`Chờ ít nhất ${minimumGapMs} ms trước khi chụp bước tiếp theo.`);
  }
  const step = steps[frames.length];
  if (typeof step !== "string" || !step) {
    throw new TypeError("Bước chụp tiếp theo không hợp lệ.");
  }
  return {
    blob,
    step,
    capturedAt,
    filename: `frame-${frames.length}-${step}.jpg`,
  };
}

export function manualGuidedScanComplete(steps, frames) {
  return Array.isArray(steps) && steps.length > 0 && Array.isArray(frames) && frames.length === steps.length;
}

if (typeof window !== "undefined") {
  window.RideHubManualFaceCapture = {
    createFrame: createManualGuidedFrame,
    isComplete: manualGuidedScanComplete,
  };
}
