import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath:'/opt/google/chrome/chrome', headless:'new', args:['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({width:1440,height:900});
await p.goto('http://localhost:8091/', {waitUntil:'networkidle2'});
await p.waitForSelector('#password');
await p.type('#password','jakhnoon123');
await p.evaluate(()=>{Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('دخول')).click()});
await p.waitForSelector('.stat');
const r = await p.evaluate(()=>{
  const g=(s)=>{const e=document.querySelector(s); if(!e) return null; const b=e.getBoundingClientRect(); return {w:Math.round(b.width),h:Math.round(b.height),x:Math.round(b.x)};};
  return {shell:g('.shell'), side:g('.side'), main:g('.main'), grid:g('.grid'), body:document.body.getBoundingClientRect().width};
});
console.log('layout', JSON.stringify(r));
const login = await fetch('http://localhost:8090/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role:'customer',phone:'0999555333',password:'123456'})}).then(r=>r.json());
const t = login.token;
const convs = await fetch('http://localhost:8090/api/conversations',{headers:{authorization:'Bearer '+t}}).then(r=>r.json());
const cid = convs.conversations[0].id;
for (const m of [5,10,15,30]) {
  const q = await fetch(`http://localhost:8090/api/conversations/${cid}/quote?minutes=${m}`,{headers:{authorization:'Bearer '+t}}).then(r=>r.json());
  console.log('quote', m, JSON.stringify(q.quote));
}
await b.close();
