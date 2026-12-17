# Motor Ledger
A browser app for comparing U.S. used-car asking prices. The dataset is a historical cars.com sample with model years through 2023. The fitted model runs in your browser for both single listings and CSV files.

## Publish on GitHub Pages

1. Push the contents of this folder to the root of a GitHub repository, including `.github/workflows/pages.yml`. The site output in `_site/`, editor settings, and Python caches are ignored by Git.
2. In the repository, open **Settings → Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**. [GitHub Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
3. In **Actions**, open **Deploy Motor Ledger to GitHub Pages** and run it on the default branch. Subsequent pushes to the default branch deploy automatically. The workflow posts the live URL in the `github-pages` environment.

The workflow bundles the interface, example CSV and fitted model. The training CSV stays in the source repository. GitHub Pages serves the bundle from the project URL, typically `https://<owner>.github.io/<repository>/`.

## Preview the static site

Run these commands with Python 3.10 or newer, then open http://127.0.0.1:8000/.

```sh
python build_site.py
python -m http.server 8000 --bind 127.0.0.1 --directory _site
```

Use `python3` or `py -3` in place of `python` if needed. The build uses only the Python standard library.

## Run the demo
Use Python 3.10 or newer (tested on 3.12). Open a terminal in this folder after extracting the ZIP.
- Windows: `py -3 app.py`
- macOS or Linux: `python3 app.py`

The app opens http://127.0.0.1:8000/ in your browser. Keep the terminal open and press Ctrl+C to stop. If the browser does not open, enter the printed address. Use `python3 app.py --port 8001 --no-browser` to choose another port. No pip installation, network connection, cloud service or sibling phase folder is needed to run the product.

## Reproduce the walkthrough
1. Under **Price check**, click **Load example**. The five-year-old Toyota at 60,000 mi has an estimated ask of $23,228, versus a $24,500 seller ask.
2. Change only the ask to 22500 and update. The estimate stays the same. Restore the ask and change the odometer to 90000, then update. The estimate becomes $21,052. Use **Load example** to restore all fields.
3. Switch the chart from **Mileage** to **Age**. Both scenarios hold the other entered attributes fixed and recompute the derived features. In **Comparable listings**, switch to exact age and ±5,000 mi. The reference group shrinks from 305 to 28 training listings.
4. In **CSV workspace**, download the example, choose that file and select **Score file**. All four example rows score. **Export results** saves estimates, asking prices, differences and validation errors.
5. To reproduce the incomplete-row example, make the following UTF-8 file, upload it and score again. One row should score and one should identify the invalid odometer.
   ```csv
   make,age,mileage,asking_price
   Toyota,5,60000,24500
   Honda,4,unknown,22900
   ```
6. **Model notes** compares the five original Phase 2 price benchmarks. The source notebooks, six-minute recording and timed script are in the full submission.

## Use another dataset
Start with `static/example.csv` for a full worked schema. For a minimal CSV, use just `make,age,mileage`. One row represents one listing. Supply age at the time of listing and a whole-mile odometer. The historical extract uses 2023 minus model year. An optional seller ask enables dollar and percentage comparisons. The interactive CSV field guide lists all accepted columns and values. The header is case-insensitive, as are categories. Use plain numbers and omit currency symbols. An unknown column or missing required header rejects the file; a bad value rejects only that row. Up to 500 nonblank records per upload are supported. Use a file smaller than 1 MB. Row numbers count CSV records after the header, including skipped blank records. Scoring a CSV uses the shipped fit. It does not retrain on the upload.

## Refit and verify the supplied model (optional)
The source file is already in `data/`. Use a Python 3.12 virtual environment in this folder. Install with `python -m pip install -r requirements-training.txt`, then run `python train.py`. Use `python train.py --output temp_model.json.gz` to write a separate model and keep the default file. The script reuses the winning Phase 2 settings, refits on the original training split and verifies that the exported tree scorer matches scikit-learn on all 9,953 holdout rows. The script checks an absolute tolerance of 1e-12 on log price and reports the largest dollar difference. The original notebook in src/phase2 contains the cross-validation search. After rebuilding the default model, restart `app.py` or rebuild the static site with `build_site.py`. Commit the updated `data/model.json.gz` to deploy it through GitHub Actions.

## Files
- `build_site.py` builds the static site and its browser model from the fitted model in `data/`.
- `app.py` starts a loopback HTTP server and exposes the original JSON scoring endpoints.
- `model.py` validates individual values, generates the 23 features, traverses the exported trees, and calculates scenario points and observed peer medians.
- `train.py` fits, evaluates and exports the winning pipeline. The exporter reads private tree arrays in the pinned scikit-learn version.
- `data/model.json.gz` contains tree nodes, category encodings, input defaults, metrics and training-set peer rows. Peer odometers are reconstructed by squaring the rounded square-root mileage.
- `data/cars_model_ready.csv.gz` is the unchanged Phase 2 modeling CSV, compressed for the optional refit.
- `static/` contains the browser interface, model scorer, CSV workspace and worked CSV.
