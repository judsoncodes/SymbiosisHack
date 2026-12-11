# VYRA jury demonstration

Start the local demo with `scripts\start_demo.bat` and open the dashboard. Verify the replay patient list before the presentation. Use P001, the first of the three selected RAMIC-I historical illustrations.

| Time | What to show | What to say |
| --- | --- | --- |
| 0:00–0:30 | Open Home. Point to the VitalDB recording label and the **No validated model** panel. | “We are studying one specific patient–ventilator asynchrony pattern called double-triggering. It can appear as two ventilator breaths in quick succession. The project shows a retrospective forecast for that pattern. Respiratory deterioration is a separate research question.” |
| 0:30–1:00 | Select **Open Model B replay**, choose a demo operator, and show the Model B heading. | “RAMIC-I provides historical ten-minute summaries and algorithm-derived annotations. A frozen LightGBM model uses four features from the previous completed interval. FastAPI returns the forecast through Express and React displays it.” |
| 1:00–2:00 | Select **P001** and set speed to **0.5×**. Press **Play**. Pause on observation 1 to show the gap, then resume and pause on observation 3 to show the scored result. Scroll to the contributions and prediction history. | “The forecast covers the next ten minutes. The first opportunity has missing data and shows no probability. At the third observation the forecast is 53.91%, above the frozen 45.76% threshold, so the replay flags it. The contribution table explains how the inputs moved the model score. It does not establish a clinical cause.” |
| 2:00–2:30 | Point to **Raw measurements and data status**. Show the missing interval in **Prediction history** and the **No validated model** panel. | “These are historical bin summaries and algorithm-derived counts. The clock is shifted research time. Missing data stay missing. The ESP32 intake accepts validated packet formats. Physical sensing has yet to supply the model's required live features.” |
| 2:30–3:00 | Point to the archived false-alert rate and close on the Model B heading. | “On the locked research evaluation, Model B had average precision of 0.677, sensitivity of 50.4%, and 10.76 false alerts per scored patient-day against a research budget of eight. This is a retrospective research prototype, not a medical device. It does not replace clinical judgement, certified alarms, or ventilator safety systems.” |

If playback passes observation 3, select **Reset** and replay at 0.5×. Each scored example is the output of the running service on a recorded interval. The archived performance figures come from [Milestone 3](milestone3_results.md).

## Backup plan

| Failure | Action |
| --- | --- |
| FastAPI fails to start | Use the launcher's terminal and check `127.0.0.1:8001/ready`. Verify the files listed in the [setup guide](milestone4_demo.md). Switch to the captured walkthrough if startup cannot be restored promptly. |
| Browser cannot connect | Check `127.0.0.1:5173/api/model-b/ready` and confirm the launcher is using the displayed frontend port. Use the local screenshots if the browser remains unavailable. |
| Replay tables or model artifact are unavailable | Use the screenshot walkthrough and state that the recorded inference service is unavailable on this machine. Obtain the exact files from the verified milestone workspace before the next run. |
| Dependency problem | Use the prepared audit machine or the screenshot walkthrough. Record the failing package or version and repair the isolated environment after the presentation. |

## Screenshot checklist

Bring local copies from `data/data_pipeline/final_demo/`. Introduce each image as a browser capture taken during the audit.

- `landing-desktop.png` shows the main dashboard and the replay entry.
- `model-b-replay-desktop.png` shows Model A's **No validated model** status, an actual Model B probability and threshold, and recorded measurements.
- `replay-evidence-full.png` includes prediction history, unavailable intervals, the full contribution table, the source-status panel, and the archived false-alert rate.
- `replay-disconnected.png` shows the service-outage banner, disabled playback, and the unavailable current forecast.
