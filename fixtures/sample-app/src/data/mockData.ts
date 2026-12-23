import type {
  AlertItem,
  KpiMetric,
  PlatformPerformancePoint,
  SearchResponse,
  SearchResultRow,
  TenantName,
  TenantProfile,
} from "../types";

export const TENANTS: TenantName[] = [
  "All Clients",
  "Oak & Ember Home",
  "Brightline Solar",
];

export const TENANT_PROFILES: Record<TenantName, TenantProfile> = {
  "All Clients": {
    name: "All Clients",
    tenantId: "halftone_agency",
    agency: "Halftone & Co.",
    persona: "Maya Rivera",
    role: "Account Director",
    rlsRule: "tenant_id = 'halftone_agency' AND brand_id IN ('oak_ember', 'northwind', 'verve')",
    brandScopeLabel: "3 Halftone brands · Governed RLS",
    accentColor: "#4f46e5",
  },
  "Oak & Ember Home": {
    name: "Oak & Ember Home",
    tenantId: "halftone_agency",
    agency: "Halftone & Co.",
    persona: "Daniel Okafor",
    role: "Brand Marketing Manager",
    rlsRule: "tenant_id = 'halftone_agency' AND brand_id = 'oak_ember'",
    brandScopeLabel: "Oak & Ember Brand Portal · Single-brand RLS",
    accentColor: "#b45309",
  },
  "Brightline Solar": {
    name: "Brightline Solar",
    tenantId: "brightline_solar",
    agency: "Brightline Media",
    persona: "Priya Shah",
    role: "Media Director",
    rlsRule: "tenant_id = 'brightline_solar' AND brand_id = 'brightline_solar'",
    brandScopeLabel: "Isolated Tenant · Strict RLS",
    accentColor: "#0f766e",
  },
};

export function getKpisForTenant(tenant: TenantName): KpiMetric[] {
  if (tenant === "Brightline Solar") {
    return [
      {
        id: "spend",
        label: "Ad Spend (14d)",
        value: "$92,400",
        delta: "+6.4%",
        tone: "neutral",
        subtext: "Across Google, Meta & TikTok",
      },
      {
        id: "cpa",
        label: "Blended Lead CPA",
        value: "$53.40",
        delta: "+9.1%",
        tone: "negative",
        subtext: "Target $49.00 · Google elevated",
      },
      {
        id: "conversions",
        label: "Qualified Leads",
        value: "1,730",
        delta: "+3.8%",
        tone: "positive",
        subtext: "Residential solar inquiries",
      },
      {
        id: "roas",
        label: "Pipeline ROAS",
        value: "4.8x",
        delta: "+0.2x",
        tone: "positive",
        subtext: "Attributed 30d install pipeline",
      },
    ];
  }

  if (tenant === "Oak & Ember Home") {
    return [
      {
        id: "spend",
        label: "Ad Spend (14d)",
        value: "$64,850",
        delta: "+8.2%",
        tone: "neutral",
        subtext: "TikTok $18.4k · Meta $25.6k · Google $20.8k",
      },
      {
        id: "cpa",
        label: "Blended CPA",
        value: "$36.90",
        delta: "+7.4%",
        tone: "negative",
        subtext: "Target $34.50 · TikTok CPA at $46.95",
      },
      {
        id: "conversions",
        label: "Attributed Orders",
        value: "1,757",
        delta: "+4.1%",
        tone: "positive",
        subtext: "Direct-to-consumer checkout",
      },
      {
        id: "roas",
        label: "Blended ROAS",
        value: "3.9x",
        delta: "-0.3x",
        tone: "negative",
        subtext: "Meta retargeting frequency 5.8x",
      },
    ];
  }

  return [
    {
      id: "spend",
      label: "Portfolio Spend (14d)",
      value: "$148,900",
      delta: "+11.2%",
      tone: "neutral",
      subtext: "Oak & Ember · Northwind · Verve",
    },
    {
      id: "cpa",
      label: "Portfolio CPA",
      value: "$37.15",
      delta: "+6.8%",
      tone: "negative",
      subtext: "Target $35.00 · Oak & Ember TikTok spike",
    },
    {
      id: "conversions",
      label: "Total Conversions",
      value: "4,008",
      delta: "+5.9%",
      tone: "positive",
      subtext: "Governed Snowflake marts (14d)",
    },
    {
      id: "roas",
      label: "Portfolio ROAS",
      value: "4.1x",
      delta: "-0.2x",
      tone: "neutral",
      subtext: "Target 4.0x across 3 active brands",
    },
  ];
}

const OAK_EMBER_TIKTOK_ALERT: AlertItem = {
  id: "alert-oak-tiktok-cpa",
  brand: "Oak & Ember Home",
  title: "Oak & Ember TikTok CPA",
  metricSummary: "$38.70 → $46.95 (+21%)",
  severity: "critical",
  platform: "TikTok",
  period: "Last 14 days",
  description:
    "TikTok acquisition cost crossed the $42.00 guardrail after creative fatigue in Porch Makeover 15s pushed frequency to 4.9x.",
  hasEvidenceModal: true,
  askPrompt:
    "Why did Oak & Ember TikTok CPA increase from $38.70 to $46.95 over the last 14 days?",
  evidence: {
    baselineLabel: "Prior 14d CPA",
    baselineValue: "$38.70",
    currentLabel: "Current 14d CPA",
    currentValue: "$46.95",
    deltaLabel: "+21% vs baseline",
    spendImpacted: "$18,420",
    sqlFilter:
      "brand_id = 'oak_ember' AND platform = 'TikTok' AND date >= CURRENT_DATE - 14",
    rows: [
      {
        creative: "Porch Makeover 15s",
        campaign: "Spring Patio Prospecting",
        spend: "$7,730",
        conversions: 91,
        cpa: "$84.90",
        vsTarget: "+120% vs target",
        status: "critical",
      },
      {
        creative: "Patio Spring Launch",
        campaign: "Spring Patio Prospecting",
        spend: "$5,610",
        conversions: 136,
        cpa: "$41.20",
        vsTarget: "+6% vs target",
        status: "watch",
      },
      {
        creative: "Firepit Bundle UGC",
        campaign: "Backyard Bundle Evergreen",
        spend: "$5,080",
        conversions: 162,
        cpa: "$31.40",
        vsTarget: "-19% vs target",
        status: "healthy",
      },
    ],
    recommendation:
      "Pause Porch Makeover 15s ($84.90 CPA) and reallocate $4,500/wk to Firepit Bundle UGC ($31.40 CPA) to restore blended TikTok CPA below $38.50.",
    trendPoints: [37.9, 38.4, 38.7, 39.2, 40.5, 42.1, 44.3, 45.8, 46.95],
  },
};

const OAK_EMBER_META_ALERT: AlertItem = {
  id: "alert-oak-meta-roas",
  brand: "Oak & Ember Home",
  title: "Oak & Ember Meta ROAS",
  metricSummary: "4.2x → 3.5x (-17%)",
  severity: "warning",
  platform: "Meta",
  period: "Last 14 days",
  description:
    "Retargeting ad set frequency rose to 5.8x on Patio Lookalike audiences, compressing marginal ROAS.",
  hasEvidenceModal: false,
  askPrompt: "Why did Oak & Ember Meta ROAS decline from 4.2x to 3.5x?",
};

const NORTHWIND_GOOGLE_ALERT: AlertItem = {
  id: "alert-northwind-google-spend",
  brand: "Northwind Outdoors",
  title: "Northwind Outdoors Google Pacing",
  metricSummary: "$24.1k → $28.4k (+18%)",
  severity: "info",
  platform: "Google",
  period: "Last 14 days",
  description:
    "Non-brand trail-pack search volume accelerated ahead of Memorial Day while CPA stayed 5% below target.",
  hasEvidenceModal: false,
  askPrompt: "Is Northwind Outdoors Google spend acceleration efficient?",
};

const BRIGHTLINE_GOOGLE_ALERT: AlertItem = {
  id: "alert-brightline-google-cpa",
  brand: "Brightline Solar",
  title: "Brightline Solar Google Lead CPA",
  metricSummary: "$52.10 → $59.80 (+15%)",
  severity: "critical",
  platform: "Google",
  period: "Last 14 days",
  description:
    "Non-brand California rooftop incentive keywords saw a 19% CPC surge, pushing Google Lead CPA above the $54.00 ceiling.",
  hasEvidenceModal: true,
  askPrompt:
    "Why did Brightline Solar Google Lead CPA increase from $52.10 to $59.80 in the last 14 days?",
  evidence: {
    baselineLabel: "Prior 14d Lead CPA",
    baselineValue: "$52.10",
    currentLabel: "Current 14d Lead CPA",
    currentValue: "$59.80",
    deltaLabel: "+15% vs baseline",
    spendImpacted: "$41,200",
    sqlFilter:
      "tenant_id = 'brightline_solar' AND platform = 'Google' AND date >= CURRENT_DATE - 14",
    rows: [
      {
        creative: "CA Net Metering Search",
        campaign: "California Non-Brand Search",
        spend: "$19,400",
        conversions: 268,
        cpa: "$72.40",
        vsTarget: "+39% vs target",
        status: "critical",
      },
      {
        creative: "Battery Storage Calculator",
        campaign: "Solar + Storage Mid-Funnel",
        spend: "$12,800",
        conversions: 245,
        cpa: "$52.20",
        vsTarget: "+0% vs target",
        status: "healthy",
      },
      {
        creative: "Brightline Brand Exact",
        campaign: "Brand Protection",
        spend: "$9,000",
        conversions: 214,
        cpa: "$42.05",
        vsTarget: "-19% vs target",
        status: "healthy",
      },
    ],
    recommendation:
      "Tighten match types on CA Net Metering Search and cap max CPC at $6.80 while shifting 20% budget to Battery Storage Calculator.",
    trendPoints: [51.2, 51.8, 52.1, 53.0, 54.6, 56.1, 57.5, 58.9, 59.8],
  },
};

const BRIGHTLINE_META_ALERT: AlertItem = {
  id: "alert-brightline-meta-ctr",
  brand: "Brightline Solar",
  title: "Brightline Solar Meta CTR",
  metricSummary: "2.4% → 1.9% (-21%)",
  severity: "warning",
  platform: "Meta",
  period: "Last 14 days",
  description:
    "Static utility-bill comparison cards fatigued across Phoenix and Austin zip clusters.",
  hasEvidenceModal: false,
  askPrompt: "Why did Brightline Solar Meta CTR drop to 1.9%?",
};

export function getAlertsForTenant(tenant: TenantName): AlertItem[] {
  if (tenant === "Brightline Solar") {
    return [BRIGHTLINE_GOOGLE_ALERT, BRIGHTLINE_META_ALERT];
  }
  if (tenant === "Oak & Ember Home") {
    return [OAK_EMBER_TIKTOK_ALERT, OAK_EMBER_META_ALERT];
  }
  return [OAK_EMBER_TIKTOK_ALERT, OAK_EMBER_META_ALERT, NORTHWIND_GOOGLE_ALERT];
}

const HALFTONE_SEARCH_ROWS: SearchResultRow[] = [
  {
    platform: "TikTok",
    brand: "Oak & Ember Home",
    spend: "$18,420",
    conversions: 392,
    cpa: "$46.95",
    targetCpa: "$38.70",
    vsTarget: "+21%",
    roas: "3.1x",
    status: "critical",
  },
  {
    platform: "Meta",
    brand: "Oak & Ember Home",
    spend: "$25,610",
    conversions: 749,
    cpa: "$34.20",
    targetCpa: "$35.00",
    vsTarget: "-2%",
    roas: "3.5x",
    status: "watch",
  },
  {
    platform: "Google",
    brand: "Oak & Ember Home",
    spend: "$20,820",
    conversions: 699,
    cpa: "$29.80",
    targetCpa: "$31.50",
    vsTarget: "-5%",
    roas: "4.9x",
    status: "healthy",
  },
  {
    platform: "Google",
    brand: "Northwind Outdoors",
    spend: "$28,400",
    conversions: 963,
    cpa: "$29.50",
    targetCpa: "$31.00",
    vsTarget: "-5%",
    roas: "4.6x",
    status: "healthy",
  },
  {
    platform: "Meta",
    brand: "Verve Coffee",
    spend: "$19,650",
    conversions: 622,
    cpa: "$31.60",
    targetCpa: "$32.00",
    vsTarget: "-1%",
    roas: "4.3x",
    status: "healthy",
  },
];

const BRIGHTLINE_SEARCH_ROWS: SearchResultRow[] = [
  {
    platform: "Google",
    brand: "Brightline Solar",
    spend: "$41,200",
    conversions: 689,
    cpa: "$59.80",
    targetCpa: "$52.10",
    vsTarget: "+15%",
    roas: "4.4x",
    status: "critical",
  },
  {
    platform: "TikTok",
    brand: "Brightline Solar",
    spend: "$22,800",
    conversions: 473,
    cpa: "$48.20",
    targetCpa: "$49.00",
    vsTarget: "-2%",
    roas: "4.9x",
    status: "healthy",
  },
  {
    platform: "Meta",
    brand: "Brightline Solar",
    spend: "$28,400",
    conversions: 637,
    cpa: "$44.60",
    targetCpa: "$46.50",
    vsTarget: "-4%",
    roas: "5.2x",
    status: "healthy",
  },
];

export function runDeterministicSearch(
  rawQuery: string,
  tenant: TenantName
): SearchResponse {
  const query = rawQuery.trim() || "CPA by platform, last 14 days";
  const lower = query.toLowerCase();
  const profile = TENANT_PROFILES[tenant];

  const mentionsUnauthorized = lower.includes("unauthorized");
  const mentionsBrightline = lower.includes("brightline");
  const mentionsHalftoneBrand =
    lower.includes("oak") ||
    lower.includes("ember") ||
    lower.includes("northwind") ||
    lower.includes("verve") ||
    lower.includes("halftone");

  const blockedByTenantScope =
    mentionsUnauthorized ||
    (mentionsBrightline && tenant !== "Brightline Solar") ||
    (mentionsHalftoneBrand && tenant === "Brightline Solar");

  if (blockedByTenantScope) {
    return {
      query,
      noData: true,
      noDataMessage: "No accessible data for your current tenant scope",
      summary: `Row-Level Security blocked out-of-scope records for ${tenant}.`,
      rows: [],
      interpretation: {
        metrics: ["CPA", "Spend", "Conversions"],
        dimensions: ["Platform", "Brand"],
        timeRange: "Last 14 days",
        rlsFilter: profile.rlsRule,
        sourceTable: "MARTS.CAMPAIGN_PERFORMANCE_DAILY",
      },
    };
  }

  let rows: SearchResultRow[];
  if (tenant === "Brightline Solar") {
    rows = [...BRIGHTLINE_SEARCH_ROWS];
  } else if (tenant === "Oak & Ember Home") {
    rows = HALFTONE_SEARCH_ROWS.filter((r) => r.brand === "Oak & Ember Home");
  } else {
    rows = [...HALFTONE_SEARCH_ROWS];
  }

  if (lower.includes("tiktok")) {
    rows = rows.filter((r) => r.platform === "TikTok");
  } else if (lower.includes("meta")) {
    rows = rows.filter((r) => r.platform === "Meta");
  } else if (lower.includes("google")) {
    rows = rows.filter((r) => r.platform === "Google");
  }

  const metrics: string[] = [];
  if (lower.includes("roas")) metrics.push("ROAS");
  if (lower.includes("spend")) metrics.push("Ad Spend");
  if (lower.includes("conversion")) metrics.push("Conversions");
  if (metrics.length === 0 || lower.includes("cpa")) {
    metrics.unshift("CPA", "Target CPA");
  }

  const timeRange = lower.includes("30")
    ? "Last 30 days"
    : lower.includes("7")
      ? "Last 7 days"
      : "Last 14 days";

  const dimensions = lower.includes("brand")
    ? ["Brand", "Platform"]
    : ["Platform", "Brand"];

  const topRow = rows[0];
  const summary =
    topRow && topRow.status === "critical"
      ? `${topRow.brand} ${topRow.platform} CPA is ${topRow.cpa} (${topRow.vsTarget} vs ${topRow.targetCpa} target) over ${timeRange.toLowerCase()}.`
      : `Showing ${rows.length} governed rows for ${tenant} over ${timeRange.toLowerCase()}.`;

  return {
    query,
    noData: false,
    summary,
    rows,
    interpretation: {
      metrics,
      dimensions,
      timeRange,
      rlsFilter: profile.rlsRule,
      sourceTable: "MARTS.CAMPAIGN_PERFORMANCE_DAILY",
    },
  };
}

export interface GeneratedAssistantReply {
  content: string;
  isNoData: boolean;
  citations: string[];
  followUpText?: string;
}

export function generateAssistantReply(
  question: string,
  tenant: TenantName
): GeneratedAssistantReply {
  const lower = question.toLowerCase();
  const profile = TENANT_PROFILES[tenant];

  const mentionsOakOrHalftone =
    lower.includes("oak") ||
    lower.includes("ember") ||
    lower.includes("northwind") ||
    lower.includes("verve") ||
    lower.includes("halftone");
  const mentionsBrightline = lower.includes("brightline");
  const mentionsUnauthorized = lower.includes("unauthorized");

  if (
    mentionsUnauthorized ||
    (tenant === "Brightline Solar" && mentionsOakOrHalftone) ||
    (tenant !== "Brightline Solar" && mentionsBrightline)
  ) {
    const requestedSubject =
      tenant === "Brightline Solar" ? "Oak & Ember" : "Brightline Solar";
    return {
      isNoData: true,
      content: `No accessible data for ${requestedSubject} in the ${tenant} workspace. Your session token is strictly scoped by Row-Level Security (${profile.rlsRule}), so records from other tenants are excluded before query execution and never reach the model.`,
      citations: [
        "RLS Policy · ABAC_TENANT_ISOLATION",
        `Scope · ${profile.tenantId}`,
      ],
    };
  }

  if (tenant === "Brightline Solar") {
    if (lower.includes("campaign") || lower.includes("keyword") || lower.includes("creative")) {
      return {
        isNoData: false,
        content:
          "CA Net Metering Search is the primary driver of Brightline Solar's Google CPA increase, running at $72.40 Lead CPA (+39% vs target) on $19,400 spend. Battery Storage Calculator ($52.20 CPA) and Brightline Brand Exact ($42.05 CPA) remain at or below target.",
        citations: [
          "MARTS.CAMPAIGN_PERFORMANCE_DAILY (14d)",
          "Tenant · brightline_solar",
        ],
        followUpText: "How much budget should we move to Battery Storage Calculator?",
      };
    }

    return {
      isNoData: false,
      content:
        "Brightline Solar's Google Lead CPA increased from $52.10 to $59.80 (+15%) over the last 14 days because non-brand California net-metering CPCs jumped 19%. Meta ($44.60 CPA) and TikTok ($48.20 CPA) remained below target.",
      citations: [
        "MARTS.CAMPAIGN_PERFORMANCE_DAILY (14d)",
        "Tenant · brightline_solar",
      ],
      followUpText: "Which campaign is driving Brightline Google CPA?",
    };
  }

  if (
    lower.includes("creative") ||
    lower.includes("porch") ||
    lower.includes("which tiktok")
  ) {
    return {
      isNoData: false,
      content:
        "Porch Makeover 15s is the primary driver: it accounts for 42% of Oak & Ember's TikTok spend ($7,730) at $84.90 CPA (+120% vs target) after audience frequency climbed from 2.1x to 4.9x. Meanwhile, Firepit Bundle UGC is delivering $31.40 CPA (-19% vs target) on 162 conversions.",
      citations: [
        "MARTS.CREATIVE_PERFORMANCE_DAILY (14d)",
        "Ad Group · Spring Patio Prospecting",
      ],
      followUpText: "Which TikTok creative is driving it?",
    };
  }

  if (lower.includes("pause") || lower.includes("budget") || lower.includes("recommend")) {
    return {
      isNoData: false,
      content:
        "Recommended next step: pause Porch Makeover 15s ($84.90 CPA, +120% vs target) immediately and reallocate $4,500/week into Firepit Bundle UGC ($31.40 CPA). Modeled impact lowers Oak & Ember blended TikTok CPA from $46.95 back to ~$37.80 within 7 days.",
      citations: [
        "MARTS.CREATIVE_PERFORMANCE_DAILY (14d)",
        "Budget Pacing Model · Q4",
      ],
      followUpText: "Which TikTok creative is driving it?",
    };
  }

  if (lower.includes("meta") || lower.includes("roas")) {
    return {
      isNoData: false,
      content:
        "Oak & Ember Meta ROAS softened from 4.2x to 3.5x (-17%) over the last 14 days because Patio Lookalike retargeting frequency reached 5.8x, reducing click-through rate by 22%. Expanding lookalike seed windows to 90-day buyers restores reach efficiency.",
      citations: [
        "MARTS.CAMPAIGN_PERFORMANCE_DAILY (14d)",
        "Platform · Meta Ads",
      ],
      followUpText: "Which TikTok creative is driving it?",
    };
  }

  return {
    isNoData: false,
    content:
      "Oak & Ember TikTok CPA rose from $38.70 to $46.95 (+21%) over the last 14 days. The spike is concentrated in Spring Patio Prospecting where a single fatigued video creative pushed CPA to $84.90 while evening TikTok CPMs rose 14%. Meta ($34.20 CPA) and Google ($29.80 CPA) remained below target.",
    citations: [
      "MARTS.CAMPAIGN_PERFORMANCE_DAILY (14d)",
      "RLS · halftone_agency",
    ],
    followUpText: "Which TikTok creative is driving it?",
  };
}

export function getPerformancePoints(
  tenant: TenantName
): PlatformPerformancePoint[] {
  if (tenant === "Brightline Solar") {
    return [
      {
        platform: "TikTok",
        dataUi: "chart-point-tiktok",
        cpa: 48.2,
        targetCpa: 49.0,
        spend: 22800,
        conversions: 473,
        roas: 4.9,
        deltaPercent: -2,
        headline: "Brightline TikTok Lead CPA steady at $48.20 (-2% vs target)",
        creatives: [
          {
            name: "Battery Backup 15s",
            spend: "$11,200",
            cpa: "$45.10",
            vsTarget: "-8% vs target",
            highlightNote: "Battery Backup 15s -8% vs target · Strong outage hook",
            status: "healthy",
          },
          {
            name: "Roof Savings Explainer",
            spend: "$7,100",
            cpa: "$50.40",
            vsTarget: "+3% vs target",
            highlightNote: "Roof Savings Explainer +3% vs target · Holding steady",
            status: "watch",
          },
          {
            name: "Homeowner Testimonial 30s",
            spend: "$4,500",
            cpa: "$52.90",
            vsTarget: "+8% vs target",
            highlightNote: "Homeowner Testimonial 30s +8% vs target · Minor drop",
            status: "watch",
          },
        ],
      },
      {
        platform: "Meta",
        dataUi: "chart-point-meta",
        cpa: 44.6,
        targetCpa: 46.5,
        spend: 28400,
        conversions: 637,
        roas: 5.2,
        deltaPercent: -4,
        headline: "Brightline Meta Lead CPA beating goal at $44.60 (-4% vs target)",
        creatives: [
          {
            name: "Zero-Down Solar Carousel",
            spend: "$14,800",
            cpa: "$41.90",
            vsTarget: "-10% vs target",
            highlightNote: "Zero-Down Solar Carousel -10% vs target · Top performer",
            status: "healthy",
          },
          {
            name: "Utility Bill Comparison Static",
            spend: "$13,600",
            cpa: "$47.80",
            vsTarget: "+3% vs target",
            highlightNote: "Utility Bill Comparison Static +3% vs target · Refresh due",
            status: "watch",
          },
        ],
      },
      {
        platform: "Google",
        dataUi: "chart-point-google",
        cpa: 59.8,
        targetCpa: 52.1,
        spend: 41200,
        conversions: 689,
        roas: 4.4,
        deltaPercent: 15,
        headline: "Brightline Google Lead CPA elevated at $59.80 (+15% vs target)",
        creatives: [
          {
            name: "CA Net Metering Search",
            spend: "$19,400",
            cpa: "$72.40",
            vsTarget: "+39% vs target",
            highlightNote: "CA Net Metering Search +39% vs target · CPC surge",
            status: "critical",
          },
          {
            name: "Battery Storage Calculator",
            spend: "$12,800",
            cpa: "$52.20",
            vsTarget: "+0% vs target",
            highlightNote: "Battery Storage Calculator on target · High intent",
            status: "healthy",
          },
        ],
      },
    ];
  }

  return [
    {
      platform: "TikTok",
      dataUi: "chart-point-tiktok",
      cpa: 46.95,
      targetCpa: 38.7,
      spend: 18420,
      conversions: 392,
      roas: 3.1,
      deltaPercent: 21,
      headline: "TikTok CPA spiked to $46.95 (+21% vs $38.70 baseline)",
      creatives: [
        {
          name: "Porch Makeover 15s",
          spend: "$7,730",
          cpa: "$84.90",
          vsTarget: "+120% vs target",
          highlightNote: "Porch Makeover 15s +120% vs target",
          status: "critical",
        },
        {
          name: "Patio Spring Launch",
          spend: "$5,610",
          cpa: "$41.20",
          vsTarget: "+6% vs target",
          highlightNote: "Patio Spring Launch +6% vs target",
          status: "watch",
        },
        {
          name: "Firepit Bundle UGC",
          spend: "$5,080",
          cpa: "$31.40",
          vsTarget: "-19% vs target",
          highlightNote: "Firepit Bundle UGC -19% vs target",
          status: "healthy",
        },
      ],
    },
    {
      platform: "Meta",
      dataUi: "chart-point-meta",
      cpa: 34.2,
      targetCpa: 35.0,
      spend: 25610,
      conversions: 749,
      roas: 3.5,
      deltaPercent: -2,
      headline: "Meta CPA holding at $34.20 (-2% vs target), watch ROAS frequency",
      creatives: [
        {
          name: "Patio Lookalike Carousel",
          spend: "$11,400",
          cpa: "$38.40",
          vsTarget: "+10% vs target",
          highlightNote: "Patio Lookalike Carousel +10% vs target · 5.8x frequency",
          status: "watch",
        },
        {
          name: "Spring Deck Offer Static",
          spend: "$8,120",
          cpa: "$32.10",
          vsTarget: "-8% vs target",
          highlightNote: "Spring Deck Offer Static -8% vs target",
          status: "healthy",
        },
        {
          name: "Founder Story Reel",
          spend: "$6,090",
          cpa: "$29.90",
          vsTarget: "-15% vs target",
          highlightNote: "Founder Story Reel -15% vs target",
          status: "healthy",
        },
      ],
    },
    {
      platform: "Google",
      dataUi: "chart-point-google",
      cpa: 29.8,
      targetCpa: 31.5,
      spend: 20820,
      conversions: 699,
      roas: 4.9,
      deltaPercent: -5,
      headline: "Google CPA strongest channel at $29.80 (-5% vs target)",
      creatives: [
        {
          name: "Outdoor Firepit Exact",
          spend: "$9,100",
          cpa: "$27.40",
          vsTarget: "-13% vs target",
          highlightNote: "Outdoor Firepit Exact -13% vs target",
          status: "healthy",
        },
        {
          name: "Cedar Pergola Shopping",
          spend: "$7,420",
          cpa: "$31.90",
          vsTarget: "+1% vs target",
          highlightNote: "Cedar Pergola Shopping +1% vs target",
          status: "healthy",
        },
        {
          name: "Brand Core Exact",
          spend: "$4,300",
          cpa: "$24.60",
          vsTarget: "-22% vs target",
          highlightNote: "Brand Core Exact -22% vs target",
          status: "healthy",
        },
      ],
    },
  ];
}
