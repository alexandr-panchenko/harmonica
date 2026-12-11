import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CalibrationLab, FixtureRecorder, PitchLab, TimingLab } from "./labs/Labs";
import { ScoreImportWorkbench } from "./score-import/ScoreImportWorkbench";
import "./styles.css";

const lab = new URLSearchParams(location.search).get("lab");
const content =
  lab === "pitch" ? (
    <PitchLab />
  ) : lab === "fixtures" ? (
    <FixtureRecorder />
  ) : lab === "timing" ? (
    <TimingLab />
  ) : lab === "calibration" ? (
    <CalibrationLab />
  ) : (
    <ScoreImportWorkbench />
  );
createRoot(document.getElementById("root")!).render(<StrictMode>{content}</StrictMode>);
