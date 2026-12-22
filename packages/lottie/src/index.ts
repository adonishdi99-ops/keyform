export { compileToLottie, type LottieJSON } from "./compile.js";
export { checkCompat, describeCompat, PLATFORMS, PLATFORM_NAMES, type CompatIssue, type Platform } from "./compat.js";
export { toDotLottie } from "./dotlottie.js";
// Path conversion lives in @keyform/core; re-exported here for convenience.
export { svgPathToBeziers, type LottieBezier } from "@keyform/core";
