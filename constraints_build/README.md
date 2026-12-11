# Constraint tiles

The Constraints view on the map draws its boundaries from vector tiles in `site/constraints/tiles/`.
They are built from DataMapWales (Natural Resources Wales, Cadw and Welsh Government data, Open Government Licence).
Flood zones are not in the tiles: the map shows NRW's own flood map images, and the pin card asks DataMapWales live.

To rebuild (a few times a year is plenty), from this folder:

1. `./download.sh` (about 450 MB of GeoJSON into `raw/`)
2. `python3 normalise.py` (names in English and Welsh into `clean/`)
3. `./tiles.sh` (needs [tippecanoe](https://github.com/felt/tippecanoe))
4. Replace `site/constraints/tiles` with `tiles`, and update the Cadw date in `site/constraints.js`.

`raw/`, `clean/` and `tiles/` here are not committed.
