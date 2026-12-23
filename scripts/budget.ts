import { SpendGuard } from "../packages/core/dist/index.js";
const info = new SpendGuard().snapshot();
console.log(JSON.stringify(info, null, 2));
if (info.status === "error") process.exitCode = 1;
