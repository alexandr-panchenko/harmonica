import type { HarmonicaAction, HarmonicaProfile } from "../harmonica/profile";
import { teachingNoteName, type NamingSystem } from "../music/naming";
import { HarmonicaBody } from "./HarmonicaBody";
import { breathStateForActions, slideStateForActions } from "./sliderState";
export function CompactHarmonicaView({
  profile,
  target,
  detected = [],
  feedback,
  showLabels = false,
  namingSystem = "letters",
}: {
  profile: HarmonicaProfile;
  target?: HarmonicaAction;
  detected?: HarmonicaAction[];
  feedback?: "correct" | "incorrect";
  showLabels?: boolean;
  namingSystem?: NamingSystem;
}) {
  const slider = slideStateForActions(detected.length ? detected : target ? [target] : []),
    breath = breathStateForActions(detected.length ? detected : target ? [target] : []);
  return (
    <section
      className={`compact-harmonica-stage ${feedback ?? ""}`}
      data-testid="compact-harmonica"
      data-profile={profile.id}
      data-slider={slider}
      data-breath={breath}
    >
      <HarmonicaBody profile={profile} slider={slider} compact>
        <div className="compact-holes">
          {Array.from({ length: profile.holeCount }, (_, i) => i + 1).map((hole) => {
            const targetHere = target?.hole === hole,
              found = detected.filter((action) => action.hole === hole),
              actions = profile.physicalActions.filter((action) => action.hole === hole);
            return (
              <div
                key={hole}
                className={`compact-hole ${targetHere ? "target" : ""} ${found.length ? "detected" : ""}`}
                data-hole={hole}
              >
                <span className="hole-number">{hole}</span>
                <i />
                {showLabels && (
                  <span className="compact-note-names" aria-label={`Hole ${hole} note names`}>
                    {actions.map((action) => (
                      <em key={action.id}>
                        {teachingNoteName(action.canonicalMidi, namingSystem)}
                      </em>
                    ))}
                  </span>
                )}
                {targetHere && <b aria-hidden="true">{target?.breath === "blow" ? "↑" : "↓"}</b>}
                {found.length > 0 && (breath === "blow" || breath === "draw") && (
                  <b aria-hidden="true">{breath === "blow" ? "↑" : "↓"}</b>
                )}
              </div>
            );
          })}
        </div>
      </HarmonicaBody>
      <div className="compact-guidance">
        {target && (
          <span className="target-copy">
            Target · hole {target.hole} · {target.breath} · slide {target.slide}
            {showLabels ? ` · ${teachingNoteName(target.canonicalMidi, namingSystem)}` : ""}
          </span>
        )}{" "}
        {detected.length > 0 && (
          <span className="detected-copy">
            Detected pitch · {detected.length} possible position{detected.length === 1 ? "" : "s"} ·{" "}
            {breath === "mixed" ? "breath ambiguous" : `${breath} breath`} ·{" "}
            {slider === "neutral" ? "slide ambiguous" : `slide ${slider}`}
          </span>
        )}
      </div>
    </section>
  );
}
