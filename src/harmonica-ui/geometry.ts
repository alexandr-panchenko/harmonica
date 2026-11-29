export interface HarmonicaLayout {
  holeCount: number;
  holeWidth: number;
  leftCapWidth: number;
  rightCapWidth: number;
  chassisWidth: number;
  sliderReach: number;
  overallWidth: number;
}
export function harmonicaLayout(holeCount: number): HarmonicaLayout {
  if (holeCount !== 10 && holeCount !== 12)
    throw new Error(`Unsupported harmonica hole count: ${holeCount}`);
  const holeWidth = 64,
    leftCapWidth = 34,
    rightCapWidth = 38,
    sliderReach = 56,
    chassisWidth = leftCapWidth + holeCount * holeWidth + rightCapWidth;
  return {
    holeCount,
    holeWidth,
    leftCapWidth,
    rightCapWidth,
    chassisWidth,
    sliderReach,
    overallWidth: chassisWidth + sliderReach,
  };
}
