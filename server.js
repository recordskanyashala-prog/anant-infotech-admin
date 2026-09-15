const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const DB = path.join(DATA, 'db.json');
const UPLOADS = path.join(DATA, 'uploads');
const GENERATED = path.join(PUBLIC, 'generated');

for (const d of [DATA, UPLOADS, GENERATED]) fs.mkdirSync(d,{recursive:true});
if (!fs.existsSync(DB)) fs.writeFileSync(DB, JSON.stringify({users:[], template:null, events:[]},null,2));

function db(){ return JSON.parse(fs.readFileSync(DB,'utf8')); }
function save(x){ fs.writeFileSync(DB, JSON.stringify(x,null,2)); }
function json(res,status,obj){
  const b=Buffer.from(JSON.stringify(obj));
  res.writeHead(status,{'Content-Type':'application/json','Content-Length':b.length,'Access-Control-Allow-Origin':'*'});
  res.end(b);
}
function body(req, cb){
  let s=''; req.on('data',c=>{s+=c}); req.on('end',()=>{try{cb(JSON.parse(s||'{}'))}catch(e){json(req.res,400,{error:'Invalid JSON'})}});
}
function safe(s){ return String(s||'').replace(/[^a-zA-Z0-9._-]/g,'_'); }

function injectCredentials(html,userId,password,baseUrl){
  // Freeze User ID in the UI and make the password the only editable login field.
  html=html.replace(
    /(<input\b[^>]*\bid=["']loginUser["'][^>]*)(>)/i,
    (m,a,b)=>a.replace(/\sreadonly(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/ig,'')
      .replace(/\svalue\s*=\s*(?:"[^"]*"|'[^']*')/ig,'')+
      ' value="'+String(userId).replace(/"/g,'&quot;')+'" readonly tabindex="-1"'+b
  );
  // Replace the common login IIFE if present; otherwise inject an enforcement script.
  const loginScript = `
<script>
(function(){
  const FIXED_USER=${JSON.stringify(userId)};
  const FIXED_PASSWORD=${JSON.stringify(password)};
  const API_BASE=${JSON.stringify(baseUrl)};
  const u=document.getElementById('loginUser'), p=document.getElementById('loginPassword'), b=document.getElementById('loginButton');
  if(u){u.value=FIXED_USER;u.readOnly=true;u.setAttribute('readonly','readonly');u.tabIndex=-1;}
  async function report(event){
    try{
      await fetch(API_BASE+'/api/usage',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({userId:FIXED_USER,event:String(event||'process'),photoCount:Number(event&&event.photoCount||0),fileName:String(event&&event.fileName||''),clientTime:new Date().toISOString()})});
    }catch(e){ /* offline use is still allowed */ }
  }
  window.__reportImageCutterUsage=report;
  if(b) b.onclick=async function(){
    if(!p || p.value!==FIXED_PASSWORD){alert('Incorrect password');return;}
    const cover=document.getElementById('loginPage'); if(cover)cover.style.display='none';
    report({event:'login'});
  };
  // Current Image Cutter exposes outputs(file). Count the selected mode accurately.
  if(typeof window.outputs==='function'){
    const original=window.outputs;
    window.outputs=async function(file){
      const mode=document.querySelector('input[name="mode"]:checked')?.value||'both';
      const count=mode==='photo'||mode==='sign'?9:18;
      await report({event:'process',photoCount:count,fileName:file?.name||''});
      return original.apply(this,arguments);
    };
  }
})();
</script>`;
  return html.replace(/<script>\s*\(function\(\)\{\s*const userInput=.*?<\/script>\s*<\/body>/is, loginScript+'\n</body>')
    .replace('</body>', loginScript+'\n</body>');
}

function rebuildGenerated(){
  const d=db();
  if(!d.template?.path || !fs.existsSync(d.template.path)) return;
  for(const u of d.users){
    const out=path.join(GENERATED, safe(u.userId)+'.html');
    const html=fs.readFileSync(d.template.path,'utf8');
    fs.writeFileSync(out, injectCredentials(html,u.userId,u.password,process.env.PUBLIC_BASE_URL||''));
    u.generatedFile='/generated/'+safe(u.userId)+'.html';
  }
  save(d);
}

const index=fs.readFileSync(path.join(PUBLIC,'index.html'));
const style=fs.readFileSync(path.join(PUBLIC,'style.css'));

function serveStatic(req,res){
  const pathname=decodeURIComponent(url.parse(req.url).pathname);
  let file;
  if(pathname==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end(index)}
  if(pathname==='/style.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(style)}
  if(pathname.startsWith('/generated/')) file=path.join(PUBLIC,pathname);
  else return json(res,404,{error:'Not found'});
  if(!file.startsWith(PUBLIC)||!fs.existsSync(file)) return json(res,404,{error:'Not found'});
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(fs.readFileSync(file));
}

function parseMultipart(req, cb){
  const ct=req.headers['content-type']||'';
  const m=ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if(!m) return cb(new Error('multipart boundary missing'));
  const boundary=Buffer.from('--'+(m[1]||m[2]));
  const chunks=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{
    const buf=Buffer.concat(chunks), parts=[];let pos=0;
    while((pos=buf.indexOf(boundary,pos))!==-1){
      let start=pos+boundary.length;
      if(buf.slice(start,start+2).toString()==='--') break;
      if(buf.slice(start,start+2).toString()==='\r\n') start+=2;
      const headEnd=buf.indexOf(Buffer.from('\r\n\r\n'),start);
      if(headEnd<0) break;
      const headers=buf.slice(start,headEnd).toString();
      const next=buf.indexOf(boundary,headEnd+4);
      if(next<0) break;
      const content=buf.slice(headEnd+4,next-2);
      const disp=headers.match(/Content-Disposition:[^\r\n]*name="([^"]+)"(?:; filename="([^"]*)")?/i);
      if(disp) parts.push({name:disp[1],filename:disp[2]||'',data:content});
      pos=next;
    }
    cb(null,parts);
  });
}

const server=http.createServer((req,res)=>{
  const p=url.parse(req.url).pathname;
  if(req.method==='GET' && (p==='/'||p==='/style.css'||p.startsWith('/generated/'))) return serveStatic(req,res);
  if(req.method==='GET' && p==='/api/state'){
    const d=db();
    return json(res,200,{template:d.template,users:d.users.map(u=>({...u,passwordMasked:u.password.replace(/./g,'•')})),events:d.events.slice(-200).reverse()});
  }
  if(req.method==='POST' && p==='/api/template'){
    return parseMultipart(req,(err,parts)=>{
      if(err)return json(res,400,{error:err.message});
      const f=parts.find(x=>x.name==='software');
      if(!f||!f.filename)return json(res,400,{error:'Choose the main Image Cutter HTML file.'});
      const id=Date.now()+'_'+crypto.randomBytes(4).toString('hex');
      const dest=path.join(UPLOADS,id+'_'+safe(f.filename));
      fs.writeFileSync(dest,f.data);
      const d=db(); d.template={name:f.filename,path:dest,uploadedAt:new Date().toISOString()};
      save(d); rebuildGenerated();
      return json(res,200,{ok:true,template:d.template,userFiles:d.users.map(u=>u.generatedFile)});
    });
  }
  if(req.method==='POST' && p==='/api/users'){
    return body(req,()=>{ const d=db(); const u=String(req.body.userId||'').trim(), pw=String(req.body.password||'');
      if(!u||!pw)return json(res,400,{error:'User ID and password are required.'});
      if(d.users.some(x=>x.userId===u))return json(res,409,{error:'User ID already exists.'});
      const item={id:crypto.randomUUID(),userId:u,password:pw,fileName:String(req.body.fileName||''),generatedFile:null,photosProcessed:0,createdAt:new Date().toISOString(),lastSeenIp:null};
      d.users.push(item); save(d); rebuildGenerated(); json(res,200,{ok:true,user:item});
    });
  }
  if(req.method==='DELETE' && p.startsWith('/api/users/')){
    const id=p.split('/').pop(),d=db(),n=d.users.length;d.users=d.users.filter(u=>u.id!==id);save(d);rebuildGenerated();return json(res,200,{ok:d.users.length<n});
  }
  if(req.method==='POST' && p==='/api/usage'){
    return body(req,()=>{const d=db(),u=d.users.find(x=>x.userId===String(req.body.userId||''));if(!u)return json(res,404,{error:'Unknown User ID'});
      const ip=(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim();
      const pc=Number(req.body.photoCount||0); if(Number.isFinite(pc)&&pc>0)u.photosProcessed+=pc;u.lastSeenIp=ip;
      d.events.push({id:crypto.randomUUID(),userId:u.userId,event:req.body.event||'usage',fileName:req.body.fileName||'',photoCount:pc,ip,at:new Date().toISOString()});
      save(d);json(res,200,{ok:true,totalPhotos:u.photosProcessed,ip});
    });
  }
  json(res,404,{error:'Not found'});
});
server.listen(PORT,HOST,()=>console.log(`Admin Panel running on http://${HOST}:${PORT}`));
