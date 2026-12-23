import assert from "node:assert/strict";
import type { Browser } from "playwright";
import type { DemoPack } from "../../packages/core/dist/index.js";
import { createDemoTwinHub } from "../../packages/hub/dist/index.js";

// Exercise the real role negotiation, channel parser, WS connection and
// control policy. The peer, SDP answer, capture devices and secrets are fake.
export async function checkVoiceChannels(browser: Browser, pack: DemoPack) {
  const roles: string[] = [];
  const unexpected: string[] = [];
  let offers = 0;
  process.env.LOCAL_STT_URL = "";
  const hub = await createDemoTwinHub({
    port: 0,
    pack,
    offline: true,
    localVoiceSession: async (role) => {
      roles.push(role);
      return { mode: "mock", client_secret: { value: "local-only" } };
    },
  });
  const page = await browser.newPage({ serviceWorkers: "block" });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    page.setDefaultTimeout(5000);
    await page.route("**/*", (route) => {
      const req = route.request();
      if (new URL(req.url()).origin === hub.url) return route.continue();
      if (
        req.url() === "https://api.openai.com/v1/realtime/calls" &&
        req.method() === "POST" &&
        req.headers().authorization === "Bearer local-only" &&
        req.postData() === "fake-offer"
      ) {
        offers++;
        return route.fulfill({ status: 200, contentType: "application/sdp", body: "fake-answer" });
      }
      unexpected.push(new URL(req.url()).origin);
      return route.abort();
    });
    await page.addInitScript({ path: "evals/lab/fake-rtc.js" });
    await page.goto(hub.url);
    const item = (key: string) => page.locator('[data-ui="' + key + '"]');
    await item("voice-mode-pill").filter({ hasText: "Realtime" }).waitFor();
    await item("btn-start").click();
    await item("btn-meeting-audio").click();
    await item("meeting-readonly-badge").waitFor();
    await page.waitForFunction(() => document.documentElement.dataset.offers === "1");
    await item("btn-mic-toggle").click();
    await page.getByText(/WebRTC live/).waitFor();
    assert.deepEqual(roles, ["meeting", "presenter"]);
    assert.equal(offers, 2);
    async function send(channel: number, id: string, text: string, final = true) {
      const payload = {
        type: "conversation.item.input_audio_transcription." + (final ? "completed" : "delta"),
        item_id: id,
        [final ? "transcript" : "delta"]: text,
        source: channel === 0 ? "presenter" : "meeting",
      };
      await page.evaluate(
        (detail) => window.dispatchEvent(new CustomEvent("synthetic-message", { detail })),
        { channel, payload }
      );
    }
    await send(0, "a", "Hey Twin, hold");
    await send(0, "b", "How does row-level security work?");
    await item("flashcard-item").first().waitFor();
    assert.equal(hub.getState().flashcards[0].source, "meeting");
    assert.equal(hub.getState().status, "armed");
    assert.equal(await item("spoken-reply-banner").count(), 0);
    await send(1, "a", "Hey Twin, hold", false);
    await item("latest-question").waitFor();
    await send(1, "a", "Hey Twin, hold");
    await item("companion-status").filter({ hasText: "HELD" }).waitFor();
    assert.deepEqual(
      hub.getState().recentTranscripts.map((t) => [t.source, t.isFinal]),
      [
        ["meeting", true],
        ["meeting", true],
        ["presenter", false],
        ["presenter", true],
      ]
    );
    assert.equal(hub.getState().recentReceipts.length, 0);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log("Passed both mocked WebRTC channels, audience isolation and presenter Hold.");
  } catch (e) {
    console.error({
      roles,
      offers,
      unexpected,
      errors,
      alert: await page.locator(".voice-error").allTextContents(),
    });
    throw e;
  } finally {
    await page.close();
    await hub.close();
  }
}
