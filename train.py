"""Refit the Phase 2 winning configuration, export it and verify every held-out prediction."""
import argparse
import gzip
import json
import math
import os
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OrdinalEncoder
from model import CAT, NUM, ROOT, predict_log


def export_tree(predictor):
    result = []
    for node in predictor.nodes:
        if node["is_leaf"]:
            result.append(float(node["value"]))
            continue
        categorical = int(node["is_categorical"])
        if categorical:
            words = predictor.raw_left_cat_bitsets[node["bitset_idx"]]
            split = sum(int(word) << (32 * i) for i, word in enumerate(words))
        else:
            split = float(node["num_threshold"])
            if math.isinf(split):
                split = float(np.finfo("float64").max) * np.sign(split)
        result.append([int(node["feature_idx"]), split, categorical, int(node["missing_go_to_left"]),
                       int(node["left"]), int(node["right"])])
    return result


def train(source, target):
    df = pd.read_csv(source)
    train_set, test_set = train_test_split(df, test_size=.2, random_state=42)
    pre = ColumnTransformer([("cat", OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=np.nan), CAT),
                             ("num", "passthrough", NUM)])
    reg = HistGradientBoostingRegressor(categorical_features=[True]*len(CAT) + [False]*len(NUM),
                                        learning_rate=.1, max_iter=1000, max_leaf_nodes=63,
                                        early_stopping=True, random_state=42)
    pipeline = Pipeline([("pre", pre), ("reg", reg)])
    pipeline.fit(train_set[CAT + NUM], train_set.log_price)
    pred = pipeline.predict(test_set[CAT + NUM])
    categories = dict(zip(CAT, [list(values) for values in pre.named_transformers_["cat"].categories_]))
    trees = [export_tree(row[0]) for row in reg._predictors]
    bias = float(reg._baseline_prediction[0, 0])
    exported = np.array([predict_log(row, trees, bias) for row in pre.transform(test_set[CAT + NUM])])
    np.testing.assert_allclose(exported, pred, rtol=0, atol=1e-12)
    actual = np.exp(test_set.log_price)
    estimates = np.exp(pred)
    metrics = dict(train=len(train_set), test=len(test_set), trees=len(trees), sklearn=sklearn.__version__,
                   r2_log=float(r2_score(test_set.log_price, pred)), mae=float(mean_absolute_error(actual, estimates)),
                   mdape=float(np.median(abs(estimates-actual)/actual)*100),
                   max_export_delta=float(np.max(np.abs(np.exp(exported)-estimates))))
    makes = dict(df[["manufacturer","manufacturer_grp"]].drop_duplicates().sort_values("manufacturer").values)
    peers = {make: [] for make in makes}
    for r in train_set.itertuples():
        peers[r.manufacturer].append([int(r.car_age), round(r.sqrt_mileage**2), int(r.price)])
    defaults = {c: int(train_set[c].mode().iat[0]) for c in ["accidents_or_damage","one_owner","personal_use_only"]}
    defaults["seller_rating"] = float(train_set.seller_rating.median())
    payload = dict(categories=categories, trees=trees, bias=bias, metrics=metrics, defaults=defaults, makes=makes, peers=peers)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(".tmp")
    with gzip.open(temporary, "wt", encoding="utf-8", compresslevel=6) as handle:
        json.dump(payload, handle, separators=(",",":"), allow_nan=False)
    temporary.replace(target)
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=ROOT / "data/cars_model_ready.csv.gz")
    parser.add_argument("--output", type=Path, default=ROOT / "data/model.json.gz")
    args = parser.parse_args()
    train(args.data, args.output)
