#!/bin/bash
# Download the constraint layers for all of Wales from DataMapWales (WFS, GeoJSON, WGS84) into raw/.
# All are Open Government Licence. Then run normalise.py and tiles.sh, and copy tiles/ to site/constraints/tiles.
set -e; mkdir -p raw; cd raw
printf "%s\n" inspire-nrw:NRW_SSSI inspire-nrw:NRW_SAC inspire-nrw:NRW_SPA inspire-nrw:NRW_RAMSAR inspire-nrw:NRW_NNR inspire-nrw:NRW_LNR \
 inspire-nrw:NRW_ANCIENT_WOODLAND_INVENTORY_2021 geonode:conservation_areas_wales inspire-wg:Cadw_ListedBuildings inspire-wg:Cadw_SAM \
 geonode:cadw_rhpg_registeredareas inspire-wg:vGeoServer_WorldHeritageSites_Public inspire-wg:Cadw_HistoricLandscapes \
 inspire-nrw:NRW_NATIONAL_PARK inspire-nrw:NRW_AONB inspire-nrw:NRW_HERITAGE_COAST |
 xargs -P 6 -I{} sh -c 't={}; n=${t#*:}; curl -s -m 900 -o $n.json "https://datamap.gov.wales/geoserver/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=$t&outputFormat=application/json&srsName=EPSG:4326"; echo $n'
