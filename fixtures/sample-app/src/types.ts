export type TenantName =
  | "All Clients"
  | "Oak & Ember Home"
  | "Brightline Solar";

export type NavTab = "home" | "search" | "assistant" | "performance";

export type PlatformFilter = "All" | "TikTok" | "Meta" | "Google";

export type PlatformKey = "TikTok" | "Meta" | "Google";

export interface TenantProfile {
  name: TenantName;
  tenantId: string;
  agency: string;
  persona: string;
  role: string;
  rlsRule: string;
  brandScopeLabel: string;
  accentColor: string;
}

export interface KpiMetric {
  id: string;
  label: string;
  value: string;
  delta: string;
  tone: "positive" | "negative" | "neutral";
  subtext: string;
}

export interface EvidenceRow {
  creative: string;
  campaign: string;
  spend: string;
  conversions: number;
  cpa: string;
  vsTarget: string;
  status: "critical" | "watch" | "healthy";
}

export interface AlertItem {
  id: string;
  brand: string;
  title: string;
  metricSummary: string;
  severity: "critical" | "warning" | "info";
  platform: PlatformKey;
  period: string;
  description: string;
  hasEvidenceModal: boolean;
  askPrompt: string;
  evidence?: {
    baselineLabel: string;
    baselineValue: string;
    currentLabel: string;
    currentValue: string;
    deltaLabel: string;
    spendImpacted: string;
    sqlFilter: string;
    rows: EvidenceRow[];
    recommendation: string;
    trendPoints: number[];
  };
}

export interface SearchResultRow {
  platform: PlatformKey;
  brand: string;
  spend: string;
  conversions: number;
  cpa: string;
  targetCpa: string;
  vsTarget: string;
  roas: string;
  status: "critical" | "watch" | "healthy";
}

export interface SearchResponse {
  query: string;
  noData: boolean;
  noDataMessage?: string;
  summary: string;
  rows: SearchResultRow[];
  interpretation: {
    metrics: string[];
    dimensions: string[];
    timeRange: string;
    rlsFilter: string;
    sourceTable: string;
  };
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  isNoData?: boolean;
  citations?: string[];
  followUpText?: string;
}

export interface CreativeBreakdown {
  name: string;
  spend: string;
  cpa: string;
  vsTarget: string;
  highlightNote: string;
  status: "critical" | "watch" | "healthy";
}

export interface PlatformPerformancePoint {
  platform: PlatformKey;
  dataUi: "chart-point-tiktok" | "chart-point-meta" | "chart-point-google";
  cpa: number;
  targetCpa: number;
  spend: number;
  conversions: number;
  roas: number;
  deltaPercent: number;
  headline: string;
  creatives: CreativeBreakdown[];
}
