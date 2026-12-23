import { transcriptionEvent } from "../realtime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CompanionToHubMessage,
  HubStateSnapshot,
  SpokenReplyEvent,
  TranscriptEvent,
} from "@demo-twin/core";

export type VoiceProviderChoice = "auto" | "openai" | "browser" | "local_stt" | "simulated";
export type ActiveVoiceProvider = "openai" | "browser" | "local_stt" | "simulated";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

interface RealtimeSessionResponse {
  client_secret?: { value?: string; expires_at?: number } | string;
  token?: string;
  ephemeralKey?: string;
  key?: string;
  model?: string;
  mode?: string;
  error?: string;
}

interface UseVoiceEngineOptions {
  state: HubStateSnapshot | null;
  send: (msg: CompanionToHubMessage) => boolean;
}

export interface VoiceEngineResult {
  providerChoice: VoiceProviderChoice;
  setProviderChoice: (choice: VoiceProviderChoice) => void;
  resolvedProvider: ActiveVoiceProvider;
  browserSpeechSupported: boolean;
  micActive: boolean;
  micConnecting: boolean;
  micLevel: number;
  micStatusText: string;
  meetingAudioActive: boolean;
  meetingAudioLevel: number;
  meetingStatusText: string;
  isSpeaking: boolean;
  voiceError: string | null;
  clearVoiceError: () => void;
  startMic: () => Promise<void>;
  stopMic: () => void;
  toggleMic: () => Promise<void>;
  startMeetingAudio: () => Promise<void>;
  stopMeetingAudio: () => void;
  toggleMeetingAudio: () => Promise<void>;
  sendSimulatedTranscript: (text: string, source: TranscriptEvent["source"]) => void;
  handleSpokenReply: (reply: SpokenReplyEvent) => void;
  speakAloud: (text: string) => void;
  bargeIn: () => void;
}

function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as WindowWithSpeech;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function pickSupportedRecorderMime(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime));
}

function startAudioLevelMeter(stream: MediaStream, onLevel: (level: number) => void): () => void {
  if (typeof AudioContext === "undefined") {
    onLevel(0);
    return () => {};
  }

  let closed = false;
  let rafId = 0;
  let ctx: AudioContext | null = null;

  try {
    ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    const buffer = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (closed) return;
      analyser.getByteTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const normalized = (buffer[i] - 128) / 128;
        sum += normalized * normalized;
      }
      const rms = Math.sqrt(sum / buffer.length);
      onLevel(Math.min(1, rms * 4.5));
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
  } catch {
    onLevel(0);
  }

  return () => {
    closed = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    onLevel(0);
    if (ctx) {
      ctx.close().catch(() => {});
    }
  };
}

export function resolveApiUrl(path: string): string {
  const params = new URLSearchParams(window.location.search);
  const explicitHub = params.get("hub");
  if (explicitHub) {
    const httpBase = explicitHub.replace(/^ws/i, "http").replace(/\/$/, "");
    return `${httpBase}${path.startsWith("/") ? path : `/${path}`}`;
  }
  return path;
}

export function useVoiceEngine({ state, send }: UseVoiceEngineOptions): VoiceEngineResult {
  const [providerChoice, setProviderChoice] = useState<VoiceProviderChoice>("auto");
  const [micActive, setMicActive] = useState(false);
  const [micConnecting, setMicConnecting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micStatusText, setMicStatusText] = useState("Mic idle");

  const [meetingAudioActive, setMeetingAudioActive] = useState(false);
  const [meetingAudioLevel, setMeetingAudioLevel] = useState(0);
  const [meetingStatusText, setMeetingStatusText] = useState("Not capturing");

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const browserSpeechSupported = useMemo(() => getSpeechRecognitionCtor() !== null, []);

  const realtimeMode = state?.realtimeMode ?? "mock";
  const localSttConfigured = state?.localSttConfigured ?? false;
  const voiceMuted = state?.voiceMuted ?? false;
  const runStatus = state?.status ?? "ready";

  const resolvedProvider: ActiveVoiceProvider = useMemo(() => {
    if (providerChoice === "openai") {
      return realtimeMode === "openai" ? "openai" : "simulated";
    }
    if (providerChoice === "local_stt") {
      return localSttConfigured ? "local_stt" : "simulated";
    }
    if (providerChoice === "browser") {
      return browserSpeechSupported ? "browser" : "simulated";
    }
    if (providerChoice === "simulated") {
      return "simulated";
    }
    // Auto priority: OpenAI Realtime -> Local Whisper STT -> Simulated. Browser speech requires explicit opt-in.
    if (realtimeMode === "openai") return "openai";
    if (localSttConfigured) return "local_stt";
    return "simulated";
  }, [providerChoice, realtimeMode, localSttConfigured, browserSpeechSupported]);

  // Refs for clean async lifecycle + zero stale closures
  const sendRef = useRef(send);
  const voiceMutedRef = useRef(voiceMuted);
  const stoppedRef = useRef(false);
  stoppedRef.current = runStatus === "held" || runStatus === "manual" || runStatus === "ended";
  const micActiveRef = useRef(false);
  const meetingActiveRef = useRef(false);
  const isSpeakingRef = useRef(false);

  // OpenAI Realtime (Presenter Mic) refs
  const oaiPcRef = useRef<RTCPeerConnection | null>(null);
  const oaiDcRef = useRef<RTCDataChannel | null>(null);
  const oaiAudioElRef = useRef<HTMLAudioElement | null>(null);
  const oaiPartialsRef = useRef<Map<string, string>>(new Map());

  // Presenter Mic media / speech / recorder refs
  const micStreamRef = useRef<MediaStream | null>(null);
  const micMeterCleanupRef = useRef<(() => void) | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const micSttStopRef = useRef<(() => void) | null>(null);

  // Meeting Read-Only Audio refs
  const meetingStreamRef = useRef<MediaStream | null>(null);
  const meetingMeterCleanupRef = useRef<(() => void) | null>(null);
  const meetingSttStopRef = useRef<(() => void) | null>(null);
  const meetingOaiPcRef = useRef<RTCPeerConnection | null>(null);
  const meetingOaiDcRef = useRef<RTCDataChannel | null>(null);
  const meetingOaiPartialsRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking;
  }, [isSpeaking]);

  const emitTranscript = useCallback(
    (text: string, source: TranscriptEvent["source"], isFinal: boolean, id?: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      const event: TranscriptEvent = {
        id: id ?? createId(source === "meeting" ? "mtg" : source === "simulated" ? "sim" : "mic"),
        text: cleaned,
        isFinal,
        source,
        timestamp: new Date().toISOString(),
      };
      sendRef.current({ type: "companion:transcript", event });
    },
    []
  );

  const bargeIn = useCallback(() => {
    // 1. Cancel any active OpenAI Realtime response immediately over DataChannel
    const dc = oaiDcRef.current;
    if (isSpeakingRef.current && dc && dc.readyState === "open") {
      try {
        dc.send(JSON.stringify({ type: "response.cancel" }));
        dc.send(JSON.stringify({ type: "output_audio_buffer.clear" }));
      } catch {
        // ignore
      }
    }

    // 2. Immediately mute remote OpenAI Realtime audio element
    if (oaiAudioElRef.current) {
      oaiAudioElRef.current.muted = true;
    }

    // 3. Cancel any active Browser SpeechSynthesis utterance immediately
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    isSpeakingRef.current = false;
    setIsSpeaking(false);
  }, []);

  // Automatically enforce barge-in when Hub transitions to muted, held, or manual yield
  useEffect(() => {
    if (voiceMuted || runStatus === "held" || runStatus === "manual" || runStatus === "ended") {
      bargeIn();
    }
  }, [voiceMuted, runStatus, bargeIn]);

  const speakAloud = useCallback(
    (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      if (voiceMutedRef.current || stoppedRef.current) return;

      // Cancel anything currently playing before starting new speech
      bargeIn();

      const dc = oaiDcRef.current;
      const audioEl = oaiAudioElRef.current;
      if (dc && dc.readyState === "open" && audioEl) {
        audioEl.muted = false;
        audioEl.play().catch(() => {});
        isSpeakingRef.current = true;
        setIsSpeaking(true);
        try {
          dc.send(
            JSON.stringify({
              type: "response.create",
              response: {
                output_modalities: ["audio"],
                instructions: `Speak the following co-presenter answer verbatim, warmly and concisely without extra preamble: ${cleaned}`,
              },
            })
          );
          return;
        } catch {
          audioEl.muted = true;
        }
      }

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          const utterance = new SpeechSynthesisUtterance(cleaned);
          utterance.rate = 1.04;
          utterance.pitch = 1.0;
          utterance.onstart = () => {
            isSpeakingRef.current = true;
            setIsSpeaking(true);
          };
          utterance.onend = () => {
            isSpeakingRef.current = false;
            setIsSpeaking(false);
          };
          utterance.onerror = () => {
            isSpeakingRef.current = false;
            setIsSpeaking(false);
          };
          window.speechSynthesis.speak(utterance);
        } catch {
          isSpeakingRef.current = false;
          setIsSpeaking(false);
        }
      }
    },
    [bargeIn]
  );

  const handleSpokenReply = useCallback(
    (reply: SpokenReplyEvent) => {
      if (!reply.shouldSpeak || voiceMutedRef.current) {
        return;
      }
      speakAloud(reply.text);
    },
    [speakAloud]
  );

  const startLocalWhisperLoop = useCallback(
    (stream: MediaStream, source: "presenter" | "meeting"): (() => void) => {
      let stopped = false;
      let activeRecorder: MediaRecorder | null = null;
      let sliceTimer: number | null = null;
      const mimeType = pickSupportedRecorderMime();

      const uploadChunk = async (blob: Blob) => {
        if (stopped || blob.size < 800) return;
        const form = new FormData();
        const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "mp4" : "webm";
        form.append("file", blob, `chunk.${ext}`);
        form.append("source", source);
        try {
          const res = await fetch(resolveApiUrl("/api/stt/transcribe"), {
            method: "POST",
            body: form,
          });
          if (!res.ok) return;
          const data = (await res.json()) as { text?: string; transcript?: string };
          const text = (data.text ?? data.transcript ?? "").trim();
          if (text && !stopped) {
            emitTranscript(text, source, true);
          }
        } catch {
          // transient chunk upload error; keep listening
        }
      };

      const recordNextSlice = () => {
        if (stopped || stream.getAudioTracks().every((t) => t.readyState !== "live")) {
          return;
        }
        try {
          const recorder = mimeType
            ? new MediaRecorder(stream, { mimeType })
            : new MediaRecorder(stream);
          activeRecorder = recorder;
          const chunks: Blob[] = [];

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };

          recorder.onstop = () => {
            if (chunks.length > 0) {
              const fullBlob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
              void uploadChunk(fullBlob);
            }
            if (!stopped) {
              recordNextSlice();
            }
          };

          recorder.start();
          sliceTimer = window.setTimeout(() => {
            if (recorder.state === "recording") {
              try {
                recorder.stop();
              } catch {
                // ignore
              }
            }
          }, 3500);
        } catch {
          // MediaRecorder unsupported or stream ended
        }
      };

      recordNextSlice();

      return () => {
        stopped = true;
        if (sliceTimer !== null) {
          window.clearTimeout(sliceTimer);
          sliceTimer = null;
        }
        if (activeRecorder && activeRecorder.state === "recording") {
          try {
            activeRecorder.stop();
          } catch {
            // ignore
          }
        }
        activeRecorder = null;
      };
    },
    [emitTranscript]
  );

  const openRealtimeWebRtc = useCallback(
    async (
      stream: MediaStream,
      source: "presenter" | "meeting",
      enablePlayback: boolean
    ): Promise<{
      pc: RTCPeerConnection;
      dc: RTCDataChannel;
      audioEl: HTMLAudioElement | null;
    }> => {
      const sessionRes = await fetch(resolveApiUrl("/api/realtime/session"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: source }),
      });
      if (!sessionRes.ok) {
        const bodyText = await sessionRes.text().catch(() => "");
        throw new Error(
          `Realtime session request failed (${sessionRes.status})${bodyText ? `: ${bodyText.slice(0, 140)}` : ""}`
        );
      }

      const sessionData = (await sessionRes.json()) as RealtimeSessionResponse;
      const ephemeralToken =
        (typeof sessionData.client_secret === "string"
          ? sessionData.client_secret
          : sessionData.client_secret?.value) ??
        sessionData.token ??
        sessionData.ephemeralKey ??
        sessionData.key;

      if (!ephemeralToken) {
        throw new Error(sessionData.error ?? "Hub returned no OpenAI Realtime ephemeral secret.");
      }

      const pc = new RTCPeerConnection();
      let audioEl: HTMLAudioElement | null = null;

      try {
        if (enablePlayback) {
          audioEl = document.createElement("audio");
          audioEl.autoplay = true;
          // Silent by default! Only unmuted when voiceMuted === false AND "Hey Twin" replies.
          audioEl.muted = true;
          audioEl.style.display = "none";
          document.body.appendChild(audioEl);
          pc.ontrack = (ev) => {
            if (audioEl && ev.streams[0]) {
              audioEl.srcObject = ev.streams[0];
              audioEl.play().catch(() => {});
            }
          };
        }

        for (const track of stream.getAudioTracks()) {
          pc.addTrack(track, stream);
        }

        const dc = pc.createDataChannel("oai-events");
        const partialsMap =
          source === "meeting" ? meetingOaiPartialsRef.current : oaiPartialsRef.current;
        partialsMap.clear();

        dc.onmessage = (ev) => {
          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(String(ev.data)) as Record<string, unknown>;
          } catch {
            return;
          }

          const eventType = typeof payload.type === "string" ? payload.type : "";
          if (stream.getAudioTracks().every((track) => track.readyState !== "live")) return;
          const transcript = transcriptionEvent(payload, source, partialsMap);
          if (transcript) {
            emitTranscript(transcript.text, transcript.source, transcript.isFinal, transcript.id);
          } else if (
            eventType === "error" ||
            eventType === "conversation.item.input_audio_transcription.failed"
          ) {
            setVoiceError("Realtime could not process this turn. Check the connection and try again.");
          } else if (enablePlayback && eventType === "input_audio_buffer.speech_started") {
            // Presenter started speaking -> instant barge-in!
            if (isSpeakingRef.current) {
              bargeIn();
            }
          } else if (enablePlayback && eventType === "output_audio_buffer.stopped") {
            // Return immediately to silent cue mode after spoken reply completes
            if (audioEl) {
              audioEl.muted = true;
            }
            isSpeakingRef.current = false;
            setIsSpeaking(false);
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const sdpRes = await fetch("https://api.openai.com/v1/realtime/calls", {
          method: "POST",
          body: offer.sdp,
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: `Bearer ${ephemeralToken}`,
            "Content-Type": "application/sdp",
          },
        });

        if (!sdpRes.ok) {
          pc.close();
          throw new Error(`OpenAI Realtime WebRTC SDP exchange failed (${sdpRes.status})`);
        }

        const answerSdp = await sdpRes.text();
        await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });

        if (!stream.getAudioTracks().some((track) => track.readyState === "live"))
          throw Error("Capture stopped");
        return { pc, dc, audioEl };
      } catch (error) {
        pc.close();
        audioEl?.remove();
        throw error;
      }
    },
    [bargeIn, emitTranscript]
  );

  const micEpoch = useRef(0);
  const meetingEpoch = useRef(0);
  const stopMic = useCallback(() => {
    micEpoch.current++;
    micActiveRef.current = false;
    setMicActive(false);
    setMicConnecting(false);
    setMicStatusText("Mic idle");

    if (micMeterCleanupRef.current) {
      micMeterCleanupRef.current();
      micMeterCleanupRef.current = null;
    }

    if (speechRecRef.current) {
      const rec = speechRecRef.current;
      speechRecRef.current = null;
      rec.onend = null;
      rec.onerror = null;
      rec.onresult = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }

    if (micSttStopRef.current) {
      micSttStopRef.current();
      micSttStopRef.current = null;
    }

    if (oaiDcRef.current) {
      try {
        oaiDcRef.current.close();
      } catch {
        // ignore
      }
      oaiDcRef.current = null;
    }

    if (oaiPcRef.current) {
      try {
        oaiPcRef.current.close();
      } catch {
        // ignore
      }
      oaiPcRef.current = null;
    }

    if (oaiAudioElRef.current) {
      oaiAudioElRef.current.muted = true;
      oaiAudioElRef.current.srcObject = null;
      oaiAudioElRef.current.remove();
      oaiAudioElRef.current = null;
    }

    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
  }, []);

  const startMic = useCallback(async () => {
    if (micActiveRef.current || runStatus === "ended") return;
    setVoiceError(null);

    if (resolvedProvider === "simulated") {
      setMicStatusText("Simulator mode — use Voice Input bar below");
      setVoiceError(
        "No live mic speech provider active (select Browser Speech in Chrome or set LOCAL_STT_URL). Use the Simulator input below."
      );
      return;
    }

    setMicConnecting(true);
    const epoch = ++micEpoch.current;

    try {
      if (resolvedProvider === "openai") {
        setMicStatusText("Connecting OpenAI Realtime WebRTC…");
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (micEpoch.current !== epoch) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;
        micMeterCleanupRef.current = startAudioLevelMeter(stream, setMicLevel);

        const { pc, dc, audioEl } = await openRealtimeWebRtc(stream, "presenter", true);
        oaiPcRef.current = pc;
        oaiDcRef.current = dc;
        oaiAudioElRef.current = audioEl;
        micActiveRef.current = true;
        setMicActive(true);
        setMicConnecting(false);
        setMicStatusText("OpenAI Realtime WebRTC live (silent cues)");
        return;
      }

      if (resolvedProvider === "local_stt") {
        setMicStatusText("Starting Local Whisper STT…");
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (micEpoch.current !== epoch) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;
        micMeterCleanupRef.current = startAudioLevelMeter(stream, setMicLevel);
        micSttStopRef.current = startLocalWhisperLoop(stream, "presenter");
        micActiveRef.current = true;
        setMicActive(true);
        setMicConnecting(false);
        setMicStatusText("Local Whisper HTTP STT live");
        return;
      }

      // Browser Web Speech API (Chrome / Edge free instant testing)
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        throw new Error(
          "Web Speech API is not supported in this browser. Use the Simulated Voice Bar below."
        );
      }

      // Optional mic stream for live audio meter if permitted
      if (navigator.mediaDevices?.getUserMedia) {
        navigator.mediaDevices
          .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
          .then((stream) => {
            if (!micActiveRef.current) {
              stream.getTracks().forEach((t) => t.stop());
              return;
            }
            micStreamRef.current = stream;
            micMeterCleanupRef.current = startAudioLevelMeter(stream, setMicLevel);
          })
          .catch(() => {
            // SpeechRecognition can still run without separate analyser stream
          });
      }

      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";

      let currentInterimId = createId("web");

      rec.onstart = () => {
        setMicConnecting(false);
        setMicStatusText("Browser Speech Recognition live");
      };

      rec.onresult = (event) => {
        if (epoch !== micEpoch.current) return;
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript?.trim() ?? "";
          if (!text) continue;
          if (result.isFinal) {
            emitTranscript(text, "presenter", true, currentInterimId);
            currentInterimId = createId("web");
          } else {
            emitTranscript(text, "presenter", false, currentInterimId);
          }
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === "no-speech" || ev.error === "aborted") {
          return;
        }
        setVoiceError(`Browser Speech error: ${ev.error}`);
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          stopMic();
        }
      };

      rec.onend = () => {
        if (micActiveRef.current && speechRecRef.current === rec) {
          try {
            rec.start();
          } catch {
            stopMic();
          }
        }
      };

      speechRecRef.current = rec;
      micActiveRef.current = true;
      setMicActive(true);
      rec.start();
    } catch (err) {
      if (epoch !== micEpoch.current) return;
      stopMic();
      const message = err instanceof Error ? err.message : "Failed to start microphone";
      setVoiceError(message);
    }
  }, [emitTranscript, openRealtimeWebRtc, resolvedProvider, runStatus, startLocalWhisperLoop, stopMic]);

  const toggleMic = useCallback(async () => {
    if (micActiveRef.current) {
      stopMic();
    } else {
      await startMic();
    }
  }, [startMic, stopMic]);

  const stopMeetingAudio = useCallback(() => {
    meetingEpoch.current++;
    meetingActiveRef.current = false;
    setMeetingAudioActive(false);
    setMeetingStatusText("Not capturing");

    if (meetingMeterCleanupRef.current) {
      meetingMeterCleanupRef.current();
      meetingMeterCleanupRef.current = null;
    }

    if (meetingSttStopRef.current) {
      meetingSttStopRef.current();
      meetingSttStopRef.current = null;
    }

    if (meetingOaiDcRef.current) {
      try {
        meetingOaiDcRef.current.close();
      } catch {
        // ignore
      }
      meetingOaiDcRef.current = null;
    }

    if (meetingOaiPcRef.current) {
      try {
        meetingOaiPcRef.current.close();
      } catch {
        // ignore
      }
      meetingOaiPcRef.current = null;
    }

    if (meetingStreamRef.current) {
      for (const track of meetingStreamRef.current.getTracks()) {
        track.stop();
      }
      meetingStreamRef.current = null;
    }
  }, []);

  const startMeetingAudio = useCallback(async () => {
    if (meetingActiveRef.current || runStatus === "ended") return;
    setVoiceError(null);

    if (!localSttConfigured && realtimeMode !== "openai") {
      setVoiceError("Use the Meeting simulator or configure transcription before sharing audio.");
      return;
    }
    const epoch = ++meetingEpoch.current;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setVoiceError("getDisplayMedia is not available in this browser.");
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: true,
      });

      if (meetingEpoch.current !== epoch) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }
      // Immediately discard video tracks — Meeting Audio is audio-only and strictly Read-Only Q&A!
      for (const videoTrack of displayStream.getVideoTracks()) {
        videoTrack.stop();
        displayStream.removeTrack(videoTrack);
      }

      const audioTracks = displayStream.getAudioTracks();
      if (audioTracks.length === 0) {
        displayStream.getTracks().forEach((t) => t.stop());
        setVoiceError(
          "No tab audio track shared. Re-try and toggle 'Share tab audio' in the browser picker."
        );
        return;
      }

      meetingStreamRef.current = displayStream;
      meetingActiveRef.current = true;
      setMeetingAudioActive(true);
      meetingMeterCleanupRef.current = startAudioLevelMeter(displayStream, setMeetingAudioLevel);

      audioTracks[0].onended = () => {
        stopMeetingAudio();
      };

      if (localSttConfigured) {
        meetingSttStopRef.current = startLocalWhisperLoop(displayStream, "meeting");
        setMeetingStatusText("Read-Only Q&A Only · Local Whisper STT");
      } else if (realtimeMode === "openai") {
        setMeetingStatusText("Connecting Read-Only Realtime transcription…");
        try {
          const { pc, dc } = await openRealtimeWebRtc(displayStream, "meeting", false);
          meetingOaiPcRef.current = pc;
          meetingOaiDcRef.current = dc;
          setMeetingStatusText("Read-Only Q&A Only · OpenAI Realtime STT");
        } catch (err) {
          if (epoch !== meetingEpoch.current) return;
          stopMeetingAudio();
          setVoiceError(
            err instanceof Error ? err.message : "Meeting audio Realtime STT failed to connect"
          );
        }
      }
    } catch (err) {
      stopMeetingAudio();
      const message =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Meeting tab audio capture cancelled."
          : err instanceof Error
            ? err.message
            : "Failed to capture meeting tab audio";
      setVoiceError(message);
    }
  }, [
    runStatus,
    localSttConfigured,
    openRealtimeWebRtc,
    realtimeMode,
    startLocalWhisperLoop,
    stopMeetingAudio,
  ]);

  useEffect(() => {
    if (runStatus === "ended") {
      stopMic();
      stopMeetingAudio();
    }
  }, [runStatus, stopMic, stopMeetingAudio]);

  const toggleMeetingAudio = useCallback(async () => {
    if (meetingActiveRef.current) {
      stopMeetingAudio();
    } else {
      await startMeetingAudio();
    }
  }, [startMeetingAudio, stopMeetingAudio]);

  const sendSimulatedTranscript = useCallback(
    (text: string, source: TranscriptEvent["source"]) => {
      emitTranscript(text, source, true);
    },
    [emitTranscript]
  );

  // Full cleanup on unmount
  useEffect(() => {
    return () => {
      stopMic();
      stopMeetingAudio();
      bargeIn();
    };
  }, [bargeIn, stopMeetingAudio, stopMic]);

  return {
    providerChoice,
    setProviderChoice,
    resolvedProvider,
    browserSpeechSupported,
    micActive,
    micConnecting,
    micLevel,
    micStatusText,
    meetingAudioActive,
    meetingAudioLevel,
    meetingStatusText,
    isSpeaking,
    voiceError,
    clearVoiceError: () => setVoiceError(null),
    startMic,
    stopMic,
    toggleMic,
    startMeetingAudio,
    stopMeetingAudio,
    toggleMeetingAudio,
    sendSimulatedTranscript,
    handleSpokenReply,
    speakAloud,
    bargeIn,
  };
}
