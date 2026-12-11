// ESP32 bench telemetry example for the archived VitalDB research scorer.
//
// Streams to the API (POST /readings):
//   flow      Sensirion SFM3300 inline flow sensor (I2C 0x40)      -> breath RR, Vt, MV on the server
//   pressure  airway pressure transducer on an ADC pin (calibrate!)  -> peak pressure
//   pulse_ox  MAX30102 (SparkFun MAX3010x library)                  -> SpO2, HR
//   capno     sidestream CO2 module on UART2 (optional, set HAS_CAPNO)
// Polls GET /risk?compact=1 and drives a green/amber/red LED + buzzer.
//
// Libraries: "SparkFun MAX3010x Pulse and Proximity Sensor Library", "ArduinoJson" (v7).
// NOT a medical device. Never connect to a patient circuit without clinical engineering approval.

#include <WiFi.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <ArduinoJson.h>
#include "MAX30105.h"
#include "spo2_algorithm.h"

// ------------------------------------------------------------------ settings
const char* WIFI_SSID = "YOUR_WIFI";
const char* WIFI_PASS = "YOUR_PASSWORD";
const char* API_BASE = "http://192.168.1.50:5000";   // laptop LAN IP running `npm start` in server/
const char* TELEMETRY_KEY = "same-as-BENCH_TELEMETRY_KEY";
const char* DEVICE_ID = "bed-01";

#define HAS_FLOW 1
#define HAS_PRESSURE 1
#define HAS_PULSE_OX 1
#define HAS_CAPNO 0

const int PIN_PRESSURE = 34;     // ADC1 pin
const float PRESSURE_OFFSET_V = 0.50;   // sensor output at 0 cmH2O  (calibrate against a manometer)
const float PRESSURE_CMH2O_PER_V = 25.0; // sensitivity              (calibrate)
const int PIN_LED_R = 25, PIN_LED_G = 26, PIN_LED_B = 27, PIN_BUZZER = 14;
const int CAPNO_RX = 16, CAPNO_TX = 17;

const uint32_t FLOW_PERIOD_MS = 20;     // 50 Hz waveform
const uint32_t SEND_PERIOD_MS = 1000;   // one packet per second
const uint32_t RISK_PERIOD_MS = 5000;   // poll the score every 5 s
const int MAX_SAMPLES = 200;

// ------------------------------------------------------------------ state
MAX30105 pulseOx;
JsonDocument packet;
JsonArray samples;
String sessionId;
uint32_t sequence = 0, sessionStart = 0, lastFlow = 0, lastSend = 0, lastRisk = 0;
uint32_t irBuffer[100], redBuffer[100];
int pulseIndex = 0;

uint32_t now_ms() { return millis() - sessionStart; }

void resetPacket() {
  packet.clear();
  packet["device_id"] = DEVICE_ID;
  packet["session_id"] = sessionId;
  samples = packet["samples"].to<JsonArray>();
}

// ------------------------------------------------------------------ sensors
bool sfmStart() {
  Wire.beginTransmission(0x40);
  Wire.write(0x10); Wire.write(0x00);            // start continuous measurement
  return Wire.endTransmission() == 0;
}

bool sfmRead(float& flowLpm) {
  if (Wire.requestFrom(0x40, 3) != 3) return false;
  uint16_t raw = (Wire.read() << 8) | Wire.read();
  Wire.read();                                   // CRC (ignored in this prototype)
  flowLpm = (raw - 32768.0f) / 120.0f;           // SFM3300: offset 32768, scale 120 per slm
  return true;
}

float readPressure() {
  float volts = analogReadMilliVolts(PIN_PRESSURE) / 1000.0f;
  return (volts - PRESSURE_OFFSET_V) * PRESSURE_CMH2O_PER_V;
}

void addSample(const char* sensor, std::function<void(JsonObject)> fill) {
  if (samples.size() >= MAX_SAMPLES) return;
  JsonObject sample = samples.add<JsonObject>();
  sample["sensor"] = sensor;
  sample["t_ms"] = now_ms();
  fill(sample);
}

void pollPulseOx() {
  pulseOx.check();
  while (pulseOx.available()) {
    redBuffer[pulseIndex] = pulseOx.getFIFORed();
    irBuffer[pulseIndex] = pulseOx.getFIFOIR();
    pulseOx.nextSample();
    if (++pulseIndex == 100) {
      int32_t spo2, heartRate; int8_t spo2Valid, hrValid;
      maxim_heart_rate_and_oxygen_saturation(irBuffer, 100, redBuffer, &spo2, &spo2Valid, &heartRate, &hrValid);
      bool finger = irBuffer[99] > 50000;
      addSample("pulse_ox", [&](JsonObject s) {
        s["valid"] = finger && spo2Valid && hrValid;
        if (finger && spo2Valid) s["spo2_pct"] = spo2; else s["spo2_pct"] = nullptr;
        if (finger && hrValid) s["pulse_bpm"] = heartRate; else s["pulse_bpm"] = nullptr;
      });
      // keep the last 75 samples, collect 25 new ones (about 1 s at 25 Hz)
      memmove(redBuffer, redBuffer + 25, 75 * sizeof(uint32_t));
      memmove(irBuffer, irBuffer + 25, 75 * sizeof(uint32_t));
      pulseIndex = 75;
    }
  }
}

#if HAS_CAPNO
// Replace with your module's protocol. Many modules print "EtCO2=38" lines.
void pollCapno() {
  while (Serial2.available()) {
    String line = Serial2.readStringUntil('\n');
    int at = line.indexOf("EtCO2=");
    if (at >= 0) {
      float etco2 = line.substring(at + 6).toFloat();
      addSample("capno", [&](JsonObject s) { s["etco2_mmhg"] = etco2; });
    }
  }
}
#endif

// ------------------------------------------------------------------ network
void sendPacket() {
  if (samples.size() == 0 || WiFi.status() != WL_CONNECTED) { resetPacket(); return; }
  packet["sequence"] = ++sequence;
  String body;
  serializeJson(packet, body);
  HTTPClient http;
  http.begin(String(API_BASE) + "/readings");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Telemetry-Key", TELEMETRY_KEY);
  int code = http.POST(body);
  if (code != 202 && code != 200) Serial.printf("POST /readings -> %d\n", code);
  http.end();
  resetPacket();
}

void setLed(const String& level) {
  bool red = level == "red", amber = level == "amber", green = level == "green";
  digitalWrite(PIN_LED_R, red || amber);
  digitalWrite(PIN_LED_G, green || amber);
  digitalWrite(PIN_LED_B, !(red || amber || green));   // blue = no score yet
  if (red) tone(PIN_BUZZER, 2200, 300); else noTone(PIN_BUZZER);
}

void pollRisk() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  http.begin(String(API_BASE) + "/risk?compact=1&device_id=" + DEVICE_ID);
  if (http.GET() == 200) {
    JsonDocument risk;
    if (!deserializeJson(risk, http.getString())) {
      String level = risk["level"] | "unknown";
      Serial.printf("Risk %s %.1f\n", level.c_str(), risk["score"] | -1.0);
      setLed(level);
    }
  }
  http.end();
}

// ------------------------------------------------------------------ main
void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED_R, OUTPUT); pinMode(PIN_LED_G, OUTPUT); pinMode(PIN_LED_B, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  setLed("unknown");
  Wire.begin();
  Wire.setClock(400000);
#if HAS_FLOW
  if (!sfmStart()) Serial.println("SFM3300 not found");
#endif
#if HAS_PULSE_OX
  if (pulseOx.begin(Wire, I2C_SPEED_FAST)) pulseOx.setup(60, 4, 2, 100, 411, 4096);  // 25 Hz effective
  else Serial.println("MAX30102 not found");
#endif
#if HAS_CAPNO
  Serial2.begin(9600, SERIAL_8N1, CAPNO_RX, CAPNO_TX);
#endif
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) { delay(300); Serial.print('.'); }
  Serial.printf("\nWiFi %s\n", WiFi.localIP().toString().c_str());
  sessionId = "run-" + String((uint32_t)esp_random(), HEX);   // new session each boot
  sessionStart = millis();
  resetPacket();
}

void loop() {
  uint32_t t = millis();
  if (t - lastFlow >= FLOW_PERIOD_MS) {
    lastFlow = t;
#if HAS_FLOW
    float flow;
    bool ok = sfmRead(flow);
    addSample("flow", [&](JsonObject s) { if (ok) s["flow_lpm"] = flow; else { s["valid"] = false; s["flow_lpm"] = nullptr; } });
#endif
#if HAS_PRESSURE
    float pressure = readPressure();
    addSample("pressure", [&](JsonObject s) { s["pressure_cmh2o"] = pressure; });
#endif
  }
#if HAS_PULSE_OX
  pollPulseOx();
#endif
#if HAS_CAPNO
  pollCapno();
#endif
  if (t - lastSend >= SEND_PERIOD_MS) { lastSend = t; sendPacket(); }
  if (t - lastRisk >= RISK_PERIOD_MS) { lastRisk = t; pollRisk(); }
}
