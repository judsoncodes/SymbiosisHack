# Milestone 3 — Model B evaluation and Model A cohort review

## 1. Executive summary

**Model B receives a conditional go for retrospective research.** On the single locked evaluation, LightGBM achieved AUPRC 0.677 versus 0.640 for logistic regression and 0.601 for the recent-DT baseline. Its false-alert rate exceeded the study's eight-per-scored-day development budget.

**Model A remains a no-go for supervised training at this milestone.** The post-hoc maintenance-phase cohort reached 117 eligible episodes in 93 development subjects, of which 66 episodes in 58 subjects linked to a positive prediction. Thirty traces are ready for manual review. The outcome and split definitions come from [Milestone 2](milestone2_data.md) and the [Milestone 1 audit](milestone1_audit.md).

The Model B censoring investigation was written before training or new access to locked test rows. [Preserved pretraining report](../data/data_pipeline/milestone3/model_b/pretraining_report.md)

## 2. RAMIC-I censoring investigation

Milestone 2 recorded 42,888 censored bins across the release, including 33,650 breath-denominator disagreements. In the 124 development patients, 37,412 of 82,991 bins were censored (45.1%), including 29,470 denominator disagreements in 56 patients. Five development patients had zero eligible bins. The median patient's censoring rate was 16.0%, with an interquartile range of 4.3%–89.4%. Ten patients accounted for 28.9% of denominator disagreements, and the highest patient-specific disagreement rate was 96.4%. See the [patient-level development table](../data/data_pipeline/milestone3/model_b/censoring_by_development_patient.csv).

The observed disagreement is between the respiratory and asynchrony breath counts at exactly the same normalized patient/time key. Annotation counts were larger in 14,990 mismatches and smaller in 14,480. The median absolute difference was seven breaths, and ±1 were the most common differences. Substituting the respiratory count from the previous or next contiguous bin would reproduce only 2,843 or 3,061 of 29,256 comparable mismatch denominators. Disagreements were present from the first hour in a continuity segment (26.7% of keys), at 1–6 hours (38.6%), at 6–24 hours (37.1%), and from hour 24 onwards (34.9%). No release-level evidence identifies a validated per-bin cause. Separate aggregation or inclusion rules are possible. Exact-clock joining and the near-balanced directions provide no support for a blanket time shift or fixed count correction. The release describes separate ten-minute summaries derived by signal-processing algorithms and does not publish the source waveforms. [RAMIC-I methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC13562573/) · [Release files and codebook](https://doi.org/10.34810/DATA2509)

Compared with eligible bins, disagreement bins had median RR 19 vs 18/min, VT 460 vs 462 mL, peak pressure 21 vs 22 cmH₂O, and median observed-to-expected breath ratio 0.987 vs 1.000. Only 214 disagreement bins lacked a contiguous preceding match and only 960 failed the 80% breath proxy. The discrepancy is therefore poorly explained by obvious gaps or low measured coverage alone. Published DT counts were positive in 30.7% of mismatch bins versus 23.6% of exact-matched, equal-denominator bins (23.2% of eligible bins). In the 56 development patients represented in both exact-match categories, the mean within-patient difference was +21.7 percentage points. This is an association using the as-published counts, with no adjudication of censored labels. Patient concentration and differential DT prevalence make selection bias plausible. Performance estimates apply to the eligible subset. Retain censoring because there is no validated recovery method from the released summaries. The [development investigation JSON](../data/data_pipeline/milestone3/model_b/censoring_development.json) records all comparisons.

## 3. Dataset eligibility and split verification

The Model B target is presence of a published, algorithm-derived double trigger in the upcoming ten-minute bin. The 124 development and 31 locked test assignments are disjoint, and five stored validation folds partition the 124 development patients. All supervised feature rows match the immediately preceding, completed six-hundred-second interval in the same continuity segment. The audit rechecked the four feature values against that interval's source annotation and breath counts, and checked the observation requirements for negative bins. Censored bins carry no training label.

| Partition | Assigned patients | Patients with eligible bins | Positive | Negative | Censored |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development | 124 | 119 | 10,564 | 35,015 | 37,412 |
| Locked test, read after freeze | 31 | 30 | 4,280 | 9,512 | 5,476 |

One locked test patient had no eligible bins. Across both partitions, 67 patients had denominator mismatches and six had no eligible bins. The median patient censoring fraction was 11.1%, with an interquartile range of 3.3%–88.9%. These full-cohort counts were compiled after the freeze and are descriptive. [Combined patient eligibility table](../data/data_pipeline/milestone3/model_b/eligibility_by_patient.csv) · [Saved patient folds](../data/data_pipeline/milestone2/model_b/patient_splits.json)

## 4. Model comparison methodology

Compare the previous-bin DT fraction, standardized L2 logistic regression and LightGBM. All compare on the same eligible timings; the fraction baseline uses one feature and the two fitted models use the four presaved previous-bin features. Use the same five saved patient-grouped development folds for OOF prediction and selection. Compare leave-one-fold-out sigmoid and isotonic calibration plus the raw score by development Brier score, with deterministic tie-breaking. Fit the selected calibrator to full development OOF scores, then freeze it with the model fitted on all eligible development data. OOF calibration assessment is for selection and its inputs share base-training patients across folds.

The research alert budget is at most eight false alerts per day of scored exposure on development OOF predictions. Choose the threshold giving maximum sensitivity under that cap, with ties favoring fewer false alerts and then the higher threshold. Each alerted bin whose target is negative counts as a false alert. Consecutive alerts count separately, with no refractory period. Scored exposure sums eligible ten-minute bins and divides by 144 bins/day. The budget defines a comparative operating point and carries no clinical acceptability claim. Test confidence intervals use paired patient-cluster resampling, percentile 95% intervals and 1,000 draws.

## 5. Development results and model-selection decisions

The trained feature order was previous-bin DT count, DT fraction, annotated breath count, and the observed-breath coverage proxy. The baseline only uses DT fraction. Logistic preprocessing was a standard scaler fitted inside each development training fold. Its L2 regularization used C=1. LightGBM searched leaves {7, 15}, minimum child samples {80, 300}, and boosting rounds {120, 300}, at learning rate 0.04. The best development OOF AUPRC used 15 leaves, 300 minimum child samples and 120 rounds. The selected parameters, fitted estimators, probability mappings and thresholds were saved before reading the test rows. Training seed was 731.

| Method | Raw OOF AUPRC | Selected calibration | Calibrated OOF AUPRC | OOF Brier | Frozen threshold | OOF sensitivity | OOF false alerts/scored day |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Recent DT | 0.5890 | Isotonic | 0.6003 | 0.1256 | 0.47785 | 0.524 | 7.86 |
| Logistic regression | 0.6320 | Isotonic | 0.6170 | 0.1294 | 0.43564 | 0.479 | 7.98 |
| LightGBM | 0.6524 | Raw probability | 0.6524 | 0.1224 | 0.45764 | 0.533 | 8.00 |

The full eight-candidate grid and all OOF calibration Brier comparisons are in the [frozen record](../data/data_pipeline/milestone3/model_b/frozen.json). Thresholds in the table are rounded; the frozen file retains full precision.

## 6. Locked test-set results

The evaluable test cohort contained 13,792 bins from 30 patients, 4,280 of them positive (31.0%), with 95.78 scored patient-days of exposure. The development positive-bin rate was 23.2%. The code recorded the freeze digest before the one source-test read. It cached predictions for reproducibility. [Test access marker](../data/data_pipeline/milestone3/model_b/test_access.json)

| Metric | Recent DT | Logistic regression | LightGBM |
| --- | ---: | ---: | ---: |
| AUROC | 0.744 | 0.789 | 0.808 |
| AUPRC / average precision | 0.601 | 0.640 | 0.677 |
| Sensitivity | 0.458 | 0.432 | 0.504 |
| Specificity | 0.911 | 0.907 | 0.892 |
| Precision | 0.699 | 0.677 | 0.676 |
| Brier score | 0.166 | 0.164 | 0.158 |
| Calibration slope | 0.886 | 0.974 | 0.947 |
| Calibration intercept | +0.219 | +0.230 | +0.179 |
| False alerts/scored patient-day | 8.83 | 9.22 | 10.76 |
| True alerts | 1,960 | 1,847 | 2,155 |
| False alerts | 846 | 883 | 1,031 |

## 7. Patient-level bootstrap confidence intervals

The table uses percentile 95% intervals from 1,000 bootstrap replicates, seed 20261211. Each replicate resampled 30 scored patients with replacement, retained their complete eligible-bin sequences and used identical draws for model comparisons. The fixed fitted models and thresholds were reused. All requested interval endpoints had 1,000 estimable replicates. The calibration regression jointly estimated intercept and slope against logit probability, clipped at 10⁻⁶ and 1−10⁻⁶ for numerical stability.

| Metric | Recent DT 95% CI | Logistic 95% CI | LightGBM 95% CI |
| --- | --- | --- | --- |
| AUROC | 0.707–0.774 | 0.752–0.815 | 0.771–0.834 |
| AUPRC | 0.490–0.679 | 0.539–0.712 | 0.577–0.746 |
| Sensitivity | 0.379–0.523 | 0.359–0.486 | 0.434–0.558 |
| Specificity | 0.886–0.934 | 0.874–0.939 | 0.859–0.922 |
| Precision | 0.622–0.755 | 0.591–0.746 | 0.604–0.734 |
| Brier score | 0.136–0.192 | 0.135–0.190 | 0.131–0.182 |
| Calibration slope | 0.773–0.995 | 0.847–1.093 | 0.858–1.033 |
| Calibration intercept | −0.088 to +0.435 | −0.086 to +0.483 | −0.099 to +0.389 |
| False alerts/scored patient-day | 7.21–10.51 | 6.37–12.01 | 8.50–12.92 |

| Paired difference (LightGBM minus comparator) | Versus recent DT | Versus logistic |
| --- | --- | --- |
| AUPRC | +0.076 (95% CI +0.060 to +0.092) | +0.037 (+0.028 to +0.046) |
| AUROC | +0.064 (+0.046 to +0.083) | +0.019 (+0.012 to +0.028) |
| Brier score | −0.0081 (−0.0119 to −0.0035) | −0.0058 (−0.0092 to −0.0024) |
| False alerts/scored patient-day | +1.93 (+0.73 to +3.00) | +1.55 (+0.26 to +2.66) |

The paired ranking and Brier improvements exclude zero against both comparators on this held-out subset. The alert-burden increases also exclude zero. [Full metrics, bootstrap counts and paired sensitivity](../data/data_pipeline/milestone3/model_b/locked_test_metrics.json)

## 8. Calibration and false-alert analysis

LightGBM had the lowest test Brier score. Its calibration slope was close to one and its intercept was positive. Its mean held-out probability was 27.7% against an observed 31.0%, consistent with some overall underprediction. The intercept interval includes zero and the slope interval includes one. Calibration is usable for retrospective comparisons on this specific eligible population. The 30 scored patients, higher test prevalence, wide absolute metric intervals and selective censoring leave clinical calibration unsettled.

At the frozen threshold LightGBM detected about half of eligible positive bins and generated 10.76 false alerts per scored day. Its entire 95% interval was above the development budget of eight. All three point estimates exceeded eight, and LightGBM traded higher sensitivity for higher false-alert burden on the locked test. It is a useful benchmark for additional retrospective research. The observed burden gives no basis for enabling staff-facing alerts. The threshold remained frozen after test evaluation.

## 9. Model B recommendation

**CONDITIONAL GO for continued retrospective research, with LightGBM as the leading comparator.** It improved discrimination and Brier score over both alternatives. At the tested operating point it produced more false alerts than either comparator and exceeded the research burden target. External patient validation, denominator reconciliation and calibration and alert-burden assessment on independent data are prerequisites for a clinical-facing prototype.

## 10. Model A alternative-cohort counts

**Post-hoc amendment, development subjects only.** Keep the Milestone 2 SpO₂ <90% for ≥60 seconds outcome, native run evidence, and merge rule for gaps under 900 seconds. Use lenient quality rules for episodes whose full interval falls in operative maintenance. Preserve the same decision grid, 60-minute horizon, 15-minute post-event exclusion, source observation requirements and unresolved-episode rules. The sole cohort-specific change limits decision times and an observable negative horizon to the documented operative maintenance phase. Excluded episodes still block an overlapping horizon under the Milestone 2 dispatcher. No locked test subject contributed events, windows or plots.

| Development cohort (4,872 assigned subjects) | Eligible episodes | Subjects with events | Linked episodes | Linked subjects | Positive windows | Negative windows | Censored | Ineligible |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original strict | 65 | 56 | 49 | 44 | 281 | 60,692 | 78,016 | 41,030 |
| Original lenient, documented anaesthesia | 643 | 579 | 133 | 118 | 986 | 81,489 | 92,677 | 4,867 |
| Post-hoc lenient, operative maintenance | 117 | 93 | 66 | 58 | 382 | 62,346 | 76,261 | 41,030 |

Of 1,315 candidate episodes, 1,198 were excluded. Reasons can overlap: 1,190 were not entirely within maintenance, 581 outside documented anaesthesia, 201 below lenient SpO₂ coverage, two with ambiguous operative phase, one with unavailable anaesthesia phase, and one with suspected clear artifact. Among 4,779 subjects without an eligible episode, nine had no readable nonempty SpO₂, 3,648 had no native candidate, 636 had candidates that all failed original lenient rules, and 486 had lenient episodes outside the new maintenance scope. Those subject categories are mutually exclusive. [Development counts](../data/data_pipeline/milestone3/model_a/cohort_summary.json) · [Alternative event ledger](../data/data_pipeline/milestone3/model_a/development_alternative_ledger.parquet) · [Alternative decisions](../data/data_pipeline/milestone3/model_a/development_alternative_decisions.parquet)

## 11. Thirty-event trace review

Open the [review manifest](milestone3_modelA_review/review_manifest.csv), then open the PNG in its `plot_filename` column. The 30 episodes were selected uniformly without replacement from the 117 eligible episodes, after sorting by event ID, using seed 731. The manifest includes subject and case IDs, source-relative start and end, quality flags, missing channels, the number of linked positive windows, and a blank `human_review` field. A sample is [plot 01](milestone3_modelA_review/01_vdb-3538-002.png).

Each plot shows up to 15 minutes before onset and 10 minutes after the last low observation. Panels show native SpO₂, HR, EtCO₂, RR, measured minute ventilation, tidal volume and peak inspiratory pressure. Orange shows the merged episode and constituent low runs, grey shows recording gaps, and red marks retained invalid or conflicting observations. Plotted lines break at missing readings or gaps over 6 seconds for SpO₂/HR and 21 seconds for the other tracks. Review pulse-ox continuity, corroborating signals, overlap with ventilation or pressure changes, and plausible procedure or sensor explanations. Record observations in the blank column. The plots and retained flags support human review; the script assigned no visual validity labels.

## 12. Model A recommendation

**NO-GO for training now.** The amended cohort meets the unchanged 100-episode and 50-subject minimums at the event-ledger level (117 and 93). Only 66 episodes in 58 subjects have a usable positive prediction window. The 382 positive windows overlap around those episodes. The ledger flags uncertain boundaries on 46 of the 117 eligible episodes, and 23 have a low observed span of 70 seconds or less. Manual review is needed before changing the supervised feasibility decision. Operative restriction selects for documented phases and a particular setting, while missing native data and relaxed boundary quality can preferentially retain or exclude certain patterns. Maintain the locked test split and prespecified outcome until the human review and feasibility decision are complete.

## 13. Limitations, risks and unresolved blockers

- RAMIC-I is a single-center retrospective release. Predictions rely on eligible completed preceding-bin annotations and do not establish breath-level onset, patient deterioration, equipment malfunction or staff-facing readiness. The source waveforms and a validated reconciliation for mismatched breaths remain unavailable. The 31-patient lock, with 30 scored patients, limits external inference.
- VitalDB's outcome remains a retrospective proxy. There is no audited extubation timestamp or independent event adjudication. Native track access and full forecast-horizon coverage remain incomplete, and the clinical reason for an event requires manual interpretation. The alternative cohort is post-hoc.

## 14. Reproduction commands and artifacts

Run from the repository root in the existing Python environment.

```powershell
$base = 'data/data_pipeline/milestone2'
$out = 'data/data_pipeline/milestone3'
$vdb = Join-Path $env:USERPROFILE 'SymbHackss-data/vitaldb'
python -B -m client.scripts.data_pipeline.milestone3_censoring --source "$base/model_b" --output "$out/model_b"
python -B -m client.scripts.data_pipeline.train_milestone3_b --source "$base/model_b" --output "$out/model_b"
python -B -m client.scripts.data_pipeline.train_milestone3_b --source "$base/model_b" --output "$out/model_b" --reproduce
python -B -m client.scripts.data_pipeline.review_milestone3_a --source "$base/model_a" --raw $vdb --output "$out/model_a" --plots docs/milestone3_modelA_review
```

The training/evaluation entry point freezes once and reuses the saved evaluation on a normal rerun. The `--reproduce` mode repeated development fitting from the saved settings and reproduced the recorded evaluation from cached test predictions without opening source test rows. An independent check against scikit-learn matched AUROC, average precision and Brier for all three approaches. The [trained predictor bundle](../data/data_pipeline/milestone3/model_b/frozen_predictors.joblib) holds the logistic scaler/fit, LightGBM fit, baseline and logistic calibrators, and thresholds. The [freeze record](../data/data_pipeline/milestone3/model_b/frozen.json) holds features, hyperparameters, thresholds, seeds, package versions, split digests and pretraining provenance. [Locked evaluation](../data/data_pipeline/milestone3/model_b/locked_test_metrics.json) and [prediction provenance](../data/data_pipeline/milestone3/model_b/test_predictions_manifest.json) are stored separately. No Model A fit was performed.
