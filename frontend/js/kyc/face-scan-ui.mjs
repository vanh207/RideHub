import { startGuidedScan } from "./face-scanner.mjs";

let activeController = null;

const element = (id) => document.getElementById(id);

export function stopGuidedFaceScan() {
  activeController?.stop?.();
  activeController = null;
  const stage = element("guidedFaceStage");
  if (stage) stage.classList.remove("is-running");
}

export async function startGuidedFaceScan({ steps, onFrame, onComplete, onError } = {}) {
  stopGuidedFaceScan();
  const video = element("guidedFaceVideo");
  const overlay = element("guidedFaceOverlay");
  const promptEl = element("guidedFacePrompt");
  const progressEl = element("guidedFaceProgress");
  const stage = element("guidedFaceStage");
  if (!video || !overlay) {
    const error = new Error("Không tìm thấy vùng camera hướng dẫn.");
    onError?.(error);
    throw error;
  }
  if (stage) {
    stage.hidden = false;
    stage.classList.add("is-running");
  }

  try {
    activeController = await startGuidedScan({
      video,
      overlay,
      promptEl,
      progressEl,
      steps,
      onFrame,
      onError,
      onState: (state) => {
        if (state?.gesture === "complete") {
          stopGuidedFaceScan();
          onComplete?.();
        }
      },
    });
    return activeController;
  } catch (error) {
    stopGuidedFaceScan();
    onError?.(error);
    throw error;
  }
}

if (typeof window !== "undefined") {
  window.RideHubGuidedFaceScan = {
    start: startGuidedFaceScan,
    stop: stopGuidedFaceScan,
    isRunning: () => Boolean(activeController),
  };
}
