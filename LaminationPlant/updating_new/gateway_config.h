#ifndef GATEWAY_CONFIG_H
#define GATEWAY_CONFIG_H

#include <Arduino.h>
#include <Ethernet.h>
#include <Preferences.h>

#define DEFAULT_PLANT_ID     "1"
#define DEFAULT_MIN_SLAVE_ID 1
#define DEFAULT_MAX_SLAVE_ID 2
#define DEFAULT_ELM_KWH_REG  1
#define DEFAULT_WEB_PASS     "fusoems"
#define MAX_SUPPORTED_SLAVES 32

struct GatewayConfig {
  String deviceId;
  IPAddress ip;
  IPAddress gateway;
  IPAddress subnet;
  IPAddress dns;
  IPAddress remoteIp;
  uint16_t remotePort;
  uint8_t minSlaveId;
  uint8_t maxSlaveId;
  uint16_t elmKwhReg;
  String webPass;
};

extern GatewayConfig cfg;

void loadGatewayConfig();
void saveGatewayConfig();
void initWebConfig();
void handleWebConfig(const String& rtcTime, bool sdReady);
void notifyUdpSendResult(bool ok);
void handleServerDiscovery(EthernetUDP& udp, bool networkUp);

#endif
