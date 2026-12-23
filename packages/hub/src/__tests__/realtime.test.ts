import { describe, it, expect, vi } from "vitest";
import { issueSecret, sessionSettings } from "../realtime.js";

describe("Realtime role boundaries", () => {
  it("keeps microphone response generation manual", () => {
    expect(sessionSettings("presenter", "model", "asr")).toMatchObject({
      type: "realtime",
      model: "model",
      output_modalities: ["audio"],
      audio: {
        input: {
          transcription: { model: "asr" },
          turn_detection: { type: "server_vad", create_response: false },
        },
      },
    });
  });
  it("issues a transcription-only meeting credential", async () => {
    const request = vi.fn<typeof fetch>(async () =>
      Response.json({ value: "ephemeral", expires_at: 123, session: { test: "omit" } })
    );
    const response = await issueSecret("meeting", "fake", request);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/realtime/client_secrets");
    expect(JSON.parse(String(init?.body))).toEqual({
      session: {
        type: "transcription",
        audio: {
          input: {
            transcription: { model: expect.any(String) },
            turn_detection: { type: "server_vad" },
          },
        },
      },
    });
    expect(response.client_secret).toEqual({ value: "ephemeral", expires_at: 123 });
    expect(response).not.toHaveProperty("session");
  });
  it("rejects missing secrets", async () => {
    await expect(issueSecret("presenter", "fake", async () => Response.json({}))).rejects.toThrow(
      "Missing client secret"
    );
  });
  it("excludes upstream error details", async () => {
    await expect(
      issueSecret("presenter", "fake", async () => new Response("private", { status: 403 }))
    ).rejects.toThrow(/^Session request failed \(403\)$/);
  });
});
