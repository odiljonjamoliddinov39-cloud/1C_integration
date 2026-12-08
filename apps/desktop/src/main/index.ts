import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { LICENSE_CHECK_HOURS } from "@platform/shared";
import { BrowserWindow, app, dialog, ipcMain, nativeImage, powerMonitor, safeStorage, shell } from "electron";

import onecWorkerPath from "./onec-worker?modulePath";
import { CHANNELS } from "../shared/ipc.js";
import { AssistantService } from "./assistant.js";
import type { ShrinkImage } from "./attachments.js";
import { BillingState } from "./billing.js";
import { TraceLog } from "./ai/backfill.js";
import { ChatStore } from "./chats.js";
import {
  findComConnectors,
  isComRegistered,
  registerComConnector,
  runRegsvr32Elevated,
} from "./com-register.js";
import { findDesigner, installExtension, runDesigner } from "./extension-installer.js";
import { WorkerConnector } from "./connector.js";
import { createHandlers } from "./handlers.js";
import { RemoteService } from "./remote/service.js";
import { RemoteState } from "./remote/state.js";
import { machineIdHash, newFallbackId } from "./machine-id.js";
import { SessionService } from "./session.js";
import { tesseractOcr } from "./invoice/ocr.js";
import { LocalStore, type SecretBox, StoreError } from "./store.js";
import { type Updater, UpdateService, loadElectronUpdater } from "./updater.js";
import { userDataFolder } from "./user-data.js";

const here = dirname(fileURLToPath(import.meta.url));

// Set at build time (PLATFORM_API_URL, PLATFORM_LICENSE_PUBLIC_KEY); see electron.vite.config.ts.
const defaultServerUrl = process.env.PLATFORM_API_URL || __DEFAULT_SERVER_URL__;
const bakedPublicKey = __LICENSE_PUBLIC_KEY__;

// PLATFORM_DEMO_1C=1 replaces 1C with an in-memory base, to try the app without Windows or 1C.
const demo1C = process.env.PLATFORM_DEMO_1C === "1";

// 1C passwords: Windows DPAPI through safeStorage. Demo mode (fake 1C, fake passwords) may run where
// no OS keyring exists, and then keeps them unencrypted, marked as such.
const INSECURE = "insecure:";
const secrets: SecretBox = {
  encrypt(plain) {
    if (safeStorage.isEncryptionAvailable()) return safeStorage.encryptString(plain).toString("base64");
    if (demo1C) return INSECURE + plain;
    throw new StoreError("SECURE_STORAGE", "Secure storage for passwords is not available on this system");
  },
  decrypt(encrypted) {
    if (encrypted.startsWith(INSECURE)) return encrypted.slice(INSECURE.length);
    return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
  },
};

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "AI Accounting Assistant",
    backgroundColor: "#0b2670", // the start-up screen's blue: no white flash before it
    webPreferences: {
      preload: join(here, "../preload/index.cjs"), // sandboxed preloads must be CommonJS
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.on("ready-to-show", () => window.show());
  // Links open in the browser; the app window never navigates away.
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void window.loadFile(join(here, "../renderer/index.html"));
  return window;
}

/** Installed Windows builds update themselves from the control system's download folder. */
async function updater(): Promise<Updater | null> {
  if (!app.isPackaged || process.platform !== "win32") return null;
  try {
    return await loadElectronUpdater(`${defaultServerUrl.replace(/\/+$/, "")}/download/`);
  } catch (error) {
    console.error("Auto-update is not available:", error);
    return null;
  }
}

/** Scales a photo so its longer side is at most `maxSide` and re-encodes it as JPEG. */
const shrinkImage: ShrinkImage = (data, maxSide) => {
  const image = nativeImage.createFromBuffer(Buffer.from(data));
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const sized =
    scale < 1
      ? image.resize({
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          quality: "best",
        })
      : image;
  return new Uint8Array(sized.toJPEG(85));
};

/**
 * Prepares a picture for OCR: about 2000 px wide (a phone's photo is shrunk, a small scan enlarged), as PNG. Null: not an image.
 */
const prepareForOcr = (data: Uint8Array): Uint8Array | null => {
  const image = nativeImage.createFromBuffer(Buffer.from(data));
  if (image.isEmpty()) return null;
  const { width } = image.getSize();
  const factor = 2000 / width;
  if (factor > 0.75 && factor < 1.25) return null;
  const sized = image.resize({ width: Math.round(width * factor), quality: "best" });
  return new Uint8Array(sized.toPNG());
};

/**
 * Tesseract with the installer's language files; absent while running from source (no language files there), so a picture
 * is read by the model then.
 */
function invoiceOcr() {
  const langPath = join(process.resourcesPath, "ocr");
  if (!app.isPackaged || !existsSync(join(langPath, "rus.traineddata.gz"))) return undefined;
  // The worker is a real file outside the asar (see asarUnpack in electron-builder.yml).
  const workerPath = join(
    process.resourcesPath,
    "app.asar.unpacked",
    "node_modules",
    "tesseract.js",
    "src",
    "worker-script",
    "node",
    "index.js",
  );
  if (!existsSync(workerPath)) return undefined;
  return tesseractOcr({ langPath, workerPath, prepare: prepareForOcr });
}

/** Prints an HTML page to a PDF (A4) in a window nobody sees. */
const renderPdf = async (html: string): Promise<Uint8Array> => {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await window.webContents.printToPDF({ pageSize: "A4", printBackground: false });
  } finally {
    window.destroy();
  }
};

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel, payload);
}

// An installed app keeps its data across the rename.
app.setPath("userData", userDataFolder(app.getPath("userData"), app.getPath("appData"), existsSync));

void app.whenReady().then(async () => {
  const store = new LocalStore(join(app.getPath("userData"), "platform.json"), secrets);
  const connector = new WorkerConnector(onecWorkerPath, demo1C);
  // In the demo the base is in memory: any path is taken as entered.
  const resolveInfobase = demo1C
    ? async (folder: string) => ({ ok: true as const, folder, changed: false })
    : undefined;
  let machineId: Promise<string> | undefined;
  const session = new SessionService({
    store,
    machineId: () => (machineId ??= machineIdHash(() => store.machineIdFallback(newFallbackId))),
    deviceName: hostname(),
    bakedPublicKey,
  });
  const billing = new BillingState({
    session,
    companies: () => store.listCompanies().map((c) => ({ inn: c.inn, name: c.name })),
    onChange: (view) => broadcast(CHANNELS.billingChanged, view),
  });
  const ocr = invoiceOcr();
  const assistant = new AssistantService({
    billing,
    store,
    chats: new ChatStore(join(app.getPath("userData"), "chats"), secrets),
    session,
    connector,
    emit: (event) => broadcast(CHANNELS.assistantEvent, event),
    shrinkImage,
    ...(ocr ? { ocr } : {}),
    renderPdf,
    traceLog: new TraceLog(join(app.getPath("userData"), "traced-chats.json")),
    modelRouter: true,
  });
  // The questions already in the saved chats teach the engine too: a minute after start and after each sign-in (a new
  // server or account knows nothing yet), in the background, batch after batch until the chats are replayed.
  const learnFromChats = () =>
    void (async () => {
      for (let round = 0; round < 10; round++) if ((await assistant.backfillTraces()).sent === 0) break;
    })().catch(() => undefined);
  setTimeout(learnFromChats, 60_000).unref();
  const updates = new UpdateService({
    updater: await updater(),
    emit: (state) => broadcast(CHANNELS.updateChanged, state),
  });
  const remote = new RemoteService({
    state: new RemoteState(join(app.getPath("userData"), "remote.json"), secrets),
    assistant,
    deviceName: hostname(),
    appVersion: app.getVersion(),
    companies: () =>
      store.listCompanies().map((c) => ({ id: c.id, inn: c.inn, name: c.name, lastSyncAt: c.lastSyncAt })),
    authorized: async () => {
      const { accessToken } = await session.authorized();
      const signedIn = store.session;
      if (!signedIn) throw new Error("Sign in again");
      return { accessToken, serverUrl: signedIn.serverUrl };
    },
    onecReachable: async (companyId) => (await connector.check(store.connection(companyId))).status.ok,
    licenseReadOnly: async () => (await session.view())?.license?.mode !== "active",
    companyReadOnly: (inn) => billing.isReadOnly(inn),
    licenseEnds: async () => (await session.view())?.license?.paidUntil ?? null,
    journal: (companyId, operation) => store.addOperation(companyId, operation),
    renderPdf,
    onChange: (view) => broadcast(CHANNELS.remoteChanged, view),
  });
  if (store.session) remote.start();
  // A laptop that slept or came back to a different network keeps a connection that is dead: the channel is dialled again at once.
  powerMonitor.on("resume", () => remote.reconnect());
  powerMonitor.on("unlock-screen", () => remote.reconnect());
  const handlers = createHandlers({
    onSignedIn: () => void setTimeout(learnFromChats, 5_000).unref(),
    remote,
    store,
    session,
    billing,
    connector,
    assistant,
    info: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      demo1C,
      defaultServerUrl,
    },
    ...(resolveInfobase ? { resolveInfobase } : {}),
    installExtension: (connection) =>
      installExtension(connection, {
        platform: process.platform,
        // Packaged: resources/platformapi; development: the repository's onec/extension/xml.
        sourceDir: app.isPackaged
          ? join(process.resourcesPath, "platformapi")
          : join(app.getAppPath(), "../../onec/extension/xml"),
        findDesigner: () => findDesigner(),
        run: runDesigner,
      }),
    registerComConnector: () =>
      registerComConnector({
        platform: process.platform,
        arch: process.arch,
        find: () => findComConnectors(),
        register: runRegsvr32Elevated,
        isRegistered: isComRegistered,
      }),
    saveFile: async (defaultName, content) => {
      const result = await dialog.showSaveDialog({
        defaultPath: join(app.getPath("documents"), defaultName),
        filters: [{ name: "CSV (Excel)", extensions: ["csv"] }],
      });
      if (result.canceled || !result.filePath) return false;
      await writeFile(result.filePath, content, "utf8");
      return true;
    },
    pickFolder: async () => {
      const result = await dialog.showOpenDialog({
        title: "1C infobase folder",
        properties: ["openDirectory"],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
  });

  ipcMain.handle(CHANNELS.remoteState, () => handlers.remoteState());
  ipcMain.handle(CHANNELS.remoteConnect, () => handlers.remoteConnect());
  ipcMain.handle(CHANNELS.remoteLinks, () => handlers.remoteLinks());
  ipcMain.handle(CHANNELS.remoteRevoke, (_e, id: unknown) => handlers.remoteRevoke(id));
  ipcMain.handle(CHANNELS.remoteEnable, (_e, enabled: unknown) => handlers.remoteEnable(enabled));
  ipcMain.handle(CHANNELS.remotePin, (_e, pin: unknown) => handlers.remotePin(pin));
  ipcMain.handle(CHANNELS.remoteCeiling, (_e, ceiling: unknown) => handlers.remoteCeiling(ceiling));
  ipcMain.handle(CHANNELS.remoteLog, () => handlers.remoteLog());
  ipcMain.handle(CHANNELS.appInfo, () => handlers.appInfo());
  ipcMain.handle(CHANNELS.session, () => handlers.session());
  ipcMain.handle(CHANNELS.signIn, async (_e, input: unknown) => {
    const result = await handlers.signIn(input);
    if (result.ok) remote.start();
    return result;
  });
  ipcMain.handle(CHANNELS.register, async (_e, input: unknown) => {
    const result = await handlers.register(input);
    if (result.ok) remote.start();
    return result;
  });
  ipcMain.handle(CHANNELS.refreshLicense, () => handlers.refreshLicense());
  ipcMain.handle(CHANNELS.signOut, async () => {
    await remote.unpair();
    return handlers.signOut();
  });
  ipcMain.handle(CHANNELS.listCompanies, () => handlers.listCompanies());
  ipcMain.handle(CHANNELS.pickFolder, () => handlers.pickFolder());
  ipcMain.handle(CHANNELS.listInfobases, () => handlers.listInfobases());
  ipcMain.handle(CHANNELS.testConnection, (_e, input: unknown) => handlers.testConnection(input));
  ipcMain.handle(CHANNELS.addCompany, (_e, input: unknown) => handlers.addCompany(input));
  ipcMain.handle(CHANNELS.checkStatus, (_e, id: unknown) => handlers.checkStatus(id));
  ipcMain.handle(CHANNELS.removeCompany, (_e, id: unknown) => handlers.removeCompany(id));
  ipcMain.handle(CHANNELS.updateExtension, (_e, id: unknown) => handlers.updateExtension(id));
  ipcMain.handle(CHANNELS.registerCom, () => handlers.registerComConnector());
  ipcMain.handle(CHANNELS.installExtension, (_e, input: unknown) => handlers.installExtensionInto(input));
  ipcMain.handle(CHANNELS.reportsRun, (_e, input: unknown) => handlers.reportsRun(input));
  ipcMain.handle(CHANNELS.reportsExport, (_e, name: unknown, content: unknown) =>
    handlers.reportsExport(name, content),
  );
  ipcMain.handle(CHANNELS.billingGet, () => handlers.billing());
  ipcMain.handle(CHANNELS.billingRefresh, () => handlers.billingRefresh());
  ipcMain.handle(CHANNELS.didoxKeys, () => handlers.didoxKeys());
  ipcMain.handle(CHANNELS.didoxTest, (_e, input: unknown) => handlers.didoxTest(input));
  ipcMain.handle(CHANNELS.didoxSave, (_e, id: unknown, settings: unknown) =>
    handlers.didoxSave(id, settings),
  );
  ipcMain.handle(CHANNELS.assistantEnable, (_e, id: unknown, enabled: unknown) =>
    handlers.assistantEnable(id, enabled),
  );
  ipcMain.handle(CHANNELS.assistantSend, (_e, input: unknown) => handlers.assistantSend(input));
  ipcMain.handle(CHANNELS.assistantStop, (_e, id: unknown) => handlers.assistantStop(id));
  ipcMain.handle(CHANNELS.assistantAudit, (_e, input: unknown) => handlers.assistantAudit(input));
  ipcMain.handle(CHANNELS.assistantExportAudit, (_e, id: unknown, chatId: unknown) =>
    handlers.assistantExportAudit(id, chatId),
  );
  ipcMain.handle(CHANNELS.assistantReset, (_e, id: unknown) => handlers.assistantReset(id));
  ipcMain.handle(CHANNELS.assistantDecide, (_e, id: unknown, proposalId: unknown, approve: unknown) =>
    handlers.assistantDecide(id, proposalId, approve),
  );
  ipcMain.handle(CHANNELS.assistantChats, (_e, id: unknown) => handlers.assistantChats(id));
  ipcMain.handle(CHANNELS.assistantOpenChat, (_e, id: unknown, chatId: unknown) =>
    handlers.assistantOpenChat(id, chatId),
  );
  ipcMain.handle(CHANNELS.assistantDeleteChat, (_e, id: unknown, chatId: unknown) =>
    handlers.assistantDeleteChat(id, chatId),
  );
  ipcMain.handle(CHANNELS.updateState, () => updates.current());
  ipcMain.handle(CHANNELS.updateCheck, () => updates.check());
  ipcMain.handle(CHANNELS.updateInstall, () => updates.install());

  // License check at start and every 6 hours (TD §4).
  void session.refreshLicense().then(() => billing.refresh());
  setInterval(
    () => void session.refreshLicense().then(() => billing.refresh()),
    LICENSE_CHECK_HOURS * 3600 * 1000,
  );
  // Credits an admin approves, or a plan that changes, show within minutes and when the window is used again, not 6 hours later.
  setInterval(() => void billing.refresh(), 5 * 60 * 1000);
  let lastFocusRefresh = 0;
  app.on("browser-window-focus", () => {
    if (Date.now() - lastFocusRefresh < 60_000) return;
    lastFocusRefresh = Date.now();
    void billing.refresh();
  });
  updates.start();

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on("before-quit", () => void connector.dispose());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
