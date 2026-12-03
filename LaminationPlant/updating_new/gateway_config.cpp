#include "gateway_config.h"
#include <mbedtls/base64.h>

GatewayConfig cfg = {
  DEFAULT_PLANT_ID,
  IPAddress(192, 168, 0, 228),
  IPAddress(192, 168, 0, 1),
  IPAddress(255, 255, 255, 0),
  IPAddress(8, 8, 8, 8),
  IPAddress(192, 168, 0, 159),
  10011,
  DEFAULT_MIN_SLAVE_ID,
  DEFAULT_MAX_SLAVE_ID,
  DEFAULT_ELM_KWH_REG,
  DEFAULT_WEB_PASS
};

static Preferences prefs;
static EthernetServer webServer(80);

// Non-blocking HTTP state machine
static EthernetClient activeClient;
static bool          httpInProgress   = false;
static bool          httpReadingBody  = false;
static String        httpReqLine      = "";
static String        httpCurrentLine  = "";
static String        httpAuthHeader   = "";
static String        httpBody         = "";
static int           httpContentLen   = 0;
static unsigned long httpStartMs      = 0;

void loadGatewayConfig() {
  prefs.begin("ems_cfg", true);
  cfg.deviceId = prefs.getString("dev_id", cfg.deviceId);
  IPAddress parsed;
  if (parsed.fromString(prefs.getString("ip", "")))     cfg.ip = parsed;
  if (parsed.fromString(prefs.getString("gw", "")))     cfg.gateway = parsed;
  if (parsed.fromString(prefs.getString("sub", "")))    cfg.subnet = parsed;
  if (parsed.fromString(prefs.getString("dns", "")))    cfg.dns = parsed;
  if (parsed.fromString(prefs.getString("rem_ip", ""))) cfg.remoteIp = parsed;
  cfg.remotePort = prefs.getUShort("rem_port", cfg.remotePort);
  cfg.minSlaveId = prefs.getUChar("min_slv", cfg.minSlaveId);
  cfg.maxSlaveId = prefs.getUChar("max_slv", cfg.maxSlaveId);
  cfg.elmKwhReg  = prefs.getUShort("kwh_reg", cfg.elmKwhReg);
  cfg.webPass    = prefs.getString("web_pass", cfg.webPass);
  prefs.end();

  if (cfg.webPass.length() == 0) cfg.webPass = DEFAULT_WEB_PASS;
  if (cfg.minSlaveId < 1) cfg.minSlaveId = 1;
  if (cfg.maxSlaveId < cfg.minSlaveId) cfg.maxSlaveId = cfg.minSlaveId;
  if (cfg.maxSlaveId > MAX_SUPPORTED_SLAVES) cfg.maxSlaveId = MAX_SUPPORTED_SLAVES;
}

void saveGatewayConfig() {
  prefs.begin("ems_cfg", false);
  prefs.putString("dev_id", cfg.deviceId);
  prefs.putString("ip", cfg.ip.toString());
  prefs.putString("gw", cfg.gateway.toString());
  prefs.putString("sub", cfg.subnet.toString());
  prefs.putString("dns", cfg.dns.toString());
  prefs.putString("rem_ip", cfg.remoteIp.toString());
  prefs.putUShort("rem_port", cfg.remotePort);
  prefs.putUChar("min_slv", cfg.minSlaveId);
  prefs.putUChar("max_slv", cfg.maxSlaveId);
  prefs.putUShort("kwh_reg", cfg.elmKwhReg);
  prefs.putString("web_pass", cfg.webPass);
  prefs.end();
}

void initWebConfig() {
  webServer.begin();
}

static String urlDecode(const String& src) {
  String out = "";
  for (size_t i = 0; i < src.length(); i++) {
    char c = src[i];
    if (c == '+') {
      out += ' ';
    } else if (c == '%' && i + 2 < src.length()) {
      char hex[3] = { src[i + 1], src[i + 2], '\0' };
      out += (char)strtol(hex, nullptr, 16);
      i += 2;
    } else {
      out += c;
    }
  }
  return out;
}

static String getFormParam(const String& body, const String& key) {
  String prefix = key + "=";
  int start = body.indexOf(prefix);
  while (start > 0 && body[start - 1] != '&') {
    start = body.indexOf(prefix, start + 1);
  }
  if (start < 0) return "";
  start += prefix.length();
  int end = body.indexOf('&', start);
  String raw = (end < 0) ? body.substring(start) : body.substring(start, end);
  return urlDecode(raw);
}

static void resetHttpState() {
  if (activeClient) activeClient.stop();
  httpInProgress  = false;
  httpReadingBody = false;
  httpReqLine     = "";
  httpCurrentLine = "";
  httpAuthHeader  = "";
  httpBody        = "";
  httpContentLen  = 0;
}

static bool isAuthorizedRequest() {
  if (!httpAuthHeader.startsWith("Basic ")) return false;
  String b64 = httpAuthHeader.substring(6);
  b64.trim();
  unsigned char decoded[128] = {0};
  size_t outLen = 0;
  int rc = mbedtls_base64_decode(
    decoded, sizeof(decoded) - 1, &outLen,
    (const unsigned char*)b64.c_str(), b64.length()
  );
  if (rc != 0 || outLen == 0) return false;
  decoded[outLen] = '\0';
  String expected = String("admin:") + cfg.webPass;
  return String((const char*)decoded) == expected;
}

static void sendUnauthorizedResponse() {
  activeClient.println("HTTP/1.1 401 Unauthorized");
  activeClient.println("WWW-Authenticate: Basic realm=\"FUSO EMS Gateway\"");
  activeClient.println("Content-Type: text/plain");
  activeClient.println("Connection: close");
  activeClient.println();
  activeClient.println("401 Unauthorized: Admin login required.");
  resetHttpState();
}

static void sendConfigResponse(const String& rtcTime, bool sdReady) {
  if (!isAuthorizedRequest()) {
    sendUnauthorizedResponse();
    return;
  }

  if (httpReqLine.startsWith("POST /save")) {
    String devId = getFormParam(httpBody, "dev_id");
    devId.trim();
    if (devId.length() > 0) cfg.deviceId = devId;

    IPAddress parsed;
    if (parsed.fromString(getFormParam(httpBody, "ip")))     cfg.ip = parsed;
    if (parsed.fromString(getFormParam(httpBody, "gw")))     cfg.gateway = parsed;
    if (parsed.fromString(getFormParam(httpBody, "sub")))    cfg.subnet = parsed;
    if (parsed.fromString(getFormParam(httpBody, "dns")))    cfg.dns = parsed;
    if (parsed.fromString(getFormParam(httpBody, "rem_ip"))) cfg.remoteIp = parsed;

    int rPort = getFormParam(httpBody, "rem_port").toInt();
    if (rPort > 0 && rPort <= 65535) cfg.remotePort = (uint16_t)rPort;

    int minS = getFormParam(httpBody, "min_slv").toInt();
    int maxS = getFormParam(httpBody, "max_slv").toInt();
    if (minS >= 1 && minS <= MAX_SUPPORTED_SLAVES) cfg.minSlaveId = (uint8_t)minS;
    if (maxS >= cfg.minSlaveId && maxS <= MAX_SUPPORTED_SLAVES) cfg.maxSlaveId = (uint8_t)maxS;

    int kwhR = getFormParam(httpBody, "kwh_reg").toInt();
    if (kwhR >= 0 && kwhR <= 65535) cfg.elmKwhReg = (uint16_t)kwhR;

    String newPass = getFormParam(httpBody, "web_pass");
    newPass.trim();
    if (newPass.length() > 0) cfg.webPass = newPass;

    saveGatewayConfig();

    activeClient.println("HTTP/1.1 200 OK");
    activeClient.println("Content-Type: text/html");
    activeClient.println("Connection: close");
    activeClient.println();
    activeClient.print(
      "<!DOCTYPE html><html><body style='font-family:sans-serif;padding:32px;background:#f0f9ff;color:#0f172a;'>"
      "<h2>Configuration Saved!</h2>"
      "<p>Gateway <strong>" + cfg.deviceId + "</strong> is rebooting with IP <strong>" + cfg.ip.toString() + "</strong>...</p>"
      "<script>setTimeout(()=>location.href='http://" + cfg.ip.toString() + "/', 4000);</script>"
      "</body></html>"
    );
    resetHttpState();
    delay(150);
    ESP.restart();
    return;
  }

  activeClient.println("HTTP/1.1 200 OK");
  activeClient.println("Content-Type: text/html");
  activeClient.println("Connection: close");
  activeClient.println();
  activeClient.print(
    "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
    "<title>EMS Gateway Setup</title>"
    "<style>body{font-family:system-ui,sans-serif;background:#e0f2fe;margin:0;padding:24px;color:#0f172a;}"
    ".card{max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;box-shadow:0 8px 24px rgba(14,116,144,.15);}"
    "h2{margin:0 0 6px;}.sub{color:#475569;font-size:13px;margin-bottom:18px;}"
    "label{display:block;font-size:12px;font-weight:700;text-transform:uppercase;color:#475569;margin:10px 0 4px;}"
    "input{width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box;font-size:14px;}"
    ".row{display:grid;grid-template-columns:1fr 1fr;gap:12px;}"
    "button{margin-top:18px;width:100%;padding:11px;border:none;border-radius:8px;background:#0284c7;color:#fff;font-weight:700;font-size:15px;cursor:pointer;}"
    "</style></head><body><div class='card'>"
  );
  activeClient.flush();
  activeClient.print(
    "<h2>FUSO EMS Gateway Setup</h2>"
    "<div class='sub'>RTC Time: " + rtcTime + " | SD: " + String(sdReady ? "OK" : "None") + "</div>"
    "<form method='POST' action='/save'>"
    "<label>Device ID (PLANT_ID)</label><input name='dev_id' value='" + cfg.deviceId + "' required>"
    "<div class='row'><div><label>Gateway IP</label><input name='ip' value='" + cfg.ip.toString() + "' required></div>"
    "<div><label>Gateway Router</label><input name='gw' value='" + cfg.gateway.toString() + "' required></div></div>"
  );
  activeClient.flush();
  activeClient.print(
    "<div class='row'><div><label>Subnet Mask</label><input name='sub' value='" + cfg.subnet.toString() + "' required></div>"
    "<div><label>DNS Server</label><input name='dns' value='" + cfg.dns.toString() + "' required></div></div>"
    "<div class='row'><div><label>EMS Server IP</label><input name='rem_ip' value='" + cfg.remoteIp.toString() + "' required></div>"
    "<div><label>EMS UDP Port</label><input name='rem_port' type='number' value='" + String(cfg.remotePort) + "' required></div></div>"
  );
  activeClient.flush();
  activeClient.print(
    "<div class='row'><div><label>Min Slave ID</label><input name='min_slv' type='number' min='1' max='32' value='" + String(cfg.minSlaveId) + "' required></div>"
    "<div><label>Max Slave ID</label><input name='max_slv' type='number' min='1' max='32' value='" + String(cfg.maxSlaveId) + "' required></div></div>"
    "<label>Elmeasure kWh Register</label><input name='kwh_reg' type='number' value='" + String(cfg.elmKwhReg) + "' required>"
    "<label>Config Portal Password (user: admin)</label><input name='web_pass' type='password' placeholder='Leave blank to keep current'>"
    "<button type='submit'>Save &amp; Reboot Gateway</button>"
    "</form></div></body></html>"
  );
  activeClient.flush();
  delay(10);
  resetHttpState();
}

void handleWebConfig(const String& rtcTime, bool sdReady) {
  if (!httpInProgress) {
    EthernetClient incoming = webServer.available();
    if (!incoming) return;
    activeClient   = incoming;
    httpInProgress = true;
    httpStartMs    = millis();
  }

  if (!activeClient.connected() || (millis() - httpStartMs >= 1500)) {
    resetHttpState();
    return;
  }

  while (activeClient.available()) {
    char c = (char)activeClient.read();
    if (httpReadingBody) {
      if ((int)httpBody.length() < 1024) httpBody += c;
      if ((int)httpBody.length() >= httpContentLen) {
        sendConfigResponse(rtcTime, sdReady);
        return;
      }
      continue;
    }

    if (c == '\r') continue;
    if (c == '\n') {
      httpCurrentLine.trim();
      if (httpReqLine.length() == 0) {
        httpReqLine = httpCurrentLine;
      } else if (httpCurrentLine.startsWith("Content-Length:") || httpCurrentLine.startsWith("content-length:")) {
        httpContentLen = httpCurrentLine.substring(15).toInt();
      } else if (httpCurrentLine.startsWith("Authorization:") || httpCurrentLine.startsWith("authorization:")) {
        httpAuthHeader = httpCurrentLine.substring(14);
        httpAuthHeader.trim();
      } else if (httpCurrentLine.length() == 0) {
        if (httpContentLen > 0 && httpContentLen < 1024) {
          httpReadingBody = true;
        } else {
          sendConfigResponse(rtcTime, sdReady);
          return;
        }
      }
      httpCurrentLine = "";
    } else if (httpCurrentLine.length() < 256) {
      httpCurrentLine += c;
    }
  }
}

// Non-blocking EMS Server Auto-Discovery (UDP Broadcast on 255.255.255.255)
static uint8_t       udpSendFailCount    = 0;
static unsigned long lastDiscoverMs      = 0;
static bool          discoveryInProgress = false;

void notifyUdpSendResult(bool ok) {
  if (ok) {
    udpSendFailCount = 0;
  } else if (udpSendFailCount < 255) {
    udpSendFailCount++;
  }
}

void handleServerDiscovery(EthernetUDP& udp, bool networkUp) {
  if (!networkUp) return;

  bool needsDiscovery = (cfg.remoteIp == IPAddress(0, 0, 0, 0)) || (udpSendFailCount >= 3);
  if (!needsDiscovery) return;

  int pktSize = udp.parsePacket();
  if (pktSize > 0 && pktSize < 256) {
    char buf[256];
    int n = udp.read(buf, sizeof(buf) - 1);
    buf[n > 0 ? n : 0] = '\0';
    if (strstr(buf, "ems_server") != nullptr) {
      IPAddress foundIp = udp.remoteIP();
      if (foundIp != IPAddress(0, 0, 0, 0)) {
        cfg.remoteIp = foundIp;
        saveGatewayConfig();
        udpSendFailCount = 0;
        discoveryInProgress = false;
        Serial.print("[DISCOVERY] Found EMS Server at ");
        Serial.println(cfg.remoteIp);
        return;
      }
    }
  }

  unsigned long now = millis();
  if (!discoveryInProgress || (now - lastDiscoverMs >= 15000UL)) {
    lastDiscoverMs = now;
    discoveryInProgress = true;
    if (udp.beginPacket(IPAddress(255, 255, 255, 255), cfg.remotePort)) {
      udp.print("{\"type\":\"discover\",\"device\":\"");
      udp.print(cfg.deviceId);
      udp.print("\"}");
      udp.endPacket();
    }
  }
}
