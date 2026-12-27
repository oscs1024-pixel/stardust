import { app } from "electron";
import { pinDesktopUserAgent } from "./electron/desktopUserAgent.ts";

pinDesktopUserAgent(app);
require("./compileCache.cjs");
require("./main.cjs");
