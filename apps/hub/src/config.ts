import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

dotenv.config({ path: path.join(repoRoot, ".env") });

export interface HubConfig {
  brandName: string;
  port: number;
  host: string;
  bridgeHost: string;
  bridgePort: number;
  bridgeToken: string;
  feedMode: "mt5" | "auto";
  simFallback: boolean;
  symbols: string[];
  dataDir: string;
  webDistDir: string;
  accessTokens: Set<string>;
  telegramBotToken: string;
  telegramChatId: string;
  telegramCooldownSec: number;
}

function parseList(raw: string | undefined, fallback: string[]): string[] {
  if (!raw || !raw.trim()) return fallback;
  return raw
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

export function loadConfig(): HubConfig {
  const dataDirRaw = process.env.DATA_DIR?.trim() || "./data";
  const dataDir = path.isAbsolute(dataDirRaw) ? dataDirRaw : path.resolve(repoRoot, dataDirRaw);

  const tokensRaw = process.env.ACCESS_TOKENS?.trim() || "";
  const accessTokens = new Set(
    tokensRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

  return {
    brandName: process.env.BRAND_NAME?.trim() || "Kandl",
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST?.trim() || "0.0.0.0",
    bridgeHost: process.env.BRIDGE_HOST?.trim() || "127.0.0.1",
    bridgePort: Number(process.env.BRIDGE_PORT || 18080),
    bridgeToken: process.env.BRIDGE_TOKEN?.trim() || "change-me-local-bridge-token",
    feedMode: process.env.FEED_MODE?.trim().toLowerCase() === "auto" ? "auto" : "mt5",
    simFallback: process.env.SIM_FALLBACK === "1",
    symbols: parseList(process.env.SYMBOLS, [
      "XAUUSD",
      "XAGUSD",
      "EURUSD",
      "GBPUSD",
      "EURJPY",
      "GBPJPY",
    ]),
    dataDir,
    webDistDir: path.join(repoRoot, "apps", "web", "dist"),
    accessTokens,
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN?.trim() || "",
    telegramChatId: process.env.TELEGRAM_CHAT_ID?.trim() || "",
    telegramCooldownSec: Math.max(5, Number(process.env.TELEGRAM_COOLDOWN_SEC || 60)),
  };
}
