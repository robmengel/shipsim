# Data Sources

| Data | Source | Notes |
|---|---|---|
| Bathymetry | NOAA NCEI Great Lakes Bathymetry (Superior, Michigan, Huron, Erie, Ontario, St. Clair) & CHS NONNA-10 | Native NCEI grids are ~3 arc-seconds (St. Clair, Soo, and Welland resampled to 1 arc-second, with 0.5 arc-second harbor insets). Canadian Welland Canal, Port Weller, and Port Colborne soundings blend CHS NONNA-10 10 m WCS bathymetry (Open Government Licence – Canada). Depths are relative to Low Water Datum (IGLD 85). |
| Navigational channels | NOAA Office of Coast Survey Electronic Navigational Charts (S-57) & optional CHS S-57 (`CA573010`) | Charted dredged-area project depths, depth areas, soundings, and land features; Welland Canal also supports optional local drop-in CHS S-57 `CA573010`. |
| Shoreline | NOAA medium-resolution shoreline / GSHHG | For land mask & coastline mesh. |
| Vector shoreline | OpenStreetMap (ODbL 1.0) & OpenSeaMap `seamark:*` | Detroit River (`relation/5678328`), Canadian Lake Superior/Ontario harbors, and Welland Canal (`relation/7762554`, `relation/3794578`, `relation/1726697`) banks, breakwaters, and aids to navigation. |
| Land elevation | USGS 3DEP / SRTM | Optional, for visuals near ports. |
| Water levels | NOAA CO-OPS Great Lakes gauges | Offset from chart datum (future). |
| Weather/waves | NOAA NDBC buoys (e.g. 45001, 45004, 45006), GLERL GLCFS | Calibrate presets now; live feeds later. |
| Vessel particulars | Public fleet data (Lake Carriers' Association, operator spec sheets) | Approximate hydro coefficients from published regressions. |

> Verify licensing/attribution for each dataset before distributing processed tiles.
