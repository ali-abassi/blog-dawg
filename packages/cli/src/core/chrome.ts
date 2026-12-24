// A minimal Chrome DevTools Protocol client: launch the installed Chrome, Edge or Chromium
// headless, open a page at a given width, evaluate a script and take a screenshot. No npm
// dependency; BLOGDAWG_CHROME points at a specific browser binary.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
];

export function findChrome(): string {
  const explicit = process.env.BLOGDAWG_CHROME;
  if (explicit) return existsSync(explicit) ? explicit : "";
  for (const path of CANDIDATES) if (existsSync(path)) return path;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  return "";
}

type Pending = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void };

export class Browser {
  private socket!: WebSocket;
  private next = 1;
  private pending = new Map<number, Pending>();
  private listeners: ((method: string, params: Record<string, unknown>, session: string) => void)[] = [];
  private child: ChildProcess;
  private profile: string;

  private constructor(child: ChildProcess, profile: string) {
    this.child = child;
    this.profile = profile;
  }

  static async launch(timeoutMs = 20000): Promise<Browser> {
    const binary = findChrome();
    if (!binary) throw new Error("No Chrome, Edge or Chromium found. Install one or set BLOGDAWG_CHROME.");
    const profile = mkdtempSync(join(tmpdir(), "blogdawg-chrome-"));
    const child = spawn(binary, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "--mute-audio", "--disable-extensions", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    const browser = new Browser(child, profile);
    const url = await new Promise<string>((resolve, reject) => {
      let text = "";
      const timer = setTimeout(() => reject(new Error("Chrome did not start in time.")), timeoutMs);
      child.stderr!.on("data", chunk => {
        text += String(chunk);
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(text);
        if (match) { clearTimeout(timer); resolve(match[1]!); }
      });
      child.on("exit", code => { clearTimeout(timer); reject(new Error(`Chrome exited (${code}).`)); });
    });
    browser.socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => { browser.socket.onopen = () => resolve(); browser.socket.onerror = () => reject(new Error("Could not connect to Chrome.")); });
    browser.socket.onmessage = event => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
      if (message.id !== undefined) {
        const waiting = browser.pending.get(message.id);
        browser.pending.delete(message.id);
        if (message.error) waiting?.reject(new Error(message.error.message)); else waiting?.resolve(message.result ?? {});
      } else if (message.method) for (const listen of browser.listeners) listen(message.method, message.params ?? {}, message.sessionId ?? "");
    };
    return browser;
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId = ""): Promise<Record<string, unknown>> {
    const id = this.next++;
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  waitFor(method: string, sessionId: string, timeoutMs: number): Promise<void> {
    return new Promise(resolve => {
      const timer = setTimeout(done, timeoutMs);
      const listen = (name: string, _params: Record<string, unknown>, session: string) => { if (name === method && session === sessionId) done(); };
      function done() { clearTimeout(timer); resolve(); }
      this.listeners.push(listen);
    });
  }

  async page(url: string, width: number, height = 900): Promise<Page> {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" }) as { targetId: string };
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    await this.send("Page.enable", {}, sessionId);
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
    const loaded = this.waitFor("Page.loadEventFired", sessionId, 30000);
    await this.send("Page.navigate", { url }, sessionId);
    await loaded;
    await new Promise(done => setTimeout(done, 1500));
    return new Page(this, sessionId, width, height);
  }

  close(): void {
    try { this.socket.close(); } catch { /* already closed */ }
    this.child.kill("SIGKILL");
    try { rmSync(this.profile, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export class Page {
  private browser: Browser;
  private session: string;
  private width: number;
  private height: number;

  constructor(browser: Browser, session: string, width: number, height: number) {
    this.browser = browser;
    this.session = session;
    this.width = width;
    this.height = height;
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.browser.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, this.session) as { result?: { value?: T }; exceptionDetails?: { text?: string } };
    if (result.exceptionDetails) throw new Error(`Page script failed: ${result.exceptionDetails.text ?? "unknown error"}`);
    return result.result?.value as T;
  }

  // A screenshot of the top of the page, up to maxHeight pixels tall.
  async screenshot(maxHeight = 2400): Promise<Buffer> {
    const full = await this.evaluate<number>("Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)");
    const height = Math.min(Math.max(this.height, full || this.height), maxHeight);
    const shot = await this.browser.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: this.width, height, scale: 1 } }, this.session) as { data: string };
    return Buffer.from(shot.data, "base64");
  }
}
