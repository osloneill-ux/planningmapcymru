import json,re
R='raw/'
def t(s):
    s=str(s if s is not None else '').strip()
    return '' if s in ('None',) else s
def title(s):
    s=t(s)
    return s.title().replace("'S","'s") if s.isupper() else s
def split(s):
    s=t(s)
    if ' / ' in s: a,b=s.split(' / ',1); return b.strip(),a.strip()
    return s,s
FIX={'Llyn':'Llŷn','Ynys Mon':'Ynys Môn','Bryniau Clwyd A Dyffryn Dyfrdwy':'Bryniau Clwyd a Dyffryn Dyfrdwy','Clwydian Range And Dee Valley':'Clwydian Range and Dee Valley','Ynys Mon/Anglesey':''}
def aonb(s):
    s=t(s).split('(')[0].strip().title()
    cy,en=[x.strip() for x in s.split('/')] if '/' in s else (s,s)
    return FIX.get(en,en),FIX.get(cy,cy)
# (file, layer id, fn(props)->(en,cy,extra dict))
L=[
 ('NRW_SSSI','sssi',lambda p:(*split(p['sssi_name']),{})),
 ('NRW_SAC','sac',lambda p:(*split(p['SAC_name']),{})),
 ('NRW_SPA','spa',lambda p:(*split(p['SPA_Name']),{})),
 ('NRW_RAMSAR','ramsar',lambda p:(*split(p['RAM_name']),{})),
 ('NRW_NNR','nnr',lambda p:(title(p['NNR_Name']),title(p['NNR_Name']),{})),
 ('NRW_LNR','lnr',lambda p:(title(p['lnr_name']),title(p['lnr_name']),{})),
 ('NRW_ANCIENT_WOODLAND_INVENTORY_2021','wood',lambda p:(t(p['category_name']),t(p['category_name']),{})),
 ('conservation_areas_wales','ca',lambda p:(*(lambda s:(s.split(' - ')[0].strip(),s.split(' - ')[-1].strip()))(t(p['sitename'])),{'by':title(p['localplann'])})),
 ('Cadw_ListedBuildings','lb',lambda p:(t(p['Name']),t(p['Name_cy']) or t(p['Name']),{'g':t(p['Grade']),'r':t(p['RecordNumber'])})),
 ('Cadw_SAM','sam',lambda p:(t(p['Name']),t(p['Name_cy']) or t(p['Name']),{'r':t(p['SAMNumber'])})),
 ('cadw_rhpg_registeredareas','park',lambda p:(t(p['site_name_en']),t(p['site_name_cy']),{'g':t(p['grade_gradd']),'r':t(p['reference_number'])})),
 ('vGeoServer_WorldHeritageSites_Public','whs',lambda p:(t(p['Name']),t(p['Name']),{})),
 ('Cadw_HistoricLandscapes','hl',lambda p:(t(p['Name']),t(p['Name_cy']),{})),
 ('NRW_NATIONAL_PARK','np',lambda p:(*split(p['np_name']),{})),
 ('NRW_AONB','aonb',lambda p:(*aonb(p['AONB_NAME']),{})),
 ('NRW_HERITAGE_COAST','hc',lambda p:(title(p['Coast_name']),title(p['Coast_name']),{})),
]
for f,lid,fn in L:
    d=json.load(open(R+f+'.json'));out=[]
    for x in d['features']:
        if not x.get('geometry'):continue
        en,cy,ex=fn(x['properties'])
        pr={'n':en,'c':cy or en,**{k:v for k,v in ex.items() if v}}
        out.append({'type':'Feature','properties':pr,'geometry':x['geometry']})
    with open(f'clean/{lid}.geojson','w') as o: json.dump({'type':'FeatureCollection','features':out},o)
    print(lid,len(out),out[0]['properties'])
