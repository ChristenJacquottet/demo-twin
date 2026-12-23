export {
  executeStepsOnPage,
  clearSpotlightOnPage,
  clearSpotlight,
  observePlaywrightPage,
  resolveTargetLocator,
  describeLocatorStrategy,
  launchChromium,
  type ExecuteStepsOptions,
  type ResolvedTarget,
} from "./playwright-executor.js";

export {
  PlaywrightDriverClient,
  buildDriverWsUrl,
  type PlaywrightDriverClientOptions,
} from "./driver-client.js";

export {
  verifyDemoPack,
  type VerifyDemoPackOptions,
  type VerificationReport,
  type BeatVerificationResult,
  type VideoTimelineExport,
  type TimelineCueMarker,
  type RemotionPropsExport,
  type RemotionCaptionCue,
  type ElevenLabsSegment,
} from "./verifier.js";
