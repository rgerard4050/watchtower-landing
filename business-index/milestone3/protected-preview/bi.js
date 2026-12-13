// Protected Preview adapter for the published cohort. No keys, database connections or writes.
const {createHandler}=require('../lib/bi-api.cjs');
const {coverage,rows}=require('../lib/cohort.json');
const byId=new Map(rows.map(row=>[row.id,row]));
const radians=x=>x*Math.PI/180;
function within(row,{km,lat,lon}){
 if(km===undefined)return true;
 const a=radians(lat),b=radians(row.latitude);
 const dot=Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(radians(row.longitude-lon));
 return 6371*Math.acos(Math.max(-1,Math.min(1,dot)))<=km;
}
function group(rows,industry){
 const counts=new Map();
 for(const {state_code:state,city,county,county_geoid,region,industry:name} of rows){
  const key=industry?{industry:name}:{state,region,county,county_geoid,city};
  const id=JSON.stringify(key),value=counts.get(id)||{...key,profiles:0};
  value.profiles++;counts.set(id,value);
 }
 return [...counts.values()].sort((a,b)=>(a.city||a.industry).localeCompare(b.city||b.industry)||
  (a.county_geoid||'').localeCompare(b.county_geoid||''));
}
function read(op,p){
 const {page=1,limit=25}=p;
 const paginate=list=>({page,limit,total:list.length,items:list.slice((page-1)*limit,page*limit)});
 if(op==='coverage')return {...coverage,source:'published_snapshot'};
 if(op==='business'||op==='history'){
  const row=byId.get(p.id);
  return !row?null:op==='business'?row:paginate([row]);
 }
 if(op==='commercial_activity')return {...paginate([]),status:'no_approved_records'};
 if(!['search','locations','industries'].includes(op))return null;
 const tokens=(p.q||'').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
 const selected=rows.filter(row=>(!p.state||p.state===row.state_code)&&(!p.county||p.county===row.county_geoid)&&
  (!p.city||p.city.toLowerCase()===row.city.toLowerCase())&&
  (!p.industry||p.industry.toLowerCase()===row.industry.toLowerCase())&&within(row,p)&&
  tokens.every(t=>[row.name,row.city,row.industry,row.address].join(' ').toLowerCase().includes(t)));
 return paginate(op==='search'?selected:group(selected,op==='industries'));
}
module.exports=(req,res)=>{
 res.setHeader('X-Robots-Tag','noindex, nofollow');
 res.setHeader('X-Index-Source','published-snapshot');
 if(process.env.VERCEL_ENV!=='preview'||!process.env.VERCEL_URL||req.headers.host!==process.env.VERCEL_URL||
    rows.length!==3265||byId.size!==3265){res.writeHead(404);return res.end()}
 return createHandler({read,origin:'https://'+process.env.VERCEL_URL})(req,res);
};
