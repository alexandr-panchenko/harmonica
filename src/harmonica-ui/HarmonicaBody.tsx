import type { HarmonicaProfile } from "../harmonica/profile";
import type { VisualSlideState } from "./sliderState";
import { harmonicaLayout } from "./geometry";
export function HarmonicaBody({
  profile,
  slider,
  children,
  compact = false,
}: {
  profile: HarmonicaProfile;
  slider: VisualSlideState;
  children: React.ReactNode;
  compact?: boolean;
}) {
  const layout = harmonicaLayout(profile.holeCount);
  return (
    <div
      className={`product-harmonica ${compact ? "compact" : "interactive"}`}
      data-layout-holes={layout.holeCount}
      style={
        {
          "--product-holes": layout.holeCount,
          "--hole-width": `${layout.holeWidth}px`,
          "--left-cap-width": `${layout.leftCapWidth}px`,
          "--right-cap-width": `${layout.rightCapWidth}px`,
          "--chassis-width": `${layout.chassisWidth}px`,
          "--slider-reach": `${layout.sliderReach}px`,
          "--instrument-width": `${layout.overallWidth}px`,
        } as React.CSSProperties
      }
    >
      <div className="product-chassis">
        <div className="product-cover" aria-hidden="true">
          <i />
          <i />
          <i />
          <span>CHROMATIC · C</span>
        </div>
        <div className="product-face">
          <span className="product-cap left" />
          {children}
          <span className="product-cap right">
            <i className="product-slider-socket" aria-hidden="true" />
          </span>
        </div>
        <div
          className={`product-slider slider-${slider}`}
          role="img"
          aria-label={`Slider ${slider}`}
        >
          <span />
          <i />
        </div>
      </div>
      <div className="product-shadow" aria-hidden="true" />
    </div>
  );
}
