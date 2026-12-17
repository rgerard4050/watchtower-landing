const base=require('./playwright.config.js');module.exports={...base,projects:base.projects.map(p=>({...p,use:{...p.use,channel:'msedge'}}))};
