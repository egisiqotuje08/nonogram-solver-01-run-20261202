import {mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
// Solver7: allocation-free BP, focused LS, global work budget, LNS exact finish.
function makeTrans(clue){
  const m=clue.length, off=[]; let s=0;
  for(const c of clue){off.push(s); s+=c+1;}
  const S=s+1, FIN=s;
  const t0=new Int32Array(S).fill(-1), t1=new Int32Array(S).fill(-1);
  const st=(j,r)=> j<m? off[j]+r : FIN;
  for(let j=0;j<m;j++){const c=clue[j];
    for(let r=0;r<=c;r++){const cur=off[j]+r;
      if(r===0){t0[cur]=cur; t1[cur]=off[j]+1;}
      else if(r<c){t1[cur]=off[j]+r+1;}
      else {t0[cur]=st(j+1,0);}}}
  t0[FIN]=FIN;
  const acc=new Uint8Array(S); acc[FIN]=1;
  if(m>0) acc[off[m-1]+clue[m-1]]=1;
  const W=(S+31)>>5;
  const accMask=new Uint32Array(W);
  for(let s2=0;s2<S;s2++) if(acc[s2]) accMask[s2>>5]|=1<<(s2&31);
  const pred0=Array.from({length:S},()=>[]), pred1=Array.from({length:S},()=>[]);
  for(let s2=0;s2<S;s2++){if(t0[s2]>=0)pred0[t0[s2]].push(s2); if(t1[s2]>=0)pred1[t1[s2]].push(s2);}
  return {t0,t1,acc,S,W,accMask,pred0,pred1};
}
class Solver7{
  constructor(w,h,rows,cols){
    this.w=w;this.h=h;this.rows=rows;this.cols=cols;
    this.lines=[];
    for(let r=0;r<h;r++){const cells=new Int32Array(w);for(let c=0;c<w;c++)cells[c]=r*w+c;this.lines.push({cells,...makeTrans(rows[r]),n:w});}
    for(let c=0;c<w;c++){const cells=new Int32Array(h);for(let r=0;r<h;r++)cells[r]=r*w+c;this.lines.push({cells,...makeTrans(cols[c]),n:h});}
    this.cellLines=Array.from({length:w*h},()=>[]);
    this.lines.forEach((L,li)=>{for(const ci of L.cells)this.cellLines[ci].push(li);});
    this.maxS=Math.max(...this.lines.map(L=>L.S));
    this.maxN=Math.max(w,h);
    this.maxW=Math.max(...this.lines.map(L=>L.W));
    this.Fm=new Uint32Array((this.maxN+1)*this.maxW);
    this.Bm=new Uint32Array((this.maxN+1)*this.maxW);
    this.tmp=new Uint32Array(this.maxW);
    this.ff=new Float64Array((this.maxN+1)*this.maxS);
    this.bb=new Float64Array((this.maxN+1)*this.maxS);
    this.fi=new Int32Array((this.maxN+1)*this.maxS);
    this.bi=new Int32Array((this.maxN+1)*this.maxS);
    this.actF=new Int32Array((this.maxN+1)*this.maxS);
    this.actFc=new Int32Array(this.maxN+1);
    this.actB=new Int32Array((this.maxN+1)*this.maxS);
    this.actBc=new Int32Array(this.maxN+1);
    this.seen=new Int32Array(this.maxS);
    this.seenMark=0;
    this.stats={bpIters:0,lineExact:0,lineCost:0,lineRatios:0,dfsNodes:0,lsSteps:0,lns:0};
    this.rm=new Float64Array(w*h); this.cm=new Float64Array(w*h);
    this.work=0;
  }
  lineExact(li,g,fixes){
    this.stats.lineExact++; this.work+=0.02;
    const L=this.lines[li],{cells,W,t0,t1,pred0,pred1,accMask,n}=L,F=this.Fm,B=this.Bm;
    for(let w2=0;w2<W;w2++)F[w2]=0; F[0]=1;
    for(let i=0;i<n;i++){const v=g[cells[i]]; const base=i*W, nb=(i+1)*W;
      for(let w2=0;w2<W;w2++)F[nb+w2]=0;
      for(let wi=0;wi<W;wi++){let word=F[base+wi];
        while(word){const bit=word&-word; const s=wi*32+(31-Math.clz32(bit)); word^=bit;
          if(v!==0){const ns=t1[s]; if(ns>=0)F[nb+(ns>>5)]|=1<<(ns&31);}
          if(v!==1){const ns=t0[s]; if(ns>=0)F[nb+(ns>>5)]|=1<<(ns&31);}}}
      let any=0; for(let w2=0;w2<W;w2++)any|=F[nb+w2];
      if(!any)return false;}
    let ok=0; for(let w2=0;w2<W;w2++)ok|=F[n*W+w2]&accMask[w2];
    if(!ok)return false;
    for(let w2=0;w2<W;w2++)B[n*W+w2]=accMask[w2];
    for(let i=n-1;i>=0;i--){const v=g[cells[i]]; const base=i*W, nb=(i+1)*W;
      for(let w2=0;w2<W;w2++)B[base+w2]=0;
      for(let wi=0;wi<W;wi++){let word=B[nb+wi];
        while(word){const bit=word&-word; const ns=wi*32+(31-Math.clz32(bit)); word^=bit;
          if(v!==0)for(const s of pred1[ns])B[base+(s>>5)]|=1<<(s&31);
          if(v!==1)for(const s of pred0[ns])B[base+(s>>5)]|=1<<(s&31);}}}
    fixes.length=0;
    for(let i=0;i<n;i++){const ci=cells[i]; if(g[ci]!==-1)continue;
      const base=i*W, nb=(i+1)*W; let p1=0,p0=0;
      for(let wi=0;wi<W&&( !p1||!p0);wi++){let word=F[base+wi];
        while(word){const bit=word&-word; const s=wi*32+(31-Math.clz32(bit)); word^=bit;
          const s1=t1[s]; if(s1>=0&&(B[nb+(s1>>5)]>>(s1&31)&1))p1=1;
          const s0=t0[s]; if(s0>=0&&(B[nb+(s0>>5)]>>(s0&31)&1))p0=1;}}
      if(!p1&&!p0)return false;
      if(p1&&!p0)fixes.push(ci,1); else if(p0&&!p1)fixes.push(ci,0);}
    return true;
  }
  propagate(g,init){
    const q=init?[...init]:this.lines.map((_,i)=>i);
    const inq=new Uint8Array(this.lines.length);
    for(const li of q)inq[li]=1;
    const fixes=[]; let head=0;
    while(head<q.length){const li=q[head++];inq[li]=0;
      if(!this.lineExact(li,g,fixes))return false;
      for(let k=0;k<fixes.length;k+=2){const ci=fixes[k],v=fixes[k+1];
        if(g[ci]===-1){g[ci]=v;for(const lj of this.cellLines[ci])if(lj!==li&&!inq[lj]){q.push(lj);inq[lj]=1;}}
        else if(g[ci]!==v)return false;}}
    return true;
  }
  lineRatios(li,odds,out){
    this.stats.lineRatios++; this.work+=0.05;
    const L=this.lines[li],{t0,t1,acc,S,n}=L,F=this.ff,B=this.bb;
    F.fill(0,0,(n+1)*S); B.fill(0,0,(n+1)*S);
    F[0]=1;
    for(let i=0;i<n;i++){const o=odds[i],p1=o/(1+o),p0=1/(1+o);
      const base=i*S, nb=(i+1)*S;
      for(let s=0;s<S;s++){const v=F[base+s]; if(v===0)continue;
        const s1=t1[s]; if(s1>=0)F[nb+s1]+=v*p1;
        const s0=t0[s]; if(s0>=0)F[nb+s0]+=v*p0;}
      let sc=0; for(let s=0;s<S;s++)sc+=F[nb+s];
      if(sc>0){const inv=1/sc; for(let s=0;s<S;s++)F[nb+s]*=inv;}}
    for(let s=0;s<S;s++)B[n*S+s]=acc[s];
    for(let i=n-1;i>=0;i--){const o=odds[i],p1=o/(1+o),p0=1/(1+o);
      const base=i*S, nb=(i+1)*S;
      for(let s=0;s<S;s++){let v=0;
        const s1=t1[s]; if(s1>=0)v+=p1*B[nb+s1];
        const s0=t0[s]; if(s0>=0)v+=p0*B[nb+s0];
        B[base+s]=v;}
      let sc=0; for(let s=0;s<S;s++)sc+=B[base+s];
      if(sc>0){const inv=1/sc; for(let s=0;s<S;s++)B[base+s]*=inv;}}
    for(let i=0;i<n;i++){let num=0,den=0; const base=i*S, nb=(i+1)*S;
      for(let s=0;s<S;s++){const v=F[base+s]; if(v===0)continue;
        const s1=t1[s]; if(s1>=0)num+=v*B[nb+s1];
        const s0=t0[s]; if(s0>=0)den+=v*B[nb+s0];}
      out[i]=den>0?num/den:1e9;}
  }
  bp(g,iters,damp=0.4,reset=true){
    const N=this.w*this.h;
    if(reset){this.rm.fill(0);this.cm.fill(0);}
    const odds=new Float64Array(this.maxN), out=new Float64Array(this.maxN);
    for(let it=0;it<iters;it++){this.stats.bpIters++; this.work+=1;
      for(let li=0;li<this.lines.length;li++){
        const L=this.lines[li], isRow=li<this.h, msg=isRow?this.cm:this.rm, tgt=isRow?this.rm:this.cm;
        for(let i=0;i<L.n;i++){const ci=L.cells[i];
          odds[i]=g[ci]===1?1e13:g[ci]===0?1e-13:Math.exp(msg[ci]>30?30:msg[ci]<-30?-30:msg[ci]);}
        this.lineRatios(li,odds,out);
        for(let i=0;i<L.n;i++){const ci=L.cells[i];
          const nv=Math.log(out[i]>1e12?1e12:out[i]<1e-12?1e-12:out[i]);
          tgt[ci]=damp*tgt[ci]+(1-damp)*nv;}}}
    const belief=new Float64Array(N);
    for(let i=0;i<N;i++)belief[i]=g[i]===1?30:g[i]===0?-30:this.rm[i]+this.cm[i];
    return belief;
  }
  lineCost(li,grid,deltas){
    this.stats.lineCost++; this.work+=0.03;
    const L=this.lines[li],{cells,t0,t1,acc,S,n}=L,F=this.fi,B=this.bi,INF=1e9;
    F.fill(INF,0,(n+1)*S); B.fill(INF,0,(n+1)*S);
    F[0]=0;
    for(let i=0;i<n;i++){const gv=grid[cells[i]]; const base=i*S,nb=(i+1)*S;
      for(let s=0;s<S;s++){const v=F[base+s]; if(v>=INF)continue;
        const s1=t1[s]; if(s1>=0){const nv=v+(gv===1?0:1); if(nv<F[nb+s1])F[nb+s1]=nv;}
        const s0=t0[s]; if(s0>=0){const nv=v+(gv===0?0:1); if(nv<F[nb+s0])F[nb+s0]=nv;}}}
    for(let s=0;s<S;s++)if(acc[s])B[n*S+s]=0;
    for(let i=n-1;i>=0;i--){const gv=grid[cells[i]]; const base=i*S,nb=(i+1)*S;
      for(let s=0;s<S;s++){let best=INF;
        const s1=t1[s]; if(s1>=0){const v=(gv===1?0:1)+B[nb+s1]; if(v<best)best=v;}
        const s0=t0[s]; if(s0>=0){const v=(gv===0?0:1)+B[nb+s0]; if(v<best)best=v;}
        B[base+s]=best;}}
    let total=INF; for(let s=0;s<S;s++)if(acc[s]&&F[n*S+s]<total)total=F[n*S+s];
    if(deltas){for(let i=0;i<n;i++){const gv=grid[cells[i]]; let best=INF; const base=i*S,nb=(i+1)*S;
      for(let s=0;s<S;s++){const T=gv===1?t0[s]:t1[s]; if(T<0)continue;
        const v=F[base+s]+1+B[nb+T]; if(v<best)best=v;}
      deltas[i]=best-total;}}
    return total;
  }
  totalCost(grid){let t=0;for(let li=0;li<this.lines.length;li++)t+=this.lineCost(li,grid,null);return t;}
  verify(grid){return this.totalCost(grid)===0;}
  localSearch(grid,steps,rng){
    const {w,h}=this, Ln=this.lines.length, N=w*h;
    const cost=new Int32Array(Ln);
    const deltas=this.lines.map(L=>new Int32Array(L.n));
    let total=0;
    for(let li=0;li<Ln;li++){cost[li]=this.lineCost(li,grid,deltas[li]);total+=cost[li];}
    let best=total,bestG=Int8Array.from(grid);
    const stamp=new Int32Array(N); let curStamp=0;
    const cands=[];
    for(let step=0;step<steps;step++){this.stats.lsSteps++; this.work+=0.01;
      if(total===0)return{grid,total:0,steps:step};
      // candidate cells: cells in bad lines
      curStamp++; cands.length=0;
      for(let li=0;li<Ln;li++){if(cost[li]===0)continue;
        for(const ci of this.lines[li].cells)if(stamp[ci]!==curStamp){stamp[ci]=curStamp;cands.push(ci);}}
      let bestd=1e9; const bestCells=[];
      for(const ci of cands){const r=(ci/w)|0,c=ci%w;
        const d=deltas[r][c]+deltas[h+c][r];
        if(d<bestd){bestd=d;bestCells.length=0;bestCells.push(ci);}
        else if(d===bestd)bestCells.push(ci);}
      let ci;
      if(bestd<=0)ci=bestCells[(rng()*bestCells.length)|0];
      else if(rng()<0.7)ci=bestCells[(rng()*bestCells.length)|0]; // greedy-ish walk
      else ci=cands[(rng()*cands.length)|0];
      grid[ci]=1-grid[ci];
      const r=(ci/w)|0,c=ci%w;
      total-=cost[r]+cost[h+c];
      cost[r]=this.lineCost(r,grid,deltas[r]);
      cost[h+c]=this.lineCost(h+c,grid,deltas[h+c]);
      total+=cost[r]+cost[h+c];
      if(total<best){best=total;bestG=Int8Array.from(grid);}}
    return{grid:bestG,total:best,steps};
  }
  components(g){
    const {w,h}=this;
    const parent=new Int32Array(w+h); for(let i=0;i<w+h;i++)parent[i]=i;
    const find=x=>{while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x];}return x;};
    for(let r=0;r<h;r++)for(let c=0;c<w;c++)if(g[r*w+c]===-1){const a=find(r),b=find(h+c); if(a!==b)parent[a]=b;}
    const comps=new Map();
    for(let r=0;r<h;r++)for(let c=0;c<w;c++)if(g[r*w+c]===-1){const k=find(r); if(!comps.has(k))comps.set(k,[]); comps.get(k).push(r*w+c);}
    return [...comps.values()].sort((a,b)=>a.length-b.length);
  }
  dfsComp(g,belief,budget,state,compCells,initLines){
    state.nodes++; this.stats.dfsNodes++; this.work+=0.05;
    if(state.nodes>budget)return null;
    if(!this.propagate(g,initLines))return null;
    const {w,h}=this;
    const unk=new Int32Array(this.lines.length);
    for(let li=0;li<this.lines.length;li++){const L=this.lines[li];let u=0;for(const ci of L.cells)if(g[ci]===-1)u++;unk[li]=u;}
    let best=-1,bestScore=1e18;
    for(const i of compCells){if(g[i]!==-1)continue;
      const r=(i/w)|0,c=i%w;
      const sc=unk[r]+unk[h+c]-2*Math.abs(belief[i]);
      if(sc<bestScore){bestScore=sc;best=i;}}
    if(best===-1)return g;
    const first=belief[best]>0?1:0;
    for(const v of [first,1-first]){
      const g2=Int8Array.from(g); g2[best]=v;
      const res=this.dfsComp(g2,belief,budget,state,compCells,this.cellLines[best]);
      if(res)return res;
      if(state.nodes>budget)return null;
    }
    return null;
  }
  dfs(g,belief,budget){
    const state={nodes:0};
    let cur=Int8Array.from(g);
    if(!this.propagate(cur))return null;
    const comps=this.components(cur);
    for(const comp of comps){
      const initLines=[...new Set(comp.flatMap(ci=>this.cellLines[ci]))];
      const res=this.dfsComp(Int8Array.from(cur),belief,budget,state,comp,initLines);
      if(!res)return null;
      cur=res;
      if(state.nodes>budget)return null;
    }
    return this.verify(cur)?cur:null;
  }
  lns(bestGrid,belief,dfsBudget){
    // destroy region around bad lines, exact re-solve; expand region on failure
    this.stats.lns++;
    const {w,h}=this, N=w*h;
    const costs=this.lines.map((_,li)=>this.lineCost(li,bestGrid,null));
    let regionLines=new Set();
    costs.forEach((c,li)=>{if(c>0)regionLines.add(li);});
    if(regionLines.size===0)return bestGrid;
    for(let expand=0;expand<4;expand++){
      const g=new Int8Array(N);
      const inRegion=new Uint8Array(N);
      for(const li of regionLines)for(const ci of this.lines[li].cells)inRegion[ci]=1;
      for(let i=0;i<N;i++)g[i]=inRegion[i]?-1:bestGrid[i];
      const res=this.dfs(g,belief,dfsBudget);
      if(res)return res;
      // expand: add all lines crossing region cells
      const nl=new Set(regionLines);
      for(let i=0;i<N;i++)if(inRegion[i])for(const li of this.cellLines[i])nl.add(li);
      if(nl.size===regionLines.size)break;
      regionLines=nl;
      if(regionLines.size>this.lines.length*0.8)break;
    }
    return null;
  }
}
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;}}
function solve7(w,h,rows,cols,opts={}){
  const S=new Solver7(w,h,rows,cols);
  const N=w*h;
  const workBudget=opts.workBudget?? (N>3000? 2000 : N>1500? 1200 : 600);
  let seed=2166136261;
  for(const cl of [...rows,...cols])for(const v of cl){seed^=v+1;seed=Math.imul(seed,16777619);}
  const rng=mulberry32(seed>>>0);
  const toGrid=gg=>{const o=new Int8Array(N);for(let i=0;i<N;i++)o[i]=gg[i]===1?1:0;return o;};
  const countUnk=g=>{let u=0;for(const v of g)if(v===-1)u++;return u;};
  const g0=new Int8Array(N).fill(-1);
  const finish=(grid,how,extra={})=>({grid,solved:S.verify(grid),how,...extra,stats:{...S.stats},work:Math.round(S.work)});
  if(!S.propagate(g0))return{grid:new Int8Array(N),solved:false,how:'contradiction',stats:{...S.stats},work:0};
  if(countUnk(g0)===0)return finish(toGrid(g0),'propagate');
  let bestGrid=toGrid(g0),bestCost=S.totalCost(bestGrid);
  let bestBelief=null;
  const noteRounded=(cur,belief)=>{
    const rounded=new Int8Array(N);
    for(let i=0;i<N;i++)rounded[i]=cur[i]!==-1?cur[i]:(belief[i]>0?1:0);
    const c=S.totalCost(rounded);
    if(c<bestCost){bestCost=c;bestGrid=Int8Array.from(rounded);bestBelief=belief;}
    return{rounded,cost:c};};
  const tryLS=(grid,steps)=>{
    const ls=S.localSearch(Int8Array.from(grid),steps,rng);
    if(ls.total<bestCost){bestCost=ls.total;bestGrid=Int8Array.from(ls.grid);}
    return ls.total===0?ls.grid:null;};
  const tryLNS=()=>{
    if(bestCost>40||!bestBelief)return null;
    const r=S.lns(bestGrid,bestBelief,2500);
    return r?toGrid(r):null;};
  if(countUnk(g0)<=80){
    const belief=S.bp(g0,6,0.2,true);
    const res=S.dfs(g0,belief,3000);
    if(res)return finish(toGrid(res),'dfs-small');
  }
  const attempts=[
    {bpIters:16,damp:0.2,thr:[6,4,2.5,1.5],dfs:900,ls:1200},
    {bpIters:22,damp:0.3,thr:[8,5,3,2],dfs:900,ls:1200},
    {bpIters:16,damp:0.15,thr:[5,3,2,1.2],dfs:1300,ls:1600},
    {bpIters:26,damp:0.25,thr:[7,4.5,3,1.8,1.0],dfs:1300,ls:1600},
    {bpIters:22,damp:0.35,thr:[9,6,4,2.5,1.5],dfs:1800,ls:2000},
  ];
  for(let a=0;a<attempts.length;a++){
    if(S.work>workBudget)break;
    const cfg=attempts[a];
    let cur=Int8Array.from(g0);
    let belief=S.bp(cur,cfg.bpIters,cfg.damp,true);
    let{rounded,cost}=noteRounded(cur,belief);
    if(cost===0)return finish(rounded,`bp-round-a${a}`);
    if(cost<=40){const r=tryLS(rounded,cfg.ls);if(r)return finish(r,`bp+ls-a${a}`); const l=tryLNS(); if(l)return finish(l,`lns-a${a}`);}
    let failed=false;
    for(let round=0;round<cfg.thr.length;round++){
      if(S.work>workBudget){failed=true;break;}
      const snapshot=Int8Array.from(cur);
      const thr=cfg.thr[round];
      let fixed=0;
      for(let i=0;i<N;i++)if(cur[i]===-1&&Math.abs(belief[i])>thr){cur[i]=belief[i]>0?1:0;fixed++;}
      if(fixed===0)continue;
      if(!S.propagate(cur)){
        const res=S.dfs(snapshot,belief,cfg.dfs);
        if(res)return finish(toGrid(res),`dfs-contra-a${a}`);
        failed=true;break;
      }
      const u=countUnk(cur);
      if(u===0){const o=toGrid(cur);if(S.verify(o))return finish(o,`decimate-full-a${a}`);failed=true;break;}
      if(u<=800){
        const b2=S.bp(cur,6,0.2,false);
        const res=S.dfs(cur,b2,cfg.dfs);
        if(res)return finish(toGrid(res),`decimate+dfs-a${a}`,{round});
        const res2=S.dfs(snapshot,belief,cfg.dfs);
        if(res2)return finish(toGrid(res2),`dfs-snapshot-a${a}`);
        failed=true;break;
      }
      belief=S.bp(cur,10,cfg.damp,false);
      ({rounded,cost}=noteRounded(cur,belief));
      if(cost===0)return finish(rounded,`bp-round2-a${a}`);
      if(cost<=40){const r=tryLS(rounded,cfg.ls);if(r)return finish(r,`bp+ls2-a${a}`); const l=tryLNS(); if(l)return finish(l,`lns2-a${a}`);}
    }
    const r=tryLS(bestGrid,2200);
    if(r)return finish(r,`ls-between-a${a}`);
    const l=tryLNS(); if(l)return finish(l,`lns-between-a${a}`);
  }
  // ILS: perturb bad-line cells of best, LS, LNS
  for(let rs=0;rs<10&&S.work<=workBudget;rs++){
    const start=Int8Array.from(bestGrid);
    const costs=S.lines.map((_,li)=>S.lineCost(li,start,null));
    const badCells=[];
    costs.forEach((c,li)=>{if(c>0)for(const ci of S.lines[li].cells)badCells.push(ci);});
    const k=Math.min(badCells.length,4+rs*3);
    for(let j=0;j<k;j++){const ci=badCells[(rng()*badCells.length)|0];start[ci]=1-start[ci];}
    const r=tryLS(start,2600);
    if(r)return finish(r,'ils',{rs});
    const l=tryLNS(); if(l)return finish(l,'lns-ils',{rs});
  }
  return{grid:bestGrid,solved:false,how:'fallback',bestCost,stats:{...S.stats},work:Math.round(S.work)};
}
// ---- entry IO ----
function parsePuzzle(text){
  const t=text.split('\n');
  const [w,h]=t[0].split(' ').map(Number);
  const rows=[],cols=[];
  for(let i=0;i<h;i++){const v=t[1+i].split(' ').map(Number);rows.push(v.length===1&&v[0]===0?[]:v);}
  for(let i=0;i<w;i++){const v=t[1+h+i].split(' ').map(Number);cols.push(v.length===1&&v[0]===0?[]:v);}
  return {w,h,rows,cols};
}
const I=process.env.MAKEFUN_INPUT_DIR??'/input';
const O=process.env.MAKEFUN_OUTPUT_DIR??'/output';
for(const id of readdirSync(I).sort()){
  const {w,h,rows,cols}=parsePuzzle(readFileSync(join(I,id,'puzzle.txt'),'utf8'));
  let grid;
  try{ grid=solve7(w,h,rows,cols).grid; }
  catch(e){ grid=new Int8Array(w*h); }
  const lines=[];
  for(let r=0;r<h;r++){let s='';for(let c=0;c<w;c++)s+=grid[r*w+c]?'#':'.';lines.push(s);}
  mkdirSync(join(O,id),{recursive:true});
  writeFileSync(join(O,id,'solution.txt'),lines.join('\n')+'\n');
}
