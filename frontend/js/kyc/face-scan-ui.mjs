import { startGuidedScan } from "./face-scanner.mjs";

const element = (id) => document.getElementById(id);

export function createGuidedFaceScanController({
  startScan = startGuidedScan,
  getElement = element,
} = {}) {
  let activeController = null;
  let scanGeneration = 0;

  const stop = () => {
    scanGeneration += 1;
    activeController?.stop?.();
    activeController = null;
    const stage = getElement("guidedFaceStage");
    if (stage) stage.classList.remove("is-running");
  };

  const start = async ({ steps, onFrame, onComplete, onError } = {}) => {
    stop();
    const generation = scanGeneration;
    const video = getElement("guidedFaceVideo");
    const overlay = getElement("guidedFaceOverlay");
    const promptEl = getElement("guidedFacePrompt");
    const progressEl = getElement("guidedFaceProgress");
    const stage = getElement("guidedFaceStage");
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
      const controller = await startScan({
        video,
        overlay,
        promptEl,
        progressEl,
        steps,
        onFrame,
        onError: (error) => {
          stop();
          onError?.(error);
        },
        onState: (state) => {
          if (state?.gesture === "complete") {
            stop();
            onComplete?.();
          }
        },
      });
      if (generation !== scanGeneration) {
        controller?.stop?.();
        return null;
      }
      activeController = controller;
      return activeController;
    } catch (error) {
      stop();
      onError?.(error);
      throw error;
    }
  };

  return {
    start,
    stop,
    isRunning: () => Boolean(activeController),
  };
}

const guidedFaceScan = createGuidedFaceScanController();

export const stopGuidedFaceScan = guidedFaceScan.stop;
export const startGuidedFaceScan = guidedFaceScan.start;

if (typeof window !== "undefined") {
  window.RideHubGuidedFaceScan = {
    start: startGuidedFaceScan,
    stop: stopGuidedFaceScan,
    isRunning: guidedFaceScan.isRunning,
  };
}
