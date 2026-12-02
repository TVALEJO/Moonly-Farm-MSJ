import { describe, expect, it } from "vitest";
import {
  INITIAL_VIEWER_GATE,
  nextViewerGate,
  resumeThreshold,
  type ViewerGate,
} from "../src/chatbot/viewerGate";

const opts = { enabled: true, minViewers: 100, now: 1 };
const run = (readings: Array<number | undefined>, start: ViewerGate = INITIAL_VIEWER_GATE) =>
  readings.reduce((gate, v) => nextViewerGate(gate, v, opts), start);

describe("viewer gate", () => {
  it("pauses only after three readings below the minimum", () => {
    expect(run([90, 90]).paused).toBe(false);
    expect(run([90, 90, 90]).paused).toBe(true);
    expect(run([90, 120, 90, 90]).paused).toBe(false);
  });

  it("resumes only above the margin for three readings, so it does not flap", () => {
    const paused = run([50, 50, 50]);
    expect(resumeThreshold(100)).toBe(110);
    expect(run([105, 105, 105, 105], paused).paused).toBe(true);
    expect(run([110, 112, 109, 111], paused).paused).toBe(true);
    expect(run([110, 112, 115], paused).paused).toBe(false);
  });

  it("keeps its state without data and turns off when disabled", () => {
    const paused = run([10, 10, 10]);
    expect(nextViewerGate(paused, undefined, opts).paused).toBe(true);
    expect(nextViewerGate(paused, 5, { ...opts, enabled: false })).toEqual(INITIAL_VIEWER_GATE);
  });
});
