import { recognizeAi } from "./illustrator";
self.onmessage = (e) => {
  const { revision, task, tolerance, overrides, preserveCoordinates } = e.data;
  try {
    self.postMessage({
      revision,
      result: recognizeAi(task, tolerance, overrides, preserveCoordinates),
    });
  } catch (error) {
    self.postMessage({ revision, error: String(error) });
  }
};
