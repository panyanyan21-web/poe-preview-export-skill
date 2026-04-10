import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const execFileAsync = promisify(execFile);
const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browserUserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";
const defaultOutputDirectory = path.join(homedir(), "Desktop", "poe-preview-exports");
const validModes = new Set(["long", "split", "both"]);

function usage() {
  console.error(
    "Usage: node export-poe-preview.mjs <poe-preview-url> [--mode long|split|both] [--output <path>]",
  );
}

function parseArgs(argv) {
  const args = argv.slice(2);
  let inputUrl;
  let mode = "both";
  let output;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--mode") {
      mode = args[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--output") {
      output = args[index + 1];
      index += 1;
      continue;
    }

    if (!inputUrl) {
      inputUrl = arg;
      continue;
    }

    throw new Error(`Unexpected argument: ${arg}`);
  }

  if (!validModes.has(mode)) {
    throw new Error("Mode must be one of: long, split, both.");
  }

  return { inputUrl, mode, output };
}

function validatePreviewUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("The provided value is not a valid URL.");
  }

  if (parsed.hostname !== "poe.com" || !parsed.pathname.startsWith("/preview/")) {
    throw new Error("Please provide a Poe preview link like https://poe.com/preview/...");
  }

  return parsed;
}

function timestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    "_",
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join("");
}

function sanitizeFileStem(value) {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "poe_preview";
}

function expandHome(filepath) {
  if (!filepath) {
    return filepath;
  }
  if (filepath === "~") {
    return homedir();
  }
  if (filepath.startsWith("~/")) {
    return path.join(homedir(), filepath.slice(2));
  }
  return filepath;
}

function isPngPath(filepath) {
  return path.extname(filepath).toLowerCase() === ".png";
}

function buildBaseName(previewCode) {
  return sanitizeFileStem(`poe_preview_${previewCode}_${timestamp()}`);
}

function resolveOutputPlan(parsedUrl, requestedOutput) {
  const previewCode = parsedUrl.pathname.split("/").filter(Boolean).at(-1) || "preview";
  const baseName = buildBaseName(previewCode);

  if (!requestedOutput) {
    return {
      outputDir: defaultOutputDirectory,
      longImagePath: path.join(defaultOutputDirectory, `${baseName}.png`),
    };
  }

  const resolved = path.resolve(expandHome(requestedOutput));
  if (isPngPath(resolved)) {
    return {
      outputDir: path.dirname(resolved),
      longImagePath: resolved,
    };
  }

  return {
    outputDir: resolved,
    longImagePath: path.join(resolved, `${baseName}.png`),
  };
}

function buildSplitOutputPaths(longImagePath, segmentCount) {
  const outputDir = path.dirname(longImagePath);
  const ext = path.extname(longImagePath) || ".png";
  const baseName = path.basename(longImagePath, ext);
  return Array.from({ length: segmentCount }, (_, index) =>
    path.join(outputDir, `${baseName}_part${String(index + 1).padStart(2, "0")}${ext}`),
  );
}

async function dumpDom(url) {
  const { stdout } = await execFileAsync(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--disable-blink-features=AutomationControlled",
      `--user-agent=${browserUserAgent}`,
      "--dump-dom",
      url,
    ],
    { maxBuffer: 20 * 1024 * 1024 },
  );
  return stdout;
}

function extractPreviewContent(html) {
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextDataMatch) {
    throw new Error("Could not find embedded preview data in the page.");
  }

  const nextData = JSON.parse(nextDataMatch[1]);
  const sharedPreview = nextData?.props?.pageProps?.data?.mainQuery?.sharedPreview;
  const content = sharedPreview?.contentObject?.content;

  if (!content) {
    throw new Error("The Poe page loaded, but it did not include preview content.");
  }

  return content;
}

function buildRebuiltHtml(sourceCode) {
  const transformedSource = sourceCode
    .replace(/^import React from ['"]react['"];\s*/m, "")
    .replace(/export default function App\s*\(/, "function App(");

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Poe Preview Export</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
    <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
    <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background: #080E16;
      }
      body {
        min-width: 420px;
      }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="text/babel" data-presets="react">
${transformedSource}
      ReactDOM.createRoot(document.getElementById("root")).render(<App />);
    </script>
  </body>
</html>
`;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`DevTools endpoint returned HTTP ${response.status}.`);
  }
  return response.json();
}

async function openDebugPage(port) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const pages = await fetchJson(`http://127.0.0.1:${port}/json/list`);
      const pageEntry = pages.find((entry) => entry.type === "page");
      if (pageEntry?.webSocketDebuggerUrl) {
        return pageEntry.webSocketDebuggerUrl;
      }
    } catch {
      await delay(300);
    }
  }
  throw new Error("Chrome DevTools endpoint did not become ready.");
}

async function sendDevtools(ws, method, params = {}) {
  const id = sendDevtools.nextId++;
  ws.send(JSON.stringify({ id, method, params }));

  return new Promise((resolve, reject) => {
    const handleMessage = (event) => {
      const payload = JSON.parse(event.data.toString());
      if (payload.id !== id) {
        return;
      }
      ws.removeEventListener("message", handleMessage);
      if (payload.error) {
        reject(new Error(payload.error.message));
        return;
      }
      resolve(payload.result);
    };

    ws.addEventListener("message", handleMessage);
  });
}
sendDevtools.nextId = 1;

async function startChromeSession() {
  const debugPort = 9223 + Math.floor(Math.random() * 200);
  const userDataDir = await mkdtemp(path.join(tmpdir(), "poe-export-chrome-"));
  const chrome = execFile(chromePath, [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-blink-features=AutomationControlled",
    `--user-agent=${browserUserAgent}`,
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ]);

  const wsUrl = await openDebugPage(debugPort);
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  await sendDevtools(ws, "Page.enable");
  await sendDevtools(ws, "Runtime.enable");
  await sendDevtools(ws, "Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  });

  return {
    ws,
    async cleanup() {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
      chrome.kill("SIGKILL");
      await unlink(path.join(userDataDir, "SingletonLock")).catch(() => {});
      await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

async function preparePage(ws, targetUrl) {
  await sendDevtools(ws, "Page.navigate", { url: targetUrl });
  await delay(5000);

  for (let i = 0; i < 8; i += 1) {
    await sendDevtools(ws, "Runtime.evaluate", {
      expression: "window.scrollTo(0, document.body.scrollHeight); 'ok';",
      returnByValue: true,
    });
    await delay(500);
  }

  await sendDevtools(ws, "Runtime.evaluate", {
    expression: "window.scrollTo(0, 0); 'ok';",
    returnByValue: true,
  });
  await delay(800);
}

async function getPageMetrics(ws) {
  const metrics = await sendDevtools(ws, "Page.getLayoutMetrics");
  return {
    width: Math.ceil(metrics.cssContentSize.width),
    height: Math.ceil(metrics.cssContentSize.height),
  };
}

function clampClip(clip, pageMetrics) {
  const x = Math.max(0, clip.x);
  const y = Math.max(0, clip.y);
  const width = Math.min(pageMetrics.width - x, clip.width);
  const height = Math.min(pageMetrics.height - y, clip.height);

  if (width <= 0 || height <= 0) {
    throw new Error("Computed screenshot clip is outside the page bounds.");
  }

  return { x, y, width, height, scale: 1 };
}

async function captureClip(ws, clip, outputPath, pageMetrics) {
  const screenshot = await sendDevtools(ws, "Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: clampClip(clip, pageMetrics),
  });
  await writeFile(outputPath, Buffer.from(screenshot.data, "base64"));
}

async function detectChartSegments(ws) {
  const result = await sendDevtools(ws, "Runtime.evaluate", {
    expression: `(() => {
      const container = document.querySelector("#root > *");
      if (!container) return [];
      return [...container.children]
        .map((element, index) => {
          const rect = element.getBoundingClientRect();
          return {
            index: index + 1,
            x: rect.left + window.scrollX,
            y: rect.top + window.scrollY,
            width: rect.width,
            height: rect.height,
          };
        })
        .filter((item) => item.height >= 200 && item.width >= 260);
    })()`,
    returnByValue: true,
  });

  return result.result?.value || [];
}

async function captureOutputs(targetUrl, longImagePath, mode) {
  const session = await startChromeSession();

  try {
    await preparePage(session.ws, targetUrl);
    const pageMetrics = await getPageMetrics(session.ws);
    const generatedPaths = { long: null, parts: [] };

    if (mode === "long" || mode === "both") {
      await captureClip(
        session.ws,
        {
          x: 0,
          y: 0,
          width: pageMetrics.width,
          height: pageMetrics.height,
        },
        longImagePath,
        pageMetrics,
      );
      generatedPaths.long = longImagePath;
    }

    if (mode === "split" || mode === "both") {
      const segments = await detectChartSegments(session.ws);
      const segmentPaths = buildSplitOutputPaths(longImagePath, segments.length);
      for (const [index, segment] of segments.entries()) {
        const padding = 24;
        await captureClip(
          session.ws,
          {
            x: segment.x - padding,
            y: segment.y - padding,
            width: segment.width + padding * 2,
            height: segment.height + padding * 2,
          },
          segmentPaths[index],
          pageMetrics,
        );
        generatedPaths.parts.push(segmentPaths[index]);
      }
    }

    return generatedPaths;
  } finally {
    await session.cleanup();
  }
}

async function ensureNotEmpty(filePath) {
  const imageBuffer = await readFile(filePath);
  if (!imageBuffer.length) {
    throw new Error(`Generated file is empty: ${filePath}`);
  }
}

async function main() {
  const { inputUrl, mode, output } = parseArgs(process.argv);

  if (!inputUrl) {
    usage();
    process.exit(1);
  }

  const parsedUrl = validatePreviewUrl(inputUrl);
  const outputPlan = resolveOutputPlan(parsedUrl, output);
  const tempDir = await mkdtemp(path.join(tmpdir(), "poe-preview-export-"));
  const rebuiltHtmlPath = path.join(tempDir, "rebuilt-preview.html");

  try {
    await mkdir(outputPlan.outputDir, { recursive: true });

    const dumpedHtml = await dumpDom(parsedUrl.toString());
    const content = extractPreviewContent(dumpedHtml);
    const rebuiltHtml = buildRebuiltHtml(content);
    await writeFile(rebuiltHtmlPath, rebuiltHtml, "utf8");

    const generated = await captureOutputs(
      pathToFileURL(rebuiltHtmlPath).toString(),
      outputPlan.longImagePath,
      mode,
    );

    if (generated.long) {
      await ensureNotEmpty(generated.long);
      console.log(`LONG:${generated.long}`);
    }

    for (const partPath of generated.parts) {
      await ensureNotEmpty(partPath);
      console.log(`PART:${partPath}`);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
