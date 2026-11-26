import { generateManual } from "./manualDieline";
import {
  repairDieline,
  recognizeDieline,
  seedNamedRoles,
} from "./dielineRepair";
self.onmessage = (e) => {
  const {
    revision,
    task,
    state,
    mode = "generate",
    repair = false,
    tolerance = 0.001,
    lockedLayers = [],
  } = e.data;
  try {
    const input =
      mode === "recognize" ? seedNamedRoles(task, state, lockedLayers) : state;
    const fixed = repair
      ? repairDieline(input, tolerance, lockedLayers)
      : { state: input, summary: null };
    if (mode === "recognize") {
      const detected = recognizeDieline(task, fixed.state, lockedLayers);
      self.postMessage({ revision, mode, ...detected, summary: fixed.summary });
    } else if (mode === "repair")
      self.postMessage({ revision, mode, ...fixed });
    else
      self.postMessage({
        revision,
        mode,
        state: fixed.state,
        summary: fixed.summary,
        ...generateManual(task, fixed.state),
      });
  } catch (error) {
    self.postMessage({
      revision,
      mode,
      error: String(error),
      issues: [{ message: String(error), ids: [] }],
      result: null,
    });
  }
};
