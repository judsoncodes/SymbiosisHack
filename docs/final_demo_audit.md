# Final demo audit

Audit date 11 December 2026. Scope is the local VYRA retrospective research demonstration.

## 1. Executive summary

**The configured workspace runs the historical demo. The Git clone fails as a standalone demo checkout.** The only published source revision available through the local branch and remote refs, `f498c87`, contains the skeleton. The current workspace contains the replay implementation and the local artifacts it needs.

The audit retained the frozen Model B bundle, its four features, raw-probability mode, threshold, and patient split. The locked performance figures in this report are archived Milestone 3 results. The demo exercises documented excerpts through the real API. The offline equivalence test was excluded because it rescored eligible rows for the selected locked patients. No trainer or locked-set evaluation was run.

## 2. Fresh-clone setup results

| Check | Status | Result |
| --- | --- | --- |
| Independent Git clone | PASS | `git clone --no-local --branch staging <local-repository> <new-temp-directory>` gave a clean checkout of `f498c87eeb347a24709674b435e07fb1cdff1a28`. No source files or installed packages were copied from the original workspace. |
| Demo instructions and Python requirements in clone | FAIL | Both `docs/milestone4_demo.md` and `server/model_b/requirements.txt` were absent. The clone had no `data/` directory. |
| Fresh Node installs | PASS | `npm.cmd --prefix client ci` installed 20 packages and `npm.cmd --prefix server ci` installed 68 using the clone's lockfiles. |
| Fresh Python install and startup | FAIL | A new venv using Python 3.11.9 was created. `python -m pip install -r server/model_b/requirements.txt` failed with `Could not open requirements file: [Errno 2] No such file or directory`. The documented Uvicorn invocation then reported `No module named uvicorn`. |
| Fresh frontend build | PASS | `npm.cmd --prefix client run build` built the 14-module skeleton. That build contains the skeleton health view. |
| End-to-end jury application from the clone | BLOCKED | The clone needs the later source revision and the artifacts below. A successful skeleton build cannot provide the replay. |

## 3. Required files missing from Git

Every path below was absent from the audited commit. Paths are relative to the repository root. The fresh clone also has earlier tracked versions of `.gitignore`, `README.md`, `DEPLOYMENT.md`, `client/.env.example`, `client/index.html`, `client/package.json`, `client/src/main.jsx`, `client/vite.config.js`, `server/.env.example`, and `server/index.js`. Both npm lockfiles are tracked and install successfully. Obtain the corresponding reviewed source revision with its lockfiles.

| Exact missing path | Purpose | Exclusion, content, and setup | Blocks |
| --- | --- | --- | --- |
| `docs/milestone4_demo.md` | Full setup and data placement | Untracked source documentation. Obtain the reviewed revision. | Documented setup |
| `scripts/start_demo.bat` | Windows launcher | New untracked source. Obtain the reviewed revision. | One-command startup |
| `scripts/start_demo.ps1` | Launcher checks and process supervision | New untracked source. Obtain the reviewed revision. | One-command startup |
| `server/modelBProxy.js` | Express replay relay | Untracked source. Obtain the reviewed revision. | Replay |
| `server/model_b/app.py` | FastAPI entry point | Untracked source. Obtain the reviewed revision. | Replay |
| `server/model_b/frozen.py` | Artifact verification and frozen inference adapter | Untracked source. Obtain the reviewed revision. | Replay |
| `server/model_b/replay.py` | Historical loading and session cursor | Untracked source. Obtain the reviewed revision. | Replay |
| `server/model_b/schemas.py` | Request validation | Untracked source. Obtain the reviewed revision. | Replay |
| `server/model_b/requirements.txt` | Pinned direct Python packages | Untracked source. Obtain the reviewed revision. | Dependency install |
| `client/scripts/data_pipeline/pipeline_config.py` | Shared interval constants | Untracked source. Obtain the reviewed revision. | Replay |
| `client/scripts/data_pipeline/pipeline_io.py` | Artifact fingerprint helpers | Untracked source. Obtain the reviewed revision. | Replay |
| `client/scripts/data_pipeline/ramic_labels.py` | Frozen feature transformation | Untracked source. Obtain the reviewed revision. | Replay |
| `client/scripts/data_pipeline/ramic_loader.py` | Published respiratory table loading | Untracked source. Obtain the reviewed revision. | Replay |
| `client/scripts/data_pipeline/milestone3_censoring.py` | Split-manifest reader | Untracked source. Obtain the reviewed revision. | Replay |
| `client/scripts/data_pipeline/milestone3_metrics.py` | Imported by the historical model module | Untracked source. Obtain the reviewed revision. | Replay |
| `client/scripts/data_pipeline/train_milestone3_b.py` | Imported for existing scoring utilities. Startup calls those utilities. | Untracked source. Obtain the reviewed revision. | Replay |
| `client/src/ModelBReplay.jsx` | Model B view | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/modelBApi.js` | Browser API client | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/modelBReplay.css` | Replay layout | Untracked source. Obtain the reviewed revision. | Browser layout |
| `client/src/RiskMonitor.jsx` | VitalDB home view | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/RamicStudy.jsx` | Recorded ICU view | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/VentilationLab.jsx` | Synthetic bench view | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/TrendChart.jsx` | Chart rendering | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/operatorStore.jsx` | Local demo operator state | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/alertSystem.jsx` | Local simulated alert controls | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/monitoring.js` | Bedside replay reader and display helpers | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/riskFeatures.js` | Measurement units and archived bench helper | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/ventilation.js` | Existing bench waveform helpers | Untracked source. Obtain the reviewed revision. | Browser demo |
| `client/src/styles.css` | Shared dashboard style | Untracked source. Obtain the reviewed revision. | Browser layout |
| `client/src/workspace.css` | Header, workspace and mobile styling | Untracked source. Obtain the reviewed revision. | Browser layout |
| `client/src/fonts/montserrat-latin.woff2` | Locally bundled font | Untracked asset. Obtain with the font license at `client/public/fonts/OFL-Montserrat.txt`. | Frontend asset build |
| `client/public/vyra-logo.jpeg` | Header logo and favicon | Untracked project asset. Obtain the reviewed revision. | Branding and asset check |
| `respiratory-demo-replay.csv` | Simulated bedside replay fixture | Untracked simulated readings; no physical recordings. Obtain the reviewed revision. | Frontend build |
| `client/src/generated/ramic-study.json` | ICU recording view's excerpt and archival research data | Untracked derived RAMIC-I content. Obtain the reviewed demo asset via an authorized copy. | Frontend build |
| `client/src/generated/risk-replay.json` | VitalDB excerpts on Home | Untracked derived excerpts from the public research dataset. Obtain the reviewed demo asset via an authorized copy. | Frontend build |
| `client/src/generated/ventilation-model.json` | Frozen synthetic bench demonstration asset | Untracked generated simulator asset. Obtain the reviewed demo asset. | Frontend build |
| `data/data_pipeline/milestone3/model_b/frozen_predictors.joblib` | Exact predictor bundle | Intentionally ignored; serialized model, 88,119 bytes. Transfer from verified milestone workspace. | Replay readiness |
| `data/data_pipeline/milestone3/model_b/frozen.json` | Feature, threshold, and input provenance | Intentionally ignored; metadata. Transfer the exact frozen file. | Replay readiness |
| `data/data_pipeline/milestone3/model_b/test_predictions_manifest.json` | Freeze fingerprint reference | Intentionally ignored; metadata. Transfer the exact frozen file. | Replay readiness |
| `data/data_pipeline/milestone3/model_b/locked_test_metrics.json` | Archived aggregate results | Intentionally ignored; aggregate metadata. Transfer the archived file. | Replay readiness |
| `data/data_pipeline/milestone2/model_b/decisions.parquet` | Released-summary-derived decision bins | Intentionally ignored; 2,530,676 bytes of patient-level research data. Transfer the exact prepared file privately. | Replay readiness |
| `data/data_pipeline/milestone2/model_b/features.parquet` | Frozen input digest check | Intentionally ignored; 1,106,363 bytes of derived features. Transfer the exact prepared file privately. | Replay readiness |
| `data/data_pipeline/milestone2/model_b/patient_splits.json` | Archived patient assignments | Intentionally ignored; research patient codes and split metadata. Transfer the exact file privately. | Replay readiness |
| `data/data_pipeline/milestone2/model_b/test_lock.json` | Locked split record | Intentionally ignored; research lock metadata. Transfer the exact file privately. | Replay readiness |
| `data/data_pipeline/milestone2/model_b/source_manifest.json` | Respiratory source fingerprint | Intentionally ignored; provenance metadata. Transfer the exact file. | Replay readiness |
| `data/ramic-i/ramic_respiratorydata.tab` | Contextual recorded physiological summaries | Intentionally ignored; public clinical research table. Obtain the documented RAMIC-I v3 tab-delimited release or transfer the byte-identical file. | Replay readiness |

The explicitly optional legacy bench receiver also needs `server/risk.js` and `server/telemetry.js`. Its archived scorer uses `client/src/generated/risk-model.json`. These three are untracked and the jury launcher keeps bench input disabled. The old external evaluation asset `client/src/generated/risk-external.json` and archived prediction rows `data/data_pipeline/milestone3/model_b/test_predictions.parquet` are outside runtime. No separate calibration artifact is required because the verified release uses raw probability and the bundle includes the frozen feature and threshold metadata. The provenance and transfer steps are in [the setup guide](milestone4_demo.md#6-install-the-frozen-files).

## 4. Dependency and environment verification

- PASS — Node.js 24.18.0, npm 11.16.0 and 64-bit Python 3.11.9 ran the audit. The configured Node installs report React 19.3.1, Vite 8.4.2 and Express 5.3.0. The Windows `py -3.11 --version` command returned `No installed Python found!` on this machine. Creating the virtual environment with the installed Python executable succeeded. The setup guide documents that fallback.
- PASS — Installed all 11 pinned direct requirements from `server/model_b/requirements.txt` into a new local `.venv`. The sandboxed network attempt returned no package versions. The permitted network retry completed. `.\.venv\Scripts\python.exe -m pip check` reported no broken requirements. LightGBM 4.7.0 and scikit-learn 1.9.1 loaded the frozen bundle.
- PASS — The local test and launcher used the explicit loopback settings in the setup guide. Python readiness, Express relay, Vite proxy and the historical catalog returned HTTP 200 with three replay patients.
- PASS — `Get-FileHash -Algorithm SHA256 -LiteralPath data/data_pipeline/milestone3/model_b/frozen_predictors.joblib` matched the archived digest `2d0426d740639a8adfbeb3b3a2ed7812375b9589beb700aa7b9b6050df0d3a50`.

## 5. Test-suite results

Commands ran from the project root unless noted.

| Command | Status | Result |
| --- | --- | --- |
| `.\.venv\Scripts\python.exe -B -m unittest discover -s client/scripts/data_pipeline/tests -v` | PASS | 19 tests passed. Coverage includes synthetic gap handling, label boundaries, feature leakage, patient-group disjointness and lock shape. |
| Six explicitly named `ReplayTest` methods in the command below | PASS | Six tests passed covering missing data, recording gaps, sequence validation, patient and session isolation, ESP32 intake independence and missing model handling. The intentional missing-model fixture logged a server-side traceback and the API responded with the expected generic 503. Starlette emitted an httpx deprecation warning. |
| `server.model_b.tests.test_replay.ReplayTest.test_locked_examples_match_offline_features_and_scores` | BLOCKED | The test invokes `score_frame` on eligible locked-patient data before comparing to the archive. Executing it would violate the no-rescoring requirement. Its existing assertions and test source were preserved. |
| `node client/scripts/riskmodel/check_parity.mjs` | PASS | Legacy VitalDB fixture parity checked 601 exported minutes across four cases. The maximum difference from cached Python values was 0.0007 score points. This was separate from the locked RAMIC-I evaluation. |
| `node --check server/index.js`, `node --check server/modelBProxy.js`, `node --check server/telemetry.js`, `node --check server/risk.js`, `node --check server/model_b/tests/browser_smoke.mjs` | PASS | Node parsed the server modules and browser integration harness. |
| `node server/model_b/tests/browser_smoke.mjs` | PASS | The first run detected `GET /favicon.ico → 404`. Linked the existing VYRA image. After a transient readiness timeout and a screenshot capture timeout, the isolated rerun with screenshot output disabled passed the same routing, replay, network and disconnect assertions. The audit had already captured the working pages and outage. |
| Separate React/Express unit suites | UNVERIFIED | No standalone unit suites or `test` scripts were present. The Chromium integration harness exercises both applications. |

```powershell
$prefix = 'server.model_b.tests.test_replay.ReplayTest.'
$names = 'test_recorded_gap_and_ineligible_previous_bin',
    'test_missing_and_lookback_fail_closed',
    'test_duplicate_out_of_order_skipping_and_bad_timestamp',
    'test_sessions_patients_and_reset_are_isolated',
    'test_sensor_schema_and_replay_are_independent',
    'test_unavailable_model_returns_generic_readiness' | ForEach-Object { $prefix + $_ }
.\.venv\Scripts\python.exe -B -m unittest -v @names
```

## 6. Production-build results

PASS — `npm.cmd --prefix client run build` built the configured frontend with Vite 8.4.2. The separate clone build also passed for the skeleton. Express and FastAPI start directly from source and have no separate production compilation command.

## 7. Browser page-by-page verification

PASS — Chromium exercised the following views at 1366×768 and 390×844. The final run recorded zero uncaught page exceptions and zero unexpected HTTP errors. The local logo loaded and the favicon 404 was resolved. The replay readiness request returned the expected 503 during the controlled outage.

| Route | Verified behavior |
| --- | --- |
| `/` | Original VitalDB measurements, shared header, research context, no stale deterioration scores and a link to replay. |
| `/#risk` | Operator selection, historical patient catalog, real FastAPI forecast and explicit Model A status. |
| `/#icu` | Recorded RAMIC-I view with observed counts and legacy forecast values removed. |
| `/#ventilation` | Synthetic test-lung view and demo labels. |
| `/#monitor` | Simulated bedside view. Optional hardware remains outside this test. |

Refresh and Back returned the expected route and highlighted link. All headings rendered. The ready replay and home views had no document-level horizontal overflow.

## 8. Replay-control verification

PASS — Chromium exercised P001 and P003, Play, Pause, Resume, Reset, 4× speed, refreshed views, changed timestamps, prediction history and recording gaps. A reset started a new session ID and reproduced the same excerpt history. The browser test read a genuine POST response to `/api/model-b/observations`, compared its timestamp and displayed probability with the payload, and verified that the first gap had a dash for probability. This demonstration did not recalculate cohort performance.

## 9. FastAPI disconnection and recovery results

PASS — Chromium stopped its FastAPI process after pausing on a scored observation and left the browser and Express open. The proxy returned 503. The browser detected the outage on its readiness checks, disabled playback, suppressed the current probability, alert state, contributions and measurements, and kept the prior entries in **Prediction history**. Restarting FastAPI reloaded the catalog and recreated the selected patient's session at observation zero without refreshing the browser. Playback restarted only when Play was pressed. [Disconnected capture](../data/data_pipeline/final_demo/replay-disconnected.png)

## 10. Misleading-claim audit and corrections

| File | Original wording or presentation | Correction or context |
| --- | --- | --- |
| `README.md` | “Demo replay runs with the frontend alone,” “Ventilatory Failure Risk Score (real time),” “aims to warn 30–60 minutes before SpO₂ falls,” “Run it live,” and “live ESP32 feed.” | Lead with three-service historical Model B startup and the demo's limits. Describe the older scorer and transport as separate bench experiments. |
| `README.md` | The ICU recordings page “shows a recorded RAMIC-I excerpt and held-out results for the double-trigger forecast,” then the 30-minute model training and results. | The recordings page shows published summaries and algorithm-derived counts. The ten-minute forecast and locked evaluation belong to Model B replay. |
| `DEPLOYMENT.md` | “open each frontend and confirm that demo replay loads” after Vercel and Render setup. | Point the jury demo to its local React–Express–FastAPI setup. |
| `client/src/RiskMonitor.jsx` | “Risk score,” “Low score,” “High score,” “Demo alerts,” and “VitalDB research results,” with the old score, threshold and cohort metrics. | Preserve the home recordings and trends, show **No validated model**, and remove the archived score, metrics and score-driven alerts from this view. |
| `client/src/RamicStudy.jsx` | “30-minute forecast score,” “Forecast score,” “Held-out patient results,” and “Double-triggering in the next 30 minutes.” | Show recorded measurements, published algorithm-derived counts and source context. The older research artifacts remain archival. |
| `client/src/ModelBReplay.jsx` | “Research prototype using retrospective, algorithm-derived observations and annotations. This is not live sensor detection or a medical device.” | Apply the requested full disclaimer, keep the exact ten-minute Model B title, explain Model A's status and label service outages. |
| `client/src/main.jsx` | “Live feed,” “Live signal status,” “Monitor armed,” and “Live mode shows measurements and signal availability.” | Identify the optional bench feed and mark alert events as simulated. |
| `client/src/alertSystem.jsx` | “Armed for,” “Enable mobile push,” “High ventilatory failure risk,” “Notifying … Escalates in,” and “ESCALATED TO CHARGE NURSE.” | Browser and sound controls are labeled as local demo alerts. Removed the fake clinical escalation countdown and claim. |
| `client/src/VentilationLab.jsx` | “Early pattern change detected,” “Flagged … before SpO₂ drop,” and “Review airflow and tidal volume trends.” | Make the scripted event and synthetic test-lung origin explicit. |
| `client/src/riskFeatures.js`, `server/risk.js` | “Real-time Ventilatory Failure Risk Score” and “Risk model has not been trained yet.” | Mark the retained implementation as an archived legacy bench scorer. Its optional legacy output is outside jury replay. |
| `firmware/esp32_risk_monitor/esp32_risk_monitor.ino` | “ESP32 bedside module for the Ventilatory Failure Risk Score.” | Mark the sketch as optional bench telemetry. Physical verification remains outstanding. |
| `docs/milestone4_demo.md` | “Load the included workspace artifact,” and the earlier research warning. | Document the missing Git artifacts, exact local restoration steps, the full warning and the outage behavior. |
| `docs/milestone1_audit.md`, `docs/milestone2_data.md`, `docs/milestone3_results.md` | Historical legacy scoring, older conditional feasibility conclusions, and archived model metrics. | These are dated research records. Milestones 2–3 and the current demo documentation give the current Model A and Model B decisions. The Milestone 1 machine-specific path was removed. |
| `client/scripts/riskmodel/train_risk.py`, `client/scripts/riskmodel/features.py`, `client/scripts/data/download_datasets.py`, `client/src/generated/risk-model.json` | The old “Ventilatory Failure Risk Score” research name and the “Ventilatory failure proxy” definition. | Preserved as research provenance in archived code and frozen generated data. These values are outside the jury display. |
| Older screenshot artifacts under `data/data_pipeline/milestone4/` | Older home risk scores and the prior replay research banner. | Historical UI captures. Use the newly captured final-demo images for the jury. |

FastAPI metadata and responses describe the double-trigger target, retrospective mode and separate intake with insufficient inference data. Express relays fixed loopback routes. The short forecast pertains to double-trigger asynchrony. General ventilator faults, respiratory failure and clinical alarm performance remain outside the demonstrated capability.

## 11. Security and restricted-data audit

The content review covered the 13 tracked files in `f498c87`, all available branch and remote history, Git status, current source and environment templates, and local file classes. A string-pattern scan found no confirmed committed credential and no tracked patient data or waveform file. No tracked object exceeded 100 KB in the audited commit. The credential-like ignored root download-instructions file stays out of Git. Only its path and ignore status were checked. The ESP32 key fields and the Express environment template contain empty or explicit sample values.

- The project-local `.venv/`, dependency folders, scoped `.env` files and clinical research files under `data/` are ignored. The environment templates carry sample configuration. The demo launcher uses loopback and disables the optional bench receiver.
- The legacy bedside operator picker stores its demo session in browser local storage. It is a demonstration workspace selection. Keep real names, device credentials and patient identifiers out of these fields.
- The untracked workspace includes VitalDB and RAMIC-I derived excerpts, per-case review plots and a research paper PDF larger than 1 MB. Retain the research provenance and review the approved source manifest before staging. Leave raw datasets, local screenshots, model binaries, per-patient review output and the paper PDF out of a general source commit.
- RAMIC-I v3.0 and the VitalDB Open Dataset are described by their providers as public research releases under CC BY 4.0. Clinical research rows and their derived copies remain outside the demo source repository. [RAMIC-I release](https://doi.org/10.34810/DATA2509) · [VitalDB dataset terms](https://vitaldb.net/docs/?documentId=OpenDataset%2FOverview.md)
- The optional legacy bench `GET /readings` and `GET /risk` routes can expose bench payloads on the host network if manually enabled. Keep that experiment on an isolated bench network with test identifiers. The jury launcher has it disabled. A public replay deployment or security certification was outside this audit.

## 12. Windows startup script verification

PASS — From a different current directory, `start_demo.bat -FrontendPort 5179 -ExpressPort 5019 -FastApiPort 8019` loaded the isolated Python environment and started FastAPI, Express and Vite with visible output. Same-origin catalog returned HTTP 200 with three patients. Running it again on those three ports returned success and reported the already-running demo. The default jury command is `.\scripts\start_demo.bat`; alternate ports kept this audit separate from the existing user session.

PASS — The launcher returned code 1 with actionable messages for a partially occupied port group and a missing artifact directory. Stopping the audit FastAPI listener caused the launcher to exit with code 1 and close its remaining listeners.

## 13. Demo walkthrough and backup plan

[Three-minute walkthrough](demo_script.md) includes exact clicks, the archived results, the model and acquisition limits, and a screenshot fallback. Genuine Chromium captures are in `data/data_pipeline/final_demo/`. Use the [landing](../data/data_pipeline/final_demo/landing-desktop.png), [full scored replay and history](../data/data_pipeline/final_demo/replay-evidence-full.png), and [disconnected state](../data/data_pipeline/final_demo/replay-disconnected.png) as audit evidence and backup material.

## 14. Passed checks

Independent clone operation, clean clone Node dependency installation, isolated Python dependency installation in the configured workspace, two frontend builds for their distinct source trees, 19 pipeline tests, six authorized API tests, archive fixture parity, artifact readiness, one-command configured startup, browser route checks and FastAPI recovery passed.

## 15. Failed checks

The genuine clone lacks demo source instructions, Python requirements, and frozen runtime artifacts. Its Python dependency install and full FastAPI startup failed. The initial browser run found a favicon 404, corrected by reusing the VYRA logo. Two intervening attempts stopped on tool timeouts. The final browser run passed.

## 16. Unverified checks

The prohibited locked-patient offline rescore was not run. Physical ESP32 sensing, waveform-to-feature conversion, clinical alarm performance and a public rollout were not verified. Separate frontend or Express unit suites were not available.

## 17. Remaining demo blockers

A fresh clone cannot reproduce the jury demonstration. A different machine needs an approved source revision and the exact local frozen artifacts. Verify the installed interpreter and rerun the startup and browser checks on the actual presentation machine before the presentation.

## 18. Final demo-readiness recommendation

Conditional go for a local retrospective jury demonstration on the configured machine. The production build, launcher and browser checks passed there. No-go for promising a Git-only setup or staff-facing alerts. Use the archived screenshots as a fallback when a dependency, artifact or connection fails.
