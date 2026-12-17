"""Feature schema, input validation and dependency-free inference for the exported boosting model."""
import gzip
import json
import math
import statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CAT = ["manufacturer_grp", "drivetrain", "fuel_type", "trans_type", "exterior_color_family", "interior_color_family"]
NUM = ["car_age", "car_age_sq", "sqrt_mileage", "miles_per_year", "combined_mpg", "engine_displacement_L",
       "is_turbo", "is_hybrid_engine", "accidents_or_damage", "one_owner", "personal_use_only",
       "seller_rating", "log_driver_reviews", "history_missing", "seller_rating_missing",
       "mileage_imputed", "mpg_imputed"]
FIELDS = ["make", "age", "mileage", "asking_price", "drivetrain", "fuel_type", "transmission",
          "engine_l", "mpg", "turbo", "hybrid_engine", "accident", "one_owner", "personal_use",
          "seller_rating", "reviews", "exterior", "interior"]
REQUIRED = ["make", "age", "mileage"]
EXAMPLE = dict(zip(FIELDS, ["Toyota", 5, 60000, 24500, "FWD", "Gasoline", "Automatic",
                            2.5, 29, "No", "No", "No", "Yes", "Yes", 4.5, 50, "Gray/Silver", "Black"]))
CATEGORY_MAP = {"drivetrain": "drivetrain", "fuel_type": "fuel_type", "transmission": "trans_type",
                "exterior": "exterior_color_family", "interior": "interior_color_family"}


def encode(features, category_codes):
    return [category_codes[name].get(features[name]) for name in CAT] + [features[name] for name in NUM]


def predict_log(values, trees, bias):
    """A split stores [feature, threshold or category bitmask, kind, missing-left, left, right]."""
    result = bias
    for tree in trees:
        index = 0
        while isinstance(node := tree[index], list):
            feature, split, categorical, missing_left, left, right = node
            v = values[feature]
            if v is None or v != v:
                goes_left = missing_left
            elif categorical:
                goes_left = (1 << int(v)) & split
            else:
                goes_left = v <= split
            index = left if goes_left else right
        result += node
    return result


def number(row, key, low, high, *, optional=False, whole=False):
    value = str(row.get(key, "")).strip()
    if not value and optional:
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{key} needs a number.") from None
    if not math.isfinite(n) or not low <= n <= high or (whole and not n.is_integer()):
        kind = "whole number" if whole else "number"
        raise ValueError(f"{key} needs a {kind} from {low:g} to {high:g}.")
    return int(n) if whole else n


def choice(value, options, name):
    options_by_name = {s.casefold(): s for s in options}
    key = str(value).strip().casefold()
    if key not in options_by_name:
        raise ValueError(f"{name} must be one of " + ", ".join(options) + ".")
    return options_by_name[key]


class PriceModel:
    def __init__(self, path=ROOT / "data" / "model.json.gz"):
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            self.data = json.load(handle)
        self.codes = {name: {v: i for i, v in enumerate(self.data["categories"][name])} for name in CAT}

    def features(self, row):
        """Translate buyer inputs to the 23 fields in the original notebook's feature order."""
        make = choice(row.get("make", ""), self.data["makes"], "make")
        age = number(row, "age", 0, 33, whole=True)
        miles = number(row, "mileage", 0, 388690, whole=True)
        price = number(row, "asking_price", 1, 10000000, optional=True)
        f = {"manufacturer_grp": self.data["makes"][make], "car_age": age, "car_age_sq": age**2,
             "sqrt_mileage": round(math.sqrt(miles), 2), "miles_per_year": round(miles / max(1, age)),
             "mileage_imputed": 0}
        for key, col in CATEGORY_MAP.items():
            f[col] = choice(row.get(key) or "Unknown", self.codes[col], key)
        f["engine_displacement_L"] = number(row, "engine_l", 0.1, 12, optional=True)
        f["combined_mpg"] = number(row, "mpg", 1, 200, optional=True)
        f["mpg_imputed"] = int(f["combined_mpg"] is None)
        f["seller_rating"] = number(row, "seller_rating", 1, 5, optional=True)
        f["seller_rating_missing"] = int(f["seller_rating"] is None)
        if f["seller_rating_missing"]:
            f["seller_rating"] = self.data["defaults"]["seller_rating"]
        f["log_driver_reviews"] = math.log1p(number(row, "reviews", 0, 1000000, optional=True, whole=True) or 0)
        f["history_missing"] = 0
        for key, col in [("accident", "accidents_or_damage"), ("one_owner", "one_owner"), ("personal_use", "personal_use_only")]:
            value = choice(row.get(key) or "Unknown", ["Yes", "No", "Unknown"], key)
            if value == "Unknown":
                f["history_missing"] = 1
                f[col] = self.data["defaults"][col]
            else:
                f[col] = int(value == "Yes")
        for key, col in [("turbo", "is_turbo"), ("hybrid_engine", "is_hybrid_engine")]:
            f[col] = int(choice(row.get(key) or "No", ["Yes", "No"], key) == "Yes")
        return make, miles, price, f

    def price(self, f):
        return math.exp(predict_log(encode(f, self.codes), self.data["trees"], self.data["bias"]))

    def estimate(self, row, detailed=False, age_window=1, mileage_window=15000):
        make, miles, ask, f = self.features(row)
        predicted = self.price(f)
        result = {"estimate": round(predicted), "ask": ask,
                  "gap": None if ask is None else round(ask - predicted),
                  "gap_percent": None if ask is None else round((ask / predicted - 1) * 100, 1)}
        if not detailed:
            return result
        age = f["car_age"]
        ages = sorted({max(0, min(33, age + delta)) for delta in (-4,-2,0,2,4)})
        mileages = sorted({max(0, min(388690, miles + delta)) for delta in (-30000,-15000,0,15000,30000)})
        def point(a, m):
            scenario = dict(f, car_age=a, car_age_sq=a*a, sqrt_mileage=round(math.sqrt(m), 2),
                            miles_per_year=round(m / max(1, a)))
            return round(self.price(scenario))
        result["series"] = {"mileage": [[m, point(age, m)] for m in mileages], "age": [[a, point(a, miles)] for a in ages]}
        peers = [p for a, m, p in self.data["peers"][make] if abs(a-age)<=age_window and abs(m-miles)<=mileage_window]
        result["peers"] = {"count": len(peers), "median": round(statistics.median(peers)) if peers else None}
        result.update(make=make, age=age, mileage=miles)
        return result
