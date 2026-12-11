#!/bin/bash
# Build the constraint vector tiles (z5-13) from clean/*.geojson into tiles/
set -e
args=()
for x in np:5 aonb:5 hc:6 hl:6 whs:5 spa:5 sac:5 ramsar:5 sssi:6 nnr:7 lnr:8 ca:8 park:7 sam:9 wood:10 lb:11; do
 id=${x%:*}; z=${x#*:}; args+=(-L "{\"file\":\"clean/$id.geojson\",\"layer\":\"$id\",\"minzoom\":$z}")
done
rm -rf tiles
/tmp/tippecanoe/tippecanoe -q -e tiles -Z5 -z13 --no-tile-compression --coalesce-densest-as-needed --extend-zooms-if-still-dropping \
 --detect-shared-borders --simplification=6 --simplify-only-low-zooms --maximum-tile-bytes=300000 "${args[@]}"
