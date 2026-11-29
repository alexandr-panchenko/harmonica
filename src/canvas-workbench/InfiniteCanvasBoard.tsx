import { useEffect, useRef, useState } from "react";
import type { RecordingContext } from "canvas-ir";
import { drawTextLayout, layoutText } from "@canvas-ir/text";
import {
  type Board,
  type Connector,
  drawArrow,
  fillFitted,
  fixedTheme,
  route,
  snapControls,
  snapSettings,
  toMeta,
} from "@canvas-ir/toolkit";
import { BoardStage, useBoard } from "@canvas-ir/toolkit/react";
import {
  type AgentArtifactProposalSummary,
  type BoardCardLayout,
  type BoardConnectorLayout,
  type BuiltInAgentSkill,
  type CollabProjectDocument,
} from "../collab/portableInstrumentsSchema";
import { useWebMidi } from "../audio/useWebMidi";
import { drawPortableInstrumentToCanvasIr } from "../instruments/instrumentCanvasRenderer";
import {
  PORTABLE_INSTRUMENTS,
  getPortableInstrumentProfile,
} from "../instruments/instrumentProfiles";
import {
  diagnoseArrangementAndTake,
  loadLastPracticeTake,
  type PracticeDiagnosticReport,
} from "../collab/practiceDiagnostics";
import { noteName } from "../music/pitch";
import { formatWrittenPitch } from "../score-editor/EditableArrangement";
import { CANONICAL_PPQ, type EditableArrangement } from "../score-editor/editorTypes";

export interface InfiniteCanvasBoardProps {
  collabDoc: CollabProjectDocument;
  arrangement: EditableArrangement;
  selectedEventIds: string[];
  playheadBeat?: number;
  dark?: boolean;
  onSelectEvent: (eventId: string) => void;
  onDragPitchDiatonically: (eventId: string, deltaSteps: number) => void;
  onSyncFromCollab: () => void;
  onPlayAudition: () => void;
  onPlayProposalPreview?: (previewArrangement: EditableArrangement) => void;
  onStopAudition?: () => void;
  onOpenInSongPractice: () => void;
}

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";
const TITLE_BAR_H = 34;

export function InfiniteCanvasBoard({
  collabDoc,
  arrangement,
  selectedEventIds,
  playheadBeat,
  dark = false,
  onSelectEvent,
  onDragPitchDiatonically,
  onSyncFromCollab,
  onPlayAudition,
  onPlayProposalPreview,
  onStopAudition,
  onOpenInSongPractice,
}: InfiniteCanvasBoardProps) {
  const [showArtifactInspector, setShowArtifactInspector] = useState(false);
  const [artifactDraft, setArtifactDraft] = useState(() => collabDoc.toTaggedSource());
  const [artifactError, setArtifactError] = useState("");
  const [dockMode, setDockMode] = useState<"collapsed" | "compact" | "expanded">("compact");
  const [isPreviewingProposal, setIsPreviewingProposal] = useState(false);
  const [diagnosticReport, setDiagnosticReport] = useState<PracticeDiagnosticReport | null>(null);
  const [, setTick] = useState(0);

  const decoded = collabDoc.getDecodedState();
  const activeInstrument = getPortableInstrumentProfile(decoded.activeInstrument);
  const pendingProposal: AgentArtifactProposalSummary | undefined = collabDoc.pendingAgentProposal;

  const selectedEvent =
    arrangement.events.find((e) => e.id === selectedEventIds[0]) ?? arrangement.events[0];

  const callbacksRef = useRef({
    collabDoc,
    onSelectEvent,
    onDragPitchDiatonically,
  });
  callbacksRef.current = {
    collabDoc,
    onSelectEvent,
    onDragPitchDiatonically,
  };

  const snapRef = useRef(snapControls());

  const { refs, board } = useBoard({
    board: {
      theme: fixedTheme({
        bg: dark ? "#1b1c1b" : "#f6f4ef",
        panel: dark ? "#242624" : "#fffdf9",
        text: dark ? "#f4f2ec" : "#252725",
        muted: dark ? "#afb1aa" : "#676c67",
        border: dark ? "#7a7f77" : "#8a8e88",
        accent: dark ? "#9bc7ff" : "#1b5293",
        hover: "#f59e0b",
      }),
      renderer: () => ({ background: dark ? "#1b1c1b" : "#f6f4ef" }),
      snap: () => snapSettings(snapRef.current),
      connectorStyle: {
        look: "clean",
        path: "curve",
        dash: [5, 4],
        head: "filled",
        tail: "dot",
      },
      hooks: {
        selected: (ids) => {
          for (const id of ids) {
            if (id.startsWith("canvas-note:")) {
              callbacksRef.current.onSelectEvent(id.slice("canvas-note:".length));
              return;
            }
          }
        },
        grab: (e) => {
          const allIds = e.target ? [e.target, ...e.path] : [...e.path];
          const noteGroup = allIds.find((id) => id.startsWith("canvas-note:"));
          if (!noteGroup) return null;
          const evId = noteGroup.slice("canvas-note:".length);
          callbacksRef.current.onSelectEvent(evId);
          const startY = e.point.y;
          let lastY = startY;
          return {
            drag: (world) => {
              lastY = world.y;
            },
            end: () => {
              const deltaSteps = Math.round((startY - lastY) / 6);
              if (deltaSteps !== 0) {
                callbacksRef.current.onDragPitchDiatonically(evId, deltaSteps);
              }
            },
          };
        },
        changed: ({ kind, ids }) => {
          if (kind !== "moved") return;
          for (const id of ids) {
            const box = board?.boxOf(id);
            if (box && id.startsWith("card-")) {
              callbacksRef.current.collabDoc.moveBoardCard(
                id,
                Math.round(box.x),
                Math.round(box.y),
              );
              setTick((t) => t + 1);
            }
          }
        },
      },
    },
    setup: (b) => {
      b.viewport.setOptions({ minZoom: 0.45, maxZoom: 2.4 });
      b.viewport.set({ zoom: 1, x: 20, y: 10 });
    },
  });

  const webMidi = useWebMidi();

  // Keep artifact draft synchronized when not actively editing
  useEffect(() => {
    setArtifactDraft(collabDoc.toTaggedSource());
  }, [collabDoc, arrangement, decoded.activeInstrument]);

  // Synchronize board scene groups and toolkit connectors whenever project state updates
  useEffect(() => {
    if (!board) return;
    populateToolkitBoard(board, {
      collabDoc,
      decoded,
      arrangement,
      activeInstrument,
      pendingProposal,
      selectedEventIds,
      playheadBeat,
      liveMidiNotes: webMidi.activeMidis,
      dark,
    });
  }, [
    board,
    collabDoc,
    decoded,
    arrangement,
    activeInstrument,
    pendingProposal,
    selectedEventIds,
    playheadBeat,
    webMidi.activeMidis,
    dark,
  ]);

  const triggerAgentSkill = (skill: BuiltInAgentSkill) => {
    setArtifactError("");
    if (isPreviewingProposal) {
      onStopAudition?.();
      setIsPreviewingProposal(false);
    }
    const range = {
      minMidi: activeInstrument.minMidi,
      maxMidi: activeInstrument.maxMidi,
    };
    const lastTake = skill === "practice-drill-tempo" ? loadLastPracticeTake() : null;
    if (skill === "practice-drill-tempo") {
      const report = diagnoseArrangementAndTake(arrangement, range, lastTake);
      setDiagnosticReport(report);
      setDockMode("expanded");
    }
    collabDoc.proposeAgentSkill(skill, selectedEventIds, range, lastTake);
    setTick((t) => t + 1);
  };

  return (
    <section className="infinite-canvas-workspace" aria-label="CanvasIR 2D Workspace">
      {/* Floating HUD Top Bar over the zoomable @canvas-ir/toolkit Board */}
      <div className="canvas-hud-topbar">
        <div className="hud-cluster">
          <span className="hud-badge">CanvasIR Toolkit + ml-collab-codec</span>
          <label className="hud-instrument-picker">
            <span>Instrument</span>
            <select
              aria-label="Canvas active instrument"
              value={activeInstrument.id}
              onChange={(e) => {
                collabDoc.setActiveInstrument(e.target.value);
                setTick((t) => t + 1);
              }}
            >
              {PORTABLE_INSTRUMENTS.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="hud-cluster" role="group" aria-label="Camera presets">
          <button type="button" onClick={() => board?.viewport.set({ zoom: 1, x: 20, y: 10 })}>
            Overview (100%)
          </button>
          <button
            type="button"
            onClick={() => board?.viewport.set({ zoom: 1.25, x: -370, y: -15 })}
          >
            Focus Score
          </button>
          <button
            type="button"
            onClick={() => board?.viewport.set({ zoom: 1.25, x: -370, y: -330 })}
          >
            Focus Instrument
          </button>
          <button
            type="button"
            onClick={() => board?.viewport.zoomAt(1.15, { x: 480, y: 280 })}
            aria-label="Zoom in canvas"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => board?.viewport.zoomAt(1 / 1.15, { x: 480, y: 280 })}
            aria-label="Zoom out canvas"
          >
            −
          </button>
        </div>

        <div className="hud-cluster">
          <button type="button" className="listen" onClick={onPlayAudition}>
            ▶ Audition
          </button>
          <button
            type="button"
            data-testid="canvas-webmidi-btn"
            className={webMidi.status === "connected" ? "active" : ""}
            disabled={webMidi.status === "unsupported" || webMidi.status === "connecting"}
            onClick={() => {
              if (webMidi.status === "connected") {
                webMidi.disconnect();
              } else {
                void webMidi.connect();
              }
            }}
          >
            {webMidi.status === "connected"
              ? webMidi.activeNotes.length > 0
                ? `MIDI: ${webMidi.activeNotes.map((n) => noteName(n.midi)).join("+")}`
                : `MIDI On (${webMidi.devices.length})`
              : webMidi.status === "unsupported"
                ? "MIDI N/A"
                : "Connect MIDI"}
          </button>
          <button
            type="button"
            aria-pressed={showArtifactInspector}
            className={showArtifactInspector ? "active" : ""}
            onClick={() => setShowArtifactInspector((v) => !v)}
          >
            {showArtifactInspector ? "Hide <project> Artifact" : "Inspect <project> Artifact"}
          </button>
          <button type="button" className="primary" onClick={onOpenInSongPractice}>
            Open in Practice →
          </button>
        </div>
      </div>

      {/* Main Zoomable @canvas-ir/toolkit BoardStage (board canvas + cards layer + overlay canvas) */}
      <div className="canvas-ir-stage-container">
        <BoardStage refs={refs} style={{ width: "100%", height: "100%", minHeight: "540px" }} />

        {/* Tagged Artifact Inspector Drawer (`ml-collab-codec` readable tagged source <-> JSON) */}
        {showArtifactInspector && (
          <aside className="collab-artifact-drawer" aria-label="ml-collab-codec tagged artifact">
            <div className="artifact-drawer-header">
              <div>
                <span className="eyebrow">ML-COLLAB-CODEC ARTIFACT · REV {collabDoc.revision}</span>
                <h3>Readable Tagged Source (&lt;project&gt;)</h3>
              </div>
              <button type="button" onClick={() => setShowArtifactInspector(false)}>
                Close
              </button>
            </div>
            <p className="artifact-hint">
              Human and agent read and edit the same schema-validated artifact. Edits compute an
              identity-aware diff via <code>proposeEdit()</code> and rebase via OT{" "}
              <code>rebaseProposal()</code>.
            </p>
            {artifactError && (
              <p role="alert" className="import-error">
                {artifactError}
              </p>
            )}
            <textarea
              aria-label="Tagged project artifact source"
              className="artifact-source-textarea"
              value={artifactDraft}
              onChange={(e) => setArtifactDraft(e.target.value)}
            />
            <div className="toolbar-btn-row">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  try {
                    setArtifactError("");
                    collabDoc.proposeAgentEditFromTaggedSource(
                      artifactDraft,
                      "Direct tagged artifact edit",
                      "Proposed from edited <project> tagged source.",
                    );
                    setTick((t) => t + 1);
                  } catch (err) {
                    setArtifactError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Propose Artifact Diff (proposeEdit)
              </button>
              <button type="button" onClick={() => setArtifactDraft(collabDoc.toTaggedSource())}>
                Reset to current revision
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Persistent Contextual Agent Dock at bottom of workspace */}
      <section
        className={`canvas-agent-dock dock-${dockMode}`}
        data-dock-mode={dockMode}
        aria-label="Contextual agent dock"
      >
        <div className="agent-dock-prompt-row">
          <span className="agent-status-dot" />
          <b>Agent (ml-collab-codec artifact mode):</b>
          <span className="agent-context-summary">
            Active instrument: <b>{activeInstrument.shortName}</b> · Target:{" "}
            <b>
              {selectedEvent
                ? `${selectedEvent.kind === "note" ? formatWrittenPitch(selectedEvent.writtenPitch, selectedEvent.midi) : "Rest"}`
                : "Full arrangement"}
            </b>
            {pendingProposal && dockMode === "collapsed" ? " · 1 pending proposal" : ""}
          </span>
          <div className="agent-dock-mode-switcher" role="group" aria-label="Agent dock layout">
            <button
              type="button"
              data-testid="agent-dock-mode-collapsed"
              aria-pressed={dockMode === "collapsed"}
              className={dockMode === "collapsed" ? "active" : ""}
              onClick={() => setDockMode("collapsed")}
            >
              Collapsed
            </button>
            <button
              type="button"
              data-testid="agent-dock-mode-compact"
              aria-pressed={dockMode === "compact"}
              className={dockMode === "compact" ? "active" : ""}
              onClick={() => setDockMode("compact")}
            >
              Compact
            </button>
            <button
              type="button"
              data-testid="agent-dock-mode-expanded"
              aria-pressed={dockMode === "expanded"}
              className={dockMode === "expanded" ? "active" : ""}
              onClick={() => setDockMode("expanded")}
            >
              Expanded
            </button>
          </div>
        </div>

        {dockMode !== "collapsed" && (
          <div className="agent-skill-buttons" role="group" aria-label="Agent artifact actions">
            <button type="button" onClick={() => triggerAgentSkill("fit-instrument-range")}>
              ★ Fit to {activeInstrument.shortName} range
            </button>
            <button type="button" onClick={() => triggerAgentSkill("simplify-melody")}>
              ★ Simplify wide leaps
            </button>
            <button type="button" onClick={() => triggerAgentSkill("transpose-up-2")}>
              ★ Transpose +2 semitones
            </button>
            <button
              type="button"
              data-testid="agent-diagnose-take-btn"
              onClick={() => triggerAgentSkill("practice-drill-tempo")}
            >
              ★ Diagnose &amp; Practice Drill
            </button>
            <button type="button" onClick={() => triggerAgentSkill("humanize-lyrics")}>
              ★ Refine B1 lyrics
            </button>
          </div>
        )}

        {dockMode === "expanded" && (
          <div className="agent-diagnostic-panel" data-testid="agent-diagnostic-panel">
            {diagnosticReport ? (
              <>
                <strong>
                  Diagnostic (
                  {diagnosticReport.source === "practice-take"
                    ? "Recorded Practice Take"
                    : "Score Playability Analysis"}
                  ):
                </strong>{" "}
                <span>{diagnosticReport.summary}</span>
                {diagnosticReport.hotspots.length > 0 && (
                  <ul className="agent-hotspot-list">
                    {diagnosticReport.hotspots.slice(0, 3).map((spot) => (
                      <li key={spot.measureNumber}>
                        <b>Measure {spot.measureNumber}</b> ({spot.severity}):{" "}
                        {spot.reasons.join(" · ")}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <span>
                Click <b>★ Diagnose &amp; Practice Drill</b> to analyze your latest Practice Take
                and score playability hotspots.
              </span>
            )}
          </div>
        )}

        {pendingProposal && dockMode !== "collapsed" && (
          <div className="agent-proposal-banner" data-testid="agent-proposal-banner">
            <div className="proposal-copy">
              <b>Pending Proposal: {pendingProposal.title}</b>
              <span>
                {pendingProposal.rationale} ({pendingProposal.proposal.changes.length} OT change
                primitive(s) · {pendingProposal.changedEventIds.length} note(s) affected; shown as
                ghost diff on canvas)
              </span>
            </div>
            <div className="proposal-actions">
              <button
                type="button"
                className="listen"
                data-testid="proposal-listen-preview-btn"
                onClick={() => {
                  if (isPreviewingProposal) {
                    onStopAudition?.();
                    setIsPreviewingProposal(false);
                  } else if (onPlayProposalPreview) {
                    onPlayProposalPreview(pendingProposal.previewArrangement);
                    setIsPreviewingProposal(true);
                  } else {
                    onPlayAudition();
                    setIsPreviewingProposal(true);
                  }
                }}
              >
                {isPreviewingProposal ? "■ Stop Preview" : "▶ Listen Preview"}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  if (isPreviewingProposal) {
                    onStopAudition?.();
                    setIsPreviewingProposal(false);
                  }
                  collabDoc.applyPendingProposal();
                  onSyncFromCollab();
                  setTick((t) => t + 1);
                }}
              >
                ✓ Apply Proposal (rebaseProposal)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isPreviewingProposal) {
                    onStopAudition?.();
                    setIsPreviewingProposal(false);
                  }
                  collabDoc.rejectPendingProposal();
                  setTick((t) => t + 1);
                }}
              >
                ✕ Reject
              </button>
            </div>
          </div>
        )}
      </section>
    </section>
  );
}

interface PopulateToolkitBoardArgs {
  readonly collabDoc: CollabProjectDocument;
  readonly decoded: ReturnType<CollabProjectDocument["getDecodedState"]>;
  readonly arrangement: EditableArrangement;
  readonly activeInstrument: ReturnType<typeof getPortableInstrumentProfile>;
  readonly pendingProposal: AgentArtifactProposalSummary | undefined;
  readonly selectedEventIds: string[];
  readonly playheadBeat: number | undefined;
  readonly liveMidiNotes: readonly number[];
  readonly dark: boolean;
}

function populateToolkitBoard(board: Board, args: PopulateToolkitBoardArgs): void {
  const {
    collabDoc,
    decoded,
    arrangement,
    activeInstrument,
    pendingProposal,
    selectedEventIds,
    playheadBeat,
    liveMidiNotes,
    dark,
  } = args;

  const cardBg = dark ? "#242624" : "#fffdf9";
  const headerBg = dark ? "#2c2f2c" : "#f0eee8";
  const borderCol = dark ? "#7a7f77" : "#8a8e88";
  const subtleBorder = dark ? "#454943" : "#d9d7d0";
  const textCol = dark ? "#f4f2ec" : "#252725";
  const mutedCol = dark ? "#afb1aa" : "#676c67";
  const accentCol = dark ? "#9bc7ff" : "#1b5293";

  const selectedEvent =
    arrangement.events.find((e) => e.id === selectedEventIds[0]) ?? arrangement.events[0];

  // 1. Subtle dot grid on the infinite surface
  board.drawGroup(
    "board-grid",
    (rec) => {
      rec.fillStyle = subtleBorder;
      for (let gx = -200; gx <= 1600; gx += 40) {
        for (let gy = -100; gy <= 900; gy += 40) {
          rec.fillRect(gx, gy, 2, 2);
        }
      }
    },
    { hit: false, snap: false },
  );

  // 2. Draw each Card into the toolkit Board using board.drawGroup
  for (const card of decoded.cards) {
    board.drawGroup(
      card.id,
      (rec) => {
        drawToolkitCard(rec, card, {
          collabDoc,
          decoded,
          arrangement,
          activeInstrument,
          pendingProposal,
          selectedEventIds,
          selectedEvent,
          playheadBeat,
          liveMidiNotes,
          dark,
          cardBg,
          headerBg,
          borderCol,
          subtleBorder,
          textCol,
          mutedCol,
        });
      },
      {
        role: "region",
        label: `${card.title} card`,
        cardId: card.id,
        cardKind: card.kind,
      },
    );
  }

  // 3. Route and draw live edge-to-edge Connectors using @canvas-ir/toolkit connectors (route, drawArrow, toMeta)
  for (const conn of decoded.connectors) {
    drawToolkitConnectorOnBoard(board, conn, accentCol, cardBg, mutedCol);
  }

  board.adoptConnectors();
  board.render();
}

function drawToolkitConnectorOnBoard(
  board: Board,
  conn: BoardConnectorLayout,
  accentCol: string,
  labelBg: string,
  labelCol: string,
): void {
  const tkConnector: Connector = {
    kind: "arrow",
    from: { key: `board:${conn.from}`, x: 0, y: 0 },
    to: { key: `board:${conn.to}`, x: 0, y: 0 },
    bend: 0.1,
    color: accentCol,
    seed: conn.id.length * 41 + 7,
    ...(conn.label ? { word: conn.label } : {}),
    style: {
      look: "clean",
      path: "curve",
      dash: [5, 4],
      head: "filled",
      tail: "dot",
      width: 2,
      labelColor: labelCol,
      labelBackground: labelBg,
      labelSize: 11,
      gap: 6,
    },
  };
  const { from, to, across } = route(tkConnector, (key) => board.boxOf(key));
  const kept: Connector = {
    ...tkConnector,
    from: { ...tkConnector.from, x: from.x, y: from.y },
    to: { ...(tkConnector.to ?? tkConnector.from), x: to.x, y: to.y },
  };
  board.drawGroup(conn.id, (ctx) => drawArrow(ctx, from, to, tkConnector, across), {
    role: "img",
    label: `Connector ${conn.label || conn.id}`,
    connector: toMeta(kept),
  });
}

interface DrawCardContext {
  readonly collabDoc: CollabProjectDocument;
  readonly decoded: ReturnType<CollabProjectDocument["getDecodedState"]>;
  readonly arrangement: EditableArrangement;
  readonly activeInstrument: ReturnType<typeof getPortableInstrumentProfile>;
  readonly pendingProposal: AgentArtifactProposalSummary | undefined;
  readonly selectedEventIds: string[];
  readonly selectedEvent: EditableArrangement["events"][number] | undefined;
  readonly playheadBeat: number | undefined;
  readonly liveMidiNotes: readonly number[];
  readonly dark: boolean;
  readonly cardBg: string;
  readonly headerBg: string;
  readonly borderCol: string;
  readonly subtleBorder: string;
  readonly textCol: string;
  readonly mutedCol: string;
}

function drawToolkitCard(rec: RecordingContext, card: BoardCardLayout, ctx: DrawCardContext): void {
  const {
    collabDoc,
    decoded,
    arrangement,
    activeInstrument,
    pendingProposal,
    selectedEventIds,
    selectedEvent,
    playheadBeat,
    liveMidiNotes,
    dark,
    cardBg,
    headerBg,
    borderCol,
    subtleBorder,
    textCol,
    mutedCol,
  } = ctx;

  // Card body frame
  rec.beginPath();
  rec.roundRect(card.x, card.y, card.w, card.h, 14);
  rec.fillStyle = cardBg;
  rec.fill();
  rec.strokeStyle = borderCol;
  rec.lineWidth = 1.5;
  rec.stroke();

  // Title bar (drag handle)
  rec.beginGroup({
    id: `${card.id}/titlebar`,
    meta: {
      role: "button",
      label: `Drag ${card.title}`,
      cardDragId: card.id,
    },
  });
  rec.beginPath();
  rec.roundRect(card.x + 1, card.y + 1, card.w - 2, TITLE_BAR_H, [13, 13, 0, 0]);
  rec.fillStyle = headerBg;
  rec.fill();
  rec.fillStyle = subtleBorder;
  rec.fillRect(card.x + 1, card.y + TITLE_BAR_H, card.w - 2, 1);

  rec.fillStyle = textCol;
  fillFitted(
    rec,
    `❖ ${card.title}`,
    { x: card.x + 14, y: card.y + 8, width: card.w - 110, height: 18 },
    { font: FONT, weight: "700", min: 10, max: 13, align: "start", wrap: false },
  );
  rec.font = `600 10px ${FONT}`;
  rec.fillStyle = mutedCol;
  rec.textAlign = "right";
  rec.fillText(`(${Math.round(card.x)}, ${Math.round(card.y)})`, card.x + card.w - 12, card.y + 21);
  rec.textAlign = "start";
  rec.endGroup();

  const contentX = card.x + 14;
  const contentY = card.y + TITLE_BAR_H + 12;
  const contentW = card.w - 28;
  const contentH = card.h - TITLE_BAR_H - 22;

  if (card.kind === "source") {
    const src = collabDoc.sourceProject;
    rec.fillStyle = textCol;
    fillFitted(
      rec,
      src.provenance.fileName,
      { x: contentX, y: contentY, width: contentW, height: 18 },
      { font: FONT, weight: "700", min: 10, max: 13, align: "start", wrap: false },
    );

    rec.font = `500 11px ${FONT}`;
    rec.fillStyle = mutedCol;
    rec.textAlign = "left";
    rec.fillText(
      `${src.sourceSummary.format} · SHA-256 ${src.provenance.sha256.slice(0, 12)}…`,
      contentX,
      contentY + 32,
    );
    rec.fillText(`Candidate: ${collabDoc.sourceCandidateId.slice(0, 28)}`, contentX, contentY + 48);

    // Track inventory mini-pills
    src.sourceSummary.inventory.slice(0, 4).forEach((inv, idx) => {
      const py = contentY + 64 + idx * 34;
      rec.beginPath();
      rec.roundRect(contentX, py, contentW, 28, 7);
      rec.fillStyle = headerBg;
      rec.fill();
      rec.strokeStyle = subtleBorder;
      rec.lineWidth = 1;
      rec.stroke();

      rec.font = `700 11px ${FONT}`;
      rec.fillStyle = textCol;
      rec.fillText(inv.label.slice(0, 26), contentX + 8, py + 18);
      rec.font = `600 10px ${FONT}`;
      rec.fillStyle = mutedCol;
      rec.textAlign = "right";
      rec.fillText(
        `${inv.noteCount}n · MIDI ${inv.minMidi}–${inv.maxMidi}`,
        contentX + contentW - 8,
        py + 18,
      );
      rec.textAlign = "left";
    });
  } else if (card.kind === "score") {
    drawScoreAndTimingCard(
      rec,
      arrangement,
      pendingProposal,
      selectedEventIds,
      playheadBeat,
      contentX,
      contentY,
      contentW,
      contentH,
      dark,
    );
  } else if (card.kind === "instrument") {
    drawPortableInstrumentToCanvasIr(rec, {
      profile: activeInstrument,
      x: card.x + 8,
      y: card.y + TITLE_BAR_H + 4,
      width: card.w - 16,
      height: card.h - TITLE_BAR_H - 12,
      targetMidi: selectedEvent?.midi,
      detectedMidis: [...liveMidiNotes],
      dark,
    });
  } else if (card.kind === "lyrics") {
    // Render rich text lyrics using @canvas-ir/text (Pretext line-breaking engine)
    const blocks = [
      {
        type: "heading" as const,
        level: 3 as const,
        content: [`Lyrics · ${arrangement.title}`],
      },
      ...decoded.lyrics.map((line) => ({
        type: "paragraph" as const,
        content: [line],
      })),
      {
        type: "paragraph" as const,
        content: [
          {
            text: "Tip: Use the Agent Dock below to refine lyrics or simplify leaps via ml-collab-codec.",
            italic: true,
          },
        ],
      },
    ];
    try {
      const layout = layoutText(
        { blocks },
        {
          container: { x: contentX, y: contentY, width: contentW },
          theme: {
            fontFamily: FONT,
            fontSize: 13,
            color: textCol,
          },
        },
      );
      drawTextLayout(rec, layout);
    } catch {
      rec.fillStyle = textCol;
      fillFitted(
        rec,
        decoded.lyrics.join("\n"),
        { x: contentX, y: contentY, width: contentW, height: contentH },
        { font: FONT, weight: "600", min: 10, max: 13, align: "start" },
      );
    }
  }
}

function drawScoreAndTimingCard(
  ctx: RecordingContext,
  arrangement: EditableArrangement,
  pendingProposal: AgentArtifactProposalSummary | undefined,
  selectedEventIds: string[],
  playheadBeat: number | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  dark: boolean,
) {
  const staffTop = y + 26;
  const lineGap = 11;
  const staffHeight = lineGap * 4;
  const lineCol = dark ? "#7a7f77" : "#8a8e88";
  const textCol = dark ? "#f4f2ec" : "#252725";
  const accentCol = dark ? "#9bc7ff" : "#1b5293";
  const proposalCol = "#16a34a";

  // 5 staff lines
  ctx.strokeStyle = lineCol;
  ctx.lineWidth = 1;
  for (let i = 0; i < 5; i++) {
    const ly = staffTop + i * lineGap;
    ctx.beginPath();
    ctx.moveTo(x, ly);
    ctx.lineTo(x + w, ly);
    ctx.stroke();
  }

  // Clef & meter header
  ctx.font = "700 22px Georgia, serif";
  ctx.fillStyle = textCol;
  ctx.textAlign = "left";
  ctx.fillText("G", x + 10, staffTop + 31);
  ctx.font = `800 14px ${FONT}`;
  ctx.fillText(String(arrangement.meter.numerator), x + 36, staffTop + 17);
  ctx.fillText(String(arrangement.meter.denominator), x + 36, staffTop + 36);

  const totalTicks = Math.max(
    CANONICAL_PPQ * 4,
    arrangement.events.reduce((m, e) => Math.max(m, e.startTick + e.durationTick), 0),
  );
  const notesStartX = x + 62;
  const notesSpanW = Math.max(200, w - 76);
  const tickToX = (tick: number) => notesStartX + (tick / totalTicks) * notesSpanW;

  // Pitch Y mapping: E4 (MIDI 64) is bottom staff line (staffTop + 4*lineGap)
  const midiToY = (midi: number) => {
    const semitonesFromE4 = midi - 64;
    const diatonicApprox = semitonesFromE4 * (7 / 12);
    return staffTop + staffHeight - diatonicApprox * (lineGap / 2);
  };

  const selectedSet = new Set(selectedEventIds);
  const proposalById = new Map(
    pendingProposal?.previewArrangement.events.map((e) => [e.id, e]) ?? [],
  );

  // Timing lane strip below staff
  const laneTop = staffTop + staffHeight + 48;
  const laneH = Math.max(38, h - (laneTop - y) - 8);
  ctx.beginPath();
  ctx.roundRect(x, laneTop, w, laneH, 8);
  ctx.fillStyle = dark ? "#1b1c1b" : "#f0eee8";
  ctx.fill();

  for (const ev of arrangement.events) {
    const nx = tickToX(ev.startTick);
    const nw = Math.max(18, tickToX(ev.startTick + ev.durationTick) - nx - 3);
    const isSelected = selectedSet.has(ev.id);
    const proposedEv = proposalById.get(ev.id);
    const hasProposalDiff =
      proposedEv && (proposedEv.midi !== ev.midi || proposedEv.durationTick !== ev.durationTick);

    ctx.beginGroup({
      id: `canvas-note:${ev.id}`,
      meta: {
        role: "button",
        label: `${ev.kind === "note" ? formatWrittenPitch(ev.writtenPitch, ev.midi) : "Rest"} (${ev.durationTick} ticks)`,
        eventId: ev.id,
      },
    });

    if (ev.kind === "note" && ev.midi !== undefined) {
      const ny = midiToY(ev.midi);

      // Duration ribbon behind notehead on staff
      ctx.beginPath();
      ctx.roundRect(nx + 6, ny - 3, Math.max(8, nw - 6), 6, 3);
      ctx.fillStyle = isSelected ? accentCol : dark ? "#334155" : "#cbd5e1";
      ctx.fill();

      // If agent proposed a pitch change, draw current note as ghost outline and proposed note in green!
      if (hasProposalDiff && proposedEv?.midi !== undefined) {
        ctx.beginPath();
        ctx.ellipse(nx + 7, ny, 7, 5, -0.25, 0, Math.PI * 2);
        ctx.strokeStyle = textCol;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        const py = midiToY(proposedEv.midi);
        ctx.beginPath();
        ctx.ellipse(nx + 7, py, 8, 5.5, -0.25, 0, Math.PI * 2);
        ctx.fillStyle = proposalCol;
        ctx.fill();

        ctx.font = `700 10px ${FONT}`;
        ctx.fillStyle = proposalCol;
        ctx.textAlign = "center";
        ctx.fillText(
          `→${formatWrittenPitch(proposedEv.writtenPitch, proposedEv.midi)}`,
          nx + 10,
          py - 10,
        );
      } else {
        // Standard notehead + stem
        ctx.beginPath();
        ctx.ellipse(nx + 7, ny, 7.5, 5.5, -0.25, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? accentCol : textCol;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(nx + 13.5, ny);
        ctx.lineTo(nx + 13.5, ny - 26);
        ctx.strokeStyle = isSelected ? accentCol : textCol;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      ctx.font = `700 10px ${FONT}`;
      ctx.fillStyle = isSelected ? accentCol : textCol;
      ctx.textAlign = "center";
      ctx.fillText(
        formatWrittenPitch(ev.writtenPitch, ev.midi),
        nx + 8,
        staffTop + staffHeight + 24,
      );
    } else {
      // Rest marker on staff
      const ry = staffTop + staffHeight / 2;
      ctx.fillStyle = isSelected ? accentCol : lineCol;
      ctx.fillRect(nx + 4, ry - 4, 10, 8);
    }

    // Synchronized block in Timing Lane
    ctx.beginPath();
    ctx.roundRect(nx, laneTop + 6, nw, laneH - 12, 5);
    ctx.fillStyle = isSelected
      ? dark
        ? "#1e3a8a"
        : "#dce9ff"
      : ev.kind === "rest"
        ? dark
          ? "#262626"
          : "#e5e5e0"
        : dark
          ? "#333633"
          : "#ffffff";
    ctx.fill();
    ctx.strokeStyle = hasProposalDiff ? proposalCol : isSelected ? accentCol : lineCol;
    ctx.lineWidth = isSelected || hasProposalDiff ? 2 : 1;
    ctx.stroke();

    ctx.fillStyle = textCol;
    const blockLabel = ev.kind === "note" ? formatWrittenPitch(ev.writtenPitch, ev.midi) : "Rest";
    fillFitted(
      ctx,
      blockLabel,
      { x: nx + 4, y: laneTop + 8, width: Math.max(12, nw - 8), height: laneH - 16 },
      { font: FONT, weight: "700", min: 8, max: 11, align: "start", wrap: false },
    );

    ctx.endGroup();
  }

  // Playhead across both staff and timing lane
  if (playheadBeat !== undefined) {
    const px = tickToX(playheadBeat * CANONICAL_PPQ);
    ctx.beginPath();
    ctx.moveTo(px, staffTop - 8);
    ctx.lineTo(px, laneTop + laneH);
    ctx.strokeStyle = accentCol;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
