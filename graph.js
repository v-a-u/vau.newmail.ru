/* 3D Structure Viewer by VAU - JavaScript reconstruction of Graph.jar / Graph.zip.
 * Original graph parameters are embedded in each HTML page. No external dependencies.
 * Spring and normalized 3D repulsion equations reconstructed from GraphPanel.relax().
 * The rendering and browser input layer are independent implementations of AWT behavior.
 */
(() => {
  'use strict';
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const rgb = (r,g,b) => `rgb(${Math.round(clamp(r,0,255))},${Math.round(clamp(g,0,255))},${Math.round(clamp(b,0,255))})`;
  const rand = (size) => (Math.random()-.5)*size;
  const numeric = (p, key, fallback) => p[key] !== undefined && p[key] !== '' && Number.isFinite(+p[key]) ? +p[key] : fallback;
  const flags = [ ['stress','Stress'], ['random','Random'], ['motley','Motley'], ['noEdges','No edges'], ['follow','Follow'], ['turn','Turn'], ['stopOut','Stop out'], ['fix','Fix'], ['noBalls','No balls'], ['dotted','Dotted'], ['optimization','Optimization'] ];
  class Viewer {
    constructor(host, params) {
      this.host=host; this.params=params; this.width=480; this.height=270;
      this.distance=500; // xyPanel.distance in Graph.zip. The HTML "distance" is unused in the compiled Graph.init().
      this.cameraDepth=2*this.distance; this.cameraX=0; this.cameraY=0; this.cameraZ=0;
      this.zoom=1; this.panX=0; this.panY=0; this.paused=false; this.selected=null; this.drag=null;
      this.defaults={dissipation:numeric(params,'dissipation',2),repelation:numeric(params,'repelation',5),flexibility:numeric(params,'flexibility',10),stress:false,random:false,motley:false,noEdges:false,follow:false,turn:params.turn==='1',stopOut:false,fix:params.fix==='1',noBalls:false,dotted:params.dotted!=='0',optimization:true};
      this.settings={...this.defaults}; this.nodes=[]; this.edges=[];
      this.canvas=document.createElement('canvas'); this.canvas.tabIndex=0; this.canvas.setAttribute('aria-label','3D graph. Use mouse or keyboard; settings below.');
      this.canvas.setAttribute('role','application'); this.ctx=this.canvas.getContext('2d');
      this.host.append(this.canvas);
      this.fpsDisplay=document.createElement('span');this.fpsDisplay.className='vau-fps';this.fpsDisplay.textContent='FPS: --';this.host.append(this.fpsDisplay);
      this.fpsFrames=0;this.fpsStart=null;
      this.makeToolbar(); this.makeSettings(); this.reset(); this.bindEvents();
      this.resizeObserver=new ResizeObserver(()=>this.resize()); this.resizeObserver.observe(this.canvas); this.resize();
      this.lastTime=performance.now(); this.accumulator=0; this.lastStatus=0;
      this.loop=this.loop.bind(this); requestAnimationFrame(this.loop);
    }
    makeNode(id,type=1) {
      const n={id,label:id,type:clamp(type,1,6),x:rand(100),y:rand(100),z:rand(20),dx:0,dy:0,dz:0,fixed:false,wireframe:false,toolTipped:false,size:1};
      this.nodes.push(n); return n;
    }
    parse() {
      this.nodes=[]; this.edges=[];
      if(this.params.cube_side) {
        const side=this.params.cube_side,len=numeric(this.params,'default_length',30),mid=(side-1)/2;
        const at=(x,y,z)=>this.nodes[(x*side+y)*side+z];
        for(let x=0;x<side;x++)for(let y=0;y<side;y++)for(let z=0;z<side;z++) {
          const n=this.makeNode(`${x+1},${y+1},${z+1}`,2);
          n.x=(x-mid)*len;n.y=(y-mid)*len;n.z=(z-mid)*len;
        }
        // Each old cubic lattice lists every neighbor pair twice. Use one edge
        // with double spring strength to preserve that convention without duplicate drawing.
        for(let x=0;x<side;x++)for(let y=0;y<side;y++)for(let z=0;z<side;z++){
          const a=at(x,y,z);
          if(x+1<side)this.edges.push({a,b:at(x+1,y,z),len,weight:2});
          if(y+1<side)this.edges.push({a,b:at(x,y+1,z),len,weight:2});
          if(z+1<side)this.edges.push({a,b:at(x,y,z+1),len,weight:2});
        }
        return;
      }
      const map=new Map();
      const get=(token)=>{ const id=token.slice(1); if(!map.has(id))map.set(id,this.makeNode(id,+token[0])); return map.get(id); };
      let len=numeric(this.params,'default_length',30);
      // Java uses StringTokenizer, keeps the most recent explicit /length, and identifies nodes by label.
      for(const token of this.params.edges.trim().split(',').filter(Boolean)) {
        const m=/^([1-6].+?)-([1-6][^/]+)(?:\/(\d+))?$/.exec(token);
        if(!m) throw Error(`Invalid edge: ${token}`);
        if(m[3]!==undefined)len=Number(m[3]);
        this.edges.push({a:get(m[1]),b:get(m[2]),len});
      }
      for(const token of (this.params.center||'').split(',').filter(Boolean)) get(token).fixed=true;
    }
    reset() {
      this.settings={...this.defaults}; this.selected=null; this.drag=null; this.paused=false; this.zoom=1;this.panX=0;this.panY=0;
      this.parse();
      // For the two regular cubic lattices the original labels encode x,y,z.
      // Seed their intended geometry instead of starting from an entirely random cloud.
      if(this.params.cube_side) {
        this.rotate(.48,.65,.1);
        // Pre-relax the generated lattice before fitting its expanded bounds.
        for(let i=0;i<32;i++)this.relax();
        this.accumulator=0;this.lastPhysics=performance.now();
      } else if([4,6].includes(this.params.structure)) {
        const side=this.params.structure===4?4:6; const len=numeric(this.params,'default_length',30);
        for(const n of this.nodes) { const v=n.id.split('').map(Number); [n.x,n.y,n.z]=v.map(x=>(x-(side+1)/2)*len); }
        this.rotate(.48,.65,.1);
        for(let i=0;i<140;i++)this.relax();
      } else {
        for(const n of this.nodes) { if(n.fixed) {n.x=0;n.y=0;n.z=0;} }
        // Pre-relax a few frames so the initial view is meaningful, rather than a stack of labels.
        for(let i=0;i<160;i++)this.relax();
      }
      this.center(); this.fit(); this.syncSettings(); this.updateStatus();
    }
    center() { const c=this.centroid(); for(const n of this.nodes){n.x-=c.x;n.y-=c.y;n.z-=c.z;} }
    centroid() { let x=0,y=0,z=0;for(const n of this.nodes){x+=n.x;y+=n.y;z+=n.z;}const l=this.nodes.length||1;return{x:x/l,y:y/l,z:z/l}; }
    shift(dx,dy,dz,nodes=this.nodes) {for(const n of nodes){n.x+=dx;n.y+=dy;n.z+=dz;}}
    rotate(ax,ay,az) {
      const p=this.centroid(), sx=Math.sin(ax),cx=Math.cos(ax),sy=Math.sin(ay),cy=Math.cos(ay),sz=Math.sin(az),cz=Math.cos(az);
      const rot=(x,y,z)=>{let y1=y*cx-z*sx,z1=y*sx+z*cx;let x1=x*cy+z1*sy,z2=z1*cy-x*sy;return [x1*cz-y1*sz,x1*sz+y1*cz,z2];};
      // GraphPanel.Turn3D skips only the node currently held by the mouse.
      const held=this.drag?.node;
      for(const n of this.nodes){if(n===held)continue;const v=rot(n.x-p.x,n.y-p.y,n.z-p.z);[n.x,n.y,n.z]=[v[0]+p.x,v[1]+p.y,v[2]+p.z];[n.dx,n.dy,n.dz]=rot(n.dx,n.dy,n.dz);}
    }
    // GraphPanel.Turn3D: yaw, then pitch (positive toward screen Y), then roll.
    // The old mouse handler uses the centroid captured at mouse-down.
    turnOriginal(ax,ay,az,p=this.centroid()) {
      const sx=Math.sin(ax),cx=Math.cos(ax),sy=Math.sin(ay),cy=Math.cos(ay),sz=Math.sin(az),cz=Math.cos(az);
      for(const n of this.nodes){
        const x=n.x-p.x,y=n.y-p.y,z=n.z-p.z;
        const x1=x*cy+z*sy,z1=z*cy-x*sy;
        const y1=y*cx+z1*sx,z2=z1*cx-y*sx;
        n.x=p.x+x1*cz-y1*sz;n.y=p.y+x1*sz+y1*cz;n.z=p.z+z2;
      }
    }
    useOptimization() { return this.settings.optimization && this.nodes.length>=1000; }
    relax() {
      if(this.settings.fix||this.nodes.length===0)return;
      const {flexibility,repelation,dissipation}=this.settings;
      // Edge spring: (restLength - currentLength)/(currentLength * flexibility).
      for(const e of this.edges){const a=e.a,b=e.b,x=b.x-a.x,y=b.y-a.y,z=b.z-a.z;const len=Math.hypot(x,y,z); if(len<1e-8)continue;
        const f=(e.len-len)*(e.weight||1)/(len*flexibility),dx=x*f,dy=y*f,dz=z*f;
        b.dx+=dx;b.dy+=dy;b.dz+=dz;a.dx-=dx;a.dy-=dy;a.dz-=dz;
      }
      // Original repulsion: sum r / |r|^3 for neighbors within 400, then normalize to repelation.
      if(repelation!==0 && this.useOptimization())this.repelTree(repelation);
      else if(repelation!==0)for(const a of this.nodes){let x=0,y=0,z=0;for(const b of this.nodes){if(a===b)continue;const dx=a.x-b.x,dy=a.y-b.y,dz=a.z-b.z,r2=dx*dx+dy*dy+dz*dz;
          if(r2<1e-12){x+=rand(1);y+=rand(1);z+=rand(1);}else if(r2<160000){const k=1/(r2*Math.sqrt(r2));x+=dx*k;y+=dy*k;z+=dz*k;}}
        const len=Math.hypot(x,y,z);if(len>0){const f=repelation/len;a.dx+=x*f;a.dy+=y*f;a.dz+=z*f;}}
      for(const n of this.nodes){if(n.fixed||this.drag?.node===n){n.dx=n.dy=n.dz=0;continue;}
        n.dx=clamp(n.dx/dissipation,-3000,3000);n.dy=clamp(n.dy/dissipation,-3000,3000);n.dz=clamp(n.dz/dissipation,-3000,3000);
        n.x+=n.dx;n.y+=n.dy;n.z+=n.dz;
        // Keep singular camera coordinates and extreme numerical divergence out of the browser renderer.
        if(![n.x,n.y,n.z,n.dx,n.dy,n.dz].every(Number.isFinite)||Math.max(Math.abs(n.x),Math.abs(n.y),Math.abs(n.z))>100000){n.x=rand(100);n.y=rand(100);n.z=rand(20);n.dx=n.dy=n.dz=0;}
      }
    }
    repelTree(strength) {
      const nodes=this.nodes,cutoff2=160000,theta2=3.24;
      let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
      for(const n of nodes){x0=Math.min(x0,n.x);y0=Math.min(y0,n.y);z0=Math.min(z0,n.z);x1=Math.max(x1,n.x);y1=Math.max(y1,n.y);z1=Math.max(z1,n.z);}
      function build(items,x,y,z,h,depth) {
        let mx=0,my=0,mz=0;for(const n of items){mx+=n.x;my+=n.y;mz+=n.z;}
        const count=items.length,t={x,y,z,h,mx:mx/count,my:my/count,mz:mz/count,count,children:null,items:null};
        if(count<=12||depth>=18||h<1e-5){t.items=items;return t;}
        const groups=Array.from({length:8},()=>[]);
        for(const n of items)groups[(n.x>=x?1:0)|(n.y>=y?2:0)|(n.z>=z?4:0)].push(n);
        const q=h/2;t.children=[];
        for(let i=0;i<8;i++)if(groups[i].length)t.children.push(build(groups[i],x+(i&1?q:-q),y+(i&2?q:-q),z+(i&4?q:-q),q,depth+1));
        return t;
      }
      const tree=build(nodes,(x0+x1)/2,(y0+y1)/2,(z0+z1)/2,Math.max(x1-x0,y1-y0,z1-z0)/2+1e-6,0);
      let ax,ay,az,fx,fy,fz,current;
      function visit(t) {
        const cx=Math.abs(ax-t.x),cy=Math.abs(ay-t.y),cz=Math.abs(az-t.z),h=t.h;
        const nx=Math.max(0,cx-h),ny=Math.max(0,cy-h),nz=Math.max(0,cz-h);
        if(nx*nx+ny*ny+nz*nz>=cutoff2)return;
        const dx=ax-t.mx,dy=ay-t.my,dz=az-t.mz,r2=dx*dx+dy*dy+dz*dz;
        if(r2>1e-12 && (cx>h||cy>h||cz>h) && 4*h*h<theta2*r2){
          // Barnes-Hut approximation: distant cells act at their center of mass.
          // Approximate the cutoff for accepted cells by their center of mass.
          {
            if(r2<cutoff2){const k=t.count/(r2*Math.sqrt(r2));fx+=dx*k;fy+=dy*k;fz+=dz*k;}return;
          }
        }
        if(t.children){for(const child of t.children)visit(child);return;}
        for(const b of t.items){if(b===current)continue;const x=ax-b.x,y=ay-b.y,z=az-b.z,d=x*x+y*y+z*z;
          if(d<1e-12){fx+=rand(1);fy+=rand(1);fz+=rand(1);}else if(d<cutoff2){const k=1/(d*Math.sqrt(d));fx+=x*k;fy+=y*k;fz+=z*k;}}
      }
      for(const a of nodes){if(a.fixed||this.drag?.node===a)continue;current=a;ax=a.x;ay=a.y;az=a.z;fx=fy=fz=0;visit(tree);
        const len=Math.hypot(fx,fy,fz);if(len>0){const f=strength/len;a.dx+=fx*f;a.dy+=fy*f;a.dz+=fz*f;}}
    }
    project(n) {
      // Original xyPanel perspective: k = distance / (2 * distance - z).
      // Fit changes the initial camera origin, not an independent screen scale.
      const z=n.z-this.cameraZ+2*this.distance-this.cameraDepth;
      const d=2*this.distance-z,near=.05*this.distance,k=this.distance/Math.max(near,d);
      return {x:this.width/2+(n.x-this.cameraX)*k,y:this.height/2+(n.y-this.cameraY)*k,k,visible:d>near};
    }
    ballDimensions(n,p) {
      // Both renderers use the same projected diameter and clipping limits.
      const diameter=15*n.size*p.k;
      return {w:clamp(diameter,4,350),h:clamp(diameter,4,200)};
    }
    dimensions(n,p) {
      const font=clamp(12*n.size*p.k,9,50);
      if(n.type===2)return {...this.ballDimensions(n,p),font};
      const c=this.ctx;c.font=`${font}px Arial`;
      const w=c.measureText(n.label).width+Math.max(6,10*n.size*p.k);
      const h=font+Math.max(4,6*n.size*p.k);return{w:clamp(w,4,350),h:clamp(h,4,200),font};
    }
    fit() { const c=this.centroid();this.cameraX=c.x;this.cameraY=c.y;this.cameraZ=c.z;this.panX=0;this.panY=0;
      let max=1;for(const n of this.nodes)max=Math.max(max,Math.hypot(n.x-c.x,n.y-c.y,n.z-c.z));
      // Solve for the camera distance that fits the bounding sphere in perspective.
      const radius=Math.max(1,Math.min(this.width,this.height)*.40-6);
      this.cameraDepth=Math.max(max+.1*this.distance,Math.hypot(max,this.distance*max/radius));
      this.zoom=1;
    }
    resize() { const rect=this.canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;const dpr=Math.min(window.devicePixelRatio||1,2);
      const changed=Math.abs(rect.width-this.width)>30||Math.abs(rect.height-this.height)>30;this.width=rect.width;this.height=rect.height;if(changed)this.fit();this.canvas.width=Math.round(rect.width*dpr);this.canvas.height=Math.round(rect.height*dpr);this.ctx.setTransform(dpr,0,0,dpr,0,0);this.render(true); }
    drawNode(n,p,depth) {
      const c=this.ctx,{w,h,font}=this.dimensions(n,p),x=p.x-w/2,y=p.y-h/2,sel=n===this.selected;
      n.screen={...p,w,h}; if(!p.visible)return;
      const tone=Math.sqrt(clamp(depth,0,1));let fill=n.fixed?rgb(127+128*tone,85*tone,85*tone):rgb(128*tone,128*tone,255*tone);
      if(n.type===2){
        if(this.settings.noBalls){if(!sel&&!n.toolTipped)return;}
        else {c.beginPath();c.ellipse(p.x,p.y,w/2,h/2,0,0,Math.PI*2);if(n.wireframe){c.strokeStyle='#fff';c.stroke();}else {
          const r=Math.max(w,h)/2;const g=c.createRadialGradient(p.x-r*.3,p.y-r*.35,0,p.x,p.y,r);
          g.addColorStop(0,'#fff');g.addColorStop(.35,n.fixed?'#ffc9c9':'#d6d6f1');g.addColorStop(1,n.fixed?'#863232':rgb(45+60*tone,45+60*tone,75+95*tone));c.fillStyle=g;c.fill();}
          if(sel){c.strokeStyle='#ff0';c.stroke();}}
        if(sel||n.toolTipped){c.font='11px Arial';c.fillStyle=sel?'#ff0':'#fff';c.textAlign='left';c.textBaseline='middle';c.fillText(n.label,p.x+w/2+3,p.y);}
        return;
      }
      let text='#ff0',border=sel?'#ff0':'#000';
      if(n.type===3){fill='#fafa64';text='#000';}if(n.type===4){fill='#8080c0';text='#0000ff';}if(n.type===5){fill='#8a8aca';text='#0000b2';}if(n.type===6){fill='#595986';text='#fff';}
      if(!n.wireframe){c.fillStyle=fill;c.fillRect(x,y,w,h);} if(n.type===1||sel||n.wireframe){c.strokeStyle=border;c.strokeRect(x+.5,y+.5,Math.max(0,w-1),Math.max(0,h-1));}
      c.font=`${font}px Arial`;c.textAlign='center';c.textBaseline='middle';c.fillStyle=text;c.fillText(n.label,p.x,p.y,w-2>0?w-2:1);
    }
    render(clearBuffer=false) {
      const c=this.ctx;
      // GraphPanel.update(): Motley skips background clearing, accumulating
      // the original graph's trails in the same offscreen image. A newly
      // allocated/resized canvas must still receive its initial background.
      if(clearBuffer||!this.settings.motley){
        c.save();c.setTransform(1,0,0,1,0,0);
        c.fillStyle='#8080c0';c.fillRect(0,0,this.canvas.width,this.canvas.height);c.restore();
      }
      if(!this.nodes.length)return;
      if(this.useOptimization()){this.renderLarge();return;}
      const sorted=[...this.nodes].sort((a,b)=>a.z-b.z),min=sorted[0].z,max=sorted.at(-1).z,range=max-min+1;
      const projected=new Map(this.nodes.map(n=>[n,this.project(n)]));
      // Draw the edge before its nearer endpoint, like the applet's depth-ordered painter.
      const buckets=new Map();if(!this.settings.noEdges)for(const e of this.edges){const n=e.a.z>e.b.z?e.a:e.b;if(!buckets.has(n))buckets.set(n,[]);buckets.get(n).push(e);}
      for(const n of sorted){for(const e of buckets.get(n)||[]){const a=projected.get(e.a),b=projected.get(e.b);if(!a.visible||!b.visible)continue;
          const dist=Math.hypot(e.a.x-e.b.x,e.a.y-e.b.y,e.a.z-e.b.z),depth=clamp(((e.a.z+e.b.z)/2-min)/range,0,1);
          c.strokeStyle=this.settings.stress?(Math.abs(dist-e.len)<10?'#151515':Math.abs(dist-e.len)<20?'#ffafaf':'#ff2525'):rgb(154+55*depth,154+55*depth,220+35*depth);
          if(e.a===this.selected||e.b===this.selected)c.strokeStyle='#ffffaa';c.lineWidth=1;
          if(this.settings.dotted){const step=Math.max(2,Math.hypot(a.x-b.x,a.y-b.y)/20);c.setLineDash([Math.max(1,step*.2),Math.max(1,step*.8)]);}else c.setLineDash([]);
          c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();c.setLineDash([]);
        }this.drawNode(n,projected.get(n),(n.z-min)/range);}
    }
    sphereSprites(bands) {
      // Render each depth band's lighting only once, then reuse the transparent
      // sprite at any projected radius (including zoom and full-screen).
      if(this.ballSprites?.length===bands)return this.ballSprites;
      const size=128,r=size/2-1,center=size/2;
      this.ballSprites=Array.from({length:bands},(_,i)=>{
        const sprite=document.createElement('canvas');sprite.width=sprite.height=size;
        const c=sprite.getContext('2d'),tone=Math.sqrt((i+.5)/bands);
        const g=c.createRadialGradient(center-r*.3,center-r*.35,0,center,center,r);
        g.addColorStop(0,'#fff');g.addColorStop(.35,'#d6d6f1');
        g.addColorStop(1,rgb(45+60*tone,45+60*tone,75+95*tone));
        c.fillStyle=g;c.beginPath();c.arc(center,center,r,0,Math.PI*2);c.fill();
        return sprite;
      });
      return this.ballSprites;
    }
    renderLarge() {
      // Batch edges into depth bands and reuse shaded sphere sprites for nodes.
      // Match the exact renderer's projected ball sizes and picking geometry.
      const c=this.ctx,bands=16;
      let min=Infinity,max=-Infinity;for(const n of this.nodes){min=Math.min(min,n.z);max=Math.max(max,n.z);}
      const range=max-min+1,band=z=>Math.min(bands-1,Math.max(0,Math.floor((z-min)/range*bands)));
      const points=Array.from({length:bands},()=>[]),lines=Array.from({length:bands},()=>[]),special=[],highlight=[];
      for(const n of this.nodes){const p=this.project(n);
        n.screen={...p,...this.ballDimensions(n,p)};
        if(!p.visible)continue;
        if(n===this.selected||n.toolTipped||n.fixed||n.wireframe||n.type!==2){special.push(n);continue;}
        if(!this.settings.noBalls)points[band(n.z)].push(n);
      }
      if(!this.settings.noEdges)for(const e of this.edges){const a=e.a.screen,b=e.b.screen;if(!a.visible||!b.visible)continue;
        if((a.x<0&&b.x<0)||(a.y<0&&b.y<0)||(a.x>this.width&&b.x>this.width)||(a.y>this.height&&b.y>this.height))continue;
        if(e.a===this.selected||e.b===this.selected){highlight.push(e);continue;}
        lines[band((e.a.z+e.b.z)/2)].push(e);
      }
      const sprites=this.settings.noBalls?null:this.sphereSprites(bands);
      c.lineWidth=1;c.setLineDash(this.settings.dotted?[1,3]:[]);
      const path=edges=>{c.beginPath();for(const e of edges){const a=e.a.screen,b=e.b.screen;c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);}c.stroke();};
      for(let i=0;i<bands;i++){
        const depth=(i+.5)/bands;
        if(lines[i].length){
          if(this.settings.stress){const groups=[[],[],[]];for(const e of lines[i]){const d=Math.abs(Math.hypot(e.a.x-e.b.x,e.a.y-e.b.y,e.a.z-e.b.z)-e.len);groups[d<10?0:d<20?1:2].push(e);}for(let j=0;j<3;j++){c.strokeStyle=['#151515','#ffafaf','#ff2525'][j];if(groups[j].length)path(groups[j]);}}
          else {c.strokeStyle=rgb(154+55*depth,154+55*depth,220+35*depth);path(lines[i]);}
        }
        if(points[i].length){
          const sprite=sprites[i];
          // Include the sprite's one-pixel transparent margin so its visible
          // radius matches the projected ball and existing hit test.
          const pad=sprite.width/(sprite.width-2);
          for(const n of points[i]){
            const p=n.screen,rx=p.w/2,ry=p.h/2;
            if(p.x+rx<0||p.y+ry<0||p.x-rx>this.width||p.y-ry>this.height)continue;
            const w=p.w*pad,h=p.h*pad;
            c.drawImage(sprite,p.x-w/2,p.y-h/2,w,h);
          }
        }
      }
      c.setLineDash([]);c.lineWidth=1;if(highlight.length){c.strokeStyle='#ffffaa';path(highlight);}
      special.sort((a,b)=>a.z-b.z);for(const n of special)this.drawNode(n,n.screen,(n.z-min)/range);
    }
    loop(now) {
      const elapsed=Math.min(80,now-this.lastTime);this.lastTime=now;this.accumulator+=elapsed;
      if(!this.paused && !document.hidden) {
        const large=this.useOptimization();
        let count=0;while(this.accumulator>=15 && count++<(large?1:4)){
          const dt=large?Math.min(this.accumulator,80):15;this.accumulator=large?0:this.accumulator-15;
          if(!large)this.relax();else if(now-(this.lastPhysics||0)>=100){this.relax();this.lastPhysics=performance.now();}
          if(this.settings.random){for(const n of this.nodes)if(!n.fixed&&Math.random()<.03){n.x+=rand(10);n.y+=rand(10);n.z+=rand(10);}}
          if(this.settings.follow&&!this.drag){const center=this.centroid();this.cameraX=center.x;this.cameraY=center.y;this.cameraZ=center.z;}
          // Turn is independent of pointer gestures, as in the original applet.
          if(this.settings.turn){const t=dt/15;this.rotate(.003*t,.012*t,.0015*t);}
          if(this.settings.stopOut&&!this.drag){const outside=this.nodes.some(n=>{const p=this.project(n);return !p.visible||p.x<0||p.x>this.width||p.y<0||p.y>this.height;});if(outside)this.fit();}
        }
      }else this.accumulator=0;
      this.render();this.countFrame(now);requestAnimationFrame(this.loop);
    }
    countFrame(now) {
      if(document.hidden){this.fpsStart=null;this.fpsFrames=0;return;}
      if(this.fpsStart===null){this.fpsStart=now;this.fpsFrames=0;return;}
      this.fpsFrames++;
      const elapsed=now-this.fpsStart;
      if(elapsed>=500){
        this.fpsDisplay.textContent=`FPS: ${Math.round(1000*this.fpsFrames/elapsed)}`;
        this.fpsStart=now;this.fpsFrames=0;
      }
    }
    hit(x,y) {return [...this.nodes].sort((a,b)=>b.z-a.z).find(n=>{const p=n.screen;return p?.visible && !(this.settings.noBalls&&n.type===2) && Math.abs(x-p.x)<=Math.max(5,p.w/2)&&Math.abs(y-p.y)<=Math.max(5,p.h/2);})||null;}
    local(e){const r=this.canvas.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
    connect(a,b){if(!a||!b||a===b)return false;const i=this.edges.findIndex(e=>(e.a===a&&e.b===b)||(e.a===b&&e.b===a));if(i>=0)this.edges.splice(i,1);else this.edges.push({a,b,len:numeric(this.params,'default_length',30)});return true;}
    bindEvents(){
      const c=this.canvas;
      c.addEventListener('contextmenu',e=>e.preventDefault());
      c.addEventListener('pointerdown',e=>{if(this.drag||(e.button!==0&&e.button!==2))return;const p=this.local(e),node=this.hit(p.x,p.y),prev=this.selected;this.selected=node;
        if(node){if(e.ctrlKey||e.metaKey){if(!this.connect(prev,node))node.fixed=!node.fixed;}if(e.shiftKey)node.wireframe=!node.wireframe;if(e.altKey)node.type=node.type%6+1;}
        else {if(e.ctrlKey||e.metaKey)for(const n of this.nodes)n.fixed=!n.fixed;if(e.shiftKey)for(const n of this.nodes)n.wireframe=!n.wireframe;}
        this.drag={node,x:p.x,y:p.y,button:e.button,alt:e.altKey,pointerId:e.pointerId,moved:false,pivot:this.centroid(),origin:node?{x:node.x,y:node.y,z:node.z}:null};c.setPointerCapture(e.pointerId);c.focus({preventScroll:true});this.updateStatus();e.preventDefault();});
      c.addEventListener('pointermove',e=>{const d=this.drag;if(!d||d.pointerId!==e.pointerId)return;const p=this.local(e),dx=p.x-d.x,dy=p.y-d.y;d.x=p.x;d.y=p.y;
        if(!dx&&!dy)return;d.moved=true;
        if(d.node){
          // The applet moves a picked node along Z by horizontal mouse motion only.
          if(d.button===2){d.node.z+=dx;}else{const k=this.project(d.node).k;d.node.x+=dx/k;d.node.y+=dy/k;}
          d.node.dx=d.node.dy=d.node.dz=0;
        }else if(d.alt&&d.button===2){this.turnOriginal(0,0,dx/200,d.pivot);}
        else if(d.alt){this.turnOriginal(dy/100,dx/100,0,d.pivot);}
        else if(d.button===2){this.shift(0,0,dx);}
        else if(this.nodes.length){
          // Original Shift3D uses the projection coefficient of the farthest node.
          const far=this.nodes.reduce((a,b)=>a.z<b.z?a:b);const k=this.project(far).k;this.shift(dx/k,dy/k,0);
        }this.updateStatus();});
      const end=e=>{const d=this.drag;if(!d||d.pointerId!==e.pointerId)return;this.drag=null;
        if(e.type==='pointerup'&&d.button===2&&!d.node&&!d.moved)this.addNode({x:d.x,y:d.y});
      };c.addEventListener('pointerup',end);c.addEventListener('pointercancel',end);c.addEventListener('lostpointercapture',end);
      c.addEventListener('dblclick',e=>{const p=this.local(e);const n=this.hit(p.x,p.y);if(n){this.selected=n;n.toolTipped=!n.toolTipped;this.updateStatus();}});
      c.addEventListener('wheel',e=>{e.preventDefault();const dy=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?this.height:1);this.shift(0,0,-dy*.5);},{passive:false});
      c.addEventListener('keydown',e=>this.key(e));
      // F also works before clicking the graph; never steal Ctrl+F or text input.
      document.addEventListener('keydown',e=>{
        if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||e.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;
        if(e.code==='KeyF'||e.key.toLowerCase()==='f'){e.preventDefault();if(!e.repeat)this.fpsDisplay.hidden=!this.fpsDisplay.hidden;}
      });
      document.addEventListener('visibilitychange',()=>{this.fpsStart=null;this.fpsFrames=0;this.fpsDisplay.textContent='FPS: --';});
    }
    key(e){const n=this.selected,step=e.shiftKey?1:e.ctrlKey||e.metaKey?100:10,targets=n?[n]:this.nodes;let handled=true;
      if(e.key==='Tab'){if(this.nodes.length){let i=this.nodes.indexOf(n);this.selected=this.nodes[i<0?0:(i+(e.shiftKey?-1:1)+this.nodes.length)%this.nodes.length];}}
      else if(e.key==='Escape'){if(this.drag?.node&&this.drag.moved){Object.assign(this.drag.node,this.drag.origin);this.drag=null;}this.selected=null;}
      else if(e.key==='Delete'||e.key==='Backspace'){this.deleteSelected();}
      else if(e.key==='Enter'){this.editSelected();}
      else if(/^[1-6]$/.test(e.key)){for(const t of targets)t.type=+e.key;}
      else if(e.key==='+'||e.key==='='){for(const t of targets)t.size=clamp(t.size*1.05,.2,10);}
      else if(e.key==='-'){for(const t of targets)t.size=clamp(t.size/1.05,.2,10);}
      else if(e.key==='ArrowLeft')this.shift(-step,0,0,targets);else if(e.key==='ArrowRight')this.shift(step,0,0,targets);
      else if(e.key==='ArrowUp')this.shift(0,-step,0,targets);else if(e.key==='ArrowDown')this.shift(0,step,0,targets);
      else if(e.key==='Home')this.shift(0,0,step,targets);else if(e.key==='End')this.shift(0,0,-step,targets);
      else if(e.key==='PageUp'){if(!n)this.turnOriginal(step*Math.PI/200,0,0);}
      else if(e.key==='PageDown'){if(!n)this.turnOriginal(0,step*Math.PI/200,0);}
      else if(e.key==='*'||e.key==='/'){if(!n)this.turnOriginal(0,0,(e.key==='*'?1:-1)*step*Math.PI/200);}
      else if(e.key===' '){this.togglePause();}else handled=false;
      if(handled){e.preventDefault();this.updateStatus();}
    }
    makeToolbar(){const bar=document.createElement('div');bar.className='vau-toolbar';this.status=document.createElement('span');this.status.className='vau-status';bar.append(this.status);
      this.pauseButton=this.button('Pause',()=>this.togglePause());bar.append(this.pauseButton,this.button('Fit',()=>this.fit()),this.button('Full screen',()=>{if(document.fullscreenElement)document.exitFullscreen();else if(this.host.requestFullscreen)this.host.requestFullscreen().catch(()=>{});}),this.button('Settings',()=>{this.settingsPanel.hidden=!this.settingsPanel.hidden;if(!this.settingsPanel.hidden)this.syncSettings();}));this.host.append(bar);}
    button(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',fn);return b;}
    togglePause(){this.paused=!this.paused;this.pauseButton.textContent=this.paused?'Resume':'Pause';}
    makeSettings(){const panel=document.createElement('div');panel.className='vau-settings';panel.hidden=true;this.settingsPanel=panel;this.inputs={};
      const options=document.createElement('div');options.className='vau-settings-grid';
      for(const [key,label] of flags){const l=document.createElement('label'),i=document.createElement('input');i.type='checkbox';i.addEventListener('change',()=>{this.settings[key]=i.checked;if(key==='optimization'){this.accumulator=0;this.lastPhysics=performance.now();}});if(key==='optimization')l.title='For graphs with 1000 or more nodes: approximate repulsion, reduced physics rate and batched rendering. Turning it off can be very slow.';l.append(i,document.createTextNode(label));options.append(l);this.inputs[key]=i;}
      const nums=document.createElement('div');nums.className='vau-settings-numbers';for(const [key,label,min,max] of [['dissipation','Dissipation',1,100],['repelation','Repelation',0,100],['flexibility','Flexibility',.5,1000]]){const l=document.createElement('label'),i=document.createElement('input');i.type='number';i.min=min;i.max=max;i.step='any';i.addEventListener('change',()=>{if(i.value!==''&&Number.isFinite(+i.value))this.settings[key]=clamp(+i.value,min,max);i.value=this.settings[key];});l.append(document.createTextNode(label),i);nums.append(l);this.inputs[key]=i;}
      const actions=document.createElement('div');actions.className='vau-actions';
      actions.append(this.button('Scramble',()=>{for(const n of this.nodes){n.x=rand(200);n.y=rand(140);n.z=rand(140);n.dx=n.dy=n.dz=0;}this.fit();}),this.button('Z = 0',()=>{for(const n of this.nodes){n.z=0;n.dz=0;}}),this.button('Line up',()=>{this.nodes.forEach((n,i)=>{n.x=(i%15-7)*22;n.y=(Math.floor(i/15)-(Math.ceil(this.nodes.length/15)-1)/2)*22;n.z=0;n.dx=n.dy=n.dz=0;});this.fit();}),this.button('Add node',()=>this.addNode()),this.button('Edit node',()=>this.editSelected()),this.button('Delete node',()=>this.deleteSelected()),this.button('Reset',()=>this.reset()));
      const hint=document.createElement('small');hint.textContent='Ctrl-click connects/disconnects the previous selection (or toggles fixed); Shift-click toggles wireframe; Alt-click changes type. Right-drag horizontally moves along Z. Alt-drag rotates X/Y; Alt-right-drag rotates Z (on empty space). Double-click a ball to toggle its label. Fix stops forces; Pause also stops rotation. Wheel moves along Z; F toggles FPS. Optimization accelerates graphs with 1000+ nodes; disabling it may greatly reduce FPS.';
      panel.append(options,nums,actions,hint);this.host.append(panel);}
    syncSettings(){for(const [key,i] of Object.entries(this.inputs||{})){if(i.type==='checkbox')i.checked=this.settings[key];else i.value=this.settings[key];}if(this.pauseButton)this.pauseButton.textContent=this.paused?'Resume':'Pause';}
    updateStatus(){if(this.status){this.status.textContent=this.selected?`${this.selected.label}${this.selected.fixed?' (fixed)':''}`:`${this.nodes.length} nodes, ${this.edges.length} edges`;this.status.title=this.status.textContent;}}
    addNode(point=null){const label=window.prompt('Node name');if(!label?.trim())return;const name=label.trim();let id=name,i=2;while(this.nodes.some(n=>n.id===id))id=`${name} #${i++}`;const n=this.makeNode(id,1);if(point){n.z=this.centroid().z;const k=this.project(n).k;n.x=this.cameraX+(point.x-this.width/2)/k;n.y=this.cameraY+(point.y-this.height/2)/k;}n.label=name;this.selected=n;this.updateStatus();}
    editSelected(){if(!this.selected)return;const n=this.selected,label=window.prompt('Node name',n.label);if(label!==null&&label.trim())n.label=label.trim();this.updateStatus();}
    deleteSelected(){const n=this.selected;if(!n)return;this.nodes=this.nodes.filter(a=>a!==n);this.edges=this.edges.filter(e=>e.a!==n&&e.b!==n);this.selected=null;this.updateStatus();}
  }
  document.querySelectorAll('.vau-graph').forEach(el=>{try{const p=JSON.parse(el.querySelector('.graph-parameters').textContent);el.viewer=new Viewer(el,p);}catch(e){console.error(e);el.append(document.createTextNode('Unable to load structure: '+e.message));}});
})();
