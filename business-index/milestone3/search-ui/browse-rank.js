// Shared browse ordering. Featured and kiosk policies are supplied by the directory.
const names=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
export function compareListings(a,b,{query,origin,area,demote}){
 return Number(b.featured)-Number(a.featured)||demote(a)-demote(b)||
  (origin?a.distance-b.distance:0)||b.score-a.score||
  (!query&&!origin&&!area?(names.compare(a.n,b.n)||a.id.localeCompare(b.id)):0)||a.order-b.order;
}
