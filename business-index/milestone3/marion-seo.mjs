import assert from 'node:assert/strict';

const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const schema=data=>'<script type="application/ld+json">'+
  JSON.stringify({'@context':'https://schema.org',...data}).replaceAll('<','\\u003c')+'</script>';

export function breadcrumbs(base,steps){
  return schema({'@type':'BreadcrumbList',itemListElement:[['','Sentinel Business Index'],...steps]
    .map(([path,name],i)=>({'@type':'ListItem',position:i+1,name,item:base+'/'+path}))});
}

// Share the guide's existing checks between the visible answer and structured data.
export function faq(question,checks){
  const answer=checks.map(item=>item.replace(/<[^>]+>/g,'').replaceAll('&amp;','&')).join(' ');
  return '<h3 class="guide-question">'+escape(question)+'</h3><ul>'+
    checks.map(item=>'<li>'+item+'</li>').join('')+'</ul>'+
    schema({'@type':'FAQPage',mainEntity:[{'@type':'Question',name:question,
      acceptedAnswer:{'@type':'Answer',text:answer}}]});
}

// Use final escaped values after profile disambiguation and category corrections.
export function metadata(html,url,image,trail){
  // Imported release headers, breadcrumbs and footers link to the 308 alias.
  html=html.replace(/(href="(?:https:\/\/directory\.ocalaassetsecurity\.com)?\/business-index)(?=["?#])/g,'$1/');
  return html.replace(/<head>[\s\S]*?<\/head>/,head=>{
    const title=head.match(/<title>([^<]+)<\/title>/)?.[1];
    const description=head.match(/<meta name="description" content="([^"]+)"/)?.[1];
    assert(title&&description,url);
    const fields={title,description,url,type:'website',image};
    return head.replace(/<meta (?:property="og:[^"]+"|name="twitter:card")[^>]*>|<link rel="canonical"[^>]*>/g,'')
      .replace('</head>',()=>'<link rel="canonical" href="'+url+'">'+
        Object.entries(fields).map(([key,value])=>'<meta property="og:'+key+'" content="'+value+'">').join('')+
        '<meta name="twitter:card" content="summary">'+trail+'</head>');
  });
}

const fence='fence-and-gate-sales-service';
const clusters=[
  [fence,'roofing','tree-service','landscaping','contractor'],
  ['equine',fence,'veterinarian','livestock-feed-and-supply-store','farm','horse-boarding','horse-trainer','horse-equipment-shop'],
  ['contractor','building-or-construction-service','electrician','hvac-service','plumbing','roofing'],
  ['legal-service','attorney-or-law-firm','paralegal-service']
];

export function relatedTrades(groups,link){
  const entries=new Map(groups.map(g=>[g.path.slice(11),g]));
  entries.set('equine',{name:'Equine',path:'equine'});
  return path=>{
    const key=path.replace(/^industries\//,'');
    const targets=new Set(clusters.filter(c=>c.includes(key)).flat());
    targets.delete(key);
    const peers=[...targets].map(k=>entries.get(k)).filter(Boolean);
    // For other categories prefer shared label words, otherwise offer the full trade index.
    if(!peers.length){
      const words=key.split('-').filter(w=>w.length>3&&!['service','store','shop','services'].includes(w));
      const others=groups.filter(g=>g.path!==path);
      const matches=others.filter(g=>words.some(w=>g.path.slice(11).split('-').includes(w)));
      peers.push(...matches.slice(0,4));
      if(!peers.length)return '<nav aria-label="Related trades"><h2>Related Trades in Marion County</h2><p>'+link('industries','Browse all trades by name')+'</p></nav>';
    }
    return '<nav aria-label="Related trades"><h2>Related Trades in Marion County</h2><p>'+
      peers.map(g=>link(g.path,escape(g.name))).join(' · ')+'</p></nav>';
  };
}
