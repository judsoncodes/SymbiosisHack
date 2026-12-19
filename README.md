# SymbiosisHack

A Vite + React frontend in `client/` and a Node + Express API in `server/`.

## Run the historical demo

Use the [demo setup guide](docs/milestone4_demo.md) for the required Node.js and Python versions, the local model and replay files, and Windows startup. After setup, run `.\scripts\start_demo.bat` and open <http://127.0.0.1:5173/>.

**Model B replay** displays the **Double-trigger forecast (next 10 minutes)** on selected historical RAMIC-I v3.0 excerpts. The frozen LightGBM model achieved **AUROC 0.808** (95% CI 0.771–0.834) on 30 scored held-out patients. Absolute SpO₂ is excluded from its inputs. The evaluation used ten-minute bins, so event-onset lead time was unavailable. React presents the response from FastAPI through Express, with the observed data status and non-causal feature contributions. See the [archived results](docs/milestone3_results.md#6-locked-test-set-results).

**Model A (desaturation forecasting)** — retrospective validation in progress. The proposed feature set excludes absolute SpO₂ and uses SpO₂ slope and change. See the [feature definitions](docs/milestone2_data.md) and [cohort review](docs/milestone3_results.md#12-model-a-recommendation).

**Home** displays VitalDB measurements. **ICU recordings** displays a separate RAMIC-I recording and its published algorithm-derived counts. **Bench demo** uses synthetic flow and pressure waveforms. **Bedside monitor** shows simulated observations and can display the optional bench telemetry feed.

**This is a retrospective research prototype, not a medical device. It does not replace clinical judgement, certified alarms, or ventilator safety systems.**

The [RAMIC-I v3.0 release](https://doi.org/10.34810/DATA2509) by Santos Pulp?n et al. supplies the retrospective ICU summaries and annotations under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [VitalDB Open Dataset](https://vitaldb.net/docs/?documentId=OpenDataset%2FOverview.md) supplies the retrospective surgical recordings. The dashboard shows derived excerpts in source-relative or shifted time.

The earlier 30-minute RAMIC-I experiment and legacy VitalDB score remain in project research code. The optional bench firmware can use the legacy `GET /risk?compact=1` output for its demonstration LED and buzzer. That path is separate from Model B and is disabled by the jury-demo launcher. The Model B ESP32 endpoint validates observation packets. A physical sensor-to-model pipeline remains unverified.

## Redesigned interface

The landing page (`/`), **Replay** (`/#replay`), **Ward console** (`/#dashboard`) and **Model card** (`/#about`) use a shared design system in `client/src/design/` (tokens, components, dark and light themes) and `client/src/vx/` (pages). Run `npm run dev` in `client/` and open `/styleguide.html` to see every token and component state. The earlier dashboard remains at `/#dashboard-classic`, and the earlier home monitor at `/#live`. Add teammates to `client/src/vx/team.js`.

## Ventilation model and recordings

- [The Python trainer](client/scripts/train_ventilation.py) fits gradient-boosted decision stumps to breath-rate change, tidal-volume change, and residual expiratory flow, then exports the browser's JSON model. It uses the Python standard library and calls Node.js for the waveform and feature code shared by the dashboard. The rule baseline uses the same features. The built-in training and holdout sets use separate runs from the same simulator.
- On the synthetic holdout, gradient boosting detected all 12 scripted ventilation changes with a median delay of 14 seconds after the change and zero false alerts across six steady runs. Absolute SpO₂ is excluded from the model inputs. See the [saved bench results](client/src/generated/ventilation-model.json).
- Use **Download synthetic waveform** for a ready-to-import sample. **Import waveform CSV** reads an ascending `t_ms` column and calibrated signed `flow_lpm`. Use positive flow for inspiration and negative flow for expiration. Optional columns are `pressure_cmh2o` and `spo2_pct`. Rebase timestamps to the start of the clip and leave unavailable values blank. Playback and breath export work on imported clips. Model scoring is available on the supplied synthetic scenarios.
- For an actual recorded waveform, start with the [CCVW-ICU dataset](https://doi.org/10.57760/sciencedb.26222). Its [data descriptor](https://www.nature.com/articles/s41597-025-06364-z) lists the patient waveform workbooks. Export a short section of a waveform sheet, check the flow units and direction, convert timestamps to milliseconds, and rename the columns to the import format.

Retrain the demo from the project root with Python 3.10 or later.

```powershell
python client/scripts/train_ventilation.py
```

If Windows resolves `python` to the Microsoft Store alias, use the full path to your installed `python.exe`. The bedside replay CSV contains summaries and scripted events. The trainer needs calibrated flow waveforms to compute its inputs.

### Train on labeled bench recordings

Put independent waveform CSVs and a manifest in a local `data/` folder. Files are relative to the manifest. Each split needs regular and changed runs. Use `null` for a steady run and use the timestamp of the deliberate change for a changed run. Record at least four usable baseline breaths and enough samples for usable breaths more than ten seconds after the change.

```json
[
  {"id": "steady-train-1", "file": "steady-train-1.csv", "split": "train", "change_ms": null},
  {"id": "change-train-1", "file": "change-train-1.csv", "split": "train", "change_ms": 32000},
  {"id": "steady-test-1", "file": "steady-test-1.csv", "split": "holdout", "change_ms": null},
  {"id": "change-test-1", "file": "change-test-1.csv", "split": "holdout", "change_ms": 35000}
]
```

```powershell
python client/scripts/train_ventilation.py --manifest data/bench-manifest.json --output data/bench-model.json
```

The bench command writes a separate model and leaves the synthetic dashboard demo available. The four manifest entries illustrate the format. Capture multiple runs per scenario for evaluation. Public clinical waveforms support waveform playback and feature checks. Patient-level prediction would require independently labeled clinical outcomes and a separate evaluation design.

## Connect the ESP32 bench feed

Copy `server/.env.example` to `server/.env`, set `ENABLE_BENCH_TELEMETRY=true`, and choose a value for `BENCH_TELEMETRY_KEY`. Start the API in a second terminal.

```sh
cd server
npm ci
npm start
```

Join the laptop and ESP32 to the same Wi-Fi network. Send JSON to `http://<laptop-LAN-IP>:5000/readings` with `Content-Type: application/json` and the configured key in the `X-Telemetry-Key` header. Open **Bench telemetry** in the dashboard. Vite proxies the local API by default. For a different API URL, set `VITE_API_URL` in `client/.env` and ensure `CORS_ORIGINS` includes the dashboard origin.

```json
{
  "device_id": "bench-01",
  "session_id": "run-001",
  "sequence": 1,
  "samples": [
    {"sensor": "imu", "t_ms": 5000, "gx_dps": 0.41, "gy_dps": 0.12, "gz_dps": 0.02, "ax_g": 0.06, "ay_g": 0.02, "az_g": 0.99},
    {"sensor": "pulse_ox", "t_ms": 5000, "pulse_bpm": 78, "spo2_pct": 97, "valid": true},
    {"sensor": "environment", "t_ms": 5000, "ambient_pressure_hpa": 1013.25, "sensor_temp_c": 27.5}
  ]
}
```

- Use the ESP32 capture time in milliseconds from the start of the session. Use a new session ID on restart and increment the sequence per packet.
- Keep the raw motion axes. If the firmware produces an estimated respiratory rate, include `rr_breaths_min` in an IMU sample. If it provides a dedicated acceleration-derived motion trace, send `motion_g`.
- Send `valid: false` when a sensor reports unusable data. A field whose estimate is unavailable can be `null`. To send optional bench pressure, use sensor `pressure` with `pressure_cmh2o` after calibration.
- Send calibrated signed bench airflow as sensor `flow` with `flow_lpm`. Open **Bedside monitor → Bench telemetry → Flow** to inspect incoming samples. The **Pressure** tab displays the optional calibrated pressure waveform.
- Use a trusted bench network and synthetic identifiers. The receiver keeps a bounded in-memory history and resets it on restart. The bench view flags connection and signal issues. The simulated bedside replay demonstrates local alerts.

The API health check remains available at `/` and `/health`. Keep local credentials in ignored `.env` files. See [Deployment](DEPLOYMENT.md) for branch and service settings.
