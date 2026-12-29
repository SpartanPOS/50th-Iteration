import { LogLayer } from "loglayer";
import { getSimplePrettyTerminal } from "@loglayer/transport-simple-pretty-terminal";

export const log = new LogLayer({
    prefix: "[Web Backend]",
    transport: getSimplePrettyTerminal({
        runtime: "node",
        viewMode: "inline",
        level: process.env.NODE_ENV === "test" ? "error" : "trace",
    }),
});
