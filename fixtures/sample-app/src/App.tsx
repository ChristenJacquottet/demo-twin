import { useCallback, useEffect, useRef, useState } from "react";
import { AssistantView } from "./components/AssistantView";
import { Header } from "./components/Header";
import { HomeView } from "./components/HomeView";
import { PerformanceView } from "./components/PerformanceView";
import { SearchView } from "./components/SearchView";
import { generateAssistantReply } from "./data/mockData";
import type {
  AssistantMessage,
  NavTab,
  PlatformFilter,
  TenantName,
} from "./types";

function formatTimestamp(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function App() {
  const [tenant, setTenant] = useState<TenantName>("All Clients");
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("All");
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");

  const timersRef = useRef<number[]>([]);
  const messageSeqRef = useRef(0);

  const clearStreamTimers = useCallback(() => {
    for (const timerId of timersRef.current) {
      window.clearTimeout(timerId);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => {
    return () => clearStreamTimers();
  }, [clearStreamTimers]);

  const submitAssistantQuestion = useCallback(
    (rawQuestion: string, scopedTenant: TenantName = tenant) => {
      const question = rawQuestion.trim();
      if (!question) return;

      clearStreamTimers();

      const timestamp = formatTimestamp();
      const userMessage: AssistantMessage = {
        id: `msg-${++messageSeqRef.current}`,
        role: "user",
        content: question,
        timestamp,
      };

      const reply = generateAssistantReply(question, scopedTenant);
      setMessages((prev) => [...prev, userMessage]);
      setIsStreaming(true);
      setStreamingText("");

      const words = reply.content.split(" ");
      const totalSteps = 6;
      const stepDelayMs = new URLSearchParams(window.location.search).has("slow") ? 220 : 75;

      for (let step = 1; step <= totalSteps; step += 1) {
        const timerId = window.setTimeout(() => {
          if (step < totalSteps) {
            const sliceEnd = Math.max(
              1,
              Math.floor((words.length * step) / totalSteps)
            );
            setStreamingText(words.slice(0, sliceEnd).join(" "));
          } else {
            const assistantMessage: AssistantMessage = {
              id: `msg-${++messageSeqRef.current}`,
              role: "assistant",
              content: reply.content,
              timestamp: formatTimestamp(),
              isNoData: reply.isNoData,
              citations: reply.citations,
              followUpText: reply.followUpText,
            };
            setIsStreaming(false);
            setStreamingText("");
            setMessages((prev) => [...prev, assistantMessage]);
            timersRef.current = [];
          }
        }, step * stepDelayMs);

        timersRef.current.push(timerId);
      }
    },
    [clearStreamTimers, tenant]
  );

  const handleTenantChange = (nextTenant: TenantName) => {
    clearStreamTimers();
    setIsStreaming(false);
    setStreamingText("");
    setMessages([]);
    setPlatformFilter("All");
    setTenant(nextTenant);
  };

  const handleAskWhy = (prompt: string) => {
    setActiveTab("assistant");
    submitAssistantQuestion(prompt, tenant);
  };

  const handleInspectPlatform = (platform: PlatformFilter) => {
    setPlatformFilter(platform);
    setActiveTab("performance");
  };

  return (
    <div className="app-shell">
      <Header
        tenant={tenant}
        activeTab={activeTab}
        onTenantChange={handleTenantChange}
        onTabChange={setActiveTab}
      />

      <main className="app-main">
        {activeTab === "home" ? (
          <HomeView
            tenant={tenant}
            onAskWhy={handleAskWhy}
            onInspectPlatform={handleInspectPlatform}
            onOpenSearch={() => setActiveTab("search")}
          />
        ) : null}

        {activeTab === "search" ? <SearchView tenant={tenant} /> : null}

        {activeTab === "assistant" ? (
          <AssistantView
            tenant={tenant}
            messages={messages}
            isStreaming={isStreaming}
            streamingText={streamingText}
            onSubmitQuestion={(question) =>
              submitAssistantQuestion(question, tenant)
            }
          />
        ) : null}

        {activeTab === "performance" ? (
          <PerformanceView
            tenant={tenant}
            platformFilter={platformFilter}
            onPlatformFilterChange={setPlatformFilter}
            onAskChannel={handleAskWhy}
          />
        ) : null}
      </main>
    </div>
  );
}

export default App;
