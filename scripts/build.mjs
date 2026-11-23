import process from "node:process";
import { Build, Config } from "zotero-plugin-scaffold";

const args = process.argv.slice(2);
const isDev = args.includes("--dev");
const distIndex = args.indexOf("--dist");
const dist = distIndex !== -1 ? args[distIndex + 1] : undefined;

process.env.NODE_ENV = isDev ? "development" : "production";

const ctx = await Config.loadConfig(dist ? { dist } : {});
const builder = new Build(ctx);
await builder.run();
