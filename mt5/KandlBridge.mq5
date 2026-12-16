//+------------------------------------------------------------------+
//|                                                  KandlBridge.mq5 |
//|                    KandlCharts Real-Time MT5 Investor-Safe Bridge|
//|   Atomically writes live quotes, heartbeat, & OHLC CSVs to Files |
//+------------------------------------------------------------------+
#property copyright "KandlCharts"
#property version   "1.11"
#property strict

input string   InpHubHost            = "127.0.0.1"; // (legacy TCP host - unused in file mode)
input int      InpHubPort            = 18080;       // (legacy TCP port - unused in file mode)
input string   InpBridgeToken        = "change-me-local-bridge-token";
input string   InpSymbols            = "XAUUSD,XAGUSD,EURUSD,GBPUSD,EURJPY,GBPJPY";
input int      InpPollMs             = 100;         // Tick Poll Interval (ms)
input int      InpInitialBars        = 500;         // Bars per TF per symbol
input int      InpReconnectSec       = 5;           // Retry interval for unresolved symbols/history
input int      InpHistoryRefreshSec  = 300;         // Full history republish interval (sec)
input int      InpRecentRefreshSec   = 20;          // Recent 5-bar sync interval (sec)
input int      InpHeartbeatSec       = 5;           // Status heartbeat interval (sec)

struct SymbolSlot {
   string canonical;
   string broker;
   int    digits;
   double tickSize;
   double contractSize;
   double lastBid;
   double lastAsk;
   long   lastTimeMsc;
   bool   resolved;
   bool   histOk[8];
};

string     g_tfs[8] = {"1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"};
SymbolSlot g_slots[];
datetime   g_lastRetryCheck = 0;
datetime   g_lastHeartbeat = 0;
datetime   g_lastHistoryRefresh = 0;
datetime   g_lastRecentRefresh = 0;
long       g_lastAccount = 0;
string     g_lastServer = "";

//+------------------------------------------------------------------+
//| Helpers                                                          |
//+------------------------------------------------------------------+
string UpperStr(string s) {
   StringToUpper(s);
   return s;
}

bool IsLive(const string symbol) {
   MqlTick t;
   if (!SymbolInfoTick(symbol, t)) return false;
   return (t.bid > 0 && t.ask > 0);
}

string ResolveBrokerSymbol(const string canonical) {
   string target = UpperStr(canonical);
   string candidates[8];
   candidates[0] = canonical;
   candidates[1] = canonical + "z";
   candidates[2] = canonical + "m";
   candidates[3] = canonical + "c";
   candidates[4] = canonical + ".a";
   candidates[5] = canonical + "_i";
   candidates[6] = canonical + ".raw";
   candidates[7] = canonical + "v";

   int totalAll = SymbolsTotal(false);
   string firstExisting = "";
   for (int c = 0; c < 8; c++) {
      for (int i = 0; i < totalAll; i++) {
         string name = SymbolName(i, false);
         if (UpperStr(name) != UpperStr(candidates[c])) continue;
         SymbolSelect(name, true);
         if (firstExisting == "") firstExisting = name;
         if (IsLive(name)) return name;
      }
   }

   string best = "";
   int bestLen = 9999;
   for (int i = 0; i < totalAll; i++) {
      string name = SymbolName(i, false);
      string u = UpperStr(name);
      int tlen = StringLen(target);
      if (StringFind(u, target) != 0) continue;
      int nlen = StringLen(u);
      if (nlen == tlen) {
         SymbolSelect(name, true);
         return name;
      }
      string rest = StringSubstr(u, tlen);
      if (StringFind(rest, "USDT") == 0 || StringFind(rest, "USDC") == 0 || StringFind(rest, "BTC") == 0) continue;
      if (nlen < bestLen) {
         bestLen = nlen;
         best = name;
      }
   }
   if (best != "") {
      SymbolSelect(best, true);
      return best;
   }
   return firstExisting;
}

bool WriteTextFileAtomic(const string name, const string content) {
   string tmp = name + ".tmp";
   int h = FileOpen(tmp, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if (h == INVALID_HANDLE) {
      // Fallback to direct write if tmp lock happens
      h = FileOpen(name, FILE_WRITE | FILE_TXT | FILE_ANSI);
      if (h == INVALID_HANDLE) {
         PrintFormat("[KandlBridge] FileOpen(%s) failed: %d", name, GetLastError());
         return false;
      }
      FileWriteString(h, content);
      FileClose(h);
      return true;
   }
   FileWriteString(h, content);
   FileClose(h);
   if (!FileMove(tmp, 0, name, FILE_REWRITE)) {
      // Clean up tmp and try direct write
      FileDelete(tmp);
      int h2 = FileOpen(name, FILE_WRITE | FILE_TXT | FILE_ANSI);
      if (h2 == INVALID_HANDLE) return false;
      FileWriteString(h2, content);
      FileClose(h2);
   }
   return true;
}

void DumpAllSymbols() {
   int total = SymbolsTotal(false);
   string out = "KandlBridge symbol dump\n";
   out += StringFormat("Server: %s\n", AccountInfoString(ACCOUNT_SERVER));
   out += StringFormat("Login: %I64d\n", AccountInfoInteger(ACCOUNT_LOGIN));
   out += StringFormat("Total symbols: %d\n", total);
   for (int i = 0; i < total; i++) {
      out += StringFormat("%d: %s\n", i, SymbolName(i, false));
   }
   WriteTextFileAtomic("kandl_symbols.txt", out);
}

void InitSymbols() {
   string raw[];
   int n = StringSplit(InpSymbols, ',', raw);
   ArrayResize(g_slots, 0);

   for (int i = 0; i < n; i++) {
      string sym = raw[i];
      StringTrimLeft(sym);
      StringTrimRight(sym);
      if (sym == "") continue;

      string broker = ResolveBrokerSymbol(sym);
      int idx = ArraySize(g_slots);
      ArrayResize(g_slots, idx + 1);
      g_slots[idx].canonical = sym;
      g_slots[idx].broker = broker;
      g_slots[idx].lastBid = 0.0;
      g_slots[idx].lastAsk = 0.0;
      g_slots[idx].lastTimeMsc = 0;
      g_slots[idx].resolved = (broker != "");
      for (int t = 0; t < 8; t++) g_slots[idx].histOk[t] = false;

      if (g_slots[idx].resolved) {
         g_slots[idx].digits = (int)SymbolInfoInteger(broker, SYMBOL_DIGITS);
         g_slots[idx].tickSize = SymbolInfoDouble(broker, SYMBOL_TRADE_TICK_SIZE);
         if (g_slots[idx].tickSize <= 0) g_slots[idx].tickSize = SymbolInfoDouble(broker, SYMBOL_POINT);
         g_slots[idx].contractSize = SymbolInfoDouble(broker, SYMBOL_TRADE_CONTRACT_SIZE);
         PrintFormat("[KandlBridge] Mapped %s -> %s (digits=%d, tickSize=%.6f)",
                     sym, broker, g_slots[idx].digits, g_slots[idx].tickSize);
      } else {
         PrintFormat("[KandlBridge] Pending resolve for %s (will retry)", sym);
      }
   }
}

void RetryUnresolvedSymbols() {
   bool updated = false;
   for (int i = 0; i < ArraySize(g_slots); i++) {
      // Also upgrade non-live fallback if a live suffix became available after login
      bool needsUpgrade = !g_slots[i].resolved || !IsLive(g_slots[i].broker);
      if (!needsUpgrade) continue;

      string broker = ResolveBrokerSymbol(g_slots[i].canonical);
      if (broker != "" && broker != g_slots[i].broker) {
         g_slots[i].broker = broker;
         g_slots[i].resolved = true;
         g_slots[i].digits = (int)SymbolInfoInteger(broker, SYMBOL_DIGITS);
         g_slots[i].tickSize = SymbolInfoDouble(broker, SYMBOL_TRADE_TICK_SIZE);
         if (g_slots[i].tickSize <= 0) g_slots[i].tickSize = SymbolInfoDouble(broker, SYMBOL_POINT);
         g_slots[i].contractSize = SymbolInfoDouble(broker, SYMBOL_TRADE_CONTRACT_SIZE);
         for (int t = 0; t < 8; t++) g_slots[i].histOk[t] = false;
         updated = true;
         PrintFormat("[KandlBridge] Resolved/Updated %s -> %s", g_slots[i].canonical, broker);
      }
   }
   if (updated) {
      DumpAllSymbols();
      WriteStatusFile();
   }
}

void WriteStatusFile() {
   string s = "";
   s += StringFormat("account=%I64d\n", AccountInfoInteger(ACCOUNT_LOGIN));
   s += StringFormat("server=%s\n", AccountInfoString(ACCOUNT_SERVER));
   s += StringFormat("company=%s\n", AccountInfoString(ACCOUNT_COMPANY));
   long gmtNow = (long)TimeGMT();
   long termNow = (long)TimeCurrent();
   s += StringFormat("updated=%I64d\n", gmtNow);
   s += StringFormat("terminal=%I64d\n", termNow);
   s += StringFormat("serverOffsetSec=%I64d\n", termNow - gmtNow);
   s += StringFormat("connected=%d\n", (int)TerminalInfoInteger(TERMINAL_CONNECTED));
   s += StringFormat("tradeAllowed=%d\n", (int)AccountInfoInteger(ACCOUNT_TRADE_ALLOWED));
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) continue;
      s += StringFormat("symbol=%s|%s|%d|%.10g|%.10g\n",
         g_slots[i].canonical,
         g_slots[i].broker,
         g_slots[i].digits,
         g_slots[i].tickSize,
         g_slots[i].contractSize);
   }
   WriteTextFileAtomic("kandl_status.txt", s);
}

void WriteQuotesFile() {
   string s = "";
   int live = 0;
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) continue;
      MqlTick t;
      if (!SymbolInfoTick(g_slots[i].broker, t)) continue;
      if (t.bid <= 0 || t.ask <= 0) continue;
      s += StringFormat("%s|%s|%s|%I64d\n",
         g_slots[i].canonical,
         DoubleToString(t.bid, g_slots[i].digits),
         DoubleToString(t.ask, g_slots[i].digits),
         (long)t.time_msc);
      live++;
   }
   if (live > 0) WriteTextFileAtomic("kandl_quotes.txt", s);
}

ENUM_TIMEFRAMES ParseTf(const string tf) {
   if (tf == "1m")  return PERIOD_M1;
   if (tf == "5m")  return PERIOD_M5;
   if (tf == "15m") return PERIOD_M15;
   if (tf == "30m") return PERIOD_M30;
   if (tf == "1h")  return PERIOD_H1;
   if (tf == "4h")  return PERIOD_H4;
   if (tf == "1d")  return PERIOD_D1;
   if (tf == "1w")  return PERIOD_W1;
   return PERIOD_CURRENT;
}

bool WriteHistoryFile(int slotIdx, int tfIdx, int count, const string prefix = "kandl_hist_") {
   if (slotIdx < 0 || slotIdx >= ArraySize(g_slots)) return false;
   if (!g_slots[slotIdx].resolved) return false;

   string canonical = g_slots[slotIdx].canonical;
   string tfStr = g_tfs[tfIdx];
   ENUM_TIMEFRAMES tf = ParseTf(tfStr);
   if (tf == PERIOD_CURRENT) return false;

   string broker = g_slots[slotIdx].broker;
   int digits = g_slots[slotIdx].digits;
   if (count <= 0) count = 500;
   if (count > 2000) count = 2000;

   MqlRates rates[];
   ArraySetAsSeries(rates, false); // oldest first
   int copied = CopyRates(broker, tf, 0, count, rates);
   if (copied <= 0) {
      return false;
   }

   string name = StringFormat("%s%s_%s.csv", prefix, canonical, tfStr);
   string tmp = name + ".tmp";
   int h = FileOpen(tmp, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if (h == INVALID_HANDLE) {
      h = FileOpen(name, FILE_WRITE | FILE_TXT | FILE_ANSI);
      if (h == INVALID_HANDLE) return false;
      for (int i = 0; i < copied; i++) {
         FileWriteString(h, StringFormat("%I64d,%s,%s,%s,%s,%I64d\n",
            (long)rates[i].time,
            DoubleToString(rates[i].open, digits),
            DoubleToString(rates[i].high, digits),
            DoubleToString(rates[i].low, digits),
            DoubleToString(rates[i].close, digits),
            (long)rates[i].tick_volume));
      }
      FileClose(h);
      return true;
   }

   for (int i = 0; i < copied; i++) {
      FileWriteString(h, StringFormat("%I64d,%s,%s,%s,%s,%I64d\n",
         (long)rates[i].time,
         DoubleToString(rates[i].open, digits),
         DoubleToString(rates[i].high, digits),
         DoubleToString(rates[i].low, digits),
         DoubleToString(rates[i].close, digits),
         (long)rates[i].tick_volume));
   }
   FileClose(h);
   if (!FileMove(tmp, 0, name, FILE_REWRITE)) {
      FileDelete(tmp);
      return false;
   }
   return true;
}

void SyncHistoryQueue(bool forceAll) {
   int written = 0;
   int pending = 0;
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) {
         pending += 8;
         continue;
      }
      for (int t = 0; t < 8; t++) {
         if (!forceAll && g_slots[i].histOk[t]) continue;
         if (WriteHistoryFile(i, t, InpInitialBars)) {
            g_slots[i].histOk[t] = true;
            written++;
         } else {
            pending++;
         }
      }
   }
   if (written > 0) {
      PrintFormat("[KandlBridge] Synced %d history files (%d pending).", written, pending);
   }
}

void SyncRecentBars(int recentCount = 5) {
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) continue;
      for (int t = 0; t < 8; t++) {
         if (!g_slots[i].histOk[t]) continue;
         WriteHistoryFile(i, t, recentCount, "kandl_recent_");
      }
   }
}

bool PollTicks() {
   bool changed = false;
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) continue;
      MqlTick tick;
      if (!SymbolInfoTick(g_slots[i].broker, tick)) continue;
      if (tick.bid <= 0 || tick.ask <= 0) continue;

      if (tick.bid == g_slots[i].lastBid &&
          tick.ask == g_slots[i].lastAsk &&
          tick.time_msc == g_slots[i].lastTimeMsc) {
         continue;
      }

      g_slots[i].lastBid = tick.bid;
      g_slots[i].lastAsk = tick.ask;
      g_slots[i].lastTimeMsc = tick.time_msc;
      changed = true;
   }
   return changed;
}

//+------------------------------------------------------------------+
//| Lifecycle                                                        |
//+------------------------------------------------------------------+
int OnInit() {
   g_lastAccount = AccountInfoInteger(ACCOUNT_LOGIN);
   g_lastServer = AccountInfoString(ACCOUNT_SERVER);
   DumpAllSymbols();
   InitSymbols();
   WriteStatusFile();
   SyncHistoryQueue(true);
   WriteQuotesFile();
   g_lastRetryCheck = TimeLocal();
   g_lastHeartbeat = TimeLocal();
   g_lastHistoryRefresh = TimeLocal();
   g_lastRecentRefresh = TimeLocal();
   EventSetMillisecondTimer(MathMax(50, InpPollMs));
   PrintFormat("[KandlBridge] v1.11 atomic file transport active (investor-safe).");
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason) {
   EventKillTimer();
}

void OnTick() {
   if (PollTicks()) WriteQuotesFile();
}

void OnTimer() {
   if (PollTicks()) WriteQuotesFile();

   datetime now = TimeLocal();

   // Detect account/server switch at runtime
   long curAccount = AccountInfoInteger(ACCOUNT_LOGIN);
   string curServer = AccountInfoString(ACCOUNT_SERVER);
   if (curAccount != g_lastAccount || curServer != g_lastServer) {
      g_lastAccount = curAccount;
      g_lastServer = curServer;
      PrintFormat("[KandlBridge] Account change detected (%I64d @ %s) — re-resolving.", curAccount, curServer);
      DumpAllSymbols();
      InitSymbols();
      WriteStatusFile();
      SyncHistoryQueue(true);
      WriteQuotesFile();
      g_lastHistoryRefresh = now;
      g_lastRecentRefresh = now;
   }

   // Retry unresolved symbols & incomplete history exports
   if (now - g_lastRetryCheck >= MathMax(2, InpReconnectSec)) {
      g_lastRetryCheck = now;
      RetryUnresolvedSymbols();
      SyncHistoryQueue(false);
   }

   // Lightweight status heartbeat so Hub knows EA is alive even during market close
   if (now - g_lastHeartbeat >= MathMax(2, InpHeartbeatSec)) {
      g_lastHeartbeat = now;
      WriteStatusFile();
   }

   // Lightweight recent-bar sync (latest 5 bars) to keep live wicks & exact tick_volume faithful to MT5
   if (InpRecentRefreshSec > 0 && now - g_lastRecentRefresh >= MathMax(5, InpRecentRefreshSec)) {
      g_lastRecentRefresh = now;
      SyncRecentBars(5);
   }

   // Periodic full history refresh to heal any missed candles
   if (now - g_lastHistoryRefresh >= MathMax(30, InpHistoryRefreshSec)) {
      g_lastHistoryRefresh = now;
      g_lastRecentRefresh = now;
      SyncHistoryQueue(true);
   }
}
//+------------------------------------------------------------------+
