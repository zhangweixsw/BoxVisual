import {
  localCandidates,
  repairCandidate,
  checkCandidate,
  solveCandidate,
} from "./formationEngine";
self.onmessage = (e) => {
  const { revision, mode, sheet, target, settings, candidate } = e.data;
  try {
    if (mode === "repair") {
      self.postMessage({
        revision,
        ...repairCandidate(sheet, candidate, target, settings),
      });
    } else if (mode === "batch") {
      self.postMessage({
        revision,
        results: e.data.candidates.map((candidate: any) => ({
          candidate,
          report: checkCandidate(sheet, candidate, target, settings),
        })),
      });
    } else if (mode === "generate")
      self.postMessage({
        revision,
        results: localCandidates(sheet, target, settings),
      });
    else if (mode === "solve") {
      const solved = solveCandidate(sheet, candidate, target, settings);
      self.postMessage({
        revision,
        ...solved,
        report: checkCandidate(
          sheet,
          solved.candidate,
          target,
          settings,
          solved.iterations,
        ),
      });
    } else
      self.postMessage({
        revision,
        candidate,
        report: checkCandidate(sheet, candidate, target, settings),
      });
  } catch (error) {
    self.postMessage({ revision, error: String(error) });
  }
};
