// Protected Preview adapter for the published cohort. No keys, database connections or writes.
const {createHandler}=require('../lib/bi-api.cjs');
const {coverage,rows}=require('../lib/cohort.json');
const read=require('../lib/snapshot.cjs')({coverage,rows});
module.exports=(req,res)=>{
 res.setHeader('X-Robots-Tag','noindex, nofollow');
 res.setHeader('X-Index-Source','published-snapshot');
 if(process.env.VERCEL_ENV!=='preview'||!process.env.VERCEL_URL||req.headers.host!==process.env.VERCEL_URL){res.writeHead(404);return res.end()}
 return createHandler({read,origin:'https://'+process.env.VERCEL_URL})(req,res);
};
