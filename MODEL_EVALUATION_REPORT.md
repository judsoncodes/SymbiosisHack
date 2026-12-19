# Trained models and evaluation results

## Main result

**LightGBM was the best-performing model by AUROC and average precision in the locked RAMIC-I v3.0 comparison.** It forecast the presence of a double trigger in the next 10-minute interval and achieved **77.12% accuracy**, **0.808 AUROC** (95% CI 0.771–0.834), and **0.677 AUPRC** on 30 evaluable held-out patients. At the frozen threshold, it detected **50.4%** of positive intervals and generated **10.76 false alerts per scored patient-day**. Absolute SpO₂ was excluded from the inputs. Event-onset lead time was unavailable from the released interval-level labels.

## 1. Model B · Locked 10-minute double-trigger evaluation

**Dataset and split.** RAMIC-I v3.0 contains historical ICU ventilator summaries and algorithm-derived asynchrony annotations. The split assigned 124 patients to development and 31 to locked testing, with zero patient overlap. The test set had 30 evaluable patients and 13,792 eligible intervals, including 4,280 positives (31.0%), 9,512 negatives, and 95.78 scored patient-days. The locked test partition also contained 5,476 censored intervals that were excluded from scoring.

**Models and inputs.** LightGBM and L2-regularized logistic regression used double-trigger count, double-trigger fraction, annotated breath count, and a breath-coverage proxy from the previous completed 10-minute interval. The recent double-trigger comparator used only the previous interval’s double-trigger fraction and was calibrated on development data.

| Held-out metric | LightGBM | Logistic regression | Recent double-trigger baseline |
| --- | ---: | ---: | ---: |
| Accuracy at frozen threshold | **77.12%** | 75.96% | 77.04% |
| AUROC (95% patient-level CI) | **0.808 (0.771–0.834)** | 0.789 (0.752–0.815) | 0.744 (0.707–0.774) |
| AUPRC / average precision (95% patient-level CI) | **0.677 (0.577–0.746)** | 0.640 (0.539–0.712) | 0.601 (0.490–0.679) |
| Sensitivity | 50.4% | 43.2% | 45.8% |
| Specificity | 89.2% | 90.7% | 91.1% |
| Precision | 67.6% | 67.7% | 69.9% |
| Brier score | 0.158 | 0.164 | 0.166 |
| Calibration slope | 0.947 | 0.974 | 0.886 |
| Calibration intercept | +0.179 | +0.230 | +0.219 |
| Frozen score threshold | 0.45764 | 0.43564 | 0.47785 |
| True positives | 2,155 | 1,847 | 1,960 |
| True negatives | 8,481 | 8,629 | 8,666 |
| False positives | 1,031 | 883 | 846 |
| False negatives | 2,125 | 2,433 | 2,320 |
| False alerts per scored patient-day | 10.76 | 9.22 | 8.83 |
| Event-onset lead time | Unavailable | Unavailable | Unavailable |

Accuracy was calculated as (true positives + true negatives) divided by eligible test intervals. Predicting negative for every eligible interval would yield 68.97% accuracy and 0% sensitivity. The report’s confidence intervals use 1,000 bootstrap samples drawn at the patient level. [Locked evaluation and full intervals](docs/milestone3_results.md#6-locked-test-set-results)

### Why was LightGBM sensitivity 50.4%?

- **The threshold reflects an alert trade-off.** The team chose the threshold on development data to maximize sensitivity while keeping false alerts at or below eight per scored patient-day. On the held-out patients, that threshold caught 2,155 of 4,280 positive intervals and missed 2,125. It also exceeded the development alert budget, with 10.76 false alerts per scored patient-day. A lower threshold can flag more positives at the cost of more false alerts on the same scores.
- **LightGBM was tuned.** The team compared eight hyperparameter combinations using five patient-grouped development folds and selected the best by out-of-fold average precision. The final model used 15 leaves, 300 minimum child samples, 120 boosting rounds, and a 0.04 learning rate. That search was limited and focused on ranking performance. The evidence does not establish whether a wider search would materially improve sensitivity at the same alert burden.
- **The dataset has specific limitations.** Its public availability does not explain the sensitivity result. The model received four summaries from the preceding bin, and the target came from algorithm-derived annotations in 10-minute bins. The released data lack raw waveforms and breath-onset timestamps. Selective censoring and the single-center cohort limit what can be inferred from the result. The evaluation did not isolate how much each data limitation contributed to missed positives.
- **The model missed positives at the selected operating point.** Its AUROC of 0.808 shows that its scores had discriminative value across thresholds. At the frozen threshold, the model still missed about half the positive intervals and exceeded the false-alert budget. This supports continued retrospective research. [Development methodology, calibration, and limitations](docs/milestone3_results.md#4-model-comparison-methodology)

## 2. Earlier 30-minute RAMIC-I experiment · Gradient-boosted decision stumps

This earlier RAMIC-I v3.0 experiment forecast double-trigger presence in the next **30 minutes**, using three completed 10-minute bins of history. Its features used respiratory rate, tidal volume, peak airway pressure, their changes, and recent double-trigger fraction. Absolute SpO₂ was excluded. Patient-level splits contained 104 training patients (64,234 windows), 25 validation patients (17,117 windows), and 26 test patients (17,167 windows, including 6,824 positives). The alert threshold was selected by validation F1.

| Held-out metric | Gradient-boosted decision stumps | Recent double-trigger baseline |
| --- | ---: | ---: |
| Accuracy | 72.92% | 73.37% |
| AUROC | 0.782 | 0.756 |
| AUPRC / average precision | 0.748 | 0.704 |
| Sensitivity | 68.9% | 66.5% |
| Specificity | 75.6% | 77.9% |
| False-positive windows | 2,524 | 2,285 |
| Event-onset lead time | Unavailable | Unavailable |

The 30-minute experiment used a different forecast horizon, test cohort, and threshold policy from locked Model B. [Saved study artifact](client/src/generated/ramic-study.json)

## 3. Legacy VitalDB respiratory-risk prototype · LightGBM

The historical LightGBM prototype used VitalDB surgical recordings to forecast a **combined 60-minute outcome** of sustained desaturation or elevated EtCO₂. It used case-level splits with 3,863 training cases, 829 validation cases, and 828 test cases. The test set had 130,895 windows including 2,812 positives (2.15%).

| Historical metric | LightGBM | Rule baseline |
| --- | ---: | ---: |
| Accuracy | 96.04% | 91.09% |
| AUROC | 0.645 | 0.550 |
| AUPRC / average precision | 0.072 | 0.031 |
| Window sensitivity | 17.6% | 15.6% |
| Window specificity | 97.8% | 92.7% |
| Inferred events warned | 23 of 64 | 29 of 64 |
| Inferred median lead time | 20 min | 23 min |
| False alerts per nominal patient-day | 2.66 | 8.61 |

The audit found patient overlap across the case-based splits, confirmed that the model used absolute SpO₂, and documented problems with inferring event onset from filtered windows. An always-negative prediction would achieve about 97.85% window accuracy on this imbalanced test set. These historical numbers describe the legacy scorer and its evaluation. [Saved model results](client/src/generated/risk-model.json) · [Audit](docs/milestone1_audit.md#10-existing-code-and-leakage-audit)

**Exploratory transfer check of the same model.** The saved RAMIC-I check used 155 patients and 95,771 decision points, including 2,733 positives. It reported 4.67% accuracy at the red threshold, 0.592 AUROC, 0.044 average precision, 99.3% sensitivity, and 1.9% specificity. The audit found that it forward-filled 10-minute summaries into one-minute values and changed the target because EtCO₂ was unavailable. This check used the existing VitalDB model and is exploratory. [Saved transfer check](client/src/generated/risk-external.json)

## 4. Synthetic test-lung bench model · Gradient-boosted decision stumps

The bench model used breath-rate change, tidal-volume change, and residual expiratory flow. It excluded absolute SpO₂. The saved artifact used 60 simulated training runs and 18 separate simulated holdout runs from the same simulator.

| Synthetic holdout metric | Gradient boosting | Rule baseline |
| --- | ---: | ---: |
| Scripted changes detected | 12 of 12 | 12 of 12 |
| Steady runs with a false alert | 0 of 6 | 0 of 6 |
| Early alerts on changed runs | 0 | 0 |
| Run-level accuracy from these counts | 100% (18 of 18) | 100% (18 of 18) |
| Median detection delay after scripted ventilation change | 14 s | 18 s |
| AUROC / AUPRC | Unavailable | Unavailable |

The 14-second value measures detection delay after a scripted ventilation change. The holdout contains simulated runs. [Saved bench artifact](client/src/generated/ventilation-model.json)

## 5. Current Model A · Desaturation forecasting

**Retrospective validation in progress.** The proposed predictor set excludes absolute SpO₂ and uses SpO₂ slope and change. Absolute SpO₂ is used to define the desaturation outcome. The cohort review did not train or validate a model with this feature set, so accuracy, AUROC, AUPRC, sensitivity, and lead time are unavailable. [Proposed features](docs/milestone2_data.md) · [Cohort review and training decision](docs/milestone3_results.md#12-model-a-recommendation)
