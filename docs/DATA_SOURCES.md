# Data Sources

| Data | Source | Notes |
|---|---|---|
| Bathymetry | NOAA NCEI Great Lakes Bathymetry (Superior, Michigan, Huron, Erie, Ontario, St. Clair) | Native grids are ~3 arc-seconds; St. Clair tiles are bilinearly refined to 1 arc-second before ENC overlays. Depths are relative to Low Water Datum (IGLD 85). |
| Navigational channels | NOAA Office of Coast Survey Electronic Navigational Charts (S-57) | Charted dredged-area project depths, depth areas, soundings, and land features for the St. Clair Flats and the river to Lake Huron. |
| Shoreline | NOAA medium-resolution shoreline / GSHHG | For land mask & coastline mesh. |
| Vector shoreline | OpenStreetMap relation/5678328 | Detroit River banks and islands; ODbL 1.0. |
| Land elevation | USGS 3DEP / SRTM | Optional, for visuals near ports. |
| Water levels | NOAA CO-OPS Great Lakes gauges | Offset from chart datum (future). |
| Weather/waves | NOAA NDBC buoys (e.g. 45001, 45004, 45006), GLERL GLCFS | Calibrate presets now; live feeds later. |
| Vessel particulars | Public fleet data (Lake Carriers' Association, operator spec sheets) | Approximate hydro coefficients from published regressions. |

> Verify licensing/attribution for each dataset before distributing processed tiles.
