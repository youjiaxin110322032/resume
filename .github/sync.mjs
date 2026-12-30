// 把 Google 試算表的內容寫回 index.html，當作讀不到試算表時的備用內容。
// 產生 HTML 的規則直接取自 index.html 裡的程式，所以兩邊格式不會不同。
import {readFileSync,writeFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const FILE='index.html',raw=readFileSync(FILE,'utf8'),crlf=raw.includes('\r\n'),src=raw.replace(/\r\n/g,'\n');
const load=(h,o)=>new JSDOM(h,o);
const setup=doc=>{
  const js=doc.querySelector('script').textContent,a=js.indexOf("const SHEET="),b=js.indexOf('const apply=(');
  if(a<0||b<a)throw Error('index.html 裡找不到同步程式');
  return new Function('document','$',`const now={};const film=()=>{},reveal=()=>{};${js.slice(a,b)};return{SHEET,tabs,parse,norm,now}`)(doc,q=>doc.querySelector(q));
};
const dom=load(src,{includeNodeLocations:true}),doc=dom.window.document,{SHEET,tabs,parse,norm,now}=setup(doc);
if(!SHEET)throw Error('尚未設定試算表 ID');

const base=process.env.SHEET_BASE||'https://docs.google.com/spreadsheets/d/';
const get=async name=>{
  let err;
  for(let i=0;i<3;i++){
    if(i)await new Promise(f=>setTimeout(f,3000*i));
    try{
      const r=await fetch(`${base}${SHEET}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(name)}`,{signal:AbortSignal.timeout(15000)});
      if(!r.ok||!/csv/.test(r.headers.get('content-type')||''))throw Error(`HTTP ${r.status}`);
      const d=parse(await r.text()),key=tabs[name][0];
      if(!d.h.includes(key)||(name!=='基本資料'&&!d.h.includes('顯示')))throw Error('標題列不符');
      d.rows=d.rows.filter(x=>x[key].trim());
      if(!d.rows.length)throw Error('沒有任何內容');
      return d.rows;
    }catch(e){err=e}
  }
  throw Error(`「${name}」分頁讀取失敗：${err.message}`);
};
// 任何一個分頁有問題就整批不更新
const data=Object.fromEntries(await Promise.all(Object.keys(tabs).map(async n=>[n,await get(n)])));

const edits=[],replace=(from,to,text)=>edits.push([from,to,text]);
const inner=(el,html)=>{const l=dom.nodeLocation(el);replace(l.startTag.endOffset,l.endTag.startOffset,html)};
const outer=(el,html)=>{const l=dom.nodeLocation(el);replace(l.startOffset,l.endOffset,html)};

// 各區塊：先算出新內容；「基本資料」會直接改 DOM，另外比對
const watch=['title','h1','.role','.role+p','.hero img','#labs .lead','.more','footer p','.act a'].map(q=>doc.querySelector(q));
const before=watch.map(e=>e.outerHTML),next={...now};
for(const[name,[,make]]of Object.entries(tabs)){
  const out=make(data[name].filter(r=>String(r['顯示']??'').trim()!=='否'));
  for(const[q,html]of Object.entries(out||{})){
    if(norm(html)===now[q])continue;
    next[q]=norm(html);
    inner(doc.querySelector(q),html.replace(/<\/(article|li)>(?=<)/g,'</$1>\n'));
  }
}
watch.forEach((e,i)=>{if(e.outerHTML!==before[i])outer(e,e.outerHTML)});
// 整區都選「否」時，連標題與導覽一起隱藏
const groups={work:['#work .two'],projects:['#projectList'],labs:['#labList','.labs'],skills:['#skills dl'],awards:['.aw'],education:['#school','.cert'],about:['.bio']};
for(const[id,qs]of Object.entries(groups)){
  const none=qs.every(q=>!next[q]);
  for(const el of[doc.getElementById(id),doc.querySelector(`nav a[href="#${id}"]`)])if(el.hasAttribute('hidden')!==none){
    const t=dom.nodeLocation(el).startTag,s=src.slice(t.startOffset,t.endOffset);
    replace(t.startOffset,t.endOffset,none?s.replace(/>$/,' hidden>'):s.replace(/ hidden(="")?(?=[ >])/,''));
  }
}
if(!edits.length){console.log('內容沒有變動');process.exit()}

let html=src;
for(const[a,b,t]of edits.sort((x,y)=>y[0]-x[0]))html=html.slice(0,a)+t+html.slice(b);

// 寫入前再驗證一次：重新解析後必須和試算表一致，程式碼也不能被動到
const chk=load(html).window.document,again=setup(chk);
if(chk.querySelector('script').textContent!==doc.querySelector('script').textContent)throw Error('驗證失敗：程式碼被改動');
for(const q in next)if(again.now[q]!==next[q])throw Error(`驗證失敗：${q}`);
writeFileSync(FILE,crlf?html.replace(/\n/g,'\r\n'):html);
console.log(`已更新 ${edits.length} 處`);
