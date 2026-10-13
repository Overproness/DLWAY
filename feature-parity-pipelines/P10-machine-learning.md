# P10 — Machine Learning & Advanced Analytics

**Goal:** KNIME and Alteryx-level ML workflow coverage (the BI tools offer a subset — AutoML in Power BI dataflows / Fabric, Tableau Einstein/analytics extensions — included too).
**Input:** GlobalMart Full: `customer_churn_label`, customer features from P08 (RFM, tenure, returns, complaints), `support_tickets`, `fact_orders` baskets.
**Output:** churn model, CLV regression, customer segments, basket rules, scored tables written back (P16).

---

## Stage A — Feature engineering

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P10.S001 ★ | Join label to feature table | [KN Joiner] | | 1,000,000 rows, 12% positive |
| P10.S002 ★ | Derived features (RFM, tenure, AOV, return rate, days-since-last, order velocity) | [KN][AX] | reuse P08 logic as component | |
| P10.S003 | Date feature expansion (dow, month, is_weekend, days_to_holiday) | [KN Extract Date&Time Fields][AX] | | |
| P10.S004 ★ | Categorical encoding: one-hot, ordinal, target/mean encoding (with CV to avoid leakage), frequency, hashing | [KN][AX] | | |
| P10.S005 ★ | Scaling: min-max, z-score, robust, log, Box-Cox / Yeo-Johnson | [KN Normalizer (+ Apply)][AX] | **fit on train only, apply to test** | test-set stats ≠ 0/1 exactly (no leakage) |
| P10.S006 | Binning / discretization (equal width, equal freq, MDL supervised) | [KN Auto-Binner, CAIM Binner][AX] | | |
| P10.S007 | Interaction & polynomial features | [KN][AX] | | |
| P10.S008 | Text features: TF-IDF, embeddings | [KN Text Processing][AX] | P11 | |
| P10.S009 | Lag/rolling features for time series | [KN Lag Column][AX] | | |
| P10.S010 | Feature selection: low variance filter, high correlation filter, missing-value ratio filter, chi², mutual information, RFE, backward/forward elimination | [KN Low Variance / Correlation Filter / Feature Selection Loop][AX] | | |
| P10.S011 | Dimensionality reduction: PCA (+ apply), LDA, t-SNE, UMAP, MDS | [KN][AX] | PCA 95% variance retained | |
| P10.S012 | Imbalance handling: SMOTE, undersampling, class weights | [KN SMOTE / Equal Size Sampling][AX Oversample] | | train positive rate 50% after SMOTE |
| P10.S013 | Feature store / reusable transformation pipeline (save fitted preprocessing as a model) | [KN Workflow Executor / Integrated Deployment][AX] | | |

## Stage B — Data partitioning & validation

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P10.S020 ★ | Train / test split | [KN Partitioning][AX Create Samples] | 70/30, stratified on `churned`, seed 42 | positive rate 12% ± 0.05% in both |
| P10.S021 | Train / validation / test (3-way) | [KN][AX] | 60/20/20 | |
| P10.S022 ★ | k-fold cross-validation | [KN X-Partitioner/X-Aggregator][AX] | k=10, stratified, leave-one-out option | per-fold metrics table |
| P10.S023 | Time-based split / rolling-origin | [KN][AX] | train ≤ 2023, test 2024 | |
| P10.S024 | Group-aware split (no customer in both) | [KN] | | |

## Stage C — Supervised learning

| Step | Algorithm | Tools | Notes |
|---|---|---|---|
| P10.S040 ★ | Logistic regression | [KN][AX][PBI AutoML] | coefficients signs match generator ground truth (recency +, frequency −, complaints +) |
| P10.S041 ★ | Decision tree (CART/C4.5; gini/entropy; pruning; max depth) + tree view | [KN Decision Tree Learner][AX][TB (via extension)] | interactive tree viewer |
| P10.S042 ★ | Random forest / tree ensemble | [KN][AX] | out-of-bag error, variable importance |
| P10.S043 ★ | Gradient boosting (XGBoost, LightGBM, H2O GBM) | [KN XGBoost / H2O][AX] | |
| P10.S044 | Naive Bayes | [KN][AX] | |
| P10.S045 | k-NN | [KN][AX] | |
| P10.S046 | SVM (linear/RBF/poly) | [KN][AX] | |
| P10.S047 | Neural networks (MLP, Keras/TensorFlow/ONNX deep learning) | [KN Deep Learning][AX] | |
| P10.S048 | Linear / polynomial / GLM / Poisson / gamma regression | [KN][AX] | CLV regression |
| P10.S049 | Regression trees & ensembles | [KN][AX] | |
| P10.S050 | Rule induction / Fuzzy rules | [KN] | |
| P10.S051 | AutoML (algorithm + hyperparameter search, leaderboard) | [KN AutoML component][AX Assisted Modeling][PBI dataflow AutoML / Fabric] | leaderboard sorted by AUC |
| P10.S052 | Scripted models (Python scikit-learn, R) inside workflow | [KN][AX][PBI Py/R][TB TabPy/Rserve] | |
| P10.S053 | External ML service call (Azure ML, SageMaker, Vertex, OpenAI) | [PBI][KN][AX][TB Einstein] | |

## Stage D — Unsupervised learning

| Step | Algorithm | Tools | Expected |
|---|---|---|---|
| P10.S070 ★ | k-Means (k chosen by elbow / silhouette / Calinski-Harabasz) | [KN][AX][TB Cluster][PBI clustering] | Mini RFM k=2 on standardized (R,F,M): stable labels with seed |
| P10.S071 | Hierarchical clustering + dendrogram | [KN][AX] | |
| P10.S072 | DBSCAN / OPTICS | [KN] | noise points = outliers |
| P10.S073 | Gaussian mixture | [KN][AX] | |
| P10.S074 | Self-organizing maps | [KN] | |
| P10.S075 ★ | Association rules / market basket (Apriori, FP-growth): support, confidence, lift | [KN Association Rule Learner][AX MB Rules] | rules sorted by lift; min support 0.01 |
| P10.S076 | Sequential pattern mining | [KN] | |
| P10.S077 | Anomaly detection (isolation forest, one-class SVM, LOF, autoencoder) | [KN][AX][PBI anomaly visual] | P03.S115 |
| P10.S078 | Cluster profiling (centroid table, cluster vs feature heat map) | [KN][TB describe clusters] | |

## Stage E — Evaluation

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P10.S090 ★ | Scorer: confusion matrix, accuracy, Cohen's κ, precision, recall, F1, specificity per class | [KN Scorer][AX Model Comparison] | |
| P10.S091 ★ | ROC curve + AUC, PR curve + AP | [KN ROC Curve][AX] | |
| P10.S092 | Lift / gains chart, KS statistic | [KN Lift Chart][AX] | top decile lift > 3 |
| P10.S093 | Calibration curve, Brier score | [KN] | |
| P10.S094 ★ | Regression metrics: R², MAE, MSE, RMSE, MAPE, residual plots | [KN Numeric Scorer][AX] | |
| P10.S095 | Threshold optimization (cost matrix, max F1, Youden) | [KN Binary Classification Inspector] | |
| P10.S096 | Model comparison table across algorithms | [KN][AX] | |
| P10.S097 | Clustering metrics: silhouette, Davies-Bouldin | [KN Silhouette Coefficient] | |

## Stage F — Tuning & explainability

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P10.S110 ★ | Hyperparameter optimization: grid, random, Bayesian (TPE), hill climbing | [KN Parameter Optimization Loop][AX] | best params table |
| P10.S111 | Early stopping | [KN XGBoost/H2O] | |
| P10.S112 ★ | Global feature importance (permutation, gain) | [KN][AX][PBI key influencers] | |
| P10.S113 ★ | Local explanation: SHAP, LIME, Shapley values, counterfactuals | [KN Global/Local Explainers][AX] | per-customer top 3 reasons |
| P10.S114 | Partial dependence / ICE plots | [KN][AX] | |
| P10.S115 | Fairness / bias metrics per group | [KN Model Monitor] | |
| P10.S116 | Surrogate decision tree | [KN] | |

## Stage G — Deployment & lifecycle

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P10.S130 ★ | Predictor node: apply saved model to new data | [KN *Predictor][AX Score] | score column + class probabilities |
| P10.S131 ★ | Save / load models | [KN Model Writer/Reader][AX] | |
| P10.S132 | PMML / ONNX export & import | [KN PMML Writer/Reader, ONNX][AX] | X17 round-trip same predictions |
| P10.S133 | Model as REST service | [KN Hub deployment, Integrated Deployment][AX Promote] | POST JSON → probability |
| P10.S134 | Batch scoring schedule | [KN][AX][PBI dataflow AutoML] | |
| P10.S135 | Scoring inside BI (call model from a calc) | [TB SCRIPT_REAL / Einstein Discovery][PBI AI insights / Azure ML function] | per-mark prediction |
| P10.S136 | Model registry, versioning, champion/challenger | [KN Hub][AX] | |
| P10.S137 | Drift monitoring & retraining trigger | [KN Model Monitor][AX] | PSI > 0.2 → retrain |
| P10.S138 | Model card / documentation export | [KN][custom] | |

## Stage H — Deep learning & AI building blocks

| Step | Feature | Tools |
|---|---|---|
| P10.S150 | Keras/TensorFlow/PyTorch network editor (layer nodes) | [KN Deep Learning] |
| P10.S151 | Image classification / transfer learning | [KN Image Processing + DL] |
| P10.S152 | LLM prompt nodes, embeddings, vector store, RAG, agents | [KN AI Extension][AX GenAI tools] |
| P10.S153 | Fine-tune small model from table | [KN][custom] |
