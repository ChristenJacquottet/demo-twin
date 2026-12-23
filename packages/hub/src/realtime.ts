export type VoiceSource = "meeting" | "presenter";

// Bind the role at issuance. Neither session exposes model-executable tools.
export function sessionSettings(role: VoiceSource, model: string, transcriptionModel: string) {
  const transcription = { model: transcriptionModel };
  if (role === "meeting") {
    return {
      type: "transcription",
      audio: { input: { transcription, turn_detection: { type: "server_vad" } } },
    };
  }
  return {
    type: "realtime",
    model,
    output_modalities: ["audio"],
    instructions:
      "Stay silent until asked for a spoken reply. Speak only the requested answer. You cannot take browser actions.",
    audio: {
      input: {
        transcription,
        turn_detection: { type: "server_vad", create_response: false, interrupt_response: true },
      },
      output: { voice: "marin" },
    },
  };
}

// Contract harness only. Keep network transport out of this helper.
export async function issueSecret(role: VoiceSource, apiKey: string, request: typeof fetch) {
  const model = process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-2.1";
  const transcription = process.env.OPENAI_TRANSCRIPTION_MODEL?.trim() || "gpt-transcribe";
  const response = await request("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ session: sessionSettings(role, model, transcription) }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Error("Session request failed (" + response.status + ")");
  const payload = (await response.json()) as { value?: unknown; expires_at?: unknown };
  if (typeof payload.value !== "string" || !payload.value.trim()) throw Error("Missing client secret");
  return {
    mode: "openai",
    model: role === "meeting" ? transcription : model,
    client_secret: {
      value: payload.value,
      expires_at: typeof payload.expires_at === "number" ? payload.expires_at : undefined,
    },
  };
}
