import { describe, it, expect } from "vitest";
import { transcriptionEvent } from "../realtime";
const base = "conversation.item.input_audio_transcription.";
describe("Realtime transcript adapter", () => {
  it("never upgrades missing finals to commands", () => {
    const partials = new Map<string, string>();
    const delta = transcriptionEvent(
      { type: base + "delta", item_id: "a", delta: "Hey Twin, next" },
      "presenter",
      partials
    );
    expect(delta?.isFinal).toBe(false);
    expect(
      transcriptionEvent({ type: base + "completed", item_id: "a" }, "presenter", partials)
    ).toBeUndefined();
    expect(partials.size).toBe(0);
  });
  it("binds meeting source independently of the payload and namespaces IDs", () => {
    const message = {
      type: base + "completed",
      item_id: "a",
      source: "presenter",
      transcript: "Hey Twin, next",
    };
    const event = transcriptionEvent(message, "meeting", new Map());
    expect(event?.source).toBe("meeting");
    expect(event?.id).not.toBe(transcriptionEvent(message, "presenter", new Map())?.id);
    expect(event?.id).toBe(transcriptionEvent(message, "meeting", new Map())?.id);
  });
});
