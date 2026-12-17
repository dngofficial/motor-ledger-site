// Browser scorer for the fitted trees exported by train.py.
export const limits = {
  age: [0, 33, 1],
  mileage: [0, 388690, 1],
  asking_price: [1, 10000000, .01],
  engine_l: [.1, 12, .1],
  mpg: [1, 200, .1],
  seller_rating: [1, 5, .1],
  reviews: [0, 1000000, 1],
};

function number(row, key, optional = false) {
  const raw = String(row[key] ?? "").trim().replace(/(\d)_(?=\d)/g, "$1");
  if (!raw && optional) return null;
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const nonfinite = /^[+-]?(?:nan|inf(?:inity)?)$/i;
  if (!decimal.test(raw) && !nonfinite.test(raw)) {
    throw new Error(`${key} needs a number.`);
  }
  const value = Number(raw);
  const [low, high, step] = limits[key];
  const whole = step === 1;
  if (!Number.isFinite(value) || value < low || value > high || (whole && !Number.isInteger(value))) {
    throw new Error(`${key} needs a ${whole ? "whole number" : "number"} from ${low} to ${high}.`);
  }
  return value;
}

function choice(value, options, key) {
  const name = String(value).trim().toLowerCase();
  const match = options.find(option => option.toLowerCase() === name);
  if (match === undefined) {
    throw new Error(`${key} must be one of ${options.join(", ")}.`);
  }
  return match;
}

function roundEven(value) {
  const floor = Math.floor(value);
  if (value - floor === .5) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

function roundPercent(value) {
  // Match Python's tie-to-even rounding for exact binary halfway values.
  if (Math.abs(value) % .5 === .25) return roundEven(value * 10) / 10;
  return Number(value.toFixed(1));
}

function vehicleFeatures(age, mileage) {
  return {
    car_age: age,
    car_age_sq: age * age,
    sqrt_mileage: Number(Math.sqrt(mileage).toFixed(2)),
    miles_per_year: roundEven(mileage / Math.max(1, age)),
  };
}

function scenarioValues(value, offsets, max) {
  return [...new Set(offsets.map(offset => Math.max(0, Math.min(max, value + offset))))];
}

export class PriceModel {
  constructor(data) {
    this.data = data;
    const {schema, categories, makes} = data;
    this.config = {
      example: schema.example,
      makes: Object.keys(makes),
      choices: Object.fromEntries(
        Object.entries(schema.choices).map(([key, column]) => [key, categories[column]])
      ),
    };
    this.codes = Object.fromEntries(
      Object.entries(categories).map(([column, values]) => [
        column, new Map(values.map((value, index) => [value, index])),
      ])
    );
    this.trees = data.trees.map(tree => tree.map(node =>
      Array.isArray(node) && node[2] ? [node[0], BigInt(node[1]), ...node.slice(2)] : node
    ));
  }

  price(features) {
    const values = this.data.schema.features.map(key =>
      this.codes[key] ? this.codes[key].get(features[key]) : features[key]
    );
    let logPrice = this.data.bias;
    for (const tree of this.trees) {
      let node = tree[0];
      while (Array.isArray(node)) {
        const [feature, split, categorical, missingLeft, left, right] = node;
        const value = values[feature];
        let goesLeft = missingLeft;
        if (value != null) {
          goesLeft = categorical ? ((1n << BigInt(value)) & split) !== 0n : value <= split;
        }
        node = tree[goesLeft ? left : right];
      }
      logPrice += node;
    }
    return Math.exp(logPrice);
  }

  score(row) {
    const make = choice(row.make ?? "", this.config.makes, "make");
    const age = number(row, "age");
    const mileage = number(row, "mileage");
    const ask = number(row, "asking_price", true);
    const {defaults, schema} = this.data;
    const features = {
      ...vehicleFeatures(age, mileage),
      manufacturer_grp: this.data.makes[make],
      mileage_imputed: 0,
    };
    for (const [key, column] of Object.entries(schema.choices)) {
      features[column] = choice(row[key] || "Unknown", this.config.choices[key], key);
    }
    features.engine_displacement_L = number(row, "engine_l", true);
    features.combined_mpg = number(row, "mpg", true);
    features.mpg_imputed = Number(features.combined_mpg === null);
    const rating = number(row, "seller_rating", true);
    features.seller_rating = rating ?? defaults.seller_rating;
    features.seller_rating_missing = Number(rating === null);
    features.log_driver_reviews = Math.log1p(number(row, "reviews", true) ?? 0);
    features.history_missing = 0;
    const history = {accident: "accidents_or_damage", one_owner: "one_owner", personal_use: "personal_use_only"};
    for (const [key, column] of Object.entries(history)) {
      const value = choice(row[key] || "Unknown", ["Yes", "No", "Unknown"], key);
      if (value === "Unknown") features.history_missing = 1;
      features[column] = value === "Unknown" ? defaults[column] : Number(value === "Yes");
    }
    for (const [key, column] of [["turbo", "is_turbo"], ["hybrid_engine", "is_hybrid_engine"]]) {
      features[column] = Number(choice(row[key] || "No", ["Yes", "No"], key) === "Yes");
    }

    const predicted = this.price(features);
    const result = {
      make,
      age,
      mileage,
      estimate: roundEven(predicted),
      ask,
      gap: ask === null ? null : roundEven(ask - predicted),
      gap_percent: ask === null ? null : roundPercent((ask / predicted - 1) * 100),
    };
    return {result, features};
  }

  estimate(row, ageWindow, mileageWindow) {
    const {result, features} = this.score(row);
    const {make, age, mileage} = result;
    const ages = scenarioValues(age, [-4, -2, 0, 2, 4], limits.age[1]);
    const mileages = scenarioValues(mileage, [-30000, -15000, 0, 15000, 30000], limits.mileage[1]);
    const point = (a, m) => roundEven(this.price({...features, ...vehicleFeatures(a, m)}));
    result.series = {
      mileage: mileages.map(m => [m, point(age, m)]),
      age: ages.map(a => [a, point(a, mileage)]),
    };
    const prices = this.data.peers[make]
      .filter(([a, m]) => Math.abs(a - age) <= ageWindow && Math.abs(m - mileage) <= mileageWindow)
      .map(([, , price]) => price)
      .sort((a, b) => a - b);
    const middle = Math.floor(prices.length / 2);
    const median = prices.length % 2 ? prices[middle] : (prices[middle - 1] + prices[middle]) / 2;
    result.peers = {count: prices.length, median: prices.length ? roundEven(median) : null};
    return result;
  }
}

function* csvRecords(source) {
  // Match one field and its separator at a time, including newlines inside quotes.
  const pattern = /("(?:[^"]|"")*"|[^",\r\n][^,\r\n]*|)(,|\r\n?|\n|$)/y;
  let row = [];
  while (pattern.lastIndex < source.length) {
    const match = pattern.exec(source);
    if (!match) throw new Error("Invalid CSV quoting.");
    const [, value, separator] = match;
    if (value || separator === "," || row.length) {
      row.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    }
    if (separator !== ",") {
      yield row;
      row = [];
    } else if (pattern.lastIndex === source.length) {
      yield [...row, ""];
    }
  }
}

export function scoreCsv(model, source) {
  const records = csvRecords(source.replace(/^\uFEFF+/, ""));
  const headers = (records.next().value ?? []).map(value => value.trim().toLowerCase());
  const {fields, required} = model.data.schema;
  if (!headers.length || new Set(headers).size !== headers.length) {
    throw new Error("The file needs a header with unique column names.");
  }
  const missing = required.filter(name => !headers.includes(name));
  if (missing.length) throw new Error(`Missing required columns: ${missing.join(", ")}.`);
  const unknown = headers.filter(name => !fields.includes(name)).sort();
  if (unknown.length) throw new Error(`Unrecognized columns: ${unknown.join(", ")}. See the CSV field guide.`);

  let record = 0;
  const results = [];
  for (const values of records) {
    record++;
    if (values.every(value => !value.trim())) continue;
    if (results.length >= 500) throw new Error("Use up to 500 non-empty listings per file.");

    const item = {record, make: "", estimate: null, ask: null, gap: null, gap_percent: null, error: ""};
    try {
      if (values.length !== headers.length) throw new Error("The number of values differs from the header.");
      const row = Object.fromEntries(headers.map((name, index) => [name, values[index]]));
      const {result: {make, estimate, ask, gap, gap_percent}} = model.score(row);
      Object.assign(item, {make, estimate, ask, gap, gap_percent});
    } catch (error) {
      item.error = error.message;
    }
    results.push(item);
  }
  if (!results.length) throw new Error("Add at least one listing below the header.");
  return results;
}
