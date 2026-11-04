import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
const [modulePath, reportPath, mode = 'dev'] = process.argv.slice(2);
if (!modulePath || !reportPath || !['dev','holdout'].includes(mode)) throw new Error('module report [dev|holdout]');
const { inspectSeo } = await import(pathToFileURL(modulePath));
const origin='https://publisher.example', count=mode==='dev'?8:13;
const pages=Array.from({length:count},(_,i)=>({path:`/blog/page-${i}/`,canonical:`${origin}/blog/page-${i}/`,index:true}));
const samples=[];let active=0,maxActive=0,requests=0;
const server=createServer((req,res)=>{
 const path=req.url;requests++;const page=pages.find(p=>p.path===path);
 if(page){active++;maxActive=Math.max(maxActive,active);}
 const delay=mode==='dev'?60:page?15+(Number(/page-(\d+)/.exec(path)[1])*37)%95:25;
 setTimeout(()=>{
  if(page)active--;
  if(path==='/robots.txt'){res.end('User-agent: *\nAllow: /\n');return;}
  if(path==='/blog/sitemap.xml'){res.end(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map(p=>`<url><loc>${p.canonical}</loc></url>`).join('')}</urlset>`);return;}
  if(!page){res.writeHead(404);res.end('Missing');return;}
  if(mode==='holdout'&&page===pages[5]){res.writeHead(503);res.end('Unavailable');return;}
  res.setHeader('content-type','text/html');res.end(`<html><head><title>${page.path}</title><link rel="canonical" href="${page.canonical}"></head><body><h1>Useful page</h1></body></html>`);
 },delay);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
 const target=`http://127.0.0.1:${server.address().port}`;
 for(let repeat=0;repeat<3;repeat++){
  active=0;maxActive=0;requests=0;const start=performance.now();
  const result=await inspectSeo({target,origin,basePath:'/blog',pages,timeoutMs:2000});
  const elapsedMs=performance.now()-start;
  const checks=result.checks.map(c=>({...c,path:c.path.replace(/__blogdawg_missing_\d+__/,'__missing__')}));
  const failures=checks.filter(c=>c.status==='fail');
  if(result.requests!==count+3||requests!==count+3)throw new Error('Request count changed');
  if(mode==='dev'?failures.length!==0:failures.length!==1||failures[0].check!=='page-status'||failures[0].path!==pages[5].path)throw new Error('Failure semantics changed');
  samples.push({elapsedMs,requests,maxActive,checks,checksHash:createHash('sha256').update(JSON.stringify(checks)).digest('hex')});
 }
}finally{await new Promise(resolve=>server.close(resolve));}
const sorted=samples.map(s=>s.elapsedMs).sort((a,b)=>a-b);
const report={mode,modulePath,moduleHash:createHash('sha256').update(readFileSync(modulePath)).digest('hex'),node:process.version,medianMs:sorted[1],samples};
writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({mode,medianMs:report.medianMs,maxActive:Math.max(...samples.map(s=>s.maxActive)),hashes:samples.map(s=>s.checksHash),reportPath}));
