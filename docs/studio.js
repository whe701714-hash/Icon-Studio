const el = id => document.getElementById(id);
const ns = 'http://www.w3.org/2000/svg';
const style = el('style');
const catalogs = new Map();
const aliases = {
  归档: 'archive', 删除: 'trash', 筛选: 'filter', 过滤: 'filter',
  通知: 'bell', 提醒: 'bell', 收藏: 'star', 喜欢: 'heart',
  文件夹: 'folder', 搜索: 'search', 新建: 'plus', 上传: 'upload',
  下载: 'download', 导出: 'download', 设置: 'settings', 编辑: 'pencil',
  返回: 'arrow-left', 保存: 'save', 分享: 'share', 邮件: 'mail',
  锁定: 'lock', 日历: 'calendar', 相机: 'camera', 帮助: 'circle-help'
};
let references = [];
let activeReference = null;
let accentOverride = false;
let otherAccents = [];
const accentEdits = new WeakMap();
const manualPalette = {state:null,undo:[]};
let paletteHistory = manualPalette;
let paletteLast = null;
let paletteGroup = null;
let referenceRoles = null;
let referenceShape = null;
let skillHistory = [];
let skillKey = '';
let batch = 0;
let lastQuery = '';
let choices = [];
let selected = 0;
let svg = '';
let exportName = 'icon';
let requestVersion = 0;

function svgUrl(markup) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
}

function image(markup, size, label) {
  const node = new Image(size, size);
  node.alt = label;
  node.src = markup.startsWith('data:image/') ? markup : svgUrl(markup);
  return node;
}

function value(node, key, fallback) {
  for (let current = node; current?.nodeType === 1; current = current.parentNode) {
    const css = current.getAttribute('style')?.split(';').map(x => x.split(':').map(y => y.trim()));
    const inline = css?.find(([name]) => name === key)?.[1];
    if (inline) return inline;
    if (current.hasAttribute(key)) return current.getAttribute(key);
  }
  return fallback;
}

function most(values) {
  const counts = new Map();
  for (const item of values) counts.set(item, (counts.get(item) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function hex(color) {
  if (color === 'currentColor') return '#252642';
  if (!CSS.supports('color', color) || /^(inherit|initial|unset|revert|transparent)$/i.test(color)) return null;
  const context = document.createElement('canvas').getContext('2d');
  context.fillStyle = '#252642';
  context.fillStyle = color;
  return /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : null;
}

function svgPalette(root, shapes) {
  const paints=new Map();
  const add=(raw,currentColor)=>{
    const color=hex(raw==='currentColor'?currentColor:raw);
    if(color) paints.set(color,(paints.get(color)||0)+1);
  };
  const gradients=new Set();
  for(const node of shapes){
    if(value(node,'opacity','1')==='0' || value(node,'visibility','visible')==='hidden' || value(node,'display','')==='none') continue;
    for(const property of ['fill','stroke']){
      if(property==='fill' && node.localName==='line') continue;
      if(value(node,property+'-opacity','1')==='0') continue;
      const paint=value(node,property,property==='fill'?'#000000':'none');
      const id=/^url\(\s*#([^\s)]+)\s*\)$/.exec(paint)?.[1];
      if(id) gradients.add(id);
      else add(paint,value(node,'color','#000000'));
    }
  }
  const seen=new Set();
  for(const id of gradients){
    if(seen.has(id)) continue;
    seen.add(id);
    const gradient=root.getElementById(id);
    if(!gradient?.matches('linearGradient,radialGradient')) continue;
    const stops=gradient.querySelectorAll('stop');
    const parent=gradient.getAttribute('href')||gradient.getAttribute('xlink:href');
    if(!stops.length && parent?.startsWith('#')) gradients.add(parent.slice(1));
    for(const stop of stops){
      if(value(stop,'stop-opacity','1')!=='0') add(value(stop,'stop-color','#000000'),value(stop,'color','#000000'));
    }
  }
  return {type:'svg',gradient:gradients.size>0,approximate:Boolean(root.querySelector('style,use,filter,mask,image,pattern')),
    swatches:[...paints].map(([color,count])=>({color,count})).sort((a,b)=>b.count-a.count)};
}

async function inspect(markup, name) {
  const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== ns) throw new Error(name + ' 不是有效的 SVG。');
  const viewBox = root.getAttribute('viewBox')?.trim().split(/[ ,]+/).map(Number);
  const size = viewBox?.[2] && viewBox?.[3] ? Math.max(viewBox[2], viewBox[3]) : Number.parseFloat(root.getAttribute('width')) || 24;
  const shapes = [...root.querySelectorAll('path,rect,circle,ellipse,line,polygon,polyline')].filter(node => !node.closest('defs,clipPath,mask,pattern,symbol'));
  const stroked = shapes.filter(node => value(node, 'stroke', 'none') !== 'none');
  const fill = shapes.some(node => node.localName !== 'line' && !['none','transparent'].includes(value(node,'fill','#000000')));
  const kind = stroked.length ? (fill ? 'hybrid':'line') : fill ? 'solid' : null;
  const linear = kind === 'line';
  const colors = (linear ? stroked : shapes).map(node => hex(value(node, linear ? 'stroke' : 'fill', '#000000'))).filter(Boolean);
  const primary = most(colors);
  const paletteInfo=svgPalette(root,shapes);
  const img = image(markup, 128, name);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  context.drawImage(img, 0, 0, 128, 128);
  const pixels = context.getImageData(0, 0, 128, 128).data;
  let left = 128, top = 128, right = -1, bottom = -1;
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      if (pixels[(y * 128 + x) * 4 + 3] < 32) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const pixelIsInk=(x,y)=>pixels[(y*128+x)*4+3]>=80;
  const bounds=right>=left?[{left,right:right+1,top,bottom:bottom+1}]:[];
  const raster=rasterPalette(bounds,pixels,128,pixelIsInk);
  const structure=linear?lineColorRoles(bounds,pixels,128,pixelIsInk,raster):null;
  return {
    markup,name,size,linear,kind,primary:structure?.outline||primary,paletteInfo,
    roles:structure?{innerStroke:structure.innerStroke,emphasis:[]}:singleIconAccent(raster),
    accent: structure?.innerStroke || most(colors.filter(color => color !== primary)),
    complex: Boolean(root.querySelector('linearGradient,radialGradient,pattern,filter,image,style,use')) || new Set(colors).size > 2,
    padding: right < 0 ? null : Math.max(0, (128 - Math.max(right - left + 1, bottom - top + 1)) * size / 256),
    weight: most(stroked.map(node => Number.parseFloat(value(node, 'stroke-width', '1'))).filter(Number.isFinite)),
    cap: most(stroked.map(node => value(node, 'stroke-linecap', 'butt'))),
    join: most(stroked.map(node => value(node, 'stroke-linejoin', 'miter')))
  };
}

function hueOf([r,g,b]) {
  const top=Math.max(r,g,b), delta=top-Math.min(r,g,b);
  if (delta<30 || top<65) return null;
  const hue=((top===r?(g-b)/delta:top===g?2+(b-r)/delta:4+(r-g)/delta)*60+360)%360;
  return hue<15||hue>=345?'红':hue<55?'橙':hue<75?'黄':hue<165?'绿':hue<185?'青':hue<255?'蓝':hue<310?'紫':'粉';
}

function perceptual([red,green,blue]) {
  const linear=n=>{const s=n/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;};
  const [r,g,b]=[red,green,blue].map(linear);
  const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b);
  const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b);
  const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
  return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s];
}

function rasterPalette(regions,pixels,stride,foreground) {
  const bins=new Map();
  let scanned=0;
  for(const [index,{left,right,top,bottom}] of regions.entries()){
    for(let y=top;y<bottom;y++) for(let x=left;x<right;x++){
      if(!foreground(x,y)) continue;
      scanned++;
      const i=(y*stride+x)*4;
      const rgb=[pixels[i],pixels[i+1],pixels[i+2]];
      if(pixels[i+3]<205) continue;
      let same=0;
      for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){
        const nx=x+dx,ny=y+dy;
        if(nx<left||nx>=right||ny<top||ny>=bottom||!foreground(nx,ny)) continue;
        const j=(ny*stride+nx)*4;
        if(Math.max(...rgb.map((value,k)=>Math.abs(value-pixels[j+k])))<=20) same++;
      }
      const key=rgb.map(n=>Math.round(n/10)).join(',');
      if(same<3) continue;
      const bin=bins.get(key)||{stable:0,colors:new Map(),regions:new Set()};
      bin.stable++;
      bin.regions.add(index);
      const exact=(rgb[0]<<16)|(rgb[1]<<8)|rgb[2];
      bin.colors.set(exact,(bin.colors.get(exact)||0)+1);
      bins.set(key,bin);
    }
  }
  const ranked=[...bins.values()].filter(b=>b.stable>=2).sort((a,b)=>b.stable-a.stable);
  const clusters=[];
  let stableTotal=0;
  for(const bin of ranked){
    stableTotal+=bin.stable;
    let exact=0,best=0;
    for(const [sample,count] of bin.colors){
      if(count>best){exact=sample;best=count;}
    }
    const rgb=[exact>>16,(exact>>8)&255,exact&255];
    const lab=perceptual(rgb);
    let nearest,delta=.043;
    for(const cluster of clusters){
      const d=Math.hypot(...lab.map((value,k)=>value-cluster.lab[k]));
      if(d<delta){nearest=cluster;delta=d;}
    }
    if(!nearest){nearest={rgb,lab,count:0,regions:new Set()};clusters.push(nearest);}
    nearest.count+=bin.stable;
    for(const index of bin.regions) nearest.regions.add(index);
  }
  const floor=Math.max(3,stableTotal*.009);
  const chosen=clusters.filter(c=>c.count>=floor || (c.count>=5&&c.regions.size>=2)).sort((a,b)=>b.count-a.count);
  const swatch=c=>({color:'#'+c.rgb.map(n=>n.toString(16).padStart(2,'0')).join(''),count:c.count,
    share:Math.round(100*c.count/Math.max(1,stableTotal)),fraction:c.count/Math.max(1,stableTotal),coverage:c.regions.size});
  const swatches=chosen.map(swatch);
  const accentCandidates=clusters.filter(c=>c.count>=3 && c.count>=stableTotal*.0025).sort((a,b)=>b.count-a.count).slice(0,30).map(swatch);
  return {type:'raster',swatches,accentCandidates,approximate:true,complex:chosen.length>16 || (stableTotal>50 && ranked.length>55 && chosen.length>8),
    lowConfidence:scanned>0 && stableTotal/scanned<.3};
}

function lineColorRoles(regions,pixels,stride,foreground,palette) {
  const colors=palette.swatches.slice(0,8).map(item=>({
    ...item,rgb:item.color.slice(1).match(/../g).map(x=>parseInt(x,16)),edge:0,inside:0,coverage:0
  }));
  if(colors.length<2) return null;
  let samples=0,area=0;
  for(const {left,right,top,bottom} of regions){
    const counts=new Set();
    const w=right-left,h=bottom-top;
    area+=w*h;
    for(let y=top;y<bottom;y++) for(let x=left;x<right;x++){
      if(!foreground(x,y)) continue;
      samples++;
      const i=(y*stride+x)*4;
      const rgb=[pixels[i],pixels[i+1],pixels[i+2]];
      let picked=null,delta=27;
      for(const color of colors){
        const error=Math.hypot(...rgb.map((v,k)=>v-color.rgb[k]));
        if(error<delta){delta=error;picked=color;}
      }
      if(!picked) continue;
      if(Math.min((x-left)/w,(right-1-x)/w,(y-top)/h,(bottom-1-y)/h)<.17) picked.edge++;
      else picked.inside++;
      counts.add(picked);
    }
    for(const color of counts) color.coverage++;
  }
  if(!area || samples/area>.51) return null;
  const outer=[...colors].sort((a,b)=>b.edge-a.edge)[0];
  if(outer.edge<samples*.15) return null;
  const hue=hueOf(outer.rgb);
  const inner=colors.filter(color=>color!==outer && color.inside>=samples*.045 &&
    color.coverage>=Math.ceil(regions.length*.5) &&
    hueOf(color.rgb)!==hue &&
    Math.hypot(...perceptual(color.rgb).map((v,k)=>v-perceptual(outer.rgb)[k]))>.13)
    .sort((a,b)=>b.inside-a.inside)[0];
  return inner ? {outline:outer.color,innerStroke:inner.color} : null;
}

function singleIconAccent(palette, fill) {
  const [body]=palette.swatches;
  if(!body || palette.complex) return null;
  const decode=color=>color.slice(1).match(/../g).map(value=>parseInt(value,16));
  const bases=[body.color,fill].filter(Boolean).map(decode);
  const candidates=palette.accentCandidates || palette.swatches;
  const accent=candidates.find(item=>{
    const rgb=decode(item.color);
    const hue=hueOf(rgb);
    const fraction=item.fraction ?? item.share/100;
    return hue && fraction>=.0035 && fraction<=.275 && bases.every(base=>
      hueOf(base)!==hue && Math.hypot(...perceptual(base).map((v,i)=>v-perceptual(rgb)[i]))>.16);
  });
  if(!accent) return null;
  const hue=hueOf(decode(accent.color));
  return {emphasis:[{hue,label:hue,color:accent.color,coverage:1,shared:false}],sharedAccent:accent.color};
}

function reconstructRegion(box, pixels, stride, foreground, mainHue, emphasis, primary) {
  const {left,right,top,bottom}=box;
  const w=right-left, h=bottom-top;
  const roles=['body','highlight','detail','badge'];
  const layers=Object.fromEntries(roles.map(role=>[role,new Map()]));
  const rgbAt=(x,y)=>Array.from(pixels.subarray((y*stride+x)*4,(y*stride+x)*4+3));
  const lightness=rgb=>.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  const marked=new Set(emphasis.map(item=>item.hue));
  let markLeft=right,markTop=bottom,markRight=left-1,markBottom=top-1,markCount=0,ink=0;
  for(let y=top;y<bottom;y++) for(let x=left;x<right;x++){
    if(!foreground(x,y)) continue;
    ink++;
    if(!marked.has(hueOf(rgbAt(x,y)))) continue;
    markLeft=Math.min(markLeft,x);markRight=Math.max(markRight,x);
    markTop=Math.min(markTop,y);markBottom=Math.max(markBottom,y);markCount++;
  }
  const bw=markRight-markLeft+1,bh=markBottom-markTop+1;
  const badge=markCount>=5 && markCount<ink*.44 && bw<=w*.68 && bh<=h*.68 &&
    (markRight>=right-w*.18 || markLeft<=left+w*.18) &&
    (markBottom>=bottom-h*.18 || markTop<=top+h*.18)
    ? {x:markLeft-left,y:markTop-top,width:bw,height:bh} : null;
  const enclosed=(x,y)=>[[-1,0],[1,0],[0,-1],[0,1]].every(([dx,dy])=>{
    for(let n=1;n<=Math.min(w,h)*.42;n++){
      const px=x+dx*n, py=y+dy*n;
      if(px<left||px>=right||py<top||py>=bottom) return false;
      if(foreground(px,py)) return true;
    }
    return false;
  });
  for(let y=top;y<bottom;y++) for(let x=left;x<right;x++){
    const rgb=rgbAt(x,y);
    const hue=hueOf(rgb);
    const visible=foreground(x,y);
    const pale=Math.min(...rgb)>=235 && Math.max(...rgb)-Math.min(...rgb)<22;
    if(!visible && !(pale && pixels[(y*stride+x)*4+3]>=245 && enclosed(x,y))) continue;
    const nearBadge=badge && x>=markLeft && x<=markRight && y>=markTop && y<=markBottom;
    const badgePixel=nearBadge && (marked.has(hue) || (pale && enclosed(x,y)));
    const role=badgePixel?'badge':pale?'detail':hue===mainHue && lightness(rgb)>lightness(primary)+23?'highlight':'body';
    const shade=rgb.map(n=>Math.min(255,Math.round(n/8)*8));
    const color='#'+shade.map(n=>n.toString(16).padStart(2,'0')).join('');
    const fill=layers[role];
    const paths=fill.get(color)||[];
    const last=paths.at(-1);
    if(last && last.y===y-top && last.x+last.width===x-left) last.width++;
    else paths.push({x:x-left,y:y-top,width:1});
    fill.set(color,paths);
  }
  const groups=roles.map(role=>[role,[...layers[role]].map(([fill,paths])=>({fill,d:paths.map(({x,y,width})=>'M'+x+' '+y+'h'+width+'v1h-'+width+'z').join('')}))]);
  return {width:w,height:h,badge,groups};
}

async function inspectBitmap(file, mime) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const signature = Array.from(bytes.slice(0, 12));
  const valid = mime === 'image/png' ? [137,80,78,71,13,10,26,10].every((n,i) => signature[i] === n)
    : mime === 'image/jpeg' ? signature[0] === 255 && signature[1] === 216
    : String.fromCharCode(...signature.slice(0,4)) === 'RIFF' && String.fromCharCode(...signature.slice(8,12)) === 'WEBP';
  if (!valid) throw new Error('图片格式与扩展名不符。');
  const url = URL.createObjectURL(new Blob([bytes], {type:mime}));
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 768 / Math.max(img.naturalWidth, img.naturalHeight));
    const width = canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);
    const markup = canvas.toDataURL();
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const corners = [0, width - 1, width * (height - 1), width * height - 1].map(i => pixels.slice(i * 4, i * 4 + 4));
    const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
    const background = corners.every(c => c[3] > 245 && distance(c,corners[0]) < 30) ? corners[0] : null;
    const foreground = (x,y) => {
      const i = (y * width + x) * 4;
      return pixels[i+3] >= 80 && (!background || distance([pixels[i],pixels[i+1],pixels[i+2]],background) >= 32);
    };
    const bands = (length, occupied, gap=0) => {
      const spans = [];
      let start = -1;
      for (let n = 0; n <= length; n++) {
        if (n < length && occupied(n)) {
          if (start === -1) start = n;
        } else if (start !== -1) {
          const last=spans.at(-1);
          if(last && start-last[1]<=gap) last[1]=n;
          else spans.push([start,n]);
          start = -1;
        }
      }
      return spans;
    };
    const rows = bands(height, y => {
      for (let x = 0; x < width; x++) if (foreground(x,y)) return true;
      return false;
    },Math.max(1,Math.round(height*.012)));
    const tallest = Math.max(0,...rows.map(([a,b]) => b-a));
    const grid = rows.filter(([top,bottom]) => bottom-top >= Math.max(12,tallest * .55)).flatMap(([top,bottom]) =>
      bands(width, x => {
        for (let y = top; y < bottom; y++) if (foreground(x,y)) return true;
        return false;
      },Math.max(1,Math.round(width*.01))).filter(([left,right]) => right-left >= (bottom-top)*.24 && right-left <= (bottom-top)*2)
        .map(([left,right]) => ({left,right,top,bottom})));
    const isSheet = grid.length >= 3;
    const isLabeledIcon = grid.length===1 && rows.some(([top,bottom])=>top>grid[0].bottom && bottom-top<(grid[0].bottom-grid[0].top)*.55);
    const regions = isSheet || isLabeledIcon ? grid : [{left:0,right:width,top:0,bottom:height}];
    const palette = new Map();
    const widths = [];
    const hues = new Map(), kinds = [];
    let ink = 0, outlines = 0, area = 0, drawing = 0;
    const neutralDark = rgb => Math.max(...rgb) < 150 && Math.max(...rgb)-Math.min(...rgb) < 42;
    for (const {left,right,top,bottom} of regions) {
      let x0=right, y0=bottom, x1=left-1, y1=top-1;
      let dark = 0;
      const runs = [], surfaceRuns = [], coloredRuns=[], regionColors = new Map();
      for (let y = top; y < bottom; y++) {
        let run = 0, surfaceRun = 0, colorRun=0;
        for (let x = left; x <= right; x++) {
          const i = (y*width+x)*4;
          const visible = x < right && foreground(x,y);
          if (visible) surfaceRun++;
          else if (surfaceRun) {surfaceRuns.push(surfaceRun);surfaceRun=0;}
          const rgb=[pixels[i],pixels[i+1],pixels[i+2]];
          if(visible && hueOf(rgb)) colorRun++;
          else if(colorRun){coloredRuns.push(colorRun);colorRun=0;}
          if (visible) {
            const key = rgb.map(n => Math.round(n/24)).join(',');
            const group = palette.get(key) || {count:0,rgb};
            group.count++;
            palette.set(key,group);
            ink++;
            const hue=hueOf(rgb);
            if (hue) regionColors.set(hue,(regionColors.get(hue)||0)+1);
            x0=Math.min(x0,x); y0=Math.min(y0,y); x1=Math.max(x1,x); y1=Math.max(y1,y);
            if (neutralDark(rgb)) {dark++; run++; continue;}
          }
          if (run) runs.push(run);
          run = 0;
        }
      }
      const extent = Math.max(x1-x0+1,y1-y0+1);
      if (!extent) continue;
      area += (x1-x0+1)*(y1-y0+1);
      outlines += dark;
      const box=(x1-x0+1)*(y1-y0+1);
      const broad=surfaceRuns.filter(n=>n>=extent*.23).reduce((a,b)=>a+b,0)/box;
      const density=surfaceRuns.reduce((a,b)=>a+b,0)/box;
      const colorSurface=coloredRuns.filter(n=>n>=extent*.2).reduce((a,b)=>a+b,0)/box;
      const outlinedFill=dark/box>.1 && dark/box<.55 && colorSurface>.055;
      kinds.push(outlinedFill?'hybrid':broad>.34?'solid':density>.51?'hybrid':'line');
      for (const [hue,count] of regionColors) {
        if (count<Math.max(3,box*.004)) continue;
        const prev=hues.get(hue)||{count:0,coverage:0};
        prev.count+=count;prev.coverage++;hues.set(hue,prev);
      }
      drawing = Math.max(drawing,extent);
      const short = runs.filter(n => n >= 2 && n <= extent*.22).sort((a,b) => a-b);
      if (short.length) widths.push(short[Math.floor(short.length*.35)] * 24 / extent);
    }
    if (!palette.size) throw new Error('未找到可识别的图标轮廓。');
    const ranked = [...palette.values()].sort((a,b) => b.count-a.count);
    const paletteInfo=rasterPalette(regions,pixels,width,foreground);
    const structural=most(kinds)==='line' ? lineColorRoles(regions,pixels,width,foreground,paletteInfo) : null;
    const kind=most(kinds)||'solid';
    const linear=kind==='line';
    const hueRanks=[...hues].sort((a,b)=>b[1].coverage-a[1].coverage||b[1].count-a[1].count);
    const [sharedHue, shared]=hueRanks[0]||[];
    const tones=ranked.filter(item=>hueOf(item.rgb)===sharedHue);
    const darkOutline=kind!=='solid' && outlines/ink>.28;
    const primary=(darkOutline&&ranked.find(item=>neutralDark(item.rgb)))||tones[0]||ranked[0];
    const accent=darkOutline ? ranked.find(item=>hueOf(item.rgb)) :
      tones.find(item=>distance(item.rgb,primary.rgb)>60 && item.count>=Math.max(3,primary.count*.025));
    const highlights=hueRanks.slice(1).filter(([,v])=>v.count>=ink*.006 || v.coverage>=Math.max(2,regions.length*.5));
    const color = item => item && '#' + item.rgb.map(n => n.toString(16).padStart(2,'0')).join('');
    const brightness = ({rgb}) => .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
    const eligible = tones.filter(item=>item.count>=Math.max(4,primary.count*.05));
    const dark = eligible.filter(item=>brightness(item)<brightness(primary)-18).sort((a,b)=>brightness(a)-brightness(b))[0];
    const light = eligible.filter(item=>brightness(item)>brightness(primary)+24).sort((a,b)=>brightness(b)-brightness(a))[0];
    const emphasis=highlights.map(([hue,stats])=>{
      const match=ranked.find(item=>hueOf(item.rgb)===hue);
      const [r,g,b]=match.rgb;
      const label=(hue==='橙'||hue==='黄')&&r>=215&&g>=150&&g-b>=30?'暖黄':hue;
      return {hue,label,coverage:stats.coverage,color:color(match),shared:regions.length>=3&&stats.coverage>=Math.ceil(regions.length*.6)};
    });
    const sharedAccent=emphasis.find(item=>item.shared);
    let white = 0;
    for(const {left,right,top,bottom} of regions){
      let inside=0;
      for(let y=top+1;y<bottom-1;y++) for(let x=left+1;x<right-1;x++){
        const i=(y*width+x)*4;
        if(pixels[i+3]<245 || Math.min(pixels[i],pixels[i+1],pixels[i+2])<235) continue;
        const enclosed = [[-1,0],[1,0],[0,-1],[0,1]].every(([dx,dy])=>{
          for(let step=1;step<=Math.min(right-left,bottom-top)*.42;step++){
            const px=x+dx*step, py=y+dy*step;
            if(px<left||px>=right||py<top||py>=bottom) break;
            if(foreground(px,py)) return true;
          }
          return false;
        });
        if(enclosed) inside++;
      }
      if(inside>=Math.max(3,(right-left)*(bottom-top)*.012)) white++;
    }
    const hybridFill=kind==='hybrid' && darkOutline ? color(accent) : undefined;
    const singleAccent=!isSheet && !structural ? singleIconAccent(paletteInfo,hybridFill) : null;
    const roles = {dark:color(dark),light:color(light),white,emphasis:structural ? [] : singleAccent?.emphasis || emphasis,hybridFill,innerStroke:structural?.innerStroke,sharedAccent:structural ? undefined : sharedAccent?.color || singleAccent?.sharedAccent};
    const patches = isSheet || isLabeledIcon ? regions.slice(0,32).map(region=>{
      const patch=reconstructRegion(region,pixels,width,foreground,sharedHue,emphasis,primary.rgb);
      const crop=document.createElement('canvas');
      crop.width=patch.width;crop.height=patch.height;
      crop.getContext('2d').drawImage(canvas,region.left,region.top,patch.width,patch.height,0,0,patch.width,patch.height);
      return {...patch,original:crop.toDataURL()};
    }) : [];
    const size = 24;
    const weight = widths.sort((a,b) => a-b)[Math.floor(widths.length/2)];
    return {markup, name:file.name, bitmap:true, sampleCount:regions.length, size, linear, kind, sharedHue, sharedCount:shared?.coverage, highlights, roles, patches, paletteInfo,
      primary:structural?.outline || color(primary), accent:structural?.innerStroke || color(accent), weight:kind!=='solid' ? weight : undefined,
      cap:kind!=='solid' ? 'round' : undefined, join:kind!=='solid' ? 'round' : undefined,
      padding:isSheet || isLabeledIcon ? 2 : Math.max(0,(1-drawing/Math.max(width,height))*size/2)};
  } finally {
    URL.revokeObjectURL(url);
  }
}

function setNumber(id, number) {
  const input = el(id);
  if (number == null || !Number.isFinite(number)) return;
  input.value = Math.max(+input.min, Math.min(+input.max, Math.round(number * 10) / 10));
}

function syncMode() {
  const linear = el('mode').value === 'line';
  document.querySelectorAll('.line-control').forEach(node => {
    const enabled=linear || (el('mode').value==='hybrid' && !node.classList.contains('accent-toggle'));
    node.hidden=!enabled;
    node.querySelector('input,select').disabled=!enabled;
  });
  document.querySelector('.tone-control').hidden = linear && !el('use-accent').checked;
}

const layerLabels={body:'主体',highlight:'高光',detail:'反白候选',badge:'角标候选'};

function layerSvg(patch, active) {
  const groups=patch.groups.filter(([role,paths])=>active.has(role)&&paths.length).map(([role,paths])=>
    '<g id="'+role+'">'+paths.map(({fill,d})=>'<path fill="'+fill+'" d="'+d+'"/>').join('')+'</g>');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+patch.width+' '+patch.height+'" shape-rendering="crispEdges">'+groups.join('')+'</svg>';
}

function showLayers(items) {
  const section=el('layer-inspector'), picker=el('layer-icon'), options=el('layer-options');
  const patches=items.flatMap(item=>(item.patches||[]).map((patch,index)=>({patch,label:item.name+' · 图标 '+(index+1)})));
  section.hidden=!patches.length;
  picker.replaceChildren();
  options.replaceChildren();
  el('layer-preview').replaceChildren();
  if(!patches.length) return;
  for(const {label} of patches) picker.add(new Option(label));
  function select(){
    const {patch,label}=patches[picker.selectedIndex];
    const active=new Set(patch.groups.filter(([,paths])=>paths.length).map(([role])=>role));
    function renderLayer(){
      const preview=(src,caption)=>{
        const figure=document.createElement('figure');
        const text=document.createElement('figcaption');
        text.textContent=caption;
        figure.append(image(src,96,label+' '+caption),text);
        return figure;
      };
      el('layer-preview').replaceChildren(preview(patch.original,'原图'),preview(layerSvg(patch,active),'图层重建'));
      el('layer-export').disabled=!active.size;
    }
    options.replaceChildren(...patch.groups.map(([role,paths])=>{
      const control=document.createElement('label');
      const toggle=document.createElement('input');
      toggle.type='checkbox';
      toggle.checked=active.has(role);
      toggle.disabled=!paths.length;
      toggle.onchange=()=>{if(toggle.checked)active.add(role);else active.delete(role);renderLayer();};
      control.append(toggle,document.createTextNode(layerLabels[role]));
      return control;
    }));
    const badge=patch.badge;
    el('layer-position').textContent=badge?'候选角标中心位于画板横向 '+Math.round((badge.x+badge.width/2)/patch.width*100)+'%、纵向 '+Math.round((badge.y+badge.height/2)/patch.height*100)+'%。':'未发现独立角标候选。';
    el('layer-export').onclick=()=>{
      const link=document.createElement('a');
      link.href=svgUrl(layerSvg(patch,active));
      link.download='reference-icon-'+(picker.selectedIndex+1)+'.svg';
      link.click();
    };
    renderLayer();
  }
  picker.onchange=select;
  select();
}

function showPalette(items) {
  const section=el('palette-analysis');
  section.replaceChildren();
  section.hidden=true;
  for(const item of items){
    const info=item.paletteInfo;
    if(!info) continue;
    const {swatches}=info;
    const entry=document.createElement('div');
    const title=document.createElement('strong');
    const families=new Set(swatches.map(({color})=>hueOf(color.slice(1).match(/../g).map(x=>parseInt(x,16)))||'中性'));
    let count=swatches.length ? '约 '+swatches.length+' 种可辨颜色 · '+families.size+' 个色系' : '颜色数量待确认';
    if(info.type==='svg') count=swatches.length+' 个'+(info.gradient?'填色、描边及渐变色标':'声明色值')+(info.approximate?'（部分效果待确认）':'');
    title.textContent=item.name+' · '+count;
    entry.append(title);
    const list=document.createElement('div');
    list.className='roles';
    for(const swatch of swatches.slice(0,20)){
      const chip=document.createElement('button');
      chip.type='button';
      chip.title='添加为点缀色';
      chip.setAttribute('aria-label','添加 '+swatch.color+' 为点缀色');
      chip.onclick=()=>addManualAccent(swatch.color);
      const color=document.createElement('i');
      color.style.backgroundColor=swatch.color;
      chip.append(color,document.createTextNode(swatch.color.toUpperCase()+(swatch.share != null?' '+swatch.share+'%':'')));
      const pair=document.createElement('span');
      pair.className='swatch-actions';
      pair.append(chip,copyButton(()=>swatch.color,'复制参考色 '+swatch.color));
      list.append(pair);
    }
    entry.append(list);
    if(info.complex||info.lowConfidence||swatches.length>20){
      const note=document.createElement('small');
      note.textContent=info.lowConfidence?'可采样的纯色区域较少，数量为低置信估算。':'图像含丰富色阶，数量为近似估算，最多展示 20 个代表色。';
      entry.append(note);
    }
    section.append(entry);
  }
  section.hidden=!section.children.length;
}

function applyReferences(all, failures = [], preferred = activeReference) {
  const previousReference=activeReference;
  references=all;
  activeReference=all.includes(preferred)?preferred:all.at(-1) || null;
  if(activeReference && !accentEdits.has(activeReference)) accentEdits.set(activeReference,{state:null,undo:[]});
  paletteHistory=activeReference?accentEdits.get(activeReference):manualPalette;
  paletteGroup=null;
  const items=activeReference ? [activeReference] : [];
  if(previousReference!==activeReference){
    accentOverride=false;
    otherAccents=[];
    ++generation;
    choices=[];
    el('candidates').replaceChildren();
    el('generate').disabled=false;
    el('generate').textContent='从图库生成';
    el('skill-generate').textContent='用 Kubai Skill 生成';
    el('result').textContent='参考图已切换，可以按当前风格重新生成。';
  }
  skillHistory=[];
  skillKey='';
  const samples=items.flatMap(item=>item.patches||[]);
  const ratios=samples.map(item=>item.width/item.height).sort((a,b)=>a-b);
  referenceShape=ratios.length ? {
    aspect:Math.min(1.22,Math.max(.82,ratios[Math.floor(ratios.length/2)])),
    layered:samples.filter(item=>item.groups.some(([role,paths])=>role==='highlight'&&paths.length)).length>samples.length/2
  } : null;
  batch=0;
  lastQuery='';
  referenceRoles = [...items].filter(item=>item.roles).sort((a,b)=>b.sampleCount-a.sampleCount)[0]?.roles || null;
  const rolesPanel=el('roles');
  rolesPanel.replaceChildren();
  rolesPanel.hidden=true;
  showLayers(items);
  showPalette(items);
  if(!items.length){
    el('use-detail-color').checked=false;
    otherAccents=[];
    if(paletteHistory.state) restorePalette(paletteHistory.state);
    paletteLast=paletteSnapshot();
    syncColorControls();
  }
  el('refs').replaceChildren(...all.map(item => {
    const {markup, name} = item;
    const tile = document.createElement('span');
    tile.className = 'tile';
    tile.title = name;
    tile.classList.add('reference');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', '删除 ' + name);
    const select=document.createElement('button');
    select.type='button';
    select.className='reference-select';
    select.setAttribute('aria-label','使用参考图 '+name);
    select.setAttribute('aria-pressed',String(item===activeReference));
    select.append(image(markup,24,name));
    select.onclick=()=>{
      if(item===activeReference)return;
      applyReferences(references,[],item);
      el('refs').querySelector('[aria-pressed="true"]')?.focus();
    };
    remove.onclick=()=>{
      applyReferences(references.filter(ref=>ref!==item));
      (el('refs').querySelector('[aria-pressed="true"]') || el('files')).focus();
    };
    tile.append(select, remove);
    return tile;
  }));
  if (!items.length) {
    el('analysis').textContent = failures.join(' ') || '参考图已清空，可继续上传或手动设置风格。';
    render();
    return;
  }
  const kind=most(items.map(item=>item.kind).filter(Boolean));
  const linear=kind==='line';
  const family=items.filter(item=>item.kind===kind);
  const size=most(family.filter(item=>!item.bitmap).map(item=>item.size)) || +el('size').value || 24;
  const previousMode=el('mode').value;
  if(kind) el('mode').value=kind==='solid'?'duotone':kind;
  setNumber('size', Math.round(size));
  setNumber('padding', most(family.map(item => item.padding == null ? null : Math.round(item.padding / item.size * size * 2) / 2).filter(x => x !== null)));
  setNumber('weight', most(family.map(item => item.weight / item.size * size).filter(Number.isFinite)));
  for (const key of ['cap', 'join', 'primary', 'accent']) {
    const v = most(family.map(item => item[key]).filter(Boolean));
    if (v && (el(key).type === 'color' || [...el(key).options].some(option => option.value === v))) el(key).value = v;
  }
  el('use-accent').checked = Boolean(referenceRoles?.innerStroke) || items.some(item => item.bitmap && item.linear && item.accent);
  el('use-detail-color').checked=Boolean(referenceRoles?.sharedAccent);
  if(referenceRoles?.hybridFill) el('accent').value=referenceRoles.hybridFill;
  if (!activeReference.primary) el('primary').value='#252642';
  if (!activeReference.accent) el('accent').value=el('primary').value;
  el('detail-color').value=referenceRoles?.sharedAccent || el('primary').value;
  if(paletteHistory.state) restorePalette(paletteHistory.state);
  paletteLast=paletteSnapshot();
  const labels={line:'线性',solid:'面性',hybrid:'线面结合'};
  const notes=['当前参考图：'+activeReference.name+'。',kind?'识别为'+labels[kind]+'图标。':'轮廓类型待确认。'];
  if(referenceRoles?.hybridFill) notes.push('识别到深色轮廓与独立填充块。');
  if(referenceRoles?.innerStroke) notes.push('外轮廓和内部功能线使用不同颜色。');
  if(!referenceRoles?.sharedAccent && !referenceRoles?.hybridFill) notes.push('未检测到可用于生成的独立点缀色。');
  for(const item of items){
    if(item.sampleCount>1 && item.sharedCount>=item.sampleCount*.6) notes.push(item.sharedHue+'色系为共用色（'+item.sharedCount+'/'+item.sampleCount+' 枚）。');
    for(const accent of item.roles?.emphasis||[]) notes.push(accent.label+(accent.shared?'为共用点缀色':'为局部强调色')+'（'+accent.coverage+'/'+(item.sampleCount||1)+' 枚）。');
  }
  const sheets = items.filter(item => item.sampleCount > 1);
  if (sheets.length) notes.push('截图中识别到 ' + sheets.reduce((total,item) => total + item.sampleCount,0) + ' 个图标区域，已排除分离的文字标签。');
  if (items.some(item => item.bitmap)) notes.push('位图参数为视觉估算，请确认轮廓、线宽与配色。');
  if (family.length !== items.length || new Set(family.map(x => x.weight)).size > 1 || new Set(family.map(x => x.primary)).size > 1) notes.push('样本存在风格差异，请确认下方规格。');
  if (kind==='solid' && family.some(x=>x.accent)) notes.push('生成采用同色深浅配色。');
  if (items.some(x=>x.complex)) notes.push('复杂光影和渐变以当前生成规格近似。');
  if(referenceRoles){
    const entries = [
      [referenceRoles.innerStroke?'外轮廓色':'主体色',el('primary').value], ['内部功能线',referenceRoles.innerStroke], ['暗部色',referenceRoles.innerStroke?null:referenceRoles.dark],
      [referenceRoles.hybridFill?'填充色':'浅色层',referenceRoles.hybridFill||referenceRoles.light], ['疑似反白细节',referenceRoles.white ? '#ffffff' : null],
      ...referenceRoles.emphasis.map(item=>[(item.shared?'共用':'局部')+item.label+'点缀',item.color])
    ];
    for(const [label,color] of entries){
      if(!color) continue;
      const item=document.createElement('span');
      const swatch=document.createElement('i');
      swatch.style.backgroundColor=color;
      item.append(swatch,document.createTextNode(label+' '+color.toUpperCase()));
      rolesPanel.append(item);
    }
    rolesPanel.hidden=!rolesPanel.children.length;
    if(referenceRoles.dark && referenceRoles.light && kind==='solid') notes.push('检测到同色明暗层次，预览会应用分层着色。');
  }
  el('analysis').textContent = [...notes, ...failures].join(' ');
  syncMode();
  syncColorControls();
  if(previousReference===activeReference && el('name').value.trim() && (choices.length || previousMode!==el('mode').value)) generate();
  else render();
}

async function upload(files) {
  const version = ++requestVersion;
  el('analysis').textContent = '正在分析参考图标…';
  const formats = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp'};
  const room = 12 - references.length;
  const results = await Promise.allSettled([...files].slice(0,room).map(async file => {
    const extension = file.name.split('.').pop().toLowerCase();
    const mime = Object.hasOwn(formats, extension) ? formats[extension] : null;
    if (extension !== 'svg' && !mime) throw new Error(file.name + ' 格式不受支持。');
    if (file.size > (mime ? 5 : 1) * 1024 * 1024) throw new Error(file.name + ' 文件过大。');
    try {
      return mime ? await inspectBitmap(file,mime) : await inspect(await file.text(), file.name);
    } catch (error) {
      throw new Error(file.name + ' 无法使用。' + (mime ? error.message : ''));
    }
  }));
  if (version !== requestVersion) return;
  const failures = results.filter(x => x.status === 'rejected').map(x => x.reason.message);
  if (files.length > room) failures.push('最多保留 12 张参考图。');
  const added=results.filter(x=>x.status==='fulfilled').map(x=>x.value);
  applyReferences([...references,...added],failures,added.at(-1) || activeReference);
}

function catalog(mode) {
  if (!catalogs.has(mode)) {
    catalogs.set(mode, fetch('./' + mode + '.json.gz').then(response => {
      if (!response.ok) throw new Error('图库加载失败，请重试。');
      return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
    }).catch(error => { catalogs.delete(mode); throw error; }));
  }
  return catalogs.get(mode);
}

const gameConcepts=[
  {name:'controller-original',zh:'双握柄手柄',body:'M7 6h10q3 0 4 4l1 6q.4 3-2 3-1.2 0-2.2-1l-2.6-2.6H8.8L6.2 18Q3 21 2 17l1-7q1-4 4-4Z', lines:['M6 10h5m-2.5-2.5v5','M16 10h.1m3 2h.1'], cut:'M6 9h2V7.5h1.5V9H11v1.5H9.5V12H8v-1.5H6ZM15.5 10a1 1 0 1 0 2 0 1 1 0 0 0-2 0ZM18 12a1 1 0 1 0 2 0 1 1 0 0 0-2 0Z'},
  {name:'handheld-original',zh:'横屏掌机',body:'M5 5h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z',lines:['M8 8h8v8H8Z','M4 12h2m12 0h2'],cut:'M8 8h8v8H8ZM4 11h2v2H4Zm14 0h2v2h-2Z'},
  {name:'arcade-original',zh:'街机摇杆',body:'M5 13h14l3 5v2H2v-2ZM10.5 7h3v6h-3Z M12 2a3 3 0 1 0 .01 0Z',lines:['M6 17h.1m12 0h.1'],cut:'M5 16h3v2H5Zm11 0h3v2h-3Z'},
  {name:'cabinet-original',zh:'立式街机',body:'M7 2h10l2 13v7H5v-7Z',lines:['M8 6h8v6H8Z','M8 16h4m3 0h1'],cut:'M8 6h8v6H8ZM8 15h4v2H8Zm7 0h2v2h-2Z'}
];

function shiftedTone(color, from, to) {
  if(![color,from,to].every(value=>/^#[0-9a-f]{6}$/i.test(value||'')) || from===to) return color;
  const rgb=value=>value.slice(1).match(/../g).map(pair=>parseInt(pair,16));
  const a=rgb(from),b=rgb(to);
  return '#'+rgb(color).map((n,i)=>Math.max(0,Math.min(255,n+b[i]-a[i])).toString(16).padStart(2,'0')).join('');
}

function accentSlots(paths, original, accents) {
  const mapped=new Map(), taken=new Set();
  const details=paths.filter(layer=>['detail','badge'].includes(layer.role) && (layer.fill!=='none'||layer.stroke!=='none'));
  for(const [index,color] of original.entries()){
    for(const layer of details){
      if(layer.fill===color||layer.stroke===color){
        mapped.set(layer,{paint:layer.fill===color?'fill':'stroke',color:accents[index]});
        if(accents[index]) taken.add(index);
      }
    }
  }
  for(const [index,color] of accents.entries()){
    if(taken.has(index)) continue;
    const layer=details.find(item=>!mapped.has(item)) || details.find(item=>!mapped.get(item)?.color);
    if(!layer) continue;
    mapped.set(layer,{paint:layer.fill!=='none'?'fill':'stroke',color});
    taken.add(index);
  }
  return {mapped,count:taken.size};
}

function drawSkill(icon, mode, options) {
  const {size,weight,padding,primary,accent,cap,join}=options;
  const root=document.createElementNS(ns,'svg');
  root.setAttribute('viewBox','0 0 '+size+' '+size);
  root.setAttribute('width',size);
  root.setAttribute('height',size);
  const group=document.createElementNS(ns,'g');
  root.append(group);
  const original=icon.generatedAccents || (icon.generatedAccent?[icon.generatedAccent]:[]);
  const accents=options.roles?.accentColors||[];
  const slots=accentSlots(icon.paths,original,accents);
  options.onAccents?.(slots.count);
  const changed=Boolean(icon.sourceMode && icon.sourceMode!==mode);
  const strokes=[];
  for(const layer of icon.paths){
    const path=document.createElementNS(ns,'path');
    const body=layer.role==='body';
    const outline=body && layer.fill==='none';
    const slot=slots.mapped.get(layer);
    const paint=(type)=>{
      const color=layer[type];
      if(color==='none') return color;
      if(slot?.paint===type) return slot.color||accent;
      if(layer.role==='shade') return shiftedTone(color,icon.generatedPrimary,primary);
      if(layer.role==='highlight' && icon.generatedAuxiliary && accent!==icon.generatedAuxiliary) return accent;
      return color;
    };
    let fill=layer.role==='surface' && mode==='hybrid' ? accent : body && !outline ? primary : paint('fill');
    let stroke=layer.role==='inner' && mode==='line' && options.roles?.innerStroke ? options.roles.innerStroke : outline && layer.stroke!=='none' ? primary : paint('stroke');
    let width=layer.width;
    if(changed){
      const closed=/z/i.test(layer.d);
      if(mode==='line'){
        if(stroke==='none') stroke=body?primary:fill;
        if(stroke==='none') stroke=primary;
        fill='none';
      }else if(body && closed){
        fill=mode==='hybrid'?accent:primary;
        stroke=mode==='hybrid'?primary:'none';
      }else if(layer.role==='inner' && stroke!=='none'){
        stroke=accent===primary?'#ffffff':accent;
      }
      if(stroke!=='none' && !width) width=1.5;
    }
    if(stroke!=='none' && width>0) strokes.push({path,width});
    for(const [name,value] of Object.entries({d:layer.d,fill,stroke,
      'stroke-width':width,'stroke-linecap':cap,'stroke-linejoin':join,
      'stroke-miterlimit':2,'fill-rule':'evenodd','data-role':layer.role})){
      path.setAttribute(name,value);
    }
    group.append(path);
  }
  const host=document.createElement('div');
  host.style.cssText='position:absolute;visibility:hidden;pointer-events:none';
  host.append(root);
  document.body.append(host);
  let box;
  try{box=group.getBBox();}finally{host.remove();}
  const maxStroke=Math.max(0,...strokes.map(part=>part.width));
  const targetStroke=mode==='duotone'?maxStroke:weight;
  const safeStroke=targetStroke*(join==='miter'?2:cap==='square'?Math.SQRT2:1);
  const available=size-2*padding-(maxStroke?safeStroke:0);
  if(available<=0||!Math.max(box.width,box.height)) throw Error('画板太小，请减小留白或线宽。');
  const scale=available/Math.max(box.width,box.height);
  group.setAttribute('transform','translate('+size/2+' '+size/2+') scale('+scale+') translate('+(-box.x-box.width/2)+' '+(-box.y-box.height/2)+')');
  for(const {path,width} of strokes) path.setAttribute('stroke-width',width*targetStroke/(maxStroke*scale));
  return new XMLSerializer().serializeToString(root);
}

function draw(icon, mode, options) {
  if(icon.paths) return drawSkill(icon,mode,options);
  const {size, weight, padding, cap, join, primary, accent, useAccent} = options;
  if(!icon.body && ((mode==='line'&&!icon.w)||(mode!=='line'&&!icon.layers))){
    const source=icon.w?'line':'duotone';
    const paths=icon.w ? (icon.w['2']||Object.values(icon.w).find(Boolean)).map((d,index)=>({
      d,role:index===0?'body':'inner',fill:'none',stroke:options.primary,width:2
    })) : icon.layers.map(({d,tone},index)=>({
      d,role:index===0?'body':'detail',fill:tone==='b'?options.accent:options.primary,stroke:'none',width:0
    }));
    return drawSkill({...icon,paths,sourceMode:source},mode,options);
  }
  const base = icon.body || mode === 'line' ? 24 : 16;
  const paths = icon.body ? (mode==='line' ? [{d:icon.body},...icon.lines.map(d=>({d}))] : [{d:icon.body+' '+icon.cut}]) : mode === 'line'
    ? (icon.w[weight * base / size] || icon.w['2'] || Object.values(icon.w).find(Boolean)).map(d => ({d}))
    : icon.layers;
  const root = document.createElementNS(ns, 'svg');
  root.setAttribute('xmlns', ns);
  root.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
  let surface = primary;
  const roles = options.roles;
  let accentCount=0;
  if(mode!=='line' && roles?.dark && roles.light){
    const defs=document.createElementNS(ns,'defs');
    const gradient=document.createElementNS(ns,'linearGradient');
    gradient.id='surface';
    gradient.setAttribute('x2','0%');
    gradient.setAttribute('y2','100%');
    const light=options.referenceAccent && options.referenceAccent!==accent ? accent : shiftedTone(roles.light,options.referencePrimary,primary);
    const dark=shiftedTone(roles.dark,options.referencePrimary,primary);
    for(const [offset,color] of [['0%',light],['28%',primary],['82%',primary],['100%',dark]]){
      const stop=document.createElementNS(ns,'stop');
      stop.setAttribute('offset',offset);
      stop.setAttribute('stop-color',color);
      gradient.append(stop);
    }
    defs.append(gradient);
    root.append(defs);
    surface='url(#surface)';
  }
  const container = document.createElementNS(ns, 'g');
  root.append(container);
  const group = document.createElementNS(ns, 'g');
  container.append(group);
  for (const {d,tone} of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', mode === 'line' ? 'none' : tone === 'b' ? accent : primary);
    path.setAttribute('fill-rule', 'evenodd');
    if(mode==='hybrid') path.setAttribute('fill',tone==='b'?'none':primary);

    group.append(path);
  }
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
  host.append(root);
  document.body.append(host);
  let box;
  try {
    box = group.getBBox();
    if(mode==='line' && (useAccent||roles?.accentColors?.length) && group.children.length>1){
      const gap=Math.max(box.width,box.height)*.045;
      const candidates=[...group.children].map(path=>({path,b:path.getBBox()})).filter(({b})=>
        b.x>box.x+gap && b.y>box.y+gap && b.x+b.width<box.x+box.width-gap && b.y+b.height<box.y+box.height-gap);
      const selected=roles?.accentColors||[];
      for(const [i,{path}] of candidates.entries()){
        const detail=selected[i-(useAccent?1:0)];
        path.setAttribute('stroke',detail||(useAccent?accent:primary));
        if(detail) accentCount++;
      }
    }
    if(mode!=='line'){
      const shapes=[...group.children].map(path=>{
        const bounds=path.getBBox();
        return {path,area:bounds.width*bounds.height};
      }).sort((a,b)=>b.area-a.area);
      const [body,...rest]=shapes;
      if(body){
        body.path.setAttribute('fill',mode==='hybrid'?accent:surface);
        if(mode==='hybrid') body.path.setAttribute('stroke',primary);
      }
      if(mode==='hybrid') for(const part of rest){
        if(part.path.getAttribute('fill')==='none' || part.area===0) part.path.setAttribute('stroke',primary);
      }
      if(roles?.sharedAccent){
        const accents=roles.accentColors||[roles.sharedAccent];
        const details=rest.filter(part=>part.area>body.area*.025 && part.area<body.area*.36);
        for(const [i,part] of details.slice(0,accents.length).entries()){part.path.setAttribute('fill',accents[i]);accentCount++;}
      }
    }
  } finally { host.remove(); }
  options.onAccents?.(accentCount);
  const margin = icon.frame ? size*.19 : padding;
  const available = size - 2 * margin - (mode === 'duotone' ? 0 : weight);
  if (available <= 0 || !Math.max(box.width, box.height)) throw new Error('画板太小，请减小留白或线宽。');
  const aspect = options.shape?.aspect || 1;
  const scale = available / Math.max(box.width*aspect,box.height);
  group.setAttribute('transform','translate('+size/2+' '+size/2+') scale('+scale*aspect+' '+scale+') translate('+(-box.x-box.width/2)+' '+(-box.y-box.height/2)+')');
  if(icon.frame){
    const circle=icon.frame==='circle';
    const edge=document.createElementNS(ns,circle?'circle':'rect');
    const inset=Math.max(1,padding,weight/2);
    const extent=size-inset*2;
    if(circle){edge.setAttribute('cx',size/2);edge.setAttribute('cy',size/2);edge.setAttribute('r',extent/2);}
    else{edge.setAttribute('x',inset);edge.setAttribute('y',inset);edge.setAttribute('width',extent);edge.setAttribute('height',extent);edge.setAttribute('rx',extent*.23);}
    edge.setAttribute('fill','none');
    edge.setAttribute('stroke',primary);
    edge.setAttribute('stroke-width',mode==='duotone'?size*.035:weight*.65);
    container.prepend(edge);
  }
  if (mode !== 'duotone') {
    if(mode==='line') group.setAttribute('stroke', primary);
    group.setAttribute('stroke-width', weight / scale);
    group.setAttribute('stroke-linecap', cap);
    group.setAttribute('stroke-linejoin', join);
  }
  return new XMLSerializer().serializeToString(root);
}

function settings() {
  const detail=el('use-detail-color').checked ? el('detail-color').value : null;
  const accentColors=detail ? [...new Set([detail,...otherAccents])] : [];
  const hybridFill=el('mode').value==='hybrid' ? el('accent').value : null;
  return {size: +el('size').value, weight: +el('weight').value, padding: +el('padding').value, cap: el('cap').value, join: el('join').value, primary: el('primary').value, accent: el('accent').value, useAccent: el('use-accent').checked, roles:{...referenceRoles,sharedAccent:detail,accentColors,hybridFill,innerStroke:el('mode').value==='line'&&el('use-accent').checked ? el('accent').value : null},shape:referenceShape,referencePrimary:activeReference?.primary,referenceAccent:activeReference?.accent,hasReference:Boolean(activeReference),inferAccent:Boolean(activeReference) && !accentOverride && !detail && !referenceRoles?.innerStroke,accentCandidates:activeReference?.paletteInfo?.accentCandidates?.filter(item=>item.fraction<=.28).map(item=>item.color) || [],palettes:activeReference?.paletteInfo?.swatches.slice(0,12).map(({color,share})=>({color,share})) || []};
}

function render() {
  const preview = el('preview');
  svg = '';
  el('accent-preview-status').textContent='';
  el('download').disabled = true;
  preview.replaceChildren();
  const icon = choices[selected];
  if (!icon) { preview.textContent = '等待生成'; return; }
  if (!style.checkValidity()) { preview.textContent = '请检查风格参数。'; return; }
  try {
    const options=settings();
    let applied=0;
    svg=draw(icon,el('mode').value,{...options,onAccents:count=>{applied=count;}});
    const requested=options.roles.accentColors.length;
    if(applied<requested) el('accent-preview-status').textContent='当前造型有 '+applied+' / '+requested+' 个点缀色可实时应用。其余颜色可用于重新生成。';
    const canvas=+el('size').value;
    for (const size of [...new Set([16,20,24,48,canvas])].sort((a,b)=>a-b)) {
      const figure = document.createElement('figure');
      if(activeReference) figure.append(image(activeReference.patches?.[0]?.original || activeReference.markup,size,activeReference.name));
      figure.append(image(svg, size, '新图标'));
      const caption = document.createElement('figcaption');
      caption.textContent = size + ' px' + (size===canvas?' · 画板':'');
      figure.append(caption);
      preview.append(figure);
    }
    el('download').disabled = false;
  } catch (error) { preview.textContent = error.message; }
}

function rank(data, name, purpose) {
  const norm = x => String(x || '').toLowerCase().trim().replace(/[ _]+/g, '-');
  const query = norm(name);
  const target = aliases[query] || query;
  const context = norm(purpose);
  const contextual = Object.entries(aliases).filter(([zh]) => context.includes(zh)).map(([, en]) => en);
  return data.map(icon => {
    const words = [icon.name, icon.zh, ...(icon.tags || [])].map(norm).filter(Boolean);
    const score = Math.max(0, ...words.map(word => word === query || word === target ? 100 :
      word.startsWith(target + '-') || word.endsWith('-' + target) ? 65 :
      query.length > 1 && word.includes(query) ? 50 :
      contextual.includes(word) || (word.length >= 3 && context.split(/[-,，。/]+/).includes(word)) ? 25 : 0));
    return {icon, score};
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 12).map(item => item.icon);
}

function concepts(data,name,purpose,mode,offset,shape) {
  const gaming=/游戏|手柄|街机|掌机|摇杆|\b(game|gaming|gamepad|joystick|arcade)\b/i.test(name+' '+purpose);
  const matched=rank(data,name,purpose);
  const available=gaming?[...gameConcepts,...matched]:matched;
  if(!available.length)return {items:[],page:0,pages:0};
  const originals=available.filter(icon=>!/(?:-off|-plus|-minus|-check|-x)$/.test(icon.name));
  const candidates=originals.length?originals:available;
  const expanded=[...candidates,...candidates.slice(0,3).map(icon=>({...icon,frame:'rounded',zh:(icon.zh||icon.name)+' · 圆角底框'})),...candidates.slice(0,3).map(icon=>({...icon,frame:'circle',zh:(icon.zh||icon.name)+' · 圆框'}))];
  const shift=shape?.layered&&mode!=='line'?1:0;
  const ordered=[...expanded.slice(shift),...expanded.slice(0,shift)];
  const pages=Math.ceil(ordered.length/4);
  const page=offset%pages;
  return {items:ordered.slice(page*4,page*4+4),page,pages};
}

function refreshCandidateImages(){
  const opts=settings();
  for(const [i,button] of [...el('candidates').children].entries()){
    const label=choices[i]?.zh||choices[i]?.name;
    const caption=document.createElement('span');
    caption.textContent=label;
    try{button.replaceChildren(image(draw(choices[i],el('mode').value,opts),32,''),caption);}
    catch{button.replaceChildren(caption);}
  }
}

let generation = 0;
async function generate(advance = false) {
  const current = ++generation;
  choices = [];
  selected = 0;
  el('candidates').replaceChildren();
  const submit=el('generate');
  submit.disabled=true;
  const name = el('name').value.trim();
  render();
  if (!name) { el('result').textContent = '请输入图标名称。'; submit.disabled=false; return; }
  if (!style.reportValidity()) {submit.disabled=false;return;}
  const key=name+'\n'+el('purpose').value+'\n'+el('mode').value;
  if(lastQuery!==key){batch=0;lastQuery=key;}
  else if(advance) batch++;
  const mode = el('mode').value;
  el('result').textContent = '正在匹配图标结构…';
  try {
    const data = await catalog(mode==='hybrid'?'duotone':mode);
    if (current !== generation) return;
    const next = concepts(data.filter(icon => mode === 'line' ? Object.values(icon.w || {}).some(x => x?.length) : icon.layers?.length),name,el('purpose').value,mode,batch,referenceShape);
    choices=next.items;
    submit.textContent=next.pages>1?'再生成一组':'生成图标';
    exportName = name;
    el('result').textContent = choices.length ? '方案 '+(next.page+1)+' / '+next.pages+'。选择一个造型查看预览，或在左侧调整轮廓风格。' : '未找到接近的构形，请尝试更常见的功能名称或英文关键词。';
    showChoices();
  } catch (error) {
    if (current === generation) el('result').textContent = error.message;
  } finally {
    if(current===generation) submit.disabled=false;
  }
}

function resolveSkillEndpoint() {
  if (location.origin === 'https://whe701714-hash.github.io' && location.pathname.startsWith('/Icon-Studio/')) {
    return 'https://icon-studio.onrender.com/api/kubai';
  }
  return ['127.0.0.1','localhost','[::1]'].includes(location.hostname) ? '/api/kubai' : null;
}

async function referencePng(ref,maxSide=768) {
  const img=image(ref.markup,1,ref.name);
  await img.decode();
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,maxSide/Math.max(img.naturalWidth,img.naturalHeight));
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
}


async function generateWithArk() {
  const name=el('name').value.trim();
  const ref=activeReference;
  const button=el('ark-generate');
  const status=el('ark-status');
  const access=el('ark-invite').value.trim() || sessionStorage.getItem('icon-studio-pilot');
  if(!ref){status.textContent='请先上传并选中一张参考图。';return;}
  if(!name){status.textContent='请输入要生成的图标名称。';el('name').focus();return;}
  if(!access){status.textContent='请输入私人邀请码以启用出图。';el('ark-access').open=true;el('ark-invite').focus();return;}

  button.disabled=true;
  status.textContent='火山方舟正在按参考风格生成 PNG…';
  try {
    const config=await fetch('../ai-endpoint.json',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!config.ok)throw new Error('无法读取 AI 服务配置。');
    const {url}=await config.json();
    if(typeof url!=='string'||!url.startsWith('https://'))throw new Error('AI 服务地址无效。');
    const base64=await referencePng(ref,480);
    const bytes=Uint8Array.from(atob(base64),character=>character.charCodeAt(0));
    const form=new FormData();
    form.set('id',crypto.randomUUID());
    form.set('reference',new Blob([bytes],{type:'image/png'}),'reference.png');
    form.set('semantic',name);
    form.set('profile',JSON.stringify({purpose:el('purpose').value,mode:el('mode').value,style:settings()}));
    form.set('transparent','true');
    const response=await fetch(url+'/api/generate',{
      method:'POST',headers:{Authorization:'Bearer '+access},body:form,signal:AbortSignal.timeout(105000)
    });
    const data=await response.json();
    if(response.status===401)throw new Error('邀请码无效，请检查后重试。');
    if(!response.ok)throw new Error(data.error||'火山方舟生成失败。');
    if(!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(data.image))throw new Error('服务未返回有效的 PNG。');
    sessionStorage.setItem('icon-studio-pilot',access);
    el('ark-preview').src=data.image;
    const download=el('ark-download');
    download.href=data.image;
    download.download=name+'.png';
    el('ark-output').hidden=false;
    status.textContent='已生成「'+name+'」的透明 PNG。';
  } catch(error) {
    status.textContent=error.name==='TimeoutError'?'出图超时，请稍后重试。':error.message;
  } finally {
    button.disabled=false;
  }
}

el('ark-generate')?.addEventListener('click',generateWithArk);

async function generateWithSkill() {
  const endpoint=resolveSkillEndpoint();
  if(!endpoint)return;
  const name=el('name').value.trim();
  if(!name || !el('request').reportValidity() || !style.reportValidity()) return;
  const button=el('skill-generate');
  button.disabled=true;
  const current=++generation;
  const quick=el('generate');
  quick.disabled=true;
  const mode=el('mode').value;
  const purpose=el('purpose').value;
  const key=JSON.stringify([name,mode,activeReference?.name]);
  if(key!==skillKey){skillKey=key;skillHistory=[];}
  el('result').textContent='Kubai Skill 正在读取参考图并绘制新造型…';
  try{
    const images=activeReference ? [await referencePng(activeReference)] : [];
    if(current!==generation)return;
    const applied=settings();
    const request=await fetch(endpoint,{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(endpoint.startsWith('https:') ? 245000 : 195000),
      body:JSON.stringify({name,purpose,mode,style:applied,images,previous:skillHistory})
    });
    const data=await request.json();
    if(!request.ok) throw Error(data.error||'Skill 生成失败。');
    if(current!==generation) return;
    const detected=applied.inferAccent && /^#[0-9a-f]{6}$/i.test(data.detectedAccent||'') ? data.detectedAccent : null;
    if(detected && !accentOverride){
      el('use-detail-color').checked=true;
      el('detail-color').value=detected;
      recordPalette();
      syncColorControls();
    }
    const used=applied.roles.accentColors.length?applied.roles.accentColors:detected?[detected]:[];
    choices=data.icons.map(icon=>({...icon,generatedAccents:used,sourceMode:mode,generatedPrimary:applied.primary,generatedAuxiliary:applied.accent}));
    skillHistory=[...skillHistory,...data.icons].slice(-6);
    selected=0;
    exportName=name;
    button.textContent='用 Skill 再生成';
    el('result').textContent='Kubai Skill · '+(detected?'从参考图确认点缀色 '+detected.toUpperCase()+'。':'')+data.analysis;
    showChoices();
  }catch(error){
    if(current!==generation)return;
    el('result').textContent=error instanceof TypeError ?
      (endpoint.startsWith('https:') ? '无法连接 Skill 服务。服务可能正在唤醒，请稍后再试。' : '无法连接本机 Skill 服务。请运行 node skill-server.mjs，再打开 http://127.0.0.1:4189。') : error.message;
  }finally{
    button.disabled=false;
    if(current===generation)quick.disabled=false;
  }
}

function showChoices() {
  el('candidates').replaceChildren(...choices.map((icon, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tile';
    button.textContent = icon.zh || icon.name;
    button.setAttribute('aria-pressed', String(index === 0));
    button.onclick = () => {
      selected = index;
      for (const [i, child] of [...el('candidates').children].entries()) child.setAttribute('aria-pressed', String(i === index));
      render();
    };
    return button;
  }));
  refreshCandidateImages();
  render();
}

const skillEndpoint=resolveSkillEndpoint();
el('skill-generate').hidden=!skillEndpoint;
el('skill-generate').onclick=generateWithSkill;
el('public-generation-note').hidden=Boolean(skillEndpoint);
if(skillEndpoint){
  el('skill-generate').className='primary';
  el('generate').className='secondary';
}
function paletteSnapshot(){
  return {
    primary:el('primary').value, auxiliary:el('accent').value,
    twoTone:el('use-accent').checked, enabled:el('use-detail-color').checked,
    first:el('detail-color').value, others:[...otherAccents], override:accentOverride
  };
}

function restorePalette(state){
  el('primary').value=state.primary;
  el('accent').value=state.auxiliary;
  el('use-accent').checked=state.twoTone;
  el('use-detail-color').checked=state.enabled;
  el('detail-color').value=state.first;
  otherAccents=[...state.others];
  accentOverride=state.override;
}

function recordPalette(group=null){
  const next=paletteSnapshot();
  if(paletteLast && JSON.stringify(paletteLast)!==JSON.stringify(next)){
    if(!group || group!==paletteGroup){
      paletteHistory.undo.push(paletteLast);
      if(paletteHistory.undo.length>30) paletteHistory.undo.shift();
    }
    paletteLast=next;
    paletteHistory.state=next;
  }
  paletteGroup=group;
  el('palette-undo').disabled=!paletteHistory.undo.length;
}

function saveAccentEdits(group=null){
  accentOverride=true;
  recordPalette(group);
}

function changeAccentPalette(){
  saveAccentEdits();
  syncColorControls();
  refreshCandidateImages();
  render();
}

async function copyColor(color){
  const text=color.toUpperCase();
  try{
    await navigator.clipboard.writeText(text);
    el('color-action-status').textContent='已复制 '+text;
  }catch{
    const field=document.createElement('textarea');
    field.value=text;
    field.readOnly=true;
    field.style.cssText='position:fixed;opacity:0;left:0;top:0';
    const previous=document.activeElement;
    document.body.append(field);
    field.select();
    let ok=false;
    try{ok=document.execCommand('copy');}catch{}
    field.remove();
    previous?.focus();
    el('color-action-status').textContent=ok?'已复制 '+text:'复制失败。色值为 '+text;
  }
}

function copyButton(read,label){
  const button=document.createElement('button');
  button.type='button';
  button.className='secondary color-copy';
  button.textContent='复制';
  button.setAttribute('aria-label',label);
  button.onclick=()=>copyColor(read());
  return button;
}

function parseColor(text){
  const value=text.trim();
  return /^#?[0-9a-f]{6}$/i.test(value)?('#'+value.replace(/^#/,'')).toLowerCase():null;
}

function addManualAccent(color){
  const enabled=el('use-detail-color');
  const first=el('detail-color');
  const normalized=color.toLowerCase();
  if(!enabled.checked){enabled.checked=true;first.value=normalized;}
  else if(first.value!==normalized && !otherAccents.includes(normalized)){
    if(otherAccents.length>=2){el('accent-feedback').textContent='最多设置 3 个点缀色。';return;}
    otherAccents.push(normalized);
  }
  el('accent-feedback').textContent='';
  changeAccentPalette();
}

function renderAccentEditor(){
  const enabled=el('use-detail-color').checked;
  el('accent-extra').replaceChildren(...otherAccents.map((value,index)=>{
    const row=document.createElement('div');
    row.className='accent-item';
    const input=document.createElement('input');
    input.type='color';
    input.value=value;
    input.setAttribute('aria-label','修改点缀色 '+(index+2));
    const text=document.createElement('input');
    text.type='text';
    text.maxLength=7;
    text.className='hex-field';
    text.setAttribute('aria-label','修改点缀色 '+(index+2)+' HEX');
    text.value=value.toUpperCase();
    const group='extra-'+index;
    const update=(color)=>{
      input.value=color;
      otherAccents[index]=color;
      saveAccentEdits(group);
      refreshCandidateImages();
      render();
    };
    input.oninput=event=>{
      event.stopPropagation();
      text.value=input.value.toUpperCase();
      update(input.value);
    };
    input.onchange=event=>{event.stopPropagation();paletteGroup=null;};
    text.oninput=event=>{
      event.stopPropagation();
      const color=parseColor(text.value);
      if(color) update(color);
    };
    text.onchange=event=>{
      event.stopPropagation();
      const color=parseColor(text.value);
      text.value=(color||otherAccents[index]).toUpperCase();
      if(!color) el('accent-feedback').textContent='请输入 6 位 HEX 色值。';
      else if(color!==otherAccents[index]) update(color);
      paletteGroup=null;
    };
    const remove=document.createElement('button');
    remove.type='button';
    remove.className='secondary';
    remove.textContent='删除';
    remove.setAttribute('aria-label','删除点缀色 '+value);
    remove.onclick=()=>{otherAccents.splice(index,1);changeAccentPalette();};
    row.append(input,text,copyButton(()=>otherAccents[index],'复制点缀色 '+(index+2)),remove);
    return row;
  }));
  el('accent-extra').hidden=!enabled;
  el('accent-remove-first').hidden=!enabled;
  el('accent-primary-hex').value=el('detail-color').value.toUpperCase();
}

function syncColorControls(){
  el('accent-label').textContent=el('mode').value==='hybrid'?'实心填充色':el('mode').value==='line'?'内部功能线色':'浅层／辅助色';
  el('accent-help').textContent=el('mode').value==='hybrid'?'用于闭合色块，轮廓使用主体色':el('mode').value==='line'?'用于内部符号和辅助线，外轮廓使用主体色':'用于高光、次要面或辅助线';
  el('detail-color').disabled=!el('use-detail-color').checked;
  el('detail-color-row').hidden=el('detail-color').disabled;
  for(const id of ['primary','accent']) el(id+'-hex').value=el(id).value.toUpperCase();
  renderAccentEditor();
  el('palette-undo').disabled=!paletteHistory.undo.length;
}

el('files').onchange = event => { upload(event.target.files); event.target.value = ''; };
el('drop').ondragover = event => event.preventDefault();
el('drop').ondrop = event => { event.preventDefault(); upload(event.dataTransfer.files); };
el('samples').onclick = async () => {
  const version = ++requestVersion;
  try {
    const data = await catalog('line');
    const samples = await Promise.all(['search','folder','bell'].map(key =>
      inspect(draw(data.find(icon => icon.name === key), 'line', {size:24, weight:2, padding:2, cap:'round', join:'round', primary:'#252642'}), key)));
    if (version === requestVersion) applyReferences(samples);
  } catch (error) { if (version === requestVersion) el('analysis').textContent = error.message; }
};
const paletteInputs=['primary','accent','detail-color','use-accent','use-detail-color'];
const hexInputs={'primary-hex':'primary','accent-hex':'accent','accent-primary-hex':'detail-color'};
style.oninput=event=>{
  const id=event.target.id;
  if(Object.hasOwn(hexInputs,id)){
    const value=parseColor(event.target.value);
    if(!value)return;
    const target=hexInputs[id];
    el(target).value=value;
    if(target==='detail-color') saveAccentEdits(id);
    else recordPalette(id);
  }else{
    if(id==='use-detail-color'||id==='detail-color') saveAccentEdits(id);
    else if(paletteInputs.includes(id)) recordPalette(id);
    syncMode();
    syncColorControls();
  }
  refreshCandidateImages();
  render();
};
style.onchange=event=>{
  const id=event.target.id;
  if(Object.hasOwn(hexInputs,id)){
    const color=parseColor(event.target.value);
    if(color && color!==el(hexInputs[id]).value) style.oninput(event);
    event.target.value=el(hexInputs[id]).value.toUpperCase();
    el('accent-feedback').textContent=color?'':'请输入 6 位 HEX 色值。';
  }
  if(Object.hasOwn(hexInputs,id)||paletteInputs.includes(id)) paletteGroup=null;
};
el('palette-undo').onclick=()=>{
  const state=paletteHistory.undo.pop();
  if(!state)return;
  restorePalette(state);
  paletteLast=paletteSnapshot();
  paletteHistory.state=paletteLast;
  paletteGroup=null;
  syncMode();
  syncColorControls();
  refreshCandidateImages();
  render();
  el('color-action-status').textContent='已撤回上一步配色修改';
};
for(const id of ['primary','accent','detail-color']){
  el('copy-'+id).onclick=()=>copyColor(el(id).value);
}
el('accent-remove-first').onclick=()=>{
  if(otherAccents.length) el('detail-color').value=otherAccents.shift();
  else el('use-detail-color').checked=false;
  changeAccentPalette();
};
style.onsubmit=event=>event.preventDefault();
el('accent-new-hex').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();el('accent-add').click();}};
el('accent-add').onclick=()=>{
  const field=el('accent-new-hex');
  const color=field.value.trim();
  if(!/^#?[0-9a-f]{6}$/i.test(color)){
    el('accent-feedback').textContent='请输入 6 位 HEX 色值，例如 #F2B26D。';
    return;
  }
  addManualAccent(color.startsWith('#')?color:'#'+color);
  field.value='';
};
el('request').onsubmit = event => { event.preventDefault(); generate(true); };
el('theme').onclick = () => {
  const dark = el('preview').classList.toggle('dark');
  el('theme').setAttribute('aria-pressed', String(dark));
  el('theme').textContent = dark ? '浅色背景' : '深色背景';
};
el('download').onclick = () => {
  if (!svg) return;
  const link = document.createElement('a');
  link.href = svgUrl(svg);
  link.download = exportName.replace(/[<>:"/\\|?*]/g, '_') + '.svg';
  link.click();
};
syncMode();
syncColorControls();
paletteLast=paletteSnapshot();
