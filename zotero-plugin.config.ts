import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  ?.env;
const nodeEnv = env?.NODE_ENV;
const isProd = nodeEnv === "production";
const feedbackWeb3FormsKey = (env?.PRISM_WEB3FORMS_KEY ?? "").trim();
const feedbackEndpointUrl = (env?.PRISM_FEEDBACK_ENDPOINT ?? "").trim();

export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  xpiName: `${pkg.name}-${pkg.version}`,
  updateURL: `https://github.com/{{owner}}/{{repo}}/releases/download/release/${
    pkg.version.includes("-") ? "update-beta.json" : "update.json"
  }`,
  xpiDownloadLink:
    "https://github.com/{{owner}}/{{repo}}/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      author: pkg.author.name,
      homepage: pkg.homepage,
      description: pkg.description,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    fluent: {
      prefixLocaleFiles: false,
      prefixFluentMessages: false,
      dts: "typings/i10n.d.ts",
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
      prefixPrefKeys: true,
      dts: "typings/prefs.d.ts",
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        sourcemap: !isProd,
        minify: isProd,
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
      {
        entryPoints: ["src/ui/index.tsx"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        jsx: "automatic",
        jsxImportSource: "preact",
        sourcemap: !isProd,
        minify: isProd,
        loader: {
          ".woff2": "file",
          ".woff": "file",
          ".ttf": "file",
        },
        assetNames: "assets/[name]",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}-sidebar.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
      {
        entryPoints: ["src/ui/settings.tsx"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        jsx: "automatic",
        jsxImportSource: "preact",
        sourcemap: !isProd,
        minify: isProd,
        loader: {
          ".woff2": "file",
          ".woff": "file",
          ".ttf": "file",
        },
        assetNames: "assets/[name]",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}-settings.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
      {
        entryPoints: ["src/ui/history.tsx"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        jsx: "automatic",
        jsxImportSource: "preact",
        sourcemap: !isProd,
        minify: isProd,
        loader: {
          ".woff2": "file",
          ".woff": "file",
          ".ttf": "file",
        },
        assetNames: "assets/[name]",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}-history.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
      {
        entryPoints: ["src/ui/extraction.tsx"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        jsx: "automatic",
        jsxImportSource: "preact",
        sourcemap: !isProd,
        minify: isProd,
        loader: {
          ".woff2": "file",
          ".woff": "file",
          ".ttf": "file",
        },
        assetNames: "assets/[name]",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}-extraction.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
      {
        entryPoints: ["src/ui/graph.tsx"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        jsx: "automatic",
        jsxImportSource: "preact",
        sourcemap: !isProd,
        minify: isProd,
        loader: {
          ".woff2": "file",
          ".woff": "file",
          ".ttf": "file",
        },
        assetNames: "assets/[name]",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}-graph.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
      {
        entryPoints: ["src/ui/slides.tsx"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        jsx: "automatic",
        jsxImportSource: "preact",
        sourcemap: !isProd,
        minify: isProd,
        loader: {
          ".woff2": "file",
          ".woff": "file",
          ".ttf": "file",
        },
        assetNames: "assets/[name]",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}-slides.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
      {
        entryPoints: ["src/worker/computeWorker.ts"],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "firefox115",
        sourcemap: !isProd,
        minify: isProd,
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}-worker.js`,
        define: {
          __env__: JSON.stringify(isProd ? "production" : "development"),
          __feedbackWeb3FormsKey__: JSON.stringify(feedbackWeb3FormsKey),
          __feedbackEndpointUrl__: JSON.stringify(feedbackEndpointUrl),
        },
      },
    ],
  },

  server: {
    asProxy: false,
    devtools: true,
    debugOutputFile: true,
    debugOutputWindow: false,
    createProfileIfMissing: true,
  },
});
