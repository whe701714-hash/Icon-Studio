const FLUX='@cf/black-forest-labs/flux-2-klein-4b';
const STYLE_SKILL_VERSION='extend-icon-series/2847393';
const VISION='@cf/google/gemma-4-26b-a4b-it';
const ZHIPU_VISION='glm-4.6v-flash';
const DAY_LIMIT=8000, PERSON_LIMIT=18, PUBLIC_LIMIT=8;
const VERIFY_ACTION='icon-studio';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const error=(message,status)=>json({error:message},status);
const day=()=>new Date().toISOString().slice(0,10);
const auth=(request,secret)=>{
 const input=request.headers.get('Authorization')?.slice(7)||'';
 if(!secret||input.length!==secret.length)return false;
 let difference=0;
 for(let i=0;i<secret.length;i++)difference|=secret.charCodeAt(i)^input.charCodeAt(i);
 return difference===0;
};
export default {
 async fetch(request,env){
  const origin=request.headers.get('Origin');
  const path=new URL(request.url).pathname;
  if(origin&&origin!==env.PUBLIC_ORIGIN&&origin!=='http://127.0.0.1:4173')return error('来源未授权',403);
  if(path==='/health')return json({ready:Boolean(env.PILOT_INVITE)});
  const headers={'Access-Control-Allow-Origin':origin||env.PUBLIC_ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Turnstile-Token','Vary':'Origin'};
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  let response;
  const pilot=auth(request,env.PILOT_INVITE);
  const ip=request.headers.get('CF-Connecting-IP');
  const turnstile=request.headers.get('X-Turnstile-Token');
  if(!pilot&&(!env.TURNSTILE_SECRET||!ip))response=error('公开生成暂未启用',503);
  if(!response&&!pilot&&request.method!=='GET'){
   if(!turnstile||turnstile.length>2048)response=error('请先完成安全验证',401);
   else{
    try{
     const validation=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret:env.TURNSTILE_SECRET,response:turnstile,remoteip:ip}),signal:AbortSignal.timeout(10000)});
     const verified=await validation.json();
     if(!verified.success||verified.hostname!==new URL(env.PUBLIC_ORIGIN).hostname||verified.action!==VERIFY_ACTION)response=error('安全验证已失效，请重试',403);
    }catch{response=error('暂时无法连接安全验证，请重试',503);}
   }
  }
  if(!response){
   const subject=pilot?'pilot':new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(env.TURNSTILE_SECRET+'|'+day()+'|'+ip))).toHex();
   const internal=new Request(request);
   internal.headers.set('X-Icon-Subject',subject);
   response=await env.LEDGER.get(env.LEDGER.idFromName('private-pilot')).fetch(internal);
  }
  const result=new Response(response.body,response);
  for(const [name,value] of Object.entries(headers))result.headers.set(name,value);
  return result;
 }
};
export class Ledger {
 constructor(ctx,env){
  this.env=env;
  this.sql=ctx.storage.sql;
  this.sql.exec('CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, reserve INTEGER NOT NULL, status TEXT NOT NULL, started INTEGER NOT NULL, elapsed INTEGER, result TEXT)');
  if(!this.sql.exec('PRAGMA table_info(calls)').toArray().some(column=>column.name==='subject'))this.sql.exec("ALTER TABLE calls ADD COLUMN subject TEXT NOT NULL DEFAULT 'pilot'");
  this.sql.exec('CREATE INDEX IF NOT EXISTS calls_day_subject ON calls(day,subject)');
 }
 summary(subject){
  const row=this.sql.exec("SELECT COALESCE(SUM(reserve),0) AS reserved, COALESCE(SUM(kind='generate'),0) AS generated FROM calls WHERE day=?",day()).one();
  const usage=this.sql.exec("SELECT COUNT(*) AS count FROM calls WHERE day=? AND subject=? AND (kind='generate' OR subject<>'pilot')",day(),subject).one().count;
  return {ready:true,estimatedReserved:row.reserved,estimatedLimit:DAY_LIMIT,remainingGenerations:Math.max(0,Math.min((subject==='pilot'?PERSON_LIMIT:PUBLIC_LIMIT)-usage,Math.floor((DAY_LIMIT-row.reserved)/220))),actualAccountNeurons:null,resetAt:new Date(Date.parse(day())+86400000).toISOString()};
 }
 async fetch(request){
  const path=new URL(request.url).pathname;
  const subject=request.headers.get('X-Icon-Subject');
  if(!subject)return error('缺少访客身份',401);
  if(path==='/api/status'&&request.method==='GET')return json(this.summary(subject));
  const kind=path.split('/').at(-1);
  if(request.method!=='POST'||!['generate','analyze','evaluate'].includes(kind))return error('接口不存在',404);
  const length=Number(request.headers.get('Content-Length'));
  if(kind==='generate')return error('AI 出图已停用',503);
  if(length>4600000)return error('上传体积过大',413);
  let form;
  try{form=await request.formData();}catch{return error('无法读取图片表单',400);}
  const id=form.get('id');
  const refs=form.getAll('reference'), target=form.get('target');
  const isPng=file=>file instanceof File&&file.type==='image/png'&&file.size>24&&file.size<1100000;
  if(typeof id!=='string'||!/^[a-f\d-]{36}$/i.test(id)||!refs.length||refs.length>3||!refs.every(isPng)||(target!==null&&!isPng(target))||(kind==='evaluate'&&!target))return error('参考图或请求编号无效',400);
  const images=target?[target,...refs]:refs;
  for(const image of images){
   const bytes=new DataView(await image.slice(0,24).arrayBuffer());
   if(bytes.getUint32(0)!==0x89504e47||bytes.getUint32(4)!==0x0d0a1a0a||bytes.getUint32(16)<1||bytes.getUint32(20)<1||bytes.getUint32(16)>=512||bytes.getUint32(20)>=512)return error('参考图须为小于 512 × 512 的 PNG',400);
  }
  const semantic=String(form.get('semantic')||'').trim(), spec=String(form.get('profile')||'').slice(0,7000), edit=String(form.get('edit')||'').slice(0,700);
  if(kind==='generate'&&(!semantic||semantic.length>80||!spec))return error('需提供语义和锁定风格',400);
  const now=Date.now();
  const current=this.sql.exec('SELECT status,result,subject FROM calls WHERE id=?',id).toArray()[0];
  if(current&&current.subject!==subject)return error('请求编号已被占用，请重试',409);
  if(current?.status==='done'&&current.result)return json({...JSON.parse(current.result),quota:this.summary(subject)});
  if(current)return error('请求已经受理或结束，请刷新状态后重新提交',409);
  if(this.sql.exec("SELECT id FROM calls WHERE status='running' AND started>? LIMIT 1",now-180000).toArray().length)return error('已有生成或分析任务，请稍后重试',429);
  const reserve=220;
  const quota=this.summary(subject);
  if(quota.estimatedReserved+reserve>DAY_LIMIT)return error('全站今日免费额度已用完，北京时间 08:00 恢复',429);
  if(!quota.remainingGenerations&&(kind==='generate'||subject!=='pilot'))return error('当前访客今日免费额度已用完，北京时间 08:00 恢复',429);
  this.sql.exec("INSERT INTO calls(id,day,kind,reserve,status,started,subject) VALUES(?,?,?,?, 'running', ?, ?)",id,day(),kind,reserve,now,subject);
  this.sql.exec('UPDATE calls SET result=NULL WHERE started<? AND result IS NOT NULL',now-86400000);
  try{
   const data=kind==='generate'?await this.generate(refs,target,semantic,spec,edit):await this.understand(kind,images,spec);
   const elapsedMs=Date.now()-now;
   const payload={...data,elapsedMs};
   const serialized=JSON.stringify(payload);
   this.sql.exec("UPDATE calls SET status='done',elapsed=?,result=? WHERE id=?",elapsedMs,serialized.length<1700000?serialized:null,id);
   return json({...payload,quota:this.summary(subject)});
  }catch(cause){
   this.sql.exec("UPDATE calls SET status='failed',elapsed=? WHERE id=?",Date.now()-now,id);
   const limited=/quota|limit|neurons|429|out of capacity/i.test(String(cause));
   console.warn('Inference failed',id,kind,String(cause).slice(0,240));
   const timedOut=cause?.name==='TimeoutError';
   return error(limited?'平台额度不足或暂时限流，已停止本次请求':timedOut?'模型请求超时，请稍后重试':'模型执行失败，可单独重试',limited?429:timedOut?504:502);
  }
 }
 async generate(refs,target,semantic,spec,edit){
  const input=new FormData();
  const images=target?[target,...refs]:refs;
  images.forEach((image,index)=>input.set('input_image_'+index,image,'reference-'+index+'.png'));
  const instruction=target?'Image 0 is the icon to edit. The other images are style references. Requested change: '+edit:'The input images are style references only. Create a new icon and do not copy their subjects.';
  input.set('prompt','Create a single centered UI pictogram for “'+semantic+'”. '+instruction+' Preserve the reference set’s contour grammar, relative stroke width, line caps and joins, intentional breaks, fill placement, color hierarchy, visual weight, corner radii, and negative space. Treat this icon as part of the same production set. For dimensional references, match the camera angle, lighting direction, material finish, and shadow softness across subjects. For flat references, keep the lighting and depth flat. Follow reference imagery when a written trait is uncertain. Draw only the new subject on plain white, with matching optical margins. No text, labels, frame, or new effects absent from the references. Use the visual metaphor that makes the requested action or state recognizable. Preserve the optical footprint across compact and elongated subjects. Preserve negative gaps and simplify minor intersections when needed for legibility at UI sizes. Honor the fixed traits, allowed variations and exclusions in the confirmed brief. Keep the reference style when choosing where to place accent colors, texture, and lighting. Confirmed style brief: '+spec);
  input.set('width','512');input.set('height','512');
  const body=new Response(input);
  const result=await this.env.AI.run(FLUX,{multipart:{body:body.body,contentType:body.headers.get('Content-Type')}});
  if(typeof result?.image!=='string'||!result.image.length)throw new Error('Missing image');
  const prefix=result.image.startsWith('/9j/')?'jpeg':result.image.startsWith('iVBOR')?'png':result.image.startsWith('UklGR')?'webp':null;
  if(!prefix)throw new Error('Unexpected image format');
  return {image:'data:image/'+prefix+';base64,'+result.image,model:FLUX,skillVersion:STYLE_SKILL_VERSION,audit:{model:FLUX,skillVersion:STYLE_SKILL_VERSION,width:512,height:512,prompt:input.get('prompt'),images:images.map((file,i)=>({field:'input_image_'+i,bytes:file.size,type:file.type}))}};
 }
 async understand(kind,images,spec){
  const prompt=kind==='analyze'?'分析这些用户原创图标的实际共同风格。只用中文 JSON 对象，字段 name,color,shape,line,composition,material,distinct,prompt,keep,flex,avoid,conflicts 均为字符串，palette 是 HEX 色号数组。color 写描边色、填充比例、主色与点缀色；line 写相对线宽、端点、转角、开闭轮廓和断线；shape 写圆角、造型语言及复杂度；composition 写视觉重量、留白与负空间；material 写阴影与材质。keep 写至少两张图共享的必保留规则；单张时标为初步判断。flex 写随主体可变的特征，例如强调色位置；avoid 写会造成串风格的特征；conflicts 说明有无规律冲突，有冲突时指出参考图的序号和差异，并请用户选同一系列。材质型另写视角、光源方向、表面和阴影；手绘型补充笔触波动与纹理密度；实心型补充剪影和镂空。忽略文字、截图背景和白色画布。截图只能推断相对比例，看不出的地方注明不确定。':'第一张是待评估生成结果，其余为参考。逐项比较描边、色彩、圆角、造型、填充方式、视觉尺寸与断线，再比较光照、材质、视角或笔触这些与该系列相关的维度。指出最影响成套感的一项。输出中文 JSON，status 为建议复核或存在偏差，notes 为可观察的不同与具体重生成修正，不要给数值评分。已确认风格：'+spec;
  const useZhipu=kind==='analyze'&&Boolean(this.env.ZHIPU_API_KEY);
  const content=[{type:'text',text:prompt}];
  for(const image of images){
   const bytes=new Uint8Array(await image.arrayBuffer());
   content.push({type:'image_url',image_url:{url:(useZhipu?'':'data:image/png;base64,')+bytes.toBase64()}});
  }
  const parameters={messages:[{role:'user',content}],max_tokens:1100,temperature:.2};
  let model;
  if(useZhipu){
   const response=await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions',{
    method:'POST',
    headers:{Authorization:'Bearer '+this.env.ZHIPU_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({...parameters,model:ZHIPU_VISION}),
    signal:AbortSignal.timeout(35000)
   });
   if(!response.ok)throw new Error('Zhipu HTTP '+response.status);
   model=await response.json();
  }else{
   model=await this.env.AI.run(VISION,parameters);
  }
  const text=model.choices?.[0]?.message?.content||model.response;
  if(typeof text!=='string')throw new Error('Missing analysis');
  const start=text.indexOf('{'),end=text.lastIndexOf('}');
  const parsed=JSON.parse(text.slice(start,end+1));
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Invalid analysis');
  return kind==='analyze'?{inference:parsed,skillVersion:STYLE_SKILL_VERSION,model:useZhipu?ZHIPU_VISION:VISION}:{status:parsed.status==='存在偏差'?'存在偏差':'建议复核',notes:String(parsed.notes||'请人工复核').slice(0,800)};
 }
}
