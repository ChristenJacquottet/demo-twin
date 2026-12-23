import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CompanionToHubMessage,
  HubStateSnapshot,
  HubToCompanionMessage,
  SpokenReplyEvent,
} from "@demo-twin/core";

export type ConnectionStatus = "connected" | "connecting" | "disconnected";

export interface HubLogEntry {
  id: string;
  level: "info" | "warn" | "error";
  message: string;
  timestamp: string;
}

interface UseHubConnectionOptions {
  onSpokenReply?: (reply: SpokenReplyEvent) => void;
}

export interface HubConnectionResult {
  connectionStatus: ConnectionStatus;
  hubUrl: string;
  state: HubStateSnapshot | null;
  logs: HubLogEntry[];
  lastSpokenReply: SpokenReplyEvent | null;
  send: (msg: CompanionToHubMessage) => boolean;
  reconnect: () => void;
  clearLogs: () => void;
}

const MAX_LOGS = 100;
const MAX_TRANSCRIPTS = 80;
const MAX_RECEIPTS = 50;
const MAX_FLASHCARDS = 25;

function resolveCandidateWsUrls(): string[] {
  const params = new URLSearchParams(window.location.search);
  const explicitHub = params.get("hub");
  if (explicitHub) {
    const wsBase = explicitHub.replace(/^http/i, "ws").replace(/\/$/, "");
    const url = wsBase.includes("/ws") ? wsBase : `${wsBase}/ws?role=companion`;
    return [url];
  }

  if (window.location.protocol === "file:") {
    return ["ws://localhost:4777/ws?role=companion"];
  }

  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const sameOriginUrl = `${wsProto}//${window.location.host}/ws?role=companion`;
  const directHubUrl = "ws://localhost:4777/ws?role=companion";

  if (window.location.host === "localhost:4777" || window.location.host === "127.0.0.1:4777") {
    return [sameOriginUrl];
  }
  return [sameOriginUrl, directHubUrl];
}

export function useHubConnection(options: UseHubConnectionOptions = {}): HubConnectionResult {
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  const [hubUrl, setHubUrl] = useState<string>(() => resolveCandidateWsUrls()[0]);
  const [state, setState] = useState<HubStateSnapshot | null>(null);
  const [logs, setLogs] = useState<HubLogEntry[]>([]);
  const [lastSpokenReply, setLastSpokenReply] = useState<SpokenReplyEvent | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const mountedRef = useRef(true);
  const onSpokenReplyRef = useRef(options.onSpokenReply);
  const seenReplyIdsRef = useRef<Set<string>>(new Set());
  const logSeqRef = useRef(0);

  useEffect(() => {
    onSpokenReplyRef.current = options.onSpokenReply;
  }, [options.onSpokenReply]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const handleMessage = useCallback((raw: string) => {
    let msg: HubToCompanionMessage;
    try {
      msg = JSON.parse(raw) as HubToCompanionMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case "hub:state": {
        setState(msg.state);
        break;
      }
      case "hub:transcript": {
        const incoming = msg.event;
        setState((prev) => {
          if (!prev) return prev;
          const existingIdx = prev.recentTranscripts.findIndex((t) => t.id === incoming.id);
          let nextTranscripts: typeof prev.recentTranscripts;
          if (existingIdx >= 0) {
            nextTranscripts = prev.recentTranscripts.slice();
            nextTranscripts[existingIdx] = incoming;
          } else {
            nextTranscripts = [...prev.recentTranscripts, incoming];
            if (nextTranscripts.length > MAX_TRANSCRIPTS) {
              nextTranscripts = nextTranscripts.slice(-MAX_TRANSCRIPTS);
            }
          }
          return { ...prev, recentTranscripts: nextTranscripts };
        });
        break;
      }
      case "hub:receipt": {
        const incoming = msg.receipt;
        setState((prev) => {
          if (!prev) return prev;
          const filtered = prev.recentReceipts.filter((r) => r.receiptId !== incoming.receiptId);
          return {
            ...prev,
            recentReceipts: [incoming, ...filtered].slice(0, MAX_RECEIPTS),
          };
        });
        break;
      }
      case "hub:flashcard": {
        const incoming = msg.flashcard;
        setState((prev) => {
          if (!prev) return prev;
          const filtered = prev.flashcards.filter((f) => f.id !== incoming.id);
          return {
            ...prev,
            flashcards: [incoming, ...filtered].slice(0, MAX_FLASHCARDS),
          };
        });
        break;
      }
      case "hub:spoken_reply": {
        const reply = msg.reply;
        setLastSpokenReply(reply);
        if (!seenReplyIdsRef.current.has(reply.id)) {
          seenReplyIdsRef.current.add(reply.id);
          if (seenReplyIdsRef.current.size > 100) {
            const first = seenReplyIdsRef.current.values().next().value;
            if (first) seenReplyIdsRef.current.delete(first);
          }
          onSpokenReplyRef.current?.(reply);
        }
        break;
      }
      case "hub:log": {
        logSeqRef.current += 1;
        const entry: HubLogEntry = {
          id: `log_${Date.now()}_${logSeqRef.current}`,
          level: msg.level,
          message: msg.message,
          timestamp: msg.timestamp,
        };
        setLogs((prev) => [entry, ...prev].slice(0, MAX_LOGS));
        break;
      }
    }
  }, []);

  const connect = useCallback(() => {
    if (!mountedRef.current) return;
    clearReconnectTimer();

    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }

    const candidates = resolveCandidateWsUrls();
    const targetUrl = candidates[retryCountRef.current % candidates.length];
    setHubUrl(targetUrl);
    setConnectionStatus("connecting");

    let ws: WebSocket;
    try {
      ws = new WebSocket(targetUrl);
    } catch {
      setConnectionStatus("disconnected");
      retryCountRef.current += 1;
      const delay = Math.min(3000, 500 * Math.pow(1.5, Math.min(retryCountRef.current, 5)));
      reconnectTimerRef.current = window.setTimeout(connect, delay);
      return;
    }

    wsRef.current = ws;

    ws.onopen = () => {
      if (!mountedRef.current || wsRef.current !== ws) return;
      retryCountRef.current = 0;
      setConnectionStatus("connected");
      const hello: CompanionToHubMessage = { type: "companion:hello" };
      try {
        ws.send(JSON.stringify(hello));
      } catch {
        // ignore send errors on immediate close
      }
    };

    ws.onmessage = (event) => {
      if (!mountedRef.current || wsRef.current !== ws) return;
      if (typeof event.data === "string") {
        handleMessage(event.data);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect cleanly
    };

    ws.onclose = () => {
      if (!mountedRef.current || wsRef.current !== ws) return;
      wsRef.current = null;
      setConnectionStatus("disconnected");
      retryCountRef.current += 1;
      const delay = Math.min(3000, 500 * Math.pow(1.5, Math.min(retryCountRef.current, 5)));
      reconnectTimerRef.current = window.setTimeout(connect, delay);
    };
  }, [clearReconnectTimer, handleMessage]);

  useEffect(() => {
    mountedRef.current = true;
    connect();
    return () => {
      mountedRef.current = false;
      clearReconnectTimer();
      if (wsRef.current) {
        try {
          wsRef.current.onopen = null;
          wsRef.current.onmessage = null;
          wsRef.current.onerror = null;
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [connect, clearReconnectTimer]);

  const send = useCallback((msg: CompanionToHubMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  const reconnect = useCallback(() => {
    retryCountRef.current = 0;
    connect();
  }, [connect]);

  const clearLogs = useCallback(() => {
    setLogs([]);
  }, []);

  return {
    connectionStatus,
    hubUrl,
    state,
    logs,
    lastSpokenReply,
    send,
    reconnect,
    clearLogs,
  };
}
