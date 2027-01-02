// Organic result ordering; a Featured badge never buys or changes position.
const names=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
export function compareListings(a,b,{query,origin,area,demote}){
 return demote(a)-demote(b)||(origin?a.distance-b.distance:0)||b.score-a.score||
  (!query&&!origin&&!area?(names.compare(a.n,b.n)||a.id.localeCompare(b.id)):0)||a.order-b.order;
}
// Browse groups match only published listing categories / existing explicit local tags.
// They may overlap; counts are directory coverage, not verification or reviews.
export const categories=[
 ['Restaurants',/\b(?:restaurant|cafe|coffee shop|diner|bakery|food truck)\b/,'Utensils'],
 ['Automotive',/\b(?:automotive|auto|car repair|car wash|tire|motorcycle|body shop)\b/,'Car'],
 ['Healthcare',/\b(?:health|doctors? office|dental|dentist|clinic|hospital|pharmacy|outpatient|medical|optometry|optician|chiropractor|physiotherapy)\b/,'HeartPulse'],
 ['Construction',/\b(?:contractor|construction|hvac|plumb\w*|roof\w*|electrician|electrical service|landscap\w*|handyman|home repair|fence|painting service)\b/,'Hammer'],
 ['Beauty',/\b(?:salon|barber|spa|beauty|nail|massage therapy)\b/,'Scissors'],
 ['Retail',/\b(?:store|retail|shop|supermarket|grocery|boutique)\b/,'ShoppingBag'],
 ['Professional services',/\b(?:professional service|insurance|real estate|accountant|accounting|attorney|law firm|financial service|bookkeeping|consulting)\b/,'Briefcase'],
 ['Equine',null,'Trees'],
 ['Community organizations',/\b(?:charity|religious organization|place of worship|social or community service|community center|nonprofit)\b/,'Building2']
];
export function matchesCategory(row,label){
 if(label==='Equine')return !!row.local?.equine;
 const group=categories.find(c=>c[0]===label);
 return !!group&&group[1]!==null&&group[1].test(String(row.type??'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' '));
}
export function discoveryCounts(rows){
 return categories.map(([label,,icon])=>({label,icon,count:rows.reduce((n,row)=>n+Number(matchesCategory(row,label)),0)})).filter(x=>x.count>0);
}
