// Partial text is display-only. Never promote a partial to a command on a
// missing or failed final transcript. Bind source to the channel we opened.
export function transcriptionEvent(
  payload: Record<string, unknown>,
  source: "meeting" | "presenter",
  partials: Map<string, string>
) {
  const item = payload.item_id;
  if (typeof item !== "string" || !item) return;
  const id = "oai_" + source + "_" + item;
  if (
    payload.type === "conversation.item.input_audio_transcription.delta" &&
    typeof payload.delta === "string"
  ) {
    const text = (partials.get(item) ?? "") + payload.delta;
    partials.set(item, text);
    return { source, id, text, isFinal: false };
  }
  if (payload.type === "conversation.item.input_audio_transcription.failed") {
    partials.delete(item);
    return;
  }
  if (payload.type === "conversation.item.input_audio_transcription.completed") {
    partials.delete(item);
    if (typeof payload.transcript === "string" && payload.transcript.trim())
      return { source, id, text: payload.transcript, isFinal: true };
  }
}
