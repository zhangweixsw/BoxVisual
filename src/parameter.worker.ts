import { validateProject } from "./model";
import { solveProject } from "./solver";
import { applySpatialConstraints } from "./spatial";
self.onmessage = (e: MessageEvent) => {
  const { revision, project } = e.data;
  try {
    self.postMessage({
      revision,
      project:
        e.data.mode === "spatial"
          ? applySpatialConstraints(validateProject(project))
          : solveProject(validateProject(project)),
    });
  } catch (error) {
    self.postMessage({
      revision,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
