const CAP={reaction:1000,focus:1500,memory:6000,precision:800,logic:1000,color:1500,math:2500,table:5000,aim:1500};
const enc=new TextEncoder(),hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
async function hmac(key,msg){const k=await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']);return crypto.subtle.sign('HMAC',k,enc.encode(msg))}
function eq(a,b){if(a.length!=b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d==0}
async function auth(req,env){
 const h=req.headers.get('Authorization')||new URL(req.url).searchParams.get('a')||'';
 if(h.startsWith('tma ')&&env.BOT_TOKEN){
  const p=new URLSearchParams(h.slice(4)),hash=p.get('hash');if(!hash)return null;p.delete('hash');
  const dcs=[...p.entries()].map(([k,v])=>k+'='+v).sort().join('\n');
  const sec=await hmac(enc.encode('WebAppData'),env.BOT_TOKEN);
  if(!eq(hex(await hmac(sec,dcs)),hash))return null;
  if(Date.now()/1e3-Number(p.get('auth_date')||0)>86400)return null;
  let u;try{u=JSON.parse(p.get('user'))}catch(e){return null}
  if(!Number.isInteger(u.id))return null;
  return{id:u.id,name:[u.first_name,u.last_name].filter(Boolean).join(' ')||'Игрок',username:u.username?u.username.toLowerCase():null};
 }
 if(env.DEV==='1'&&h.startsWith('dev ')){const [id,name]=h.slice(4).split(':');if(/^\d{1,13}$/.test(id))return{id:+id,name:(name||'Dev').slice(0,32),username:'dev'+id}}
 return null}
const hits=new Map();
function limited(id){const n=Date.now();if(hits.size>5000)hits.clear();const h=hits.get(id)||[0,n];if(n-h[1]>6e4){h[0]=0;h[1]=n}h[0]++;hits.set(id,h);return h[0]>90}
const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi,pub=x=>({id:x.id,name:x.name,username:x.username,xp:x.xp});
export default{async fetch(req,env){
 const origin=req.headers.get('Origin')||'',allowed=(env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).includes(origin);
 const cors={'Access-Control-Allow-Origin':allowed?origin:'null','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS','Vary':'Origin'};
 const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{...cors,'Content-Type':'application/json'}});
 if(req.method=='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method==='GET'&&new URL(req.url).pathname==='/health')return J({ok:true,service:'neuro-api'});
 try{
  const u=await auth(req,env);if(!u)return J({error:'unauthorized'},401);
  if(limited(u.id))return J({error:'rate_limited'},429);
  const wm=new URL(req.url).pathname.match(/^\/ws\/room\/([A-Z0-9]{4,8})$/);
  if(wm){if(req.headers.get('Upgrade')!=='websocket')return J({error:'expected_websocket'},426);if(origin&&!allowed)return J({error:'forbidden_origin'},403);
   const stub=env.ROOM.get(env.ROOM.idFromName(wm[1])),h2=new Headers(req.headers);h2.set('X-Name',u.name.slice(0,32));return stub.fetch(new Request(req,{headers:h2}))}
  const db=env.DB,url=new URL(req.url),p=url.pathname,m=req.method,q=url.searchParams,now=Date.now();
  const body=m=='POST'?await req.json().catch(()=>({})):{};
  await db.prepare('INSERT INTO players(id,username,name,created) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET username=?2,name=?3').bind(u.id,u.username,u.name.slice(0,64),now).run();
  const getDuel=id=>db.prepare('SELECT d.*,c.name cname,o.name oname FROM duels d JOIN players c ON c.id=d.creator LEFT JOIN players o ON o.id=d.opponent WHERE d.id=?').bind(id).first();
  if(m=='GET'&&p=='/api/me'){return J({me:await db.prepare('SELECT id,name,username,xp,streak FROM players WHERE id=?').bind(u.id).first()})}
  if(m=='POST'&&p=='/api/score'){
   const k=String(body.kind||''),pm=k.match(/^g:([a-z]+):([0-3])$/),dm=k.match(/^daily:(\d{4}-\d\d-\d\d)$/),game=pm?pm[1]:body.game;
   if(!(pm||dm)||!CAP[game])return J({error:'bad_kind'},400);
   if(dm&&!(Math.abs(Date.parse(dm[1])-now)<2*864e5))return J({error:'bad_date'},400);
   if(!int(body.score,0,CAP[game])||!int(body.xp,0,500)||!int(body.streak,0,3650))return J({error:'bad_values'},400);
   await db.batch([db.prepare('UPDATE players SET xp=xp+?1,streak=?2 WHERE id=?3').bind(body.xp,body.streak,u.id),
    db.prepare('INSERT INTO scores(player_id,kind,best) VALUES(?1,?2,?3) ON CONFLICT(player_id,kind) DO UPDATE SET best=MAX(best,excluded.best)').bind(u.id,k,body.score)]);
   return J({ok:1})}
  if(m=='GET'&&p=='/api/lb'){
   const kind=q.get('kind')||'xp',X=kind=='xp';
   if(!X&&!/^(g:[a-z]+:[0-3]|daily:\d{4}-\d\d-\d\d)$/.test(kind))return J({error:'bad_kind'},400);
   const fr=q.get('scope')=='friends'?' AND (p.id=?1 OR p.id IN (SELECT CASE WHEN a=?1 THEN b ELSE a END FROM friends WHERE status=1 AND (a=?1 OR b=?1)))':'',
    base=X?'FROM players p':'FROM scores s JOIN players p ON p.id=s.player_id',val=X?'p.xp':'s.best',
    w=(X?'?1>0':'s.kind=?2 AND ?1>0')+fr,args=X?[u.id]:[u.id,kind],off=Math.min(Math.max(parseInt(q.get('offset'))||0,0),5000);
   const rows=(await db.prepare(`SELECT p.id,p.name,p.username,${val} v ${base} WHERE ${w} ORDER BY v DESC LIMIT 50 OFFSET ${off}`).bind(...args).all()).results.map((x,i)=>({...x,rank:off+i+1}));
   const mv=await db.prepare(`SELECT ${val} v ${base} WHERE ${w} AND p.id=?1`).bind(...args).first();
   const me=mv?(await db.prepare(`SELECT COUNT(*)+1 r ${base} WHERE ${w} AND ${val}>${+mv.v}`).bind(...args).first()).r:null;
   return J({rows,me})}
  if(m=='GET'&&p=='/api/search'){
   const s=(q.get('q')||'').trim().replace(/^@/,'').toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,40);if(!s)return J({rows:[]});
   const rows=(await db.prepare('SELECT id,name,username,xp FROM players WHERE (id=?1 OR username LIKE ?2) AND id!=?3 LIMIT 10').bind(/^\d{1,13}$/.test(s)?+s:-1,s+'%',u.id).all()).results;
   return J({rows})}
  if(m=='GET'&&p=='/api/friends'){
   const rows=(await db.prepare('SELECT f.a,f.b,f.status,p.id,p.name,p.username,p.xp FROM friends f JOIN players p ON p.id=CASE WHEN f.a=?1 THEN f.b ELSE f.a END WHERE f.a=?1 OR f.b=?1').bind(u.id).all()).results;
   return J({friends:rows.filter(x=>x.status==1).map(pub),incoming:rows.filter(x=>x.status==0&&x.b==u.id).map(pub),outgoing:rows.filter(x=>x.status==0&&x.a==u.id).map(pub)})}
  if(m=='POST'&&p=='/api/friends/request'){
   const id=body.id;if(!int(id,1,1e13)||id==u.id)return J({error:'bad_id'},400);
   if(!await db.prepare('SELECT id FROM players WHERE id=?').bind(id).first())return J({error:'not_found'},404);
   const ex=await db.prepare('SELECT a,status FROM friends WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)').bind(u.id,id).first();
   if(ex){if(ex.status==0&&ex.a==id){await db.prepare('UPDATE friends SET status=1 WHERE a=?1 AND b=?2').bind(id,u.id).run();return J({ok:1,status:'friends'})}return J({ok:1,status:ex.status?'friends':'pending'})}
   await db.prepare('INSERT INTO friends(a,b,status,created) VALUES(?1,?2,0,?3)').bind(u.id,id,now).run();return J({ok:1,status:'pending'})}
  if(m=='POST'&&(p=='/api/friends/accept'||p=='/api/friends/decline')){
   const id=body.id;if(!int(id,1,1e13))return J({error:'bad_id'},400);
   const sql=p.endsWith('accept')?'UPDATE friends SET status=1 WHERE a=?1 AND b=?2 AND status=0':'DELETE FROM friends WHERE a=?1 AND b=?2 AND status=0';
   await db.prepare(sql).bind(id,u.id).run();return J({ok:1})}
  let mm=p.match(/^\/api\/friends\/(\d{1,13})$/);
  if(m=='DELETE'&&mm){await db.prepare('DELETE FROM friends WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)').bind(u.id,+mm[1]).run();return J({ok:1})}
  if(m=='POST'&&p=='/api/duels'){
   const gm=body.game,df=body.diff;if(!CAP[gm]||!int(df,0,3))return J({error:'bad_params'},400);
   let opp=null;if(body.friend_id!=null){opp=body.friend_id;if(!int(opp,1,1e13))return J({error:'bad_id'},400);
    if(!await db.prepare('SELECT 1 x FROM friends WHERE status=1 AND ((a=?1 AND b=?2) OR (a=?2 AND b=?1))').bind(u.id,opp).first())return J({error:'not_friends'},403)}
   const id=crypto.randomUUID().replace(/-/g,'').slice(0,10),seed=crypto.getRandomValues(new Uint32Array(1))[0]&0x7fffffff;
   await db.prepare('INSERT INTO duels(id,game,diff,seed,creator,opponent,created) VALUES(?1,?2,?3,?4,?5,?6,?7)').bind(id,gm,df,seed,u.id,opp,now).run();
   return J({duel:await getDuel(id)})}
  if(m=='GET'&&p=='/api/duels'){
   const rows=(await db.prepare('SELECT d.*,c.name cname,o.name oname FROM duels d JOIN players c ON c.id=d.creator LEFT JOIN players o ON o.id=d.opponent WHERE d.creator=?1 OR d.opponent=?1 ORDER BY d.created DESC LIMIT 30').bind(u.id).all()).results;
   return J({duels:rows})}
  mm=p.match(/^\/api\/duels\/([0-9a-f]{10})(?:\/(join|result))?$/);
  if(mm){
   const id=mm[1],d=await getDuel(id);if(!d)return J({error:'not_found'},404);
   const mine=d.creator==u.id||d.opponent==u.id;
   if(m=='GET'&&!mm[2]){if(!mine&&d.opponent)return J({error:'forbidden'},403);return J({duel:d})}
   if(m=='POST'&&mm[2]=='join'){
    if(mine)return J({duel:d});if(d.opponent)return J({error:'taken'},403);
    await db.batch([db.prepare('UPDATE duels SET opponent=?1 WHERE id=?2 AND opponent IS NULL').bind(u.id,id),
     db.prepare('UPDATE friends SET status=1 WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)').bind(d.creator,u.id),
     db.prepare('INSERT INTO friends(a,b,status,created) SELECT ?1,?2,1,?3 WHERE NOT EXISTS (SELECT 1 FROM friends WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1))').bind(d.creator,u.id,now)]);
    return J({duel:await getDuel(id)})}
   if(m=='POST'&&mm[2]=='result'){
    if(!mine)return J({error:'forbidden'},403);if(!int(body.score,0,CAP[d.game]))return J({error:'bad_score'},400);
    const col=d.creator==u.id?'cs':'os',res=await db.prepare(`UPDATE duels SET ${col}=?1 WHERE id=?2 AND ${col} IS NULL`).bind(body.score,id).run();
    return J({duel:await getDuel(id),saved:res.meta.changes>0})}}
  return J({error:'not_found'},404);
 }catch(e){console.error(e);return J({error:'server'},500)}
}};

export class Room{constructor(){this.w=[null,null]}
 fetch(req){if(req.headers.get('Upgrade')!=='websocket')return new Response('expected websocket',{status:426});
  const slot=this.w.findIndex(x=>!x||x.readyState>1);if(slot<0)return new Response('room full',{status:409});
  const pair=new WebSocketPair(),cl=pair[0],sv=pair[1];sv.accept();this.w[slot]=sv;
  const peers=()=>this.w.map(x=>x&&x.readyState==1?1:0),bc=(m,skip)=>this.w.forEach((x,i)=>{if(x&&x.readyState==1&&i!==skip)x.send(JSON.stringify(m))});
  sv.send(JSON.stringify({t:'hello',slot,peers:peers()}));bc({t:'peer',slot,name:req.headers.get('X-Name')||'',peers:peers()},slot);
  sv.addEventListener('message',e=>{if(typeof e.data!=='string'||e.data.length>4000)return;let m;try{m=JSON.parse(e.data)}catch(x){return}if(!m||typeof m.t!=='string')return;m.from=slot;bc(m,['drag','pad','st'].includes(m.t)?slot:-1)});
  sv.addEventListener('close',()=>{this.w[slot]=null;bc({t:'left',slot})});
  return new Response(null,{status:101,webSocket:cl})}}
