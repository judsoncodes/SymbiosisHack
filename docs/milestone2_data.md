# Milestone 2 — Data preparation

## 1. Milestone 1 findings used

The [audit](milestone1_audit.md) verified 6,388 VitalDB cases from 6,090 subjects, a typical 2-second SpO₂ cadence, 11 locally unreadable raw-track directories, case phase fields, and no reliable extubation timestamp. It also verified 155 RAMIC-I patients and released double-trigger counts at ten-minute resolution. The earlier VitalDB event totals used a one-second grid and bounded carry-forward. This milestone uses native observations and a new event ledger.

## 2. Files added

- [Data-pipeline package](../client/scripts/data_pipeline/) contains settings, independent VitalDB and RAMIC-I entry points, grouped splitting, provenance helpers and tests. [Legacy scan and aggregation scripts](../client/scripts/data_pipeline/legacy_audit/) were copied byte-for-byte. They provide audit history, with the original time-grid behavior intact.
- Local outputs are under [Model A](../data/data_pipeline/milestone2/model_a/) and [Model B](../data/data_pipeline/milestone2/model_b/), both covered by the repository's `/data/` ignore rule. Model A contains a track manifest, the event ledger and constituents, observation and quality intervals, decisions, features, checkpoints, split manifests and summaries. Model B contains decisions, features, source and split manifests, and summaries. The [output manifest](../data/data_pipeline/milestone2/output_manifest.json) records file digests and verification.

## 3. Data extraction methodology

VitalDB uses the local `cases.csv`, `trks.csv` and native numeric CSVs to preserve case-relative seconds and subject IDs. The track manifest records original units, converted units, input SHA-256, row counts, original timestamp ranges within the case, cadence, source availability, duplicate/conflicting timestamps, out-of-case records, and invalid or implausible values. Agreed duplicate times are coalesced in the working view with counts preserved. Conflicting values become unavailable at that time. Source files remain the raw observations. The canonical working view and quality mask stay separate from the raw CSVs. Label coverage uses intervals between admissible native readings. The features and decisions in separate Parquet files share `caseid`, `subjectid` and `decision_s`. [VitalDB track structure and timestamps](https://vitaldb.net/dataset/?query=api)

## 4. Event definition

The outcome is SpO₂ <90% for at least 60 seconds between the first and last actual low readings of a consecutive run. A finite value outside 50–100% or a missing value breaks the run. Adjacent low readings can support the elapsed span only when at most 6 seconds apart, about three nominal sampling intervals. Runs that separately reach 60 seconds are merged when the gap is <900 seconds. A gap of exactly 900 seconds separates episodes.

## 5. Strict and lenient quality policies

Strict accepts a merged episode only if every constituent has at least 60 seconds supported by low-to-low intervals no longer than 3.5 seconds, at least 97% of the merged interval is supported by valid SpO₂ at that cadence, and onset and recovery have adjacent normal readings at that cadence. An unsupported interval longer than 6 seconds also excludes the episode under strict rules. Lenient allows 6-second spacing, requires at least 90% valid coverage of the merged interval, and retains boundary uncertainty on an already measured ≥60-second run. Both policies exclude a flat low trace lasting ≥150 seconds when it has an abrupt ≥15-point onset or insufficient HR corroboration. Other flat or abrupt events remain visible for review. Strict additionally rejects a potentially disconnected interval (abrupt onset with less than 50% HR coverage) and follow-up of less than 6 seconds after the last low reading. These are research thresholds based on the audited cadence.

## 6. Event ledger methodology

Every native candidate episode gets one stable case-prefixed event ID. The ledger stores the actual first and last low timestamps, merged elapsed span, sum of constituent elapsed low spans, minimum measured saturation, strict and lenient SpO₂ coverage, HR coverage, boundary state, phase, source and reason-coded eligibility for both policies. The constituents table retains exact run timestamps and native reading counts; merged time between runs is excluded from low-duration totals. The quality table flags unsupported spans, implausible or conflicting values, flatline, discontinuities, uncertain short runs and phase ambiguity. The observation-interval table permits independent checks of negative horizons.

## 7. Case-phase handling

Use `anestart`, `opstart`, `opend`, `aneend`, `casestart` and `caseend` only when they are finite and in order for the relevant phase. Strict is restricted to operative maintenance, the interval from `opstart` to `opend`, and rejects an episode ending at or after `opend`. Lenient accepts measured episodes within the documented anaesthesia span, including induction or the `opend`–`aneend` emergence proxy. Both exclude events outside documented anaesthesia. Exact extubation time is unavailable and is never inferred. A fully observed late event can qualify under lenient rules. Truncation, missing follow-up, phase ambiguity and stage exclusion have separate reasons.

## 8. Model A event and patient counts

The inventory covers **6,388 cases and 6,090 subjects**. Native SpO₂ CSVs were readable in 6,375 cases, inaccessible by permission in 11, and missing in two. The pipeline logged 44,716 case-track manifest rows, 125,610 quality intervals and 92,549 coverage intervals. The 2,338 qualifying low runs merged into **1,671 candidate episodes in 1,547 subjects** before applying the episode-level policies. This run covers the available recording span rather than the earlier audit's ventilation-selected cohort. Its timing also uses native support instead of the audit's one-second grid.

| Policy | Eligible episodes | Subjects with eligible episodes | Episodes linked to a positive decision | Subjects with a linked episode | Excluded episodes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Strict | 78 | 67 | 59 | 53 | 1,593 |
| Lenient | 826 | 750 | 170 | 154 | 845 |

| Episode exclusion reason | Strict | Lenient |
| --- | ---: | ---: |
| Outside eligible phase | 1,507 | 734 |
| Required phase metadata unavailable | 16 | 1 |
| Uncertain boundary | 1,501 | — |
| Insufficient follow-up | 461 | — |
| SpO₂ coverage below policy threshold | 688 | 260 |
| Native continuity exceeds strict spacing | 585 | — |
| Unsupported interval exceeds strict maximum | 406 | — |
| Suspected disconnection | 14 | — |
| Suspected clear artifact | 1 | 1 |

An episode can have multiple reasons. Of the 826 lenient episodes, 549 began in the emergence proxy, 128 in induction, 148 in operative maintenance and one with ambiguous operative phase but known anaesthesia bounds. Strict eligibility was confined to operative maintenance. The strict cohort misses the 100-episode requirement, including before applying prediction-window eligibility.

## 9. Model A feature definitions and leakage safeguards

| Feature | Source and calculation | Coverage required |
| --- | --- | --- |
| `hr_median_5min` | Solar8000 HR in bpm, median in `(t−300,t]` | ≥75 plausible native readings |
| `etco2_median_5min`, `rr_median_5min` | Primus EtCO₂ and capnographic RR in mmHg and breaths/min, medians in `(t−300,t]` | ≥20 plausible native readings each |
| `mv_median_5min`, `vt_median_5min`, `pip_median_5min` | Primus measured MV, TV and peak pressure in L/min, mL and converted cmH₂O, medians in `(t−300,t]` | ≥20 plausible native readings each |
| `spo2_slope_30min_pp_min` | Solar8000 SpO₂, least-squares slope in `(t−1800,t]`, percentage points per minute | ≥450 finite native readings spanning ≥1,500 seconds |
| `spo2_change_30min_pp` | Difference of recent and early five-minute medians in `(t−300,t]` and `(t−1800,t−1500]`, percentage points | ≥75 finite native readings per block |

All eight features are permitted and use null for insufficient support. The two saturation transforms remove the internal centering anchor from the output. They use structural missingness only, with no absolute-value clipping or plausibility mask to disclose a saturation level. The plausibility mask remains in event and label preparation. Offset invariance was tested on timestamp-identical input. The features table has a closed schema, including only the eight feature names and three join keys. Identifiers, clocks, phase, event flags, absolute saturation, target and quality-based eligibility stay outside model input columns. Artefacts in finite pulse-oximeter readings can still influence trend values. Their impact needs a prespecified sensitivity check.

## 10. Prediction windows

Sample every five minutes after the first 15 minutes of case time. The outcome horizon is `(t, t + 3600 s]`. Negatives require a continuous coverage interval spanning the entire horizon within the selected phase. Strict uses a 3.5-second maximum between valid native observations and lenient uses six seconds. Positives require an eligible true observed onset and continuous coverage from the decision to that onset. Prediction timestamps inside an episode or less than 900 seconds after its last low reading are ineligible. Excluded episodes and unresolved short low intervals block overlapping horizons. Censored rows carry no target.

| Policy | Positive | Negative | Censored | Ineligible |
| --- | ---: | ---: | ---: | ---: |
| Strict | 329 | 74,395 | 96,502 | 50,986 |
| Lenient | 1,230 | 100,210 | 114,722 | 6,050 |

The 222,212 decisions each carry one row per policy. The largest strict censor categories were unresolved low observations (35,317), insufficient horizon coverage (25,289), excluded events within the horizon (12,893) and recording ends within the horizon (12,625). Lenient counts for those reasons were 49,073, 35,617, 9,139 and 16,883. Cross-phase windows and gaps before candidate onset have separate reasons in the summary and decision tables. A short low run with an uncertain boundary blocks a negative when it overlaps the horizon and blocks positive onset attribution when it precedes the candidate onset. Twenty-six labeled policy rows have all predictors null and are retained for label auditing. They should be excluded when evaluating model performance.

## 11. Model A patient-level split counts

Seed 731 locked 1,218 subjects for test and assigned the remaining 4,872 to development, using source IDs before examining the final labels. Eleven subjects had no decision rows and remain in their assigned cohort. Both policies use the same subject assignment. Grouped folds were withheld because the strict event and prediction-linked counts fall below the prespecified feasibility gate.

| Policy and partition | Assigned subjects | Eligible episodes | Subjects with eligible episodes | Positive | Negative | Censored | Ineligible |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Strict test | 1,218 | 13 | 11 | 48 | 13,703 | 18,486 | 9,956 |
| Strict development | 4,872 | 65 | 56 | 281 | 60,692 | 78,016 | 41,030 |
| Lenient test | 1,218 | 183 | 171 | 244 | 18,721 | 22,045 | 1,183 |
| Lenient development | 4,872 | 643 | 579 | 986 | 81,489 | 92,677 | 4,867 |

## 12. Model B annotation and binning

Join native ten-minute bins by patient ID and timestamp, using the same clock normalization verified in the audit. Use the released `DT` count and retain the two original timestamp strings. A new run starts whenever adjacent observed keys are more or less than 600 seconds apart, or a source match is absent. Prediction at target-bin start requires an eligible completed immediately preceding bin in the same run. Positive targets require matched positive annotation counts and internally consistent breath denominators. Negative targets additionally require a following matched bin at exactly +600 seconds and at least 80% of the breaths expected from the observed median respiratory-rate summary × ten minutes. These are documented observation proxies; within-bin continuity and session identity are unavailable. History features use only the preceding completed bin.

The outer join retained 102,259 observed keys (100,459 exact matches) in 2,238 derived continuity segments. The source annotation table has 226,317 reported double triggers in 27,421 positive bins. Preparation yielded 14,844 positive bins containing 90,737 reported triggers, 44,527 negative bins and 42,888 censored bins. The censor reasons were unequal respiratory and annotation breath denominators (33,650), no eligible contiguous prior bin (6,995), missing source match (1,800), insufficient target breath proxy (331) and missing contiguous end bracket (112). The denominator discrepancy changes the analyzed population and remains in the two original columns for review. The source uses published algorithm-derived interval counts. [RAMIC-I data and codebook](https://doi.org/10.34810/DATA2509)

## 13. Model B baseline input definitions

The 64,233 baseline rows contain the previous completed ten-minute bin's DT count, DT divided by annotated breaths, annotated breath count and observed-to-expected breath coverage proxy capped at 1. The previous bin must have matched records, a valid denominator and at least 80% breath support. The previous bin's end is the current decision time. Five-minute counts and time since last breath-level trigger cannot be recovered from ten-minute aggregates. The outcome table identifies which baseline rows can be joined to supervised targets.

## 14. Model B patient-level split counts

| Partition | Patients | Positive bins | Negative bins | Censored bins |
| --- | ---: | ---: | ---: | ---: |
| Locked test | 31 | 4,280 | 9,512 | 5,476 |
| Development | 124 | 10,564 | 35,015 | 37,412 |
| Development fold 0 validation | 25 | 2,242 | 7,106 | 7,302 |
| Development fold 1 validation | 25 | 2,027 | 5,230 | 10,283 |
| Development fold 2 validation | 25 | 2,424 | 8,408 | 5,696 |
| Development fold 3 validation | 25 | 1,119 | 6,276 | 9,234 |
| Development fold 4 validation | 24 | 2,752 | 7,995 | 4,897 |

Each fold's training allocation is the other development patients. All five validation folds have both classes. Patient manifests and separate source hashes are local outputs.

## 15. Test results

All 19 unit tests passed. They use small artificial fixtures for timing, artifact gaps, phase boundaries, temporal causality, feature rejection, absolute-level invariance, split isolation, follow-up and RAMIC-I continuity. Cohort checks confirmed native observation coverage for all 174,605 VitalDB negative policy rows, an eligible in-horizon onset for all 1,559 positive policy rows, and valid preceding-bin history for all 59,371 supervised RAMIC-I bins. Independent loading reproduced every Model A table for the first 20 cases and three additional strict-positive cases. Loading RAMIC-I again reproduced every prediction bin and baseline row.

## 16. Remaining blockers

VitalDB has no audited extubation timestamps or event adjudication, and 11 raw-track directories remain inaccessible. Strict episode counts and test event counts are too low for the planned evaluation. Lenient counts are sensitive to the large emergence component and to interpretation of gaps and sensor discontinuities. RAMIC-I has no breath-level timestamps or independently verified within-bin exposure. The substantial breath-denominator divergence needs investigation before broader clinical interpretation.

## 17. Go/no-go for Milestone 3

- **Model A — No-go for supervised training under the strict gate.** The strict ledger contains 78 episodes and 67 subjects, and only 59 episodes in 53 subjects link to a labeled positive decision. Preserve the locked test set. Use the lenient ledger for descriptive review or add an independently reviewed continuous cohort. Keep the prespecified outcome and feasibility threshold.
- **Model B — Conditional go for separate retrospective next-bin forecasting.** The 155-patient release supports five patient-independent development folds and a locked test cohort. Evaluate the preceding-bin baseline first. Treat the coverage proxy and unequal-denominator exclusions as limitations of this defined retrospective cohort.

### Reproduction

From the repository root with Python, pandas, NumPy and PyArrow available:

```powershell
$out = 'data/data_pipeline/milestone2'
$vdb = Join-Path $env:USERPROFILE 'SymbHackss-data/vitaldb'
python -B -m client.scripts.data_pipeline.vitaldb_splits --root $vdb --output "$out/model_a" --lock-only
python -B -m client.scripts.data_pipeline.run_vitaldb --root $vdb --output "$out/model_a"
python -B -m client.scripts.data_pipeline.vitaldb_splits --root $vdb --output "$out/model_a"
python -B -m client.scripts.data_pipeline.ramic_splits --root data/ramic-i --output "$out/model_b"
python -B -m unittest discover -s client/scripts/data_pipeline/tests -v
```

The source manifests record the dataset versions, actual input digests, code digests, settings and dependency versions. VitalDB also checkpoints every 128 cases and records each readable track file's hash. No model training took place during this milestone.
