// This adapter accepts public listings only. No authenticated sources or global layer registry.
const center=[-82.1401,29.1872];
const style=dark=>'https://tiles.openfreemap.org/styles/'+(dark?'dark':'liberty');
export const palette={
 Utensils:'#c24e32',Car:'#346baf',HeartPulse:'#be3864',Hammer:'#976022',
 Scissors:'#8640a3',ShoppingBag:'#3c63b6',Briefcase:'#38506f',Coffee:'#945337',
 Church:'#7940aa',Trees:'#217b45',GraduationCap:'#326381',Store:'#066954'
};
export function kind(label){
 const rules=[['Coffee',/coffee|cafe|bakery/],['Utensils',/restaurant|food|bar |pizza|dining/],
 ['Car',/car |auto|tire|truck/],['HeartPulse',/hospital|medical|health|dent|doctor|clinic|pharmacy/],
 ['Scissors',/salon|beauty|barber|spa /],['Hammer',/contract|construction|build|plumb|roof|repair/],
 ['ShoppingBag',/shop|store|retail/],['Church',/worship|church/],['Trees',/park|garden/],
 ['GraduationCap',/school|educat/],['Briefcase',/law|insurance|estate|account|service/]];
 return rules.find(([,re])=>re.test(label.toLowerCase()))?.[0]||'Store';
}
export function publicMap({icons,onSelect,onMove,onPick,onError,onGroup,onHover}){
 const gl=window.maplibregl;
 const map=new gl.Map({container:'map',style:style(false),center,zoom:11.4,minZoom:6,maxZoom:19,
  attributionControl:false,dragRotate:false,pitchWithRotate:false,renderWorldCopies:false});
 map.addControl(new gl.AttributionControl({compact:false}));
 const source='public-businesses';
 let dark=false,data={type:'FeatureCollection',features:[]},user,focus,ready=false;
 const pinImages=Promise.all(Object.entries(palette).map(async ([name,color])=>{
  const image=new Image();
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="76" height="88" viewBox="0 0 38 44"><path fill="'+color+'" stroke="white" stroke-width="2" d="M19 42C16 37 2 29 2 18a17 17 0 1 1 34 0c0 11-14 19-17 24Z"/><g transform="translate(9 8) scale(.83)" fill="none" stroke="white" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">'+icons(name,true)+'</g></svg>';
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  await image.decode();
  return [name,image];
 }));
 map.on('style.load',async()=>{
  for(const layer of map.getStyle().layers){
   if(layer['source-layer']==='poi')map.setLayoutProperty(layer.id,'visibility','none');
  }
  for(const [name,img] of await pinImages)if(!map.hasImage(name))map.addImage(name,img,{pixelRatio:2});
  map.addSource(source,{type:'geojson',data,cluster:true,clusterRadius:48,clusterMaxZoom:18,maxzoom:19});
  const clusters=['has','point_count'];
  const radius=['step',['coalesce',['get','point_count'],0],16,10,20,100,24,1000,29];
  map.addLayer({id:'groups',type:'circle',source,filter:clusters,paint:{
   'circle-color':['step',['get','point_count'],'#136958',50,'#0d4951',300,'#122539'],
   'circle-stroke-width':2.5,'circle-stroke-color':'#f9d392','circle-radius':radius}});
  map.addLayer({id:'numbers',type:'symbol',source,filter:clusters,layout:{
   'text-field':['to-string',['get','point_count_abbreviated']],'text-font':['Noto Sans Bold'],
   'text-size':13,'text-allow-overlap':true},paint:{'text-color':'#ffffff'}});
  map.addLayer({id:'featured-halo',source,type:'circle',
   filter:['all',['!',clusters],['==',['get','featured'],true]],
   paint:{'circle-radius':20,'circle-translate':[0,-20],'circle-color':'#f9d392',
    'circle-stroke-color':'#865514','circle-stroke-width':2}});
  map.addLayer({id:'verified-halo',source,type:'circle',
   filter:['all',['!',clusters],['==',['get','verified'],true]],
   paint:{'circle-radius':24,'circle-translate':[0,-22],'circle-color':'#176b54',
    'circle-stroke-color':'#ffffff','circle-stroke-width':3}});
  map.addLayer({id:'places',source,type:'symbol',filter:['!',clusters],layout:{
   'icon-image':['get','icon'],'icon-anchor':'bottom','icon-allow-overlap':true,'icon-size':.89}});
  ready=true;
 });
 map.on('error',e=>{if(!ready)onError('Map unavailable. Directory search still works.');console.warn(e.error?.message)});
 for(const id of ['groups','places']){
  map.on('mouseenter',id,()=>map.getCanvas().style.cursor='pointer');
  map.on('mouseleave',id,()=>map.getCanvas().style.cursor='');
 }
 // Map-to-list hover sync: report the pin under the pointer so the matching result row can be highlighted.
 if(onHover){
  map.on('mousemove','places',e=>{
   const ids=[...new Set((e.features||[]).filter(f=>!f.properties.cluster).map(f=>f.properties.id))];
   onHover(ids.length===1?ids[0]:null);
  });
  map.on('mouseleave','places',()=>onHover(null));
  map.on('mouseout',()=>onHover(null));
 }
 map.on('click',async e=>{
  if(onPick([e.lngLat.lat,e.lngLat.lng])||!ready)return;
  const hits=map.queryRenderedFeatures(e.point,{layers:['groups','places']});
  const hit=hits[0];
  if(!hit)return;
  if(hit.properties.cluster){
   const src=map.getSource(source),id=hit.properties.cluster_id;
   const zoom=await src.getClusterExpansionZoom(id);
   if(zoom>18 || map.getZoom()>=18){
    const leaves=await src.getClusterLeaves(id,hit.properties.point_count,0);
    onGroup(leaves.map(x=>x.properties.id));
   }else map.easeTo({center:hit.geometry.coordinates,zoom,duration:440});
  }else{
   const ids=[...new Set(hits.filter(f=>!f.properties.cluster).map(f=>f.properties.id))];
   if(ids.length>1)onGroup(ids);else onSelect(ids[0]);
  }
 });
 map.on('dragend',onMove);map.on('zoomend',e=>{if(e.originalEvent)onMove()});
 const marker=className=>{
  const element=document.createElement('div');element.className=className;
  return new gl.Marker({element});
 };
 const ro=new ResizeObserver(()=>map.resize());ro.observe(map.getContainer());
 return {
  update(rows){
   data={type:'FeatureCollection',features:rows.filter(r=>r.pt).map(r=>({type:'Feature',properties:{id:r.id,icon:r.icon,featured:!!r.featured,verified:!!r.verified},
    geometry:{type:'Point',coordinates:[r.pt[1],r.pt[0]]}}))};
   if(ready)map.getSource(source).setData(data);
  },
  highlight(r){
   focus?.remove();
   if(r?.pt)focus=marker('focus-dot').setLngLat([r.pt[1],r.pt[0]]).addTo(map);
  },
  locate(pt,radius){
   user?.remove();if(!pt)return;
   const pos=[pt[1],pt[0]];user=marker('user-dot').setLngLat(pos).addTo(map);
   const dx=radius/(69*Math.cos(pt[0]*Math.PI/180)),dy=radius/69;
   map.fitBounds([[pt[1]-dx,pt[0]-dy],[pt[1]+dx,pt[0]+dy]],{padding:36,maxZoom:15});
  },
  bounds:()=>map.getBounds().toArray().flat(),
  
  reset:()=>map.easeTo({center,zoom:11.4,duration:480}),
  zoom:n=>{map.zoomTo(map.getZoom()+n);onMove()},
  fly:pt=>map.easeTo({center:[pt[1],pt[0]],zoom:Math.max(15,map.getZoom()),duration:480}),
  theme(){dark=!dark;ready=false;map.setStyle(style(dark),{diff:false});return dark},
  resize:()=>map.resize()
 };
}
