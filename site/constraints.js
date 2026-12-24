// ---- Constraints view ----
// A second map, switched from the top bar: nature, heritage, landscape and flood designations from open
// government data (Natural Resources Wales, Cadw, Welsh Government, all under the Open Government Licence).
// Boundaries come from our own vector tiles (built by constraints_build/, from DataMapWales); flood zones are
// NRW's own map images. Tap the map or search a postcode to drop a pin: the card asks DataMapWales what
// applies at that exact spot, and offers the planning report.
// This file runs after the main script and uses its globals (map, lang, $, esc, RM, isSheet, sheetPx, placesOn).
(()=>{
const REPORT_URL="https://app.planninghelp.cymru/report/"; // the £9 planning report (built separately)
const WFS="https://datamap.gov.wales/geoserver/ows";
const WMS=l=>`${WFS}?service=WMS&request=GetMap&version=1.1.1&layers=${l}&styles=&format=image/png&transparent=true&srs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256`;
const G={ // groups: colour, English, Welsh
 nature:["#34d399","Nature","Natur"],heritage:["#fbbf24","Heritage","Treftadaeth"],
 land:["#60a5fa","Landscape","Tirwedd"],water:["#38bdf8","Flood risk","Perygl llifogydd"]};
// kind: group, colour, pattern, English, Welsh, WFS layer, geometry column, on at start
const K={
 sssi:["nature","#34d399","stripe","Site of Special Scientific Interest","Safle o Ddiddordeb Gwyddonol Arbennig","inspire-nrw:NRW_SSSI","geom",1],
 sac:["nature","#2dd4bf","cross","Special Area of Conservation","Ardal Cadwraeth Arbennig","inspire-nrw:NRW_SAC","fme_geometry",1],
 spa:["nature","#a3e635","back","Special Protection Area","Ardal Gwarchodaeth Arbennig","inspire-nrw:NRW_SPA","fme_geometry",1],
 ramsar:["nature","#22d3ee","dots","Ramsar wetland","Gwlyptir Ramsar","inspire-nrw:NRW_RAMSAR","fme_geometry",1],
 nnr:["nature","#86efac",null,"National nature reserve","Gwarchodfa natur genedlaethol","inspire-nrw:NRW_NNR","fme_geometry",1],
 lnr:["nature","#bef264",null,"Local nature reserve","Gwarchodfa natur leol","inspire-nrw:NRW_LNR","geom",1],
 wood:["nature","#4ade80","dots","Ancient woodland","Coetir hynafol","inspire-nrw:NRW_ANCIENT_WOODLAND_INVENTORY_2021","geom",0],
 ca:["heritage","#fbbf24","dots","Conservation area","Ardal gadwraeth","geonode:conservation_areas_wales","geom",1],
 lb:["heritage","#ffd43b",null,"Listed building","Adeilad rhestredig","inspire-wg:Cadw_ListedBuildings","geom",1],
 sam:["heritage","#f472b6","cross","Scheduled monument","Heneb gofrestredig","inspire-wg:Cadw_SAM","geom",1],
 park:["heritage","#fb923c","stripe","Registered historic park or garden","Parc neu ardd hanesyddol gofrestredig","geonode:cadw_rhpg_registeredareas","the_geom",1],
 whs:["heritage","#c084fc","back","World Heritage Site","Safle Treftadaeth y Byd","inspire-wg:vGeoServer_WorldHeritageSites_Public","geom",1],
 hl:["heritage","#d8b4fe",null,"Registered historic landscape","Tirwedd hanesyddol gofrestredig","inspire-wg:Cadw_HistoricLandscapes","geom",0],
 np:["land","#60a5fa",null,"National park","Parc cenedlaethol","inspire-nrw:NRW_NATIONAL_PARK","geom",1],
 aonb:["land","#a5b4fc",null,"National Landscape (AONB)","Tirwedd Genedlaethol (AHNE)","inspire-nrw:NRW_AONB","fme_geometry",1],
 hc:["land","#67e8f9",null,"Heritage coast","Arfordir treftadaeth","inspire-nrw:NRW_HERITAGE_COAST","fme_geometry",0],
 flood:["water","#3b82f6",null,"Flood zone: rivers and sea","Parth llifogydd: afonydd a'r môr","inspire-nrw:NRW_FLOODZONE_RIVERS_SEAS_MERGED","geom",1],
 surf:["water","#93c5fd",null,"Flood zone: surface water","Parth llifogydd: dŵr wyneb","inspire-nrw:NRW_FLOODZONE_SURFACE_WATER_AND_SMALL_WATERCOURSES","geom",0]};
const RASTER=new Set(["flood","surf"]),POINTS=new Set(["lb"]);
const on=Object.fromEntries(Object.keys(K).map(k=>[k,!!K[k][7]]));
const TX={
 en:{apps:"Applications",cons:"Constraints",h1:"Planning constraints in Wales",
  intro:"Nature, heritage, landscape and flood designations from open government data. Search a postcode or tap the map to see what applies to a spot.",
  hint:"<b>Tap the map</b> or search a postcode to drop a pin and see the constraints at that spot.",
  here:"This spot",at:"At this spot",near:"Within 50 metres",more:n=>`Show ${n} more`,n1:"constraint",nn:"constraints",
  look:"Checking DataMapWales…",none:"No mapped constraints at this spot. Some things, such as tree preservation orders and Article 4 directions, are not in the open data: check with the council.",
  out:"This spot isn't on land in Wales. The constraints here only cover Wales, so we can't check it.",
  fail:"DataMapWales did not answer. Try again in a moment.",record:"Cadw record",
  cta:"Planning report for this spot",price:"£9",
  small:"From open data published by Natural Resources Wales, Cadw and the Welsh Government. A guide, not a legal search.",
  grade:"Grade",close:"Close",
  src:'Contains Natural Resources Wales information © Natural Resources Wales and database right. Designated Historic Asset GIS Data, The Welsh Historic Environment Service (Cadw), 10 December 2026. Conservation areas: Welsh Government, from local planning authorities. All under the <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener">Open Government Licence</a>, via <a href="https://datamap.gov.wales/" target="_blank" rel="noopener">DataMapWales</a>. Contains Ordnance Survey data.',
  zoom:"Zoom in to see",show:"Show",hide:"Hide"},
 cy:{apps:"Ceisiadau",cons:"Cyfyngiadau",h1:"Cyfyngiadau cynllunio yng Nghymru",
  intro:"Dynodiadau natur, treftadaeth, tirwedd a llifogydd o ddata agored y llywodraeth. Chwiliwch am god post neu tapiwch y map i weld beth sy'n berthnasol i fan.",
  hint:"<b>Tapiwch y map</b> neu chwiliwch am god post i ollwng pin a gweld y cyfyngiadau yn y fan honno.",
  here:"Y fan hon",at:"Yn y fan hon",near:"O fewn 50 metr",more:n=>`Dangos ${n} arall`,n1:"cyfyngiad",nn:"cyfyngiad",
  look:"Yn gwirio DataMapWales…",none:"Dim cyfyngiadau ar y map yn y fan hon. Nid yw rhai pethau, fel gorchmynion cadw coed a chyfarwyddiadau Erthygl 4, yn y data agored: holwch y cyngor.",
  out:"Nid yw'r fan hon ar dir yng Nghymru. Dim ond Cymru y mae'r cyfyngiadau yma'n ei chwmpasu, felly ni allwn ei gwirio.",
  fail:"Ni atebodd DataMapWales. Rhowch gynnig arall arni mewn munud.",record:"Cofnod Cadw",
  cta:"Adroddiad cynllunio ar gyfer y fan hon",price:"£9",
  small:"O ddata agored a gyhoeddwyd gan Cyfoeth Naturiol Cymru, Cadw a Llywodraeth Cymru. Canllaw, nid chwiliad cyfreithiol.",
  grade:"Gradd",close:"Cau",
  src:'Yn cynnwys gwybodaeth Cyfoeth Naturiol Cymru © Cyfoeth Naturiol Cymru a hawl cronfa ddata. Data GIS Asedau Hanesyddol Dynodedig, Gwasanaeth Amgylchedd Hanesyddol Cymru (Cadw), 10 Rhagfyr 2026. Ardaloedd cadwraeth: Llywodraeth Cymru, gan awdurdodau cynllunio lleol. Y cyfan dan y <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener">Drwydded Llywodraeth Agored</a>, drwy <a href="https://datamap.gov.wales/" target="_blank" rel="noopener">MapDataCymru</a>. Yn cynnwys data Arolwg Ordnans.',
  zoom:"Chwyddwch i weld",show:"Dangos",hide:"Cuddio"}};
const tx=()=>TX[lang==="cy"?"cy":"en"],kn=k=>K[k][lang==="cy"?4:3];
const MINZ={lb:11,wood:10,sam:9,flood:9,surf:11};

// ---- Patterns, drawn once on a canvas: stripes, crosshatch, dots ----
function pattern(kind,col){const s=16,c=document.createElement("canvas");c.width=c.height=s*2;const g=c.getContext("2d");g.scale(2,2);
 g.strokeStyle=col;g.fillStyle=col;g.lineWidth=1.6;g.globalAlpha=.9;
 const line=(a,b,c2,d)=>{g.beginPath();g.moveTo(a,b);g.lineTo(c2,d);g.stroke();};
 if(kind==="stripe"||kind==="cross"){line(-4,s+4,s+4,-4);line(-4,4,4,-4);line(s-4,s+4,s+4,s-4);}
 if(kind==="back"||kind==="cross"){line(-4,-4,s+4,s+4);line(s-4,-4,s+4,4);line(-4,s-4,4,s+4);}
 if(kind==="dots"){g.beginPath();g.arc(4,4,1.7,0,7);g.arc(12,12,1.7,0,7);g.fill();}
 return c;}
const patURL={};for(const k in K){const p=K[k][2];if(p)patURL[k]=pattern(p,K[k][1]).toDataURL();}
const chipStyle=k=>`--k:${K[k][1]};${patURL[k]?`--p:url(${patURL[k]}) ${K[k][1]}22`:`--p:${K[k][1]}55`}`;

// ---- Top bar switch ----
const ICA='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>';
const ICC='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 12.5l9 5 9-5M3 16.5l9 5 9-5" opacity=".7"/></svg>';
const modes=document.createElement("div");modes.className="modes";modes.setAttribute("role","group");
modes.innerHTML=`<button type="button" id="m_apps" aria-pressed="true">${ICA}<span class="ml"></span></button><button type="button" id="m_cons" aria-pressed="false">${ICC}<span class="ml"></span></button>`;
$("home").after(modes);

// ---- Sidebar panel ----
const panel=document.createElement("div");panel.id="cpanel";$("find").after(panel);
function drawPanel(){const t=tx();let h=`<p class="chint">${t.hint}</p>`;
 for(const g in G){h+=`<section class="cgroup"><h2>${G[g][lang==="cy"?2:1]}</h2>`;
  for(const k in K){if(K[k][0]!==g)continue;const z=MINZ[k];
   h+=`<button type="button" class="clayer" data-k="${k}" aria-pressed="${on[k]}" style="${chipStyle(k)}"><span class="chip${POINTS.has(k)?" dot":""}"></span><span>${esc(kn(k))}${z?`<small>${t.zoom} (${z}+)</small>`:""}</span><span class="sw" aria-hidden="true"></span></button>`;}
  h+="</section>";}
 panel.innerHTML=h+`<p class="csrc">${t.src}</p>`;}
panel.onclick=e=>{const b=e.target.closest(".clayer");if(!b)return;const k=b.dataset.k;on[k]=!on[k];b.setAttribute("aria-pressed",on[k]);applyVis(k);};

// ---- Map layers ----
let added=false;
function addLayers(){if(added)return;added=true;
 for(const k in patURL){const img=new Image();img.onload=()=>{if(!map.hasImage("pat-"+k))map.addImage("pat-"+k,img,{pixelRatio:2});};img.src=patURL[k];}
 map.addSource("cons",{type:"vector",tiles:[location.origin+"/constraints/tiles/{z}/{x}/{y}.pbf"],minzoom:5,maxzoom:13,
  attribution:'Constraints: © <a href="https://naturalresources.wales/" target="_blank" rel="noopener">NRW</a>, <a href="https://cadw.gov.wales/" target="_blank" rel="noopener">Cadw</a>, Welsh Government, OGL, via <a href="https://datamap.gov.wales/" target="_blank" rel="noopener">DataMapWales</a>'});
 for(const k of RASTER)map.addSource("cons-"+k,{type:"raster",tiles:[WMS(K[k][5])],tileSize:256,minzoom:MINZ[k],attribution:"Flood Map for Planning © NRW"});
 // Draw below the place names, so names stay readable.
 const before=map.getStyle().layers.find(l=>l.type==="symbol")?.id;
 const add=l=>map.addLayer({...l,layout:{...(l.layout||{}),visibility:"none"}},before);
 // Big areas first, so small ones sit on top of them.
 const order=["hl","np","aonb","hc","flood","surf","spa","sac","ramsar","sssi","nnr","lnr","wood","whs","park","ca","sam"];
 for(const k of order){const c=K[k][1],sl={source:"cons","source-layer":k};
  if(RASTER.has(k)){add({id:`c-${k}`,type:"raster",source:"cons-"+k,paint:{"raster-opacity":0,"raster-opacity-transition":{duration:700},"raster-saturation":.4,"raster-brightness-min":.1}});continue;}
  const big=k==="np"||k==="aonb"||k==="hl";
  add({id:`c-${k}-fill`,type:"fill",...sl,paint:{"fill-color":c,"fill-opacity":0,"fill-opacity-transition":{duration:700}}});
  if(patURL[k])add({id:`c-${k}-pat`,type:"fill",...sl,paint:{"fill-pattern":"pat-"+k,"fill-opacity":0,"fill-opacity-transition":{duration:700}}});
  add({id:`c-${k}-glow`,type:"line",...sl,paint:{"line-color":c,"line-width":big?10:6,"line-blur":big?8:5,"line-opacity":0,"line-opacity-transition":{duration:700}}});
  add({id:`c-${k}-line`,type:"line",...sl,paint:{"line-color":c,"line-width":["interpolate",["linear"],["zoom"],6,big?1.4:.8,13,big?2.6:2],"line-opacity":0,"line-opacity-transition":{duration:700},
   ...(k==="ca"||k==="aonb"?{"line-dasharray":[3,2]}:{})}});
  add({id:`c-${k}-hi`,type:"line",...sl,filter:["in",["get","n"],["literal",[]]],paint:{"line-color":"#ffffff","line-width":3,"line-dasharray":[0,4,3]}});}
 // Listed buildings: a glowing dot, gold for grade I, orange for II*, yellow for II.
 const gc=["match",["get","g"],"I","#fff3b0","II*","#fb923c","#ffd43b"];
 add({id:"c-lb-glow",type:"circle",source:"cons","source-layer":"lb",paint:{"circle-color":gc,"circle-radius":["interpolate",["linear"],["zoom"],11,6,16,16],"circle-blur":1,"circle-opacity":0,"circle-opacity-transition":{duration:700}}});
 add({id:"c-lb",type:"circle",source:"cons","source-layer":"lb",paint:{"circle-color":gc,"circle-radius":["interpolate",["linear"],["zoom"],11,2.2,16,6],"circle-stroke-color":"#101418","circle-stroke-width":1,"circle-opacity":0,"circle-stroke-opacity":0,"circle-opacity-transition":{duration:700}}});
 add({id:"c-lb-hi",type:"circle",source:"cons","source-layer":"lb",filter:["in",["get","n"],["literal",[]]],paint:{"circle-color":"#ffffff","circle-radius":["interpolate",["linear"],["zoom"],11,4,16,9],"circle-stroke-color":"#ffd43b","circle-stroke-width":2}});
 map.addSource("cpin-r",{type:"geojson",data:{type:"FeatureCollection",features:[]}});
 add({id:"cpin-r",type:"line",source:"cpin-r",paint:{"line-color":"#ffd43b","line-width":1.5,"line-dasharray":[2,2],"line-opacity":.9}});
 add({id:"cpin-rf",type:"fill",source:"cpin-r",paint:{"fill-color":"#ffd43b","fill-opacity":.08}});}
const layersOf=k=>RASTER.has(k)?[`c-${k}`]:k==="lb"?["c-lb-glow","c-lb","c-lb-hi"]:[`c-${k}-fill`,`c-${k}-pat`,`c-${k}-glow`,`c-${k}-line`,`c-${k}-hi`].filter(id=>map.getLayer(id));
const OPA={fill:.1,pat:.7,glow:.45,line:.95};
function applyVis(k,delay=0){const show=cmode&&on[k];
 for(const id of layersOf(k)){if(show)map.setLayoutProperty(id,"visibility","visible");
  const set=()=>{if(!map.getLayer(id))return;try{
   if(RASTER.has(k))map.setPaintProperty(id,"raster-opacity",show?.75:0);
   else if(id==="c-lb"){map.setPaintProperty(id,"circle-opacity",show?1:0);map.setPaintProperty(id,"circle-stroke-opacity",show?1:0);}
   else if(id==="c-lb-glow")map.setPaintProperty(id,"circle-opacity",show?.55:0);
   else{const part=id.split("-").pop();if(OPA[part]!==undefined){const big=k==="np"||k==="aonb"||k==="hl";map.setPaintProperty(id,`${part==="glow"||part==="line"?"line":"fill"}-opacity`,show?(part==="fill"&&big?.05:OPA[part]):0);}}}catch(e){}};
  if(delay&&!RM)setTimeout(set,delay);else set();
  if(!show)setTimeout(()=>{if(!(cmode&&on[k])&&map.getLayer(id))map.setLayoutProperty(id,"visibility","none");},RM?0:760);}}

// ---- The map changes colour: a deep blue-green night for constraints ----
let saved=null;
const TINT=l=>{const id=l.id;
 if(l.type==="background")return{"background-color":"#06141c"};
 if(l.type==="fill"){if(/water/.test(id))return{"fill-color":"#0a3448"};if(/building/.test(id))return{"fill-color":"#0f2a36"};return{"fill-color":"#0b1f29"};}
 if(l.type==="line"){if(/waterway/.test(id))return{"line-color":"#0f5a7a"};if(/boundary/.test(id))return{"line-color":"#3d8aa3"};return null;}
 if(l.type==="symbol")return{"text-halo-color":"#06141c"};return null;};
function recolour(c){const ls=map.getStyle().layers.filter(l=>!l.id.startsWith("c-")&&!l.id.startsWith("cpin")&&l.id!=="apps-src");
 if(!saved){saved={};for(const l of ls){const t=TINT(l);if(!t)continue;saved[l.id]={};for(const p in t)saved[l.id][p]=map.getPaintProperty(l.id,p);}}
 for(const id in saved){const t=TINT(map.getLayer(id)?{id,type:map.getLayer(id).type}:{id});if(!t)continue;
  for(const p in t){try{map.setPaintProperty(id,p+"-transition",{duration:RM?0:900});}catch(_){}
   map.setPaintProperty(id,p,c?t[p]:saved[id][p]);}}}

// ---- Switching views ----
let cmode=false;
function sweep(){if(RM)return;const st=$("stage"),r=st.getBoundingClientRect(),b=$("m_cons").getBoundingClientRect(),d=document.createElement("div");
 const x=Math.min(Math.max(b.left+b.width/2-r.left,0),r.width),y=0,k=Math.hypot(Math.max(x,r.width-x),r.height)/20+2;
 d.className="sweep";d.style.translate=`${x}px ${y}px`;d.style.setProperty("--k",k);st.append(d);setTimeout(()=>d.remove(),1200);}
function setMode(c,quiet){if(c===cmode)return;if(c)closeCard({quiet:true});cmode=c;window.cmodeOn=c;
 $("main").classList.toggle("cmode",c);$("stage").classList.toggle("cmode",c);modes.classList.toggle("c",c);
 $("m_apps").setAttribute("aria-pressed",String(!c));$("m_cons").setAttribute("aria-pressed",String(c));
 const u=new URL(location.href);if(c)u.searchParams.set("view","constraints");else u.searchParams.delete("view");history.replaceState(null,"",u);
 render();   // the heading and intro for this view, then texts()
 const go=()=>{addLayers();recolour(c);
  // Groups light up one after another: landscape, water, nature, heritage.
  const wave={land:0,water:180,nature:360,heritage:540};
  for(const k in K)applyVis(k,quiet?0:wave[K[k][0]]);
  if(!c)clearPin();};
 if(map.isStyleLoaded())go();else map.once("idle",go);
 if(!quiet)sweep();}
$("m_apps").onclick=()=>setMode(false);$("m_cons").onclick=()=>setMode(true);

// ---- Words, in the page's language ----
function texts(){const t=tx();$("m_apps").querySelector(".ml").textContent=t.apps;$("m_cons").querySelector(".ml").textContent=t.cons;
 $("m_apps").setAttribute("aria-label",t.apps);$("m_cons").setAttribute("aria-label",t.cons);
 if(cmode){$("h1").textContent=t.h1;$("introtxt").textContent=t.intro;}
 drawPanel();if(pin)drawCard();}
const baseRender=window.render;
window.render=function(){baseRender.apply(this,arguments);texts();};
// render() is a function declaration in the main script, so the main script's own calls now come here too.
render=window.render;

// ---- Hover label ----
const tip=document.createElement("div");tip.id="ctip";tip.hidden=true;$("stage").append(tip);
const hoverIds=()=>Object.keys(K).filter(k=>on[k]&&!RASTER.has(k)).map(k=>k==="lb"?"c-lb":`c-${k}-fill`).filter(id=>map.getLayer(id));
map.on("mousemove",e=>{if(!cmode||isSheet()){tip.hidden=true;return;}
 const fs=map.queryRenderedFeatures(e.point,{layers:hoverIds()});if(!fs.length){tip.hidden=true;map.getCanvas().style.cursor=cmode?"crosshair":"";return;}
 // The smallest thing under the cursor is the one people mean: points first, then later layers (drawn on top).
 const f=fs.find(x=>x.layer.id==="c-lb")||fs[0],k=f.sourceLayer,p=f.properties;
 tip.style.setProperty("--k",K[k][1]);tip.innerHTML=`<small>${esc(kn(k))}${p.g?" · "+esc(tx().grade)+" "+esc(p.g):""}</small>${esc(lang==="cy"?p.c||p.n:p.n)}`;
 tip.style.left=e.point.x+"px";tip.style.top=e.point.y+"px";tip.hidden=false;map.getCanvas().style.cursor="crosshair";});
map.on("mouseout",()=>{tip.hidden=true;});

// ---- Pin, lookup and the card ----
let pin=null,pinLL=null,pinName="",found=null,ask=0;
const card=document.createElement("section");card.id="here";card.hidden=true;card.setAttribute("aria-live","polite");$("stage").append(card);
function ring(ll,m){const pts=[];for(let i=0;i<=48;i++){const a=i/48*2*Math.PI;pts.push([ll[0]+m/(111320*Math.cos(ll[1]*Math.PI/180))*Math.cos(a),ll[1]+m/110540*Math.sin(a)]);}return pts;}
function dropPin(ll,name){pinLL=ll;pinName=name||"";if(pin)pin.remove();
 const el=document.createElement("div");el.className="cpin";el.innerHTML='<i class="ring"></i><i class="base"></i><i class="head"></i>';
 pin=new maplibregl.Marker({element:el,anchor:"center"}).setLngLat(ll).addTo(map);
 map.getSource("cpin-r")?.setData({type:"Feature",geometry:{type:"Polygon",coordinates:[ring(ll,50)]}});
 found=null;drawCard();card.hidden=false;lookup(ll);}
function clearPin(){if(pin)pin.remove();pin=null;pinLL=null;found=null;card.hidden=true;map.getSource("cpin-r")?.setData({type:"FeatureCollection",features:[]});highlight({});}
// The same name rules as constraints_build/normalise.py, so the card's names match the map's.
const tt=s=>String(s??"").trim().replace(/^None$/,"");
const title=s=>{s=tt(s);return s===s.toUpperCase()?s.toLowerCase().replace(/(^|[\s'(-])\S/g,m=>m.toUpperCase()).replace(/'S\b/g,"'s"):s;};
const split=s=>{s=tt(s);if(s.includes(" / ")){const[a,b]=s.split(" / ");return[b.trim(),a.trim()];}return[s,s];};
const NAMES={sssi:p=>split(p.sssi_name),sac:p=>split(p.SAC_name),spa:p=>split(p.SPA_Name),ramsar:p=>split(p.RAM_name),
 nnr:p=>[title(p.NNR_Name),title(p.NNR_Name)],lnr:p=>[title(p.lnr_name),title(p.lnr_name)],wood:p=>[tt(p.category_name),tt(p.category_name)],
 ca:p=>{const s=tt(p.sitename),a=s.split(" - ");return[a[0].trim(),a[a.length-1].trim()];},
 lb:p=>[tt(p.Name),tt(p.Name_cy)||tt(p.Name)],sam:p=>[tt(p.Name),tt(p.Name_cy)||tt(p.Name)],park:p=>[tt(p.site_name_en),tt(p.site_name_cy)],
 whs:p=>[tt(p.Name),tt(p.Name)],hl:p=>[tt(p.Name),tt(p.Name_cy)],np:p=>split(p.np_name),
 aonb:p=>{const s=title(tt(p.AONB_NAME).split("(")[0]);const F={"Llyn":"Llŷn","Ynys Mon":"Ynys Môn","Bryniau Clwyd A Dyffryn Dyfrdwy":"Bryniau Clwyd a Dyffryn Dyfrdwy","Clwydian Range And Dee Valley":"Clwydian Range and Dee Valley"},
  [en,cy]=s.includes("/")?s.split("/").map(x=>x.trim()).reverse():[s,s];return[F[en]||en,F[cy]||cy];},
 hc:p=>[title(p.Coast_name),title(p.Coast_name)],flood:p=>[tt(p.risk),tt(p.risk_cy)||tt(p.risk)],surf:p=>[tt(p.risk),tt(p.risk_cy)||tt(p.risk)]};
async function wfs(k,filter,signal){const q=new URLSearchParams({service:"WFS",version:"2.0.0",request:"GetFeature",typeNames:K[k][5],outputFormat:"application/json",count:"20",CQL_FILTER:filter});
 const r=await fetch(WFS+"?"+q,{signal});if(!r.ok)throw 0;const d=await r.json();
 return d.features.map(f=>{const p=f.properties,[n,c]=NAMES[k](p);return{k,n,c,g:tt(p.Grade||p.grade_gradd),r:tt(p.RecordNumber||p.SAMNumber)};});}
async function lookup(ll){const me=++ask,ac=new AbortController(),tm=setTimeout(()=>ac.abort(),15000),P=`SRID=4326;POINT(${ll[0].toFixed(6)} ${ll[1].toFixed(6)})`;
 const jobs=[];
 for(const k in K){if(k==="lb")continue;jobs.push(wfs(k,`INTERSECTS(${K[k][6]},${P})`,ac.signal).then(a=>a.map(x=>({...x,at:1}))));}
 jobs.push(wfs("lb",`DWITHIN(geom,${P},50,meters)`,ac.signal));
 jobs.push(wfs("sam",`DWITHIN(geom,${P},50,meters)`,ac.signal));
 // Is the spot inside a Welsh council's area? If that can't be checked, carry on as if it is.
 const land=fetch(WFS+"?"+new URLSearchParams({service:"WFS",version:"2.0.0",request:"GetFeature",typeNames:"geonode:localauthorities_hwm",propertyName:"name_en",outputFormat:"application/json",count:"1",CQL_FILTER:`INTERSECTS(geom,${P})`}),{signal:ac.signal})
  .then(r=>r.json()).then(d=>d.features.length>0).catch(()=>true);
 const [rs,inWales]=await Promise.all([Promise.allSettled(jobs),land]);clearTimeout(tm);if(me!==ask)return;
 const all=rs.filter(r=>r.status==="fulfilled").flatMap(r=>r.value);
 if(!all.length&&rs.every(r=>r.status==="rejected")){found={fail:1};drawCard();return;}
 // One line per thing; a monument that is both here and within 50 m shows once, as here.
 const seen=new Set(),at=[],near=[];
 for(const x of all.sort((a,b)=>(b.at||0)-(a.at||0))){const id=x.k+"|"+x.n+"|"+x.r;if(seen.has(id))continue;seen.add(id);(x.at?at:near).push(x);}
 // Flood zones come back one per patch: keep the highest zone of each kind.
 const fl=at.filter(x=>RASTER.has(x.k)),rest=at.filter(x=>!RASTER.has(x.k));
 const best={};for(const x of fl)if(!best[x.k]||x.n>best[x.k].n)best[x.k]=x;
 found={at:[...rest,...Object.values(best)],near,out:!inWales};drawCard();
 const by={};for(const x of [...found.at,...near])(by[x.k]??=[]).push(x.n);highlight(by);}
let ants=0,antT=null;
function highlight(by){for(const k in K){if(RASTER.has(k))continue;const id=k==="lb"?"c-lb-hi":`c-${k}-hi`;if(map.getLayer(id))map.setFilter(id,["in",["get","n"],["literal",by[k]||[]]]);}
 clearInterval(antT);if(RM||!Object.keys(by).length)return;
 // Marching ants round the shapes the pin is in.
 const steps=[[0,4,3],[.5,4,2.5],[1,4,2],[1.5,4,1.5],[2,4,1],[2.5,4,.5],[3,4,0],[0,.5,3,3.5],[0,1,3,3],[0,1.5,3,2.5],[0,2,3,2],[0,2.5,3,1.5],[0,3,3,1],[0,3.5,3,.5]];
 let ticks=0;   // the dashes march for about four seconds, then rest
 antT=setInterval(()=>{if(document.hidden)return;if(++ticks>steps.length*4){clearInterval(antT);return;}ants=(ants+1)%steps.length;
  for(const k in by){if(k==="lb"||RASTER.has(k))continue;const id=`c-${k}-hi`;if(map.getLayer(id))map.setPaintProperty(id,"line-dasharray",steps[ants]);}},70);}
function donut(items){const r=40,C=2*Math.PI*r,gs=Object.keys(G),cnt=gs.map(g=>items.filter(x=>K[x.k][0]===g).length),tot=cnt.reduce((a,b)=>a+b,0);
 let off=0,s=`<circle cx="48" cy="48" r="${r}" fill="none" stroke="#ffffff12" stroke-width="10"/>`;
 if(tot)gs.forEach((g,i)=>{if(!cnt[i])return;const len=C*cnt[i]/tot;
  s+=`<circle cx="48" cy="48" r="${r}" fill="none" stroke="${G[g][0]}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${Math.max(.1,len-6)} ${C}" stroke-dashoffset="${-off}">${RM?"":`<animate attributeName="stroke-dasharray" from="0 ${C}" to="${Math.max(.1,len-6)} ${C}" dur=".9s" begin="${(i*.12).toFixed(2)}s" fill="freeze" calcMode="spline" keySplines=".22 1 .36 1"/>`}</circle>`;off+=len;});
 return`<svg viewBox="0 0 96 96" aria-hidden="true">${s}</svg>`;}
function item(x,i){const t=tx(),name=lang==="cy"?x.c||x.n:x.n,link=x.k==="lb"&&x.r?`<a href="https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=${lang==="cy"?"cy":"en"}&id=${encodeURIComponent(x.r)}" target="_blank" rel="noopener">${t.record}</a>`:"";
 return`<div class="hitem" style="${chipStyle(x.k)};animation-delay:${i*60}ms"><span class="chip"></span><span><small>${esc(kn(x.k))}${x.g?`<span class="g">${esc(t.grade)} ${esc(x.g)}</span>`:""}</small><b>${esc(name)}</b>${link}</span></div>`;}
function drawCard(){if(!pinLL)return;const t=tx(),ll=pinLL;
 const q=new URLSearchParams({lat:ll[1].toFixed(6),lng:ll[0].toFixed(6),lang:lang==="cy"?"cy":"en"});if(pinName)q.set("place",pinName);
 const at=found?.at||[],near=found?.near||[],n=at.length+near.length;
 let body;
 if(!found)body=`<div class="hload"><i></i>${t.look}</div>`;
 else if(found.fail)body=`<p class="hnone">${t.fail}</p>`;
 else{body="";let i=0;
  if(at.length)body+=`<div class="hsec"><h4>${t.at}</h4>${at.map(x=>item(x,i++)).join("")}</div>`;
  if(near.length){const top=near.slice(0,5).map(x=>item(x,i++)).join(""),more=near.slice(5);
   body+=`<div class="hsec"><h4>${t.near}</h4>${top}${more.length?`<details class="hmore"><summary>${t.more(more.length)}</summary>${more.map(x=>item(x,i++)).join("")}</details>`:""}</div>`;}
  if(found.out)body=`<p class="hnone">${t.out}</p>`+body;
  else if(!n)body=`<p class="hnone">${t.none}</p>`;}
 // Count what applies, and offer the report, only where the data covers the spot.
 const covered=found&&!found.fail&&!found.out,count=covered?`${n} ${n===1?t.n1:t.nn} · `:"";
 card.innerHTML=`<button type="button" class="hx" aria-label="${t.close}">×</button>
 <div class="hhead${covered?"":" solo"}">${covered?`<div class="hring">${donut([...at,...near])}<b>${n}</b></div>`:""}<div><h3>${esc(pinName||t.here)}</h3><p>${count}${ll[1].toFixed(5)}, ${ll[0].toFixed(5)}</p></div></div>
 <div class="hbody">${body}</div>
 ${covered?`<div class="hcta"><a href="${REPORT_URL}?${q}"><span>${t.cta}</span><span class="price">${t.price}</span></a><p>${t.small}</p></div>`:""}`;
 card.querySelector(".hx").onclick=clearPin;}
map.on("click",e=>{if(!cmode)return;dropPin([e.lngLat.lng,e.lngLat.lat]);
 if(isSheet()&&typeof setSheet==="function")setSheet("peek");});
// A postcode search in this view drops the pin there.
window.consFound=(ll,name)=>{if(!cmode)return;if(typeof pcMarker!=="undefined"&&pcMarker)pcMarker.remove();dropPin(ll,name);};
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&cmode&&!card.hidden)clearPin();});

texts();
if(new URLSearchParams(location.search).get("view")==="constraints")setMode(true,true);
})();
