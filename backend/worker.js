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

const ADMIN_ID=8335750192;
let botConfigured=false,botSetupError='';
const botSecret=async token=>hex(await hmac(enc.encode(token),'neuro-duo-webhook-v1'));
async function botCall(env,method,data={}){
 const r=await fetch('https://api.telegram.org/bot'+env.BOT_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const j=await r.json();if(!j.ok)throw new Error('Telegram '+method+': '+(j.description||'failed'));return j.result;
}
async function setupBot(env,origin){
 if(!env.BOT_TOKEN)return;
 const secret=await botSecret(env.BOT_TOKEN);
 await botCall(env,'setWebhook',{url:origin+'/telegram/webhook',secret_token:secret,allowed_updates:['message','callback_query','channel_post'],drop_pending_updates:false});
 await botCall(env,'setMyCommands',{commands:[{command:'start',description:'Открыть главное меню'},{command:'app',description:'Открыть NEURO и DUO'},{command:'help',description:'Помощь'}]});
 await botCall(env,'setMyCommands',{commands:[{command:'menu',description:'Меню администратора'},{command:'admin',description:'Панель администратора'},{command:'channels',description:'Управление подписками'},{command:'cancel',description:'Отменить действие'}],scope:{type:'chat',chat_id:ADMIN_ID}});
 await botCall(env,'setChatMenuButton',{menu_button:{type:'web_app',text:'NEURO',web_app:{url:'https://neuro-duo.pages.dev/neuro.html'}}});
}
const appKeys=()=>({inline_keyboard:[[{text:'🧠 NEURO',web_app:{url:'https://neuro-duo.pages.dev/neuro.html'}},{text:'🎮 DUO',web_app:{url:'https://neuro-duo.pages.dev/duo.html'}}]]});
async function sendBot(env,chat_id,text,reply_markup){
 return botCall(env,'sendMessage',{chat_id,text,parse_mode:'HTML',disable_web_page_preview:true,...(reply_markup?{reply_markup}:{})});
}
async function channelGate(env,userId){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS required_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,chat_id TEXT NOT NULL UNIQUE,title TEXT NOT NULL,url TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL)').run();
 const rows=(await env.DB.prepare('SELECT chat_id,title,url FROM required_channels WHERE enabled=1 ORDER BY id').all()).results;
 const missing=[];
 for(const c of rows){try{const m=await botCall(env,'getChatMember',{chat_id:c.chat_id,user_id:userId});if(['left','kicked'].includes(m.status)||(m.status==='restricted'&&!m.is_member))missing.push(c)}catch(e){missing.push(c)}}
 return missing;
}
async function gateMessage(env,chatId,userId,next=''){
 const missing=await channelGate(env,userId);
 if(missing.length){
  const rows=missing.map(c=>[{text:'Подписаться: '+c.title,url:c.url}]);
  rows.push([{text:'✅ Проверить подписку',callback_data:'check_sub'+(next?':'+next:'')}]);
  await sendBot(env,chatId,'Чтобы открыть NEURO и DUO, подпишись на обязательные каналы и нажми «Проверить подписку».',{inline_keyboard:rows});
  return false;
 }
 if(next){
  const room=next.match(/^room_([A-Z0-9]{4,8})$/),duel=next.match(/^duel_([0-9a-f]{10})$/);
  if(room){await sendBot(env,chatId,'Комната DUO готова. Нажми, чтобы войти:',{inline_keyboard:[[{text:'🎮 Открыть комнату '+room[1],web_app:{url:'https://neuro-duo.pages.dev/duo.html?room='+room[1]}}]]});return true}
  if(duel){await sendBot(env,chatId,'Тебя вызвали на дуэль! Нажми, чтобы открыть её:',{inline_keyboard:[[{text:'🧠 Открыть дуэль',web_app:{url:'https://neuro-duo.pages.dev/neuro.html?duel='+duel[1]}}]]});return true}
 }
 await sendBot(env,chatId,'Добро пожаловать в <b>NEURO + DUO</b>! Выбирай приложение:',appKeys());
 return true;
}
async function handleBotUpdate(req,env){
 const expected=await botSecret(env.BOT_TOKEN||'');
 if(!env.BOT_TOKEN||req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==expected)return new Response('forbidden',{status:403});
 const u=await req.json(),msg=u.message,cb=u.callback_query,post=u.channel_post;
  if(post&&post.chat){
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS pending_channel_link(id INTEGER PRIMARY KEY CHECK(id=1),url TEXT NOT NULL,created INTEGER NOT NULL)').run();
   const pending=await env.DB.prepare('SELECT url FROM pending_channel_link WHERE id=1').first();
   if(pending){const c=post.chat;await env.DB.prepare('INSERT INTO required_channels(chat_id,title,url,enabled,created) VALUES(?1,?2,?3,1,?4) ON CONFLICT(chat_id) DO UPDATE SET title=?2,url=?3,enabled=1').bind(String(c.id),c.title||c.username||'Private channel',pending.url,Date.now()).run();await env.DB.prepare('DELETE FROM pending_channel_link WHERE id=1').run();await sendBot(env,ADMIN_ID,'✅ Закрытый канал добавлен: <b>'+escBot(c.title||String(c.id))+'</b>. ID получен автоматически. Проверь, что бот остаётся администратором канала.');}
   return new Response('ok');
  }
 if(cb){
  if(cb.data.startsWith('check_sub')){
   await botCall(env,'answerCallbackQuery',{callback_query_id:cb.id});
   await gateMessage(env,cb.message.chat.id,cb.from.id,cb.data.split(':')[1]||'');
  }
  return new Response('ok');
 }
 if(!msg||!msg.from||!msg.chat)return new Response('ok');
 const chatId=msg.chat.id,userId=msg.from.id,raw=String(msg.text||'').trim(),parts0=raw.split(/\s+/),cmd=(parts0[0]||'').split('@')[0].toLowerCase(),payload=parts0[1]||'';
 if(userId===ADMIN_ID){
  if(cmd==='/channels'){
   const parts=raw.split(/\s+/),action=(parts[1]||'').toLowerCase();
   await env.DB.prepare('CREATE TABLE IF NOT EXISTS required_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,chat_id TEXT NOT NULL UNIQUE,title TEXT NOT NULL,url TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL)').run();
   if(action==='addlink'&&/^https:\/\/t\.me\/(?:\+|joinchat\/)[A-Za-z0-9_-]+$/.test(parts[2]||'')){
     const invite=parts[2];
     await env.DB.prepare('CREATE TABLE IF NOT EXISTS pending_channel_link(id INTEGER PRIMARY KEY CHECK(id=1),url TEXT NOT NULL,created INTEGER NOT NULL)').run();
     await env.DB.prepare('INSERT INTO pending_channel_link(id,url,created) VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET url=?1,created=?2').bind(invite,Date.now()).run();
     await sendBot(env,chatId,'Ссылка принята. Добавь @neuro_duobot администратором в этот закрытый канал и опубликуй там любое сообщение. Я автоматически получу ID и добавлю канал в обязательную подписку.');
     return new Response('ok');
    }
    if(action==='add'&&parts[2]){
    const target=parts[2],url=parts[3]||(/^@/.test(target)?'https://t.me/'+target.slice(1):'');
    try{const c=await botCall(env,'getChat',{chat_id:target});const link=url|| (c.username?'https://t.me/'+c.username:'');if(!link)throw new Error('Для закрытого канала укажи ссылку-приглашение третьим аргументом.');
     await env.DB.prepare('INSERT INTO required_channels(chat_id,title,url,enabled,created) VALUES(?1,?2,?3,1,?4) ON CONFLICT(chat_id) DO UPDATE SET title=?2,url=?3,enabled=1').bind(String(c.id),c.title||c.username||target,link,Date.now()).run();
     await sendBot(env,chatId,'✅ Канал добавлен: <b>'+escBot(c.title||target)+'</b>. Убедись, что бот является администратором канала.');}
    catch(e){await sendBot(env,chatId,'Не удалось добавить канал: '+escBot(e.message));}
    return new Response('ok');
   }
   if(['on','off','del'].includes(action)&&/^\d+$/.test(parts[2]||'')){
    const id=+parts[2];
    if(action==='del')await env.DB.prepare('DELETE FROM required_channels WHERE id=?').bind(id).run();
    else await env.DB.prepare('UPDATE required_channels SET enabled=? WHERE id=?').bind(action==='on'?1:0,id).run();
    await sendBot(env,chatId,'Готово. Канал #'+id+' — '+(action==='del'?'удалён':action==='on'?'включён':'отключён')+'.');return new Response('ok');
   }
   const rows=(await env.DB.prepare('SELECT id,title,chat_id,url,enabled FROM required_channels ORDER BY id').all()).results;
   await sendBot(env,chatId,'<b>Управление каналами</b>\n'+(rows.length?rows.map(c=>'#'+c.id+' '+(c.enabled?'🟢':'⚪')+' '+escBot(c.title)+' ('+escBot(c.chat_id)+')').join('\n'):'Каналов пока нет')+'\n\nДобавить публичный: <code>/channels add @channel</code>\nЗакрытый по ссылке: <code>/channels addlink https://t.me/+invite</code> (затем добавь бота админом и опубликуй сообщение в канале)\nОтключить: <code>/channels off ID</code>\nВключить: <code>/channels on ID</code>\nУдалить: <code>/channels del ID</code>');
   return new Response('ok');
  }
  if(cmd==='/admin'||cmd==='/menu'){
   await sendBot(env,chatId,'<b>Панель администратора</b>\n/channels — каналы обязательной подписки\n/channels add @channel — добавить публичный канал\n/channels addlink ССЫЛКА — закрытый канал по ссылке\n/channels off ID — отключить\n/channels on ID — включить\n/channels del ID — удалить\n/cancel — отменить');return new Response('ok');
  }
  if(cmd==='/cancel'){await sendBot(env,chatId,'Действие отменено.');return new Response('ok')}
 }
 if(cmd==='/help'){await sendBot(env,chatId,'<b>NEURO</b> — мини-игры для тренировки мозга, рейтинг, друзья и дуэли.\n<b>DUO</b> — четыре игры вдвоём онлайн или на одном устройстве.\n/app — открыть приложения.');return new Response('ok')}
 if(cmd==='/app'){await gateMessage(env,chatId,userId);return new Response('ok')}
 if(cmd==='/start'){await gateMessage(env,chatId,userId,/^(room_[A-Z0-9]{4,8}|duel_[0-9a-f]{10})$/.test(payload)?payload:'');return new Response('ok')}
 if(!cmd.startsWith('/')){await gateMessage(env,chatId,userId);return new Response('ok')}
 return new Response('ok');
}
function escBot(s){return String(s||'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}

const hits=new Map();
function limited(id){const n=Date.now();if(hits.size>5000)hits.clear();const h=hits.get(id)||[0,n];if(n-h[1]>6e4){h[0]=0;h[1]=n}h[0]++;hits.set(id,h);return h[0]>90}
const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi,pub=x=>({id:x.id,name:x.name,username:x.username,xp:x.xp});
export default{async fetch(req,env){
 const origin=req.headers.get('Origin')||'',allowed=origin==='https://neuro-duo.pages.dev'||(env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).includes(origin);
 const cors={'Access-Control-Allow-Origin':allowed?origin:'null','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS','Vary':'Origin'};
 const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:{...cors,'Content-Type':'application/json'}});
 if(req.method=='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method==='GET'&&new URL(req.url).pathname==='/health'){if(!botConfigured){try{await setupBot(env,new URL(req.url).origin);botConfigured=true}catch(e){botSetupError=String(e.message||e).slice(0,180);console.error('bot setup failed',e)}}return J({ok:true,service:'neuro-api',bot:!!env.BOT_TOKEN,bot_configured:botConfigured,...(botSetupError?{bot_error:botSetupError}:{})})}
 if(new URL(req.url).pathname==='/telegram/webhook'&&req.method==='POST')return handleBotUpdate(req,env);
 try{
  const u=await auth(req,env);if(!u)return J({error:'unauthorized'},401);
  if(!botConfigured){try{await setupBot(env,new URL(req.url).origin);botConfigured=true}catch(e){botSetupError=String(e.message||e).slice(0,180);console.error('bot setup failed',e)}}
  if(limited(u.id))return J({error:'rate_limited'},429);
  if(u.id!==ADMIN_ID){const missing=await channelGate(env,u.id);if(missing.length)return J({error:'subscription_required',message:'Подпишитесь на обязательные каналы и повторите вход через бота.',channels:missing.map(c=>({title:c.title,url:c.url}))},403);}
  const wm=new URL(req.url).pathname.match(/^\/ws\/room\/([A-Z0-9]{4,8})$/);
  if(wm){if(req.headers.get('Upgrade')!=='websocket')return J({error:'expected_websocket'},426);if(origin&&!allowed)return J({error:'forbidden_origin'},403);
   const stub=env.ROOM.get(env.ROOM.idFromName(wm[1])),h2=new Headers(req.headers);h2.set('X-Name',u.name.slice(0,32));h2.set('X-User-ID',String(u.id));return stub.fetch(new Request(req,{headers:h2}))}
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

export class Room{
 constructor(state,env){
  this.state=state;this.env=env;this.w=[null,null];this.players=[null,null];this.history=[];this.latest={};this.startMessage=null;this.game=null;this.turn=1;this.started=false;
  state.blockConcurrencyWhile(async()=>{this.players=await state.storage.get('players')||[null,null];this.history=await state.storage.get('history')||[];this.latest=await state.storage.get('latest')||{};this.startMessage=await state.storage.get('startMessage')||null;this.game=await state.storage.get('game')||null;this.turn=await state.storage.get('turn')||1;this.started=!!(await state.storage.get('started'))});
 }
 async fetch(req){
  if(req.headers.get('Upgrade')!=='websocket')return new Response('expected websocket',{status:426});
  const uid=req.headers.get('X-User-ID')||'',name=(req.headers.get('X-Name')||'Игрок').slice(0,32);
  if(!/^\d{1,13}$/.test(uid))return new Response('unauthorized',{status:401});
  let slot=this.players.findIndex(p=>p&&String(p.id)===uid);
  if(slot<0)slot=this.players.findIndex(p=>!p);
  if(slot<0)return new Response('room full',{status:409});
  const pair=new WebSocketPair(),client=pair[0],server=pair[1];server.accept();
  const old=this.w[slot];if(old&&old.readyState===1)try{old.close(4001,'Reconnected')}catch(e){}
  this.players[slot]={id:Number(uid),name,lastSeen:Date.now()};this.w[slot]=server;
  await this.state.storage.put('players',this.players);
  const peers=()=>this.w.map((x,i)=>x&&x.readyState===1?1:0);
  const send=(ws,m)=>{if(ws&&ws.readyState===1)try{ws.send(JSON.stringify(m))}catch(e){}};
  const bc=(m,skip=-1)=>this.w.forEach((x,i)=>{if(i!==skip)send(x,m)});
  send(server,{t:'hello',slot,peers:peers(),names:this.players.map(p=>p&&p.name)});
  if(this.started){if(this.startMessage)send(server,this.startMessage);for(const m of this.history)send(server,m);for(const m of Object.values(this.latest))send(server,m)}
  bc({t:'peer',slot,name,peers:peers(),names:this.players.map(p=>p&&p.name)},slot);
  const allowed=new Set(['start','grab','drag','drop','swap','pad','st','move','wait','decoy','go','pt','fin','tap','foul']);
  server.addEventListener('message',async e=>{
   if(typeof e.data!=='string'||e.data.length>4000)return;
   let m;try{m=JSON.parse(e.data)}catch(e){return}
   if(!m||typeof m.t!=='string'||!allowed.has(m.t))return;
   if(m.t==='start'){
    if(slot!==0||this.started||!['puzzle','hockey','c4','duel'].includes(m.game))return;
    if(!Number.isInteger(m.pi)||m.pi<0||m.pi>29||!Number.isInteger(m.pn)||m.pn<0||m.pn>2||!Number.isInteger(m.hs)||m.hs<0||m.hs>2)return;
    this.game=m.game;this.started=true;this.turn=m.first===2?2:1;
    await this.state.storage.put({game:this.game,started:true,turn:this.turn});
   }else{
    if(!this.started)return;
    if(m.t==='move'){
     if(this.game!=='c4'||slot+1!==this.turn||!Number.isInteger(m.c)||m.c<0||m.c>6)return;
     this.turn=3-this.turn;await this.state.storage.put('turn',this.turn);
    }
    if((m.t==='pad'&&!(this.game==='hockey'&&slot===0))||(m.t==='st'&&!(this.game==='hockey'&&slot===1)))return;
    if(['wait','decoy','go','pt','fin','tap','foul'].includes(m.t)&&this.game!=='duel')return;
    if(['grab','drag','drop','swap'].includes(m.t)&&this.game!=='puzzle')return;
    if(m.t==='swap'&&(!Number.isInteger(m.a)||!Number.isInteger(m.b)||m.a<0||m.a>35||m.b<0||m.b>35))return;
    if(m.t==='move'&&this.game!=='c4')return;
   }
   m.from=slot;
   if(m.t==='start'){this.startMessage=m;await this.state.storage.put('startMessage',m)}else if(['drag','pad','st'].includes(m.t)){this.latest[slot+':'+m.t]=m;await this.state.storage.put('latest',this.latest)}else{
    this.history.push(m);if(this.history.length>1000)this.history=this.history.slice(-1000);
    await this.state.storage.put('history',this.history);
   }
   bc(m,['drag','pad','st'].includes(m.t)?slot:-1);
  });
  server.addEventListener('close',async()=>{
   if(this.w[slot]===server)this.w[slot]=null;
   if(this.players[slot]){this.players[slot].lastSeen=Date.now();await this.state.storage.put('players',this.players)}
   bc({t:'left',slot,peers:peers()});
  });
  server.addEventListener('error',()=>{if(this.w[slot]===server)this.w[slot]=null});
  return new Response(null,{status:101,webSocket:client});
 }
}
