# Data Sources

| Data | Source | Notes |
|---|---|---|
| Bathymetry | NOAA NCEI Great Lakes Bathymetry (Superior, Michigan, Huron, Erie, Ontario, St. Clair) | ~3 arc-second grids; depths relative to Low Water Datum (IGLD 85). Tile + quantize via `data-pipeline/`. |
| Shoreline | NOAA medium-resolution shoreline / GSHHG | For land mask & coastline mesh. |
| Land elevation | USGS 3DEP / SRTM | Optional, for visuals near ports. |
| Water levels | NOAA CO-OPS Great Lakes gauges | Offset from chart datum (future). |
| Weather/waves | NOAA NDBC buoys (e.g. 45001, 45004, 45006), GLERL GLCFS | Calibrate presets now; live feeds later. |
| Vessel particulars | Public fleet data (Lake Carriers' Association, operator spec sheets) | Approximate hydro coefficients from published regressions. |

> Verify licensing/attribution for each dataset before distributing processed tiles.
