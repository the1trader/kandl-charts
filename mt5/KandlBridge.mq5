//+------------------------------------------------------------------+
//|                                                  KandlBridge.mq5 |
//|                        KandlCharts Real-Time MT5 Socket Bridge   |
//|   Streams live ticks & historical OHLC bars to Kandl Hub via TCP |
//+------------------------------------------------------------------+
#property copyright "KandlCharts"
#property version   "1.00"
#property strict

input string   InpHubHost         = "127.0.0.1"; // Hub TCP Host
input int      InpHubPort         = 18080;       // Hub TCP Port
input string   InpBridgeToken     = "change-me-local-bridge-token"; // Auth Token (match .env BRIDGE_TOKEN)
input string   InpSymbols         = "XAUUSD,XAGUSD,EURUSD,GBPUSD,EURJPY,GBPJPY"; // Canonical Symbols
input int      InpPollMs          = 100;         // Tick Poll Interval (ms)
input int      InpInitialBars     = 500;         // Initial Bars per TF on Connect
input int      InpReconnectSec    = 5;           // Reconnect Delay (sec)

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
int        g_sock = INVALID_HANDLE;
bool       g_connected = false;
datetime   g_lastConnectAttempt = 0;
datetime   g_lastHeartbeat = 0;
string     g_rxBuffer = "";
bool       g_initialSent = false;

//+------------------------------------------------------------------+
//| Helpers                                                          |
//+------------------------------------------------------------------+
string JsonEscape(const string s) {
   string out = s;
   StringReplace(out, "\\", "\\\\");
   StringReplace(out, "\"", "\\\"");
   return out;
}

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

bool SendLine(const string line) {
   if (!g_connected || g_sock == INVALID_HANDLE) return false;
   string msg = line + "\n";
   uchar buf[];
   int len = StringToCharArray(msg, buf, 0, WHOLE_ARRAY, CP_UTF8);
   if (len <= 1) return false;
   // Exclude trailing NUL byte
   int bytesToSend = len - 1;
   int sent = SocketSend(g_sock, buf, bytesToSend);
   if (sent <= 0) {
      PrintFormat("[KandlBridge] SocketSend failed (%d), closing", GetLastError());
      CloseBridge();
      return false;
   }
   return true;
}

void CloseBridge() {
   if (g_sock != INVALID_HANDLE) {
      SocketClose(g_sock);
      g_sock = INVALID_HANDLE;
   }
   g_connected = false;
   g_initialSent = false;
   g_rxBuffer = "";
}

bool ConnectBridge() {
   datetime now = TimeLocal();
   if (now - g_lastConnectAttempt < InpReconnectSec) return false;
   g_lastConnectAttempt = now;

   CloseBridge();
   g_sock = SocketCreate();
   if (g_sock == INVALID_HANDLE) {
      PrintFormat("[KandlBridge] SocketCreate failed: %d", GetLastError());
      return false;
   }

   if (!SocketConnect(g_sock, InpHubHost, InpHubPort, 2000)) {
      int err = GetLastError();
      PrintFormat("[KandlBridge] Connect to %s:%d failed (err=%d)", InpHubHost, InpHubPort, err);
      SocketClose(g_sock);
      g_sock = INVALID_HANDLE;
      return false;
   }

   g_connected = true;
   g_lastHeartbeat = TimeLocal();
   PrintFormat("[KandlBridge] Connected to Hub %s:%d", InpHubHost, InpHubPort);
   SendHello();
   return true;
}

void SendHello() {
   string server = AccountInfoString(ACCOUNT_SERVER);
   long login = AccountInfoInteger(ACCOUNT_LOGIN);
   string company = AccountInfoString(ACCOUNT_COMPANY);

   string symsJson = "[";
   int count = 0;
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) continue;
      if (count > 0) symsJson += ",";
      symsJson += StringFormat(
         "{\"symbol\":\"%s\",\"brokerSymbol\":\"%s\",\"digits\":%d,\"tickSize\":%.10g,\"contractSize\":%.10g}",
         JsonEscape(g_slots[i].canonical),
         JsonEscape(g_slots[i].broker),
         g_slots[i].digits,
         g_slots[i].tickSize,
         g_slots[i].contractSize
      );
      count++;
   }
   symsJson += "]";

   string payload = StringFormat(
      "{\"type\":\"hello\",\"token\":\"%s\",\"account\":%I64d,\"server\":\"%s\",\"company\":\"%s\",\"symbols\":%s}",
      JsonEscape(InpBridgeToken),
      login,
      JsonEscape(server),
      JsonEscape(company),
      symsJson
   );
   SendLine(payload);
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

void SendHistoryBars(const string canonical, const string tfStr, int count, long toSec, const string reqId) {
   int idx = FindSlotByCanonical(canonical);
   if (idx < 0 || !g_slots[idx].resolved) return;

   ENUM_TIMEFRAMES tf = ParseTf(tfStr);
   if (tf == PERIOD_CURRENT) return;

   string broker = g_slots[idx].broker;
   int digits = g_slots[idx].digits;
   if (count <= 0) count = 500;
   if (count > 2000) count = 2000;

   MqlRates rates[];
   ArraySetAsSeries(rates, false); // oldest first
   int copied = 0;
   if (toSec > 0) {
      copied = CopyRates(broker, tf, (datetime)toSec, count, rates);
   } else {
      copied = CopyRates(broker, tf, 0, count, rates);
   }

   if (copied <= 0) {
      int err = GetLastError();
      PrintFormat("[KandlBridge] CopyRates(%s, %s) returned %d (err=%d)", broker, tfStr, copied, err);
      return;
   }

   // Send in chunks of 250 bars so JSON lines stay compact
   int chunk = 250;
   for (int start = 0; start < copied; start += chunk) {
      int end = MathMin(copied, start + chunk);
      string barsJson = "[";
      for (int i = start; i < end; i++) {
         if (i > start) barsJson += ",";
         barsJson += StringFormat(
            "[%I64d,%s,%s,%s,%s,%I64d]",
            (long)rates[i].time,
            DoubleToString(rates[i].open, digits),
            DoubleToString(rates[i].high, digits),
            DoubleToString(rates[i].low, digits),
            DoubleToString(rates[i].close, digits),
            (long)rates[i].tick_volume
         );
      }
      barsJson += "]";

      string msg = StringFormat(
         "{\"type\":\"bars\",\"symbol\":\"%s\",\"tf\":\"%s\",\"reqId\":\"%s\",\"final\":%s,\"bars\":%s}",
         JsonEscape(canonical),
         JsonEscape(tfStr),
         JsonEscape(reqId),
         (end >= copied ? "true" : "false"),
         barsJson
      );
      if (!SendLine(msg)) return;
   }
}

void SendInitialHistory() {
   if (g_initialSent || !g_connected) return;
   g_initialSent = true;
   string tfs[8] = {"1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"};
   for (int i = 0; i < ArraySize(g_slots); i++) {
      if (!g_slots[i].resolved) continue;
      for (int t = 0; t < 8; t++) {
         SendHistoryBars(g_slots[i].canonical, tfs[t], InpInitialBars, 0, "init");
      }
   }
   Print("[KandlBridge] Initial multi-TF history pushed to Hub.");
}

string ExtractJsonString(const string json, const string key) {
   string pat = "\"" + key + "\":\"";
   int p = StringFind(json, pat);
   if (p < 0) return "";
   p += StringLen(pat);
   int q = StringFind(json, "\"", p);
   if (q < 0) return "";
   return StringSubstr(json, p, q - p);
}

long ExtractJsonLong(const string json, const string key, long defVal = 0) {
   string pat = "\"" + key + "\":";
   int p = StringFind(json, pat);
   if (p < 0) return defVal;
   p += StringLen(pat);
   string num = "";
   int len = StringLen(json);
   while (p < len) {
      ushort c = StringGetCharacter(json, p);
      if ((c >= '0' && c <= '9') || c == '-') {
         num += ShortToString(c);
         p++;
      } else if (c == ' ') {
         p++;
      } else {
         break;
      }
   }
   if (num == "") return defVal;
   return StringToInteger(num);
}

void HandleIncomingLine(const string line) {
   if (line == "") return;
   string msgType = ExtractJsonString(line, "type");
   if (msgType == "history") {
      string sym = ExtractJsonString(line, "symbol");
      string tf = ExtractJsonString(line, "tf");
      string reqId = ExtractJsonString(line, "reqId");
      int count = (int)ExtractJsonLong(line, "count", 500);
      long toSec = ExtractJsonLong(line, "toSec", 0);
      SendHistoryBars(sym, tf, count, toSec, reqId);
   } else if (msgType == "ping") {
      SendLine("{\"type\":\"pong\"}");
   }
}

void PollIncoming() {
   if (!g_connected || g_sock == INVALID_HANDLE) return;
   uint readable = SocketIsReadable(g_sock);
   if (readable == 0) return;

   uchar buf[];
   ArrayResize(buf, MathMin((int)readable, 8192));
   int r = SocketRead(g_sock, buf, ArraySize(buf), 10);
   if (r <= 0) return;

   g_rxBuffer += CharArrayToString(buf, 0, r, CP_UTF8);
   int nl = StringFind(g_rxBuffer, "\n");
   while (nl >= 0) {
      string line = StringSubstr(g_rxBuffer, 0, nl);
      StringTrimRight(line);
      g_rxBuffer = StringSubstr(g_rxBuffer, nl + 1);
      HandleIncomingLine(line);
      nl = StringFind(g_rxBuffer, "\n");
   }
}

void PollTicks() {
   if (!g_connected) return;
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

      int d = g_slots[i].digits;
      string msg = StringFormat(
         "{\"type\":\"tick\",\"symbol\":\"%s\",\"bid\":%s,\"ask\":%s,\"ts\":%I64d}",
         JsonEscape(g_slots[i].canonical),
         DoubleToString(tick.bid, d),
         DoubleToString(tick.ask, d),
         (long)tick.time_msc
      );
      if (!SendLine(msg)) return;
   }
}

//+------------------------------------------------------------------+
//| Lifecycle                                                        |
//+------------------------------------------------------------------+
int OnInit() {
   DumpAllSymbols();
   InitSymbols();
   EventSetMillisecondTimer(MathMax(50, InpPollMs));
   ConnectBridge();
   if (g_connected) {
      SendInitialHistory();
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason) {
   EventKillTimer();
   CloseBridge();
}

void OnTick() {
   if (g_connected) {
      PollTicks();
   }
}

void OnTimer() {
   if (!g_connected) {
      if (ConnectBridge()) {
         SendInitialHistory();
      }
      return;
   }

   PollIncoming();
   PollTicks();

   datetime now = TimeLocal();
   if (now - g_lastHeartbeat >= 5) {
      g_lastHeartbeat = now;
      SendLine(StringFormat(
         "{\"type\":\"heartbeat\",\"account\":%I64d,\"ts\":%I64d}",
         AccountInfoInteger(ACCOUNT_LOGIN),
         (long)TimeCurrent() * 1000
      ));
   }
}
//+------------------------------------------------------------------+
