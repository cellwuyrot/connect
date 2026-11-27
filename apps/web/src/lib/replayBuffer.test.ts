import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplayRecorder } from "./replayBuffer";

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = () => true;
  state = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor() { FakeRecorder.instances.push(this); }
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; }
  data(text: string) { this.ondataavailable?.({ data: new Blob([text]) }); }
  finish() { this.onstop?.(); }
}
const stream = { getVideoTracks: () => [] } as unknown as MediaStream;

describe("ReplayRecorder privacy and lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRecorder.instances = [];
    vi.stubGlobal("MediaRecorder", FakeRecorder);
  });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("returns a local blob and restarts buffering on an ordinary save", async () => {
    const recorder = new ReplayRecorder(stream);
    recorder.start();
    const segment = FakeRecorder.instances[0];
    segment.data("voice");
    const save = recorder.save();
    segment.data("tail");
    segment.finish();
    expect(await (await save)?.text()).toBe("voicetail");
    expect(FakeRecorder.instances).toHaveLength(2);
    expect(recorder.ready).toBe(true);
    recorder.stop();
  });

  it("drops an in-flight save and final data after stop", async () => {
    const recorder = new ReplayRecorder(stream);
    recorder.start();
    const segment = FakeRecorder.instances[0];
    segment.data("private voice");
    const save = recorder.save();
    recorder.stop();
    segment.data("late event");
    segment.finish();
    expect(await save).toBeNull();
    expect(segment.ondataavailable).toBeNull();
    expect(FakeRecorder.instances).toHaveLength(1);
    expect(recorder.ready).toBe(false);
  });

  it("detaches discarded rotated segments before late data arrives", () => {
    const recorder = new ReplayRecorder(stream, 1000);
    recorder.start();
    vi.advanceTimersByTime(2000);
    const old = FakeRecorder.instances[0];
    expect(old.state).toBe("inactive");
    expect(old.ondataavailable).toBeNull();
    recorder.stop();
    expect(FakeRecorder.instances.every(s => s.ondataavailable === null)).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(FakeRecorder.instances).toHaveLength(3);
  });

  it("returns null on timeout if stopped during finalization", async () => {
    const recorder = new ReplayRecorder(stream);
    recorder.start();
    FakeRecorder.instances[0].data("voice");
    const save = recorder.save();
    recorder.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await save).toBeNull();
  });
});
