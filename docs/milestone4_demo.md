# Milestone 4 — Frozen Model B replay

## Frozen artifact audit

The Milestone 3 bundle at `data/data_pipeline/milestone3/model_b/frozen_predictors.joblib` contains three comparators. The replay uses its LightGBM classifier, with SHA-256 `2d0426d740639a8adfbeb3b3a2ed7812375b9589beb700aa7b9b6050df0d3a50`. Per its frozen record, it uses raw model probability, no scaler or calibrator, and the exact alert threshold **0.457639436453126**. The development selection used seed 731, 15 leaves, 300 minimum child samples, 120 boosting rounds and a learning rate of 0.04.

The target is double-trigger presence in the upcoming ten-minute RAMIC-I bin. The ordered features are previous completed bin DT count, DT count divided by annotated breaths, annotated breath count, and the observed-breath coverage proxy capped at one. The source bin must satisfy the matched-count and coverage rules. Missing inputs are never imputed. The frozen decision is suitable only for retrospective research. The locked evaluation observed 10.76 false alerts per scored patient-day. [Training and evaluation](milestone3_results.md) · [Cohort and feature definitions](milestone2_data.md)

## 1. Architecture

React retains the existing workspace and navigation. The historical research view uses `/#risk` and labels the destination **Model B replay**. The bedside monitor, ICU recordings and bench demo keep their existing routes. Express forwards fixed local replay routes to FastAPI when enabled. FastAPI verifies and loads the trusted artifact and selected RAMIC-I data during startup, owns patient/session replay state, and returns the only Model B predictions used by the dashboard. Model A's panel displays **No validated model**.

The replay endpoint accepts a reference to one completed historical bin at a time. The service resolves actual published values on the server, calls the Milestone 2 `baseline_inputs()` implementation, then uses the frozen predictor and Milestone 3 probability transformation. The API returns a scored result only for a source bin with matched valid annotations and adequate breath coverage, and an eligible, contiguous upcoming historical interval in the same segment. An initial closed bin provides the entire ten-minute historical lookback if those conditions hold.

The retrospective eligibility check uses the saved status of the upcoming bin as hindsight metadata to suppress questionable predictions in the demonstration. Its measurements and double-trigger count are excluded from model inputs and remain undisplayed until that bin is processed as a completed observation. The request's time is the preceding bin's end. The forecast covers the next 600 seconds. Recording gaps are preserved. A new complete observed bin can support a forecast for its next contiguous bin after a gap.

## 2. Prepare a Windows checkout

Install Git, Node.js 22.12 or later with npm, and 64-bit Python 3.11. Run the following commands from the repository root once the complete demo source and files in section 6 are in place.

```powershell
git --version
node --version
npm.cmd --version
py -3.11 --version
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r server/model_b/requirements.txt
.\.venv\Scripts\python.exe -m pip check
npm.cmd --prefix client ci
npm.cmd --prefix server ci
```

Use the `npm.cmd` commands in Windows PowerShell so npm does not depend on PowerShell script execution policy. The Python launcher can be replaced by an installed Python 3.11 executable when creating `.venv`. The pinned environment includes the LightGBM 4.7.0 and scikit-learn 1.9.1 versions used to serialize the frozen artifact.

## 3. Launch the demo

```powershell
.\scripts\start_demo.bat
```

The launcher checks local files and dependencies, starts the three services, and waits for FastAPI readiness through Express and Vite. Keep its terminal open for service logs. Use Ctrl+C to stop the services it started. It returns without starting duplicates when all three configured ports already serve the replay. If only some ports are occupied, free those ports or select a separate group, for example `start_demo.bat -FrontendPort 5178 -ExpressPort 5018 -FastApiPort 8018`.

At [the local dashboard](http://127.0.0.1:5173/), select **Open Model B replay**, choose a demo operator, then choose a replay patient and press **Play**. The direct URL is [Model B replay](http://127.0.0.1:5173/#risk).

## 4. Manual startup and readiness

Use three terminals at the repository root. The jury demo uses loopback and leaves the optional legacy bench receiver disabled.

```powershell
.\.venv\Scripts\python.exe -B -m uvicorn server.model_b.app:app --host 127.0.0.1 --port 8001 --workers 1
```

```powershell
$env:PORT='5000'
$env:VYRA_EXPRESS_HOST='127.0.0.1'
$env:ENABLE_MODEL_B_REPLAY='true'
$env:ENABLE_BENCH_TELEMETRY='false'
$env:MODEL_B_PORT='8001'
npm.cmd --prefix server start
```

```powershell
$env:VITE_API_URL='/api'
npm.cmd --prefix client run dev -- --host 127.0.0.1 --port 5173
```

Check the same path used by the browser. All three readiness checks should return `status: ready` and `mode: historical_replay`.

```powershell
Invoke-RestMethod http://127.0.0.1:8001/ready
Invoke-RestMethod http://127.0.0.1:5000/model-b/ready
Invoke-RestMethod http://127.0.0.1:5173/api/model-b/ready
```

FastAPI also exposes `/health` and local OpenAPI at `/docs`. If `/health` responds but `/ready` returns 503, read the FastAPI terminal for missing files or a fingerprint mismatch. If only the browser proxy fails, check Express replay settings and the Vite `/api` proxy.

## 5. Configuration

The launcher sets the replay variables for its child processes. A local `.env` file is optional for this workflow.

| Setting | Purpose |
| --- | --- |
| `ENABLE_MODEL_B_REPLAY=true` | Enable the Express relay to FastAPI. |
| `ENABLE_BENCH_TELEMETRY=false` | Disable the separate legacy bench receiver during the jury demo. |
| `MODEL_B_PORT` | FastAPI loopback port targeted by Express. Default 8001. |
| `VYRA_EXPRESS_HOST` | Bind Express to `127.0.0.1` for local demo startup. |
| `VYRA_EXPRESS_PORT` | Override Vite's loopback Express target for an alternate demo port. Default 5000. |
| `MODEL_B_FROZEN_DIR` | Optional path to the verified Milestone 3 Model B directory. |
| `MODEL_B_PREPARED_DIR` | Optional path to the exact Milestone 2 tables and manifests. |
| `MODEL_B_RAMIC_DIR` | Optional path to the released respiratory table. |
| `VITE_API_URL=/api` | Use the same-origin Vite proxy. |

Direct FastAPI CORS allows local frontend origins on port 5173. Alternate ports work through the same-origin Express proxy. Express forwards fixed replay routes to loopback.

## 6. Install the frozen files

The final audit records which source files were missing from Git at audit time. If a clean clone has the skeleton, first obtain the complete reviewed source revision from the project owner. The source revision and the following local files are separate prerequisites.

| Checkout path | Contents |
| --- | --- |
| `data/data_pipeline/milestone3/model_b/frozen_predictors.joblib` | Exact frozen predictor bundle. |
| `data/data_pipeline/milestone3/model_b/frozen.json` | Feature order, threshold, training and input fingerprints. |
| `data/data_pipeline/milestone3/model_b/test_predictions_manifest.json` | Links the freeze record to the archived evaluation. |
| `data/data_pipeline/milestone3/model_b/locked_test_metrics.json` | Stored aggregate metrics displayed by the replay. |
| `data/data_pipeline/milestone2/model_b/decisions.parquet` | Prepared ten-minute research observations. |
| `data/data_pipeline/milestone2/model_b/features.parquet` | Frozen input fingerprint prerequisite. |
| `data/data_pipeline/milestone2/model_b/patient_splits.json` | Exact patient assignments. |
| `data/data_pipeline/milestone2/model_b/test_lock.json` | Lock paired with those assignments. |
| `data/data_pipeline/milestone2/model_b/source_manifest.json` | Fingerprint for the published respiratory table. |
| `data/ramic-i/ramic_respiratorydata.tab` | RAMIC-I v3.0 respiratory and contextual display summaries. |

The first nine files are project outputs. Request an authorized copy of exactly those files from the verified milestone workspace and keep their relative paths. No public artifact bundle has been identified. The public [RAMIC-I v3.0 release](https://doi.org/10.34810/DATA2509) provides the original [respiratory table](https://dataverse.csuc.cat/api/access/datafile/338192). Save the tab-delimited release at the path above, or copy the byte-identical table from the milestone workspace. The source-manifest hash controls compatibility.

After the files are in place, verify the predictor and start the demo.

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath data/data_pipeline/milestone3/model_b/frozen_predictors.joblib
```

Expected SHA-256 `2d0426d740639a8adfbeb3b3a2ed7812375b9589beb700aa7b9b6050df0d3a50`. FastAPI checks this digest before loading the predictor and verifies the prepared research artifacts at startup. Keep local data under ignored `data/`. Reuse the exact frozen files for the demo.

## 7. API endpoints

| Python route | Scope |
| --- | --- |
| `GET /health` | Local process health. |
| `GET /ready` | Verified frozen model and selected replay are available. |
| `GET /v1/model-b/metadata` | Target, feature order, threshold, probability mode, and locked test aggregates. |
| `GET /v1/model-b/replay` | Selected patient IDs, first completed timestamp and excerpt lengths. |
| `POST /v1/model-b/observations` | Advance one completed historical bin. |
| `POST /v1/model-b/reset` | Clear one replay patient's session cursor. |
| `POST /v1/esp32/observations` | Validate and accept a separate sensor observation. |

Send `schema_version: "ramic-replay.v1"`, `patient_id`, `session_id` and the completed bin-end `timestamp` from the catalog or the preceding API response. A scored response carries the exact probability and threshold, alert decision, contribution state and source measurements. An `insufficient_data` response carries the reason and horizon and omits prediction fields. Duplicate, skipped or out-of-order replay requests receive HTTP 409. Invalid input receives HTTP 422. A reset takes `patient_id` and `session_id`. Concurrent sessions and different patients each retain their own cursor.

### ESP32 observation v1

The JSON contract is in [esp32_observation_v1.schema.json](esp32_observation_v1.schema.json). It requires a source of `esp32`, a device ID, patient/session IDs, a timestamp with an explicit UTC offset, and one or more named signals. Each signal contains `value`, `unit` and `quality` (`valid`, `suspect`, `invalid` or `missing`). A missing value uses explicit JSON `null` with `missing` quality. Null is also accepted for an invalid reading. Numeric zero remains a numeric observation.

```json
{
  "schema_version": "esp32-observation.v1",
  "source": "esp32",
  "patient_id": "bench-example",
  "session_id": "session-01",
  "device_id": "esp32-01",
  "timestamp": "2026-12-11T10:00:00Z",
  "signals": {
    "spo2": { "value": null, "unit": "%", "quality": "missing" },
    "chest_accel_x": { "value": null, "unit": "g", "quality": "missing" }
  }
}
```

The endpoint rejects unsupported channels, conflicting units, nonfinite or malformed values, and non-increasing timestamps within a patient/session/device stream. Accepted data return HTTP 202 and `inference_status: "insufficient_data"`. Only the latest validated packet per stream is retained in process memory. Firmware can later target a separately designed transport or gateway. The existing firmware and its older Express telemetry payload stay unchanged.

| Exact Model B feature | Physical sensor mapping and availability |
| --- | --- |
| Previous 10-minute DT count | Requires a validated synchronized breath/asynchrony annotation pipeline. Chest motion and pulse oximetry alone provide neither the ventilator's trigger sequence nor a valid DT label. |
| Previous 10-minute DT fraction | Requires verified DT count and the matching annotated breath denominator for that completed bin. Both are currently unavailable from physical packets. |
| Previous 10-minute annotated breath count | Flow/pressure observations may support future segmentation after hardware calibration and validation against the reference counting method. No equivalent annotated count has been established here. |
| Previous 10-minute breath coverage proxy | Requires the synchronized respiratory-table breath count and respiratory-rate summary for the same completed bin. The frozen formula divides by respiratory rate × ten and caps at one. The source-matched eligibility and coverage rules still apply. |

SpO₂, pulse rate, calibrated airway flow/pressure and chest acceleration are transport channels. They are neither a replacement for the RAMIC-I annotation features nor direct model inputs. Existing firmware comments describe standard liters per minute for the example flow device. The new contract's `L/min` field requires matching calibrated units before a future sender maps it.

## 8. Replay selection

From locked test IDs sorted lexicographically, take the first three patients with at least 25 ordered source records and both a scorable and an unscorable forecast position among the first 24 completed bins. Use the extra source record only to determine the final historical eligibility gate. This fixed rule selected P001, P003 and P017. It uses data availability and censor status, with no ranking by predicted score or correctness. This small set is labeled **Selected test-set illustrations — not independent performance evidence.**

## 9. Replay controls and interpretation

Select a patient, then Play. Pause stops scheduling subsequent observations and Resume continues from the current cursor. Reset clears the history and starts a new session. Playback speed controls the delay between submissions. The displayed UTC clock is the source's shifted research time. Rows retain missing data and observed gaps. A pending response can finish once when Pause is pressed. Changing the patient discards old responses and starts a separate session. If the service disconnects, the page stops playback, clears the current forecast and checks readiness. After the service returns, the selected patient starts a fresh paused session.

The dashboard distinguishes recorded bin summaries and algorithm-derived annotations. The contributions are LightGBM's actual `pred_contrib` values on the raw log-odds scale. The API exposes them only if their base plus contributions matches the raw model output and its logistic transform matches the raw probability, both within `1e-9`. They are non-causal.

The displayed **10.76 false alerts per scored patient-day** comes from the frozen test evaluation, with 1,031 alerted negative bins divided by 95.78 scored patient-days. Exposure is eligible scored bins divided by 144. Consecutive alerts count separately. The selected excerpts have no new performance rate.

## 10. Testing

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s client/scripts/data_pipeline/tests -v
```

The [final audit](final_demo_audit.md) records the replay test methods that run without rescoring the locked partition. The historical Milestone 4 offline equivalence test compared 72 sequential positions, of which 52 scored and 20 were unscored. The maximum probability difference was zero at a tolerance of `1e-12`, and the largest contribution-sum residual was `4e-15`. Full replay test discovery runs that older equivalence test, which rescores eligible rows from the selected locked patients.

The [browser smoke test](../server/model_b/tests/browser_smoke.mjs) starts local FastAPI, Express, Vite and headless Chromium. Set `M4_CHROMIUM` to the installed browser executable and `M4_PYTHON` to your virtual environment's executable. Use distinct free ports with `M4_FRONTEND_PORT`, `M4_EXPRESS_PORT`, and `M4_FASTAPI_PORT` if the demo is already running. Run `node server/model_b/tests/browser_smoke.mjs` from the root. Set `M4_NAV_SCREENSHOTS` to a local output directory to save the captures.

**Original Milestone 4 browser verification passed on 11 December 2026.** Real headless Chromium loaded the existing React shell, signed into the demo workspace, and reached FastAPI readiness through Express. It verified play, pause, resume, 4× speed, deterministic reset, patient switching, the first gap and insufficient-data states, forecast history, raw values and units, contribution display, the Model A message and the 10.76 locked-test false-alert rate. The ICU recordings, bench demo and bedside monitor routes rendered successfully. The browser recorded no uncaught page exceptions. The smoke test used the existing bench telemetry flag set to false, so this check exercised navigation and rendering only for those routes. [Browser capture](../data/data_pipeline/milestone4/replay-browser.png)

## 11. Known limitations

Replay state is process-local and resets on restart. The release uses ten-minute algorithm-derived labels and shifted time, with no verified exact breath-level warning time. The ESP32 interface has schema and ordering tests using artificial transport fixtures. Physical devices, a sensor-to-feature transformation and live inference remain unverified. The frozen test exceeded its development false-alert budget. The selected replay cases cannot establish clinical utility.

## 12. Research and safety

**This is a retrospective research prototype, not a medical device. It does not replace clinical judgement, certified alarms, or ventilator safety systems.**

Model B's historical indicators forecast double-trigger presence as an offline research demonstration. The new service and proxy contain no ventilator settings, device command, bedside alarm or staff notification functions. The replay leaves existing monitoring and alarms outside its scope. Model A remains untrained for this workflow.
