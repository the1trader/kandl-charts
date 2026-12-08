//+------------------------------------------------------------------+
//|                                                  KandlBridge.mq5 |
//|                        KandlCharts Real-Time MT5 Socket Bridge   |
//|   Streams live ticks & historical OHLC bars to Kandl Hub via TCP |
//+------------------------------------------------------------------+
#property copyright "KandlCharts"
#property version   "1.00"
#property strict

input string   InpHubHost         = "127.0.0.1"; // (unused, file transport)
input int      InpHubPort         = 18080;       // (unused, file transport)
input string   InpBridgeToken     = "change-me-local-bridge-token"; // Auth Token (match .env BRIDGE_TOKEN)
input string   InpSymbols         = "XAUUSD,XAGUSD,EURUSD,GBPUSD,EURJPY,GBPJPY"; // Canonical Symbols
input int      InpPollMs          = 100;         // Tick Poll Interval (ms)
input int      InpInitialBars     = 500;         // Initial Bars per TF on Connect
input int      InpReconnectSec    = 5;           // (unused, file transport)
input int      InpHistoryRefreshSec = 300;       // History republish interval (sec)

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
};

SymbolSlot g_slots[];
bool       g_connected = true;   // file transport: always "live" once attached
datetime   g_lastConnectAttempt = 0;
datetime   g_lastHeartbeat = 0;
bool       g_initialSent = false;

//+------------------------------------------------------------------+
//| Helpers                                                          |
//+------------------------------------------------------------------+
bool IsAlphaNum(ushort c) {
   return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

string UpperStr(string s) {
   StringToUpper(s);
   return s;
}

// Return true if the broker symbol is streaming a live price (bid>0 && ask>0).
// On a given Exness account, symbols from OTHER account types exist in the list
// but do NOT stream ticks — this liveness check lets us pick the account's own
// symbol (e.g. XAUUSDz on Zero) instead of a stale twin (e.g. XAUUSD on Standard).
bool IsLive(const string symbol) {
   MqlTick t;
   if (!SymbolInfoTick(symbol, t)) return false;
   return (t.bid > 0 && t.ask > 0);
}

// Resolve canonical symbol (e.g. XAUUSD) to broker symbol (e.g. XAUUSDz on Exness Zero)
string ResolveBrokerSymbol(const string canonical) {
   string target = UpperStr(canonical);
   // 1. Direct & common Exness suffixes first, preferring the one with a live tick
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

   // 2. Fallback scan: starts with target and next char is separator or 1-char suffix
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
      // Reject crypto quote pairs like EURUSDUSDT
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

// Write the full broker symbol list to MQL5/Files/kandl_symbols.txt so the
// exact Exness naming (and any wrong mapping) can be inspected from disk.
void DumpAllSymbols() {
   int total = SymbolsTotal(false);
   int h = FileOpen("kandl_symbols.txt", FILE_WRITE | FILE_TXT | FILE_ANSI);
   if (h == INVALID_HANDLE) {
      Print("[KandlBridge] Could not open kandl_symbols.txt for writing");
      return;
   }
   FileWrite(h, "KandlBridge symbol dump");
   FileWrite(h, StringFormat("Server: %s", AccountInfoString(ACCOUNT_SERVER)));
   FileWrite(h, StringFormat("Login: %I64d", AccountInfoInteger(ACCOUNT_LOGIN)));
   FileWrite(h, StringFormat("Total symbols: %d", total));
   for (int i = 0; i < total; i++) {
      FileWrite(h, StringFormat("%d: %s", i, SymbolName(i, false)));
   }
   FileClose(h);
   PrintFormat("[KandlBridge] Dumped %d symbols to MQL5/Files/kandl_symbols.txt", total);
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
      if (g_slots[idx].resolved) {
         g_slots[idx].digits = (int)SymbolInfoInteger(broker, SYMBOL_DIGITS);
         g_slots[idx].tickSize = SymbolInfoDouble(broker, SYMBOL_TRADE_TICK_SIZE);
         if (g_slots[idx].tickSize <= 0) g_slots[idx].tickSize = SymbolInfoDouble(broker, SYMBOL_POINT);
         g_slots[idx].contractSize = SymbolInfoDouble(broker, SYMBOL_TRADE_CONTRACT_SIZE);
         PrintFormat("[KandlBridge] Mapped %s -> %s (digits=%d, tickSize=%.6f)",
                     sym, broker, g_slots[idx].digits, g_slots[idx].tickSize);
      } else {
         PrintFormat("[KandlBridge] WARNING: Could not resolve symbol %s", sym);
      }
   }
}

//+------------------------------------------------------------------+
//| File transport                                                   |
//|                                                                  |
//| Investor (read-only) logins are NOT allowed to call Socket*  —    |
//| the terminal returns error 4014 (ERR_FUNCTION_NOT_ALLOWED).      |
//| Reading market data and writing files is still permitted, so we   |
//| publish quotes/history into MQL5/Files and let the Kandl Hub      |
//| tail them. Nothing here can trade; the terminal stays read-only.  |
//+------------------------------------------------------------------+
bool WriteTextFile(const string name, const string content) {
   int h = FileOpen(name, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if (h == INVALID_HANDLE) {
      PrintFormat("[KandlBridge] FileOpen(%s) failed: %d", name, GetLastError());
      return false;
   }
   FileWriteString(h, content);
   FileClose(h);
   return true;
}

void WriteStatusFile() {
   string s = "";
   s += StringFormat("account=%I64d\n", AccountInfoInteger(ACCOUNT_LOGIN));
   s += StringFormat("server=%s\n", AccountInfoString(ACCOUNT_SERVER));
   s += StringFormat("company=%s\n", AccountInfoString(ACCOUNT_COMPANY));
   s += StringFormat("updated=%I64d\n", (long)TimeLocal());
   s += StringFormat("terminal=%I64d\n", (long)TimeCurrent());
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
   WriteTextFile("kandl_status.txt", s);
}

// Overwrite the quote snapshot. Lines: SYMBOL|bid|ask|time_msc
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
   if (live > 0) WriteTextFile("kandl_quotes.txt", s);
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

int FindSlotByCanonical(const string canonical) {
   string u = UpperStr(canonical);
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (UpperStr(g_slots[i].canonical) == u) return i;
   }
   return -1;
}

// Write one OHLC file per symbol/timeframe: kandl_hist_<SYMBOL>_<TF>.csv
// Row format: time,open,high,low,close,volume  (oldest first)
bool WriteHistoryFile(const string canonical, const string tfStr, int count) {
   int idx = FindSlotByCanonical(canonical);
   if (idx < 0 || !g_slots[idx].resolved) return false;

   ENUM_TIMEFRAMES tf = ParseTf(tfStr);
   if (tf == PERIOD_CURRENT) return false;

   string broker = g_slots[idx].broker;
   int digits = g_slots[idx].digits;
   if (count <= 0) count = 500;
   if (count > 2000) count = 2000;

   MqlRates rates[];
   ArraySetAsSeries(rates, false); // oldest first
   int copied = CopyRates(broker, tf, 0, count, rates);
   if (copied <= 0) {
      PrintFormat("[KandlBridge] CopyRates(%s, %s) returned %d (err=%d)",
                  broker, tfStr, copied, GetLastError());
      return false;
   }

   string name = StringFormat("kandl_hist_%s_%s.csv", canonical, tfStr);
   int h = FileOpen(name, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if (h == INVALID_HANDLE) {
      PrintFormat("[KandlBridge] FileOpen(%s) failed: %d", name, GetLastError());
      return false;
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
   return true;
}

void WriteAllHistory() {
   string tfs[8] = {"1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"};
   int written = 0;
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) continue;
      for (int t = 0; t < 8; t++) {
         if (WriteHistoryFile(g_slots[i].canonical, tfs[t], InpInitialBars)) written++;
      }
   }
   PrintFormat("[KandlBridge] Published %d history files to MQL5/Files.", written);
}

void SendInitialHistory() {
   if (g_initialSent) return;
   g_initialSent = true;
   WriteStatusFile();
   WriteAllHistory();
   WriteQuotesFile();
}

// Returns true when at least one symbol produced a fresh tick.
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
   DumpAllSymbols();
   InitSymbols();
   EventSetMillisecondTimer(MathMax(50, InpPollMs));
   PrintFormat("[KandlBridge] File transport active (investor-safe, no sockets).");
   SendInitialHistory();
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason) {
   EventKillTimer();
   WriteStatusFile();
}

void OnTick() {
   if (PollTicks()) {
      WriteQuotesFile();
   }
}

void OnTimer() {
   if (PollTicks()) {
      WriteQuotesFile();
   }

   datetime now = TimeLocal();
   // Refresh history + status every InpHistoryRefreshSec so gaps are healed.
   if (now - g_lastHeartbeat >= MathMax(30, InpHistoryRefreshSec)) {
      g_lastHeartbeat = now;
      WriteStatusFile();
      WriteAllHistory();
   }
   g_connected = true;
}
//+------------------------------------------------------------------+
