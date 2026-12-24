/* The old prototype's game script (was prototype/index.html, removed 2026-12-21), kept only so npm test can check the
 * v1 rules against it and test/solve.ts can run its solver. Not part of the game. */
{
const N=10,MAXSIZE=20,MAXF=1,DX=[0,1,0,-1],DY=[-1,0,1,0];
let GW=N,GH=N,FLOOR=null; // board size and set of floor tiles ("x,y"); null = every cell
// walls [x,y,height]; ramps [x,y,uphillDir] give the LOWER cell, the upper cell is next to it uphill
const deck=(x0,x1,y0,y1)=>{const o=[];for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)o.push([x,y,1]);return o};
const LEVEL={bot:[1,8,0],
  walls:[...deck(6,9,0,3),...deck(6,9,5,6),[3,2,2],[3,3,2],[3,4,2],[2,6,1]],
  ramps:[[4,1,1]],
  // crates [x,y,symbol,rot] and pads [x,y,symbol,rot]; rot 0=N 1=E 2=S 3=W. 'arrow' needs exact rot, 'bar' matches rot or rot+180
  // symbol 'lo'/'hi' = movable ramp piece, rot = uphill direction
  crates:[[1,6,'arrow',0],[4,7,'bar',1],[5,8,'arrow',2],[8,2],[1,3],[1,3],[2,9,'lo',0],[4,9,'hi',2]],
  pads:[[0,0],[9,9,'bar',0],[8,6,'arrow',1],[6,8,'arrow',0]]};
let rec=[]; // the actions taken since the level started, to hand a play-tester's solution to the solver
let stowV=1,S,hist,vis,anim=null,pending=null,flash=null,bump=null,drop=null; // drop: a crate just put down, still being lowered
const cv=document.getElementById('cv'),ctx=cv.getContext('2d'),fig=document.getElementById('fig'),msgEl=document.getElementById('msg');
const $=id=>document.getElementById(id);
// Level format: {v:1, bot:[x,y,dir], cells:{"x,y":[codes bottom→top]}, ramps:[[x,y,dir]], pads:[[x,y,symbol?,dir?]]}
// codes: w wall · c crate · aN arrow crate · bN double-arrow crate · lN lower ramp piece · hN upper ramp piece (N = 0 N,1 E,2 S,3 W)
function fromLegacy(L){
  const cells={},add=(x,y,c)=>(cells[x+','+y]||(cells[x+','+y]=[])).push(c);
  for(const[x,y,h]of L.walls)for(let i=0;i<h;i++)add(x,y,'w');
  for(const[x,y,sy,r]of L.crates)add(x,y,sy?{arrow:'a',bar:'b',lo:'l',hi:'h'}[sy]+(r||0):'c');
  return{v:1,bot:[...L.bot],cells,ramps:L.ramps.map(r=>[...r]),pads:L.pads.map(p=>[...p])};
}
// cell codes: w wall; c crate; aR / bR arrow / double-arrow crate facing R; lR / hR ramp crate pieces.
// A crate's colour (0 orange, 1 blue, 2 pink, 3 teal) is an optional last digit: c2, a13. Orange is written without one.
// A trailing r makes any box rugged (c1r, l2r): it can be put down from a height, dropping onto what's below.
const decode0=c=>c==='w'?'w':c[0]==='c'?{s:null,r:0,ramp:null,k:+(c[1]||0)}:{s:{a:'arrow',b:'bar'}[c[0]]||null,r:+c[1],ramp:{l:'lo',h:'hi'}[c[0]]||null,k:+(c[2]||0)};
const decode=c=>{if(c.length>1&&c.endsWith('r')){const t=decode0(c.slice(0,-1));t.rg=true;return t}return decode0(c)};
const validCode=c=>/^(w|(c[0-3]?|[ab][0-3][0-3]?|[hl][0-3])r?)$/.test(c);
const codeK=c=>c==='w'||/^[lh]/.test(c)?0:+(c[0]==='c'?c[1]||0:c[2]||0),codeBase=c=>c[0]==='c'?'c':c.slice(0,2),withK=(b,k)=>b+(k?k:'');
const LSKEY='lifterbot.level.v1';
let level=fromLegacy(LEVEL);
try{const t=localStorage.getItem(LSKEY);if(t)level=JSON.parse(t)}catch(e){}
let padSet,PADS;
const isCrate=t=>typeof t==='object';
function padOK(x,y){const pad=PADS.get(x+','+y),st=S.g[y][x];let b=0;while(st[b]==='w')b++;const c=st[b];
  if(!pad||!isCrate(c)||c.ramp||(c.k||0)!==pad.k)return false;if(!pad.s)return !c.s;return c.s===pad.s&&(pad.s==='bar'?c.r%2===pad.r%2:c.r===pad.r)}
const ing=(x,y)=>x>=0&&y>=0&&x<GW&&y<GH;
const inb=(x,y)=>ing(x,y)&&(!FLOOR||FLOOR.has(x+','+y)); // on a floor tile; holes count as the edge
function floorSetOf(L){const w=L.w||N,h=L.h||N,f=new Set();for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(!L.floor||(L.floor[y]||'')[x]==='#')f.add(x+','+y);return f}
let RAMP;

function fresh(){
  GW=level.w||N;GH=level.h||N;FLOOR=level.floor?floorSetOf(level):null;
  const g=[...Array(GH)].map(()=>[...Array(GW)].map(()=>[]));
  for(const k in level.cells){const[x,y]=k.split(',').map(Number);if(inb(x,y))g[y][x]=level.cells[k].map(decode)}
  const[bx,by,bd]=level.bot;
  return{x:bx,y:by,z:g[by][bx].length,d:bd,ang:bd*90-90,fork:0,held:false,g,moves:0};
}
function reset(){
  S=fresh();
  RAMP=[...Array(GH)].map(()=>Array(GW).fill(null));
  for(const[x,y,r]of level.ramps){if(!ing(x,y))continue;const b=S.g[y][x].length;RAMP[y][x]={r,part:0,b};if(ing(x+DX[r],y+DY[r]))RAMP[y+DY[r]][x+DX[r]]={r,part:1,b}}
  padSet=new Set(level.pads.map(p=>p[0]+','+p[1]));
  PADS=new Map(level.pads.map(p=>[p[0]+','+p[1],{s:p[2]||null,r:p[3]||0,k:p[4]||0}]));
  EXT=null; /* the board's size is worked out afresh for each level start */
  hist=[];rec=[];vis={x:S.x,y:S.y,ang:S.ang,fork:S.fork};say('');hud();
  document.body.classList.toggle('nolift',!!level.noLift);  $('liftOpt').checked=!level.noLift;$('tipIn').value=level.tip||'';$('liftBtn').disabled=!!level.noLift;$('liftBtn').style.visibility=level.noLift?'hidden':'';$('liftBtn').title=level.noLift?'Raise/Lower is turned off in this level':'';
}
const top=(x,y)=>S.g[y][x].length;
// height a carried load must clear: ramps count at their low edge, so loads glide along them
// d: the way the load faces. A load at ramp-foot height can only be over the lower half of a ramp from the front,
// facing uphill; from the side, or swinging round in a turn (d=-1), that half counts as half a level higher.
const loadH=(x,y,d=-1)=>{if(!inb(x,y))return 0;const R=rampAt(x,y);return R?R.b+(R.part===0&&d!==R.r?.5:R.part*.5):top(x,y)};
function surfaceAt(px,py){
  const x=Math.floor(px),y=Math.floor(py);if(!inb(x,y))return 0;const R=rampAt(x,y);if(!R)return top(x,y);
  const fx=px-x,fy=py-y,t=[1-fy,fx,fy,1-fx][R.r];return R.b+R.part*.5+.5*Math.max(0,Math.min(1,t));
}
function say(t,bad){msgEl.textContent=t;msgEl.className=bad?'bad':''}
// player progress, kept in this browser: fewest moves per completed level, keyed by a hash of the level's layout
// (so reordering levels keeps progress, and a changed layout starts fresh)
// completed levels: level id -> fewest moves (ids are permanent, so renumbering levels keeps ticks in place)
const PKEY='lifterbot.progress.v2',OLDPKEY='lifterbot.progress';let prog={};try{prog=JSON.parse(localStorage.getItem(PKEY)||'{}')||{}}catch(e){}
function lvlHash(L){const t=JSON.stringify([L.w,L.h,L.floor||null,L.bot,L.cells,L.ramps,L.pads,!!L.noLift]);let h=5381;for(let i=0;i<t.length;i++)h=(Math.imul(h,33)^t.charCodeAt(i))>>>0;return h.toString(36)}
// the level being played and its position (with undo history) are kept in this browser, so a return to the page carries on where the player left off
const PLAYKEY='lifterbot.play';let playReady=false;
function savePlay(){if(!playReady||editing)return;try{localStorage.setItem(PLAYKEY,JSON.stringify({src,h:lvlHash(level),S,hist:hist.slice(-300),rec,yaw:camTo.yaw}))}catch(e){}}
addEventListener('pagehide',savePlay);document.addEventListener('visibilitychange',()=>{if(document.hidden)savePlay()});
// your own fewest-move solution to each of your levels (by layout), which Check level starts from and tries to improve
const MYSOL='lifterbot.mysol';
function mySols(){try{return JSON.parse(localStorage.getItem(MYSOL)||'{}')||{}}catch(e){return{}}}
// per layout: best = fewest moves known (yours or Check level's), last = your latest play-through, which Check level improves from
// (a longer run can still lead somewhere shorter than an earlier one did)
function mySol(L){const e=mySols()[lvlHash(L)];if(!e)return null;return e.best?e:{best:e,last:e}}
function putMySol(L,fn){const all=mySols(),k=lvlHash(L),e=fn(all[k]&&(all[k].best?all[k]:{best:all[k],last:all[k]}));if(!e)return false;delete all[k];all[k]=e;
  const keys=Object.keys(all);if(keys.length>30)delete all[keys[0]];try{localStorage.setItem(MYSOL,JSON.stringify(all));return true}catch(e){return false}}
function saveMySol(L,acts,moves){const run={acts:[...acts],moves};let best=true;
  putMySol(L,e=>{if(e&&e.best.moves<moves){best=false;return{best:e.best,last:run}}return{best:run,last:run}});return best}
function saveBestSol(L,acts,moves){putMySol(L,e=>e&&e.best.moves<=moves?null:{best:{acts:[...acts],moves},last:e?e.last:{acts:[...acts],moves}})}
function recordWin(L,moves){const k=L.id;if(!prog[k]||moves<prog[k]){prog[k]=moves;try{localStorage.setItem(PKEY,JSON.stringify(prog))}catch(e){}}}
// a level's tip shows in the status line when it starts, with a short flash so it reads as new
function showTip(){if(!level.tip)return false;say(level.tip);void msgEl.offsetWidth;msgEl.classList.add('tip');return true}
// each level opens at its saved camera angle (yaw); the editor saves the angle it's left at
function startView(){camTo={...camTo,yaw:typeof level.yaw==='number'?level.yaw:45};cam={...camTo};camAnim=null}

function turnCells(s){const nd=(S.d+s+4)%4;return{dest:[S.x+DX[nd],S.y+DY[nd]],corner:[S.x+DX[S.d]+DX[nd],S.y+DY[S.d]+DY[nd]]}}
function turnBlockers(s){
  const c=turnCells(s),list=[c.dest,c.corner];
  // the swing counts from the bot's level: on a ramp's upper half that's the top of the ramp, on the lower half its foot.
  // From the bottom landing, a load can swing onto or off the lower half of that ramp, and across the lower half of a ramp beside it.
  const R0=rampAt(S.x,S.y),z=R0?R0.b+R0.part:S.z;
  return list.filter(([x,y])=>{const R=rampAt(x,y);
    if(!R0&&R&&R.part===0&&R.b===S.z&&(x-S.x)*DX[R.r]+(y-S.y)*DY[R.r]===1)return R.b>z+S.fork;
    return loadH(x,y)>z+S.fork});
}
// cells the bot passes through for a move in direction m, each with the bot's height there; or a blocker
// a crate on top of a stack can be a ramp piece: 'lo' (wedge, 0 to 1/2) or 'hi' (block, 1/2 to 1); r is its uphill direction
function rampAt(x,y){
  if(!inb(x,y))return null;if(RAMP[y][x])return RAMP[y][x];
  const st=S.g[y][x],t=st[st.length-1];
  return isCrate(t)&&t.ramp?{r:t.r,part:t.ramp==='hi'?1:0,b:st.length-1,crate:true}:null;
}
// height of a cell's edge on side m: flat cells are level all round; a ramp cell rises from its low edge to its high edge
// and its sides can't be crossed (null)
function edgeH(x,y,m){const R=rampAt(x,y);if(!R)return top(x,y);
  return m===R.r?R.b+(R.part+1)*.5:m===(R.r+2)%4?R.b+R.part*.5:null}
// height a carried load sits at (forks down): on a ramp facing uphill it's level with the cell's high edge, facing downhill
// with its low edge, and side-on it counts at the ramp's foot on the lower half and at its top on the upper half
function loadBase(x,y,z,d){const R=rampAt(x,y);if(!R)return z;
  return d===R.r?R.b+(R.part+1)*.5:d===(R.r+2)%4?R.b+R.part*.5:R.b+R.part}
const baseNow=()=>loadBase(S.x,S.y,S.z,S.d);
// one move is one cell. A ramp is driven straight up or down, a cell at a time, and the bot can stop on either half.
// On a ramp cell the bot's height (z) is the ramp's foot.
function path(m){return pathFrom(S.x,S.y,S.z,m)}
function pathFrom(x,y,z,m){
  const nx=x+DX[m],ny=y+DY[m];
  if(!inb(nx,ny))return{why:'Edge of the floor',cells:[[nx,ny]]};
  const a=edgeH(x,y,m),R=rampAt(nx,ny),b=edgeH(nx,ny,(m+2)%4);
  // across a wide slope: from a ramp cell sideways onto the matching half of a ramp beside it (same direction and height)
  if(a===null||b===null){const C=rampAt(x,y);
    if(C&&R&&C.r===R.r&&C.part===R.part&&C.b===R.b&&a===null&&b===null)return{steps:[[nx,ny,R.b]]};
    return{why:'Ramps are only driven straight up or down, or across onto the same half of a ramp beside them',cells:[[nx,ny]]}}
  if(b>a)return{why:R?(R.crate?'That ramp piece faces the wrong way or sits at the wrong height':'Too high to drive onto'):'Too high to drive onto',cells:[[nx,ny]]};
  if(b<a)return{why:R&&R.crate?'That ramp piece faces the wrong way or sits at the wrong height':"Can't drive off a ledge",cells:[[nx,ny]]};
  return{steps:[[nx,ny,R?R.b:top(nx,ny)]]};
}
// can the bot ever get onto this slope? It can if a neighbour up or down the slope meets it at the same height.
function slopeOK(x,y){
  const R=rampAt(x,y);if(!R)return true;
  for(const m of[R.r,(R.r+2)%4]){const nx=x+DX[m],ny=y+DY[m];if(!inb(nx,ny))continue;const e=edgeH(nx,ny,(m+2)%4);
    if(e!==null&&e===edgeH(x,y,m))return true}
  return false;
}
// pick-up and put-down from a ramp only work from its ends: the upper half facing uphill, or the lower half facing downhill
function rampEndOK(){const R=rampAt(S.x,S.y);return !R||(R.part===1&&S.d===R.r)||(R.part===0&&S.d===(R.r+2)%4)}
function act(a){
  const fx=S.x+DX[S.d],fy=S.y+DY[S.d];
  if(a==='fwd'||a==='back'){
    const k=a==='fwd'?1:-1,p=path(k===1?S.d:(S.d+2)%4);
    if(!p.steps)return{...p,dir:k};
    if(S.held)for(const[x,y,z]of p.steps){const lx=x+DX[S.d],ly=y+DY[S.d];if(loadH(lx,ly,S.d)>loadBase(x,y,z,S.d)+S.fork)return{why:level.noLift?'Load would hit that':'Load would hit that. Raise the forks?',cells:[[lx,ly]],dir:k}}
    const e=p.steps[p.steps.length-1];S.x=e[0];S.y=e[1];S.z=e[2];return null;
  }
  if(a==='left'||a==='right'){
    const s=a==='right'?1:-1;
    if(S.held){const b=turnBlockers(s);if(b.length)return{why:level.noLift?'Turn blocked. Clear the swept cells first.':'Turn blocked. Clear the swept cells or raise the load.',cells:b,dir:0,spin:s}}
    S.d=(S.d+s+4)%4;S.ang+=s*90;if(S.held)S.held.r=(S.held.r+s+4)%4;return null;
  }
  if((a==='lift'||a==='raise'||a==='lower')&&level.noLift)return{why:'Raise/Lower is turned off in this level',cells:[]};
  if(a==='lift')return act(S.fork?'lower':'raise');
  if(a==='raise'){if(S.fork>=MAXF)return{why:'Forks at the top',cells:[]};S.fork++;return null}
  if(a==='lower'){
    if(S.fork<=0)return{why:'Forks at the bottom',cells:[]};
    if(S.held&&baseNow()+S.fork-1<loadH(fx,fy,S.d))return{why:'The load is resting on that',cells:[[fx,fy]]};
    S.fork--;return null;
  }
  if(a==='grab'){
    if(!inb(fx,fy))return{why:S.held?"Can't put it down off the edge":'Nothing in front',cells:[]};
    if(RAMP[fy][fx])return{why:S.held?"Can't put crates on a ramp":'Fixed ramps can\'t be lifted',cells:[[fx,fy]]};
    if(S.held&&rampAt(fx,fy))return{why:"Can't stack on a sloped top",cells:[[fx,fy]]};
    if(!rampEndOK()&&!(S.held&&S.held.rg))return{why:S.held?'On a ramp, put down only from the top facing up or the bottom facing down':'On a ramp, pick up only from the top facing up or the bottom facing down',cells:[[fx,fy]]};
    const base=baseNow(),st=S.g[fy][fx],h=st.length,lvl=base+S.fork;
    if(S.held){
      if(h<lvl&&S.fork&&h===lvl-1)S.fork--; // put down lowers the load first when that lets it land
      else if(h<lvl&&!S.held.rg)return{why:"Too high up to put it down there",cells:[[fx,fy]]}; // a rugged box drops
      st.push(S.held);S.held=false;return null;
    }
    if(!h||h<=base&&!isCrate(st[h-1]))return{why:'Nothing to pick up',cells:[[fx,fy]]};
    if(!isCrate(st[h-1]))return{why:"Walls can't be lifted",cells:[[fx,fy]]};
    const need=h-1-base;
    if(need<0||need>MAXF)return{why:'That crate is out of reach',cells:[[fx,fy]]};
    if(S.fork!==need){if(level.noLift)return{why:'That crate is out of reach',cells:[[fx,fy]]};S.fork=need} // pick up raises or lowers the empty forks to the crate first
    S.held=st.pop();return null;
  }
}
// only pick-ups and put-downs, plus anything done while carrying a crate, count as moves
const countsAsMove=(a,held)=>!!held||a==='grab';
// Holding Forward or Back drives on smoothly: speed up into the first square, cruise through the next ones, and ease to a stop on release
let driveHold=null;
const easeOf=(A,t)=>A.ease==='in'?t*t:A.ease==='lin'?t:A.ease==='out'?1-(1-t)**2:t<.5?2*t*t:1-(-2*t+2)**2/2;
function startDrive(a,ease){const before=anim;run(a);if(anim&&anim!==before){anim.ease=ease;if(ease==='in')anim.dur*=2;return true}return false}
function chainDrive(last){if(!startDrive(driveHold,last.ease==='in'||last.ease==='lin'?'lin':'in'))driveHold=null} // blocked: stop until pressed again
function holdDrive(a){if(editing||driveHold===a)return;if(playT){stopPlayback();say('Playback stopped.');return}driveHold=a;if(anim){pending=a;return} // a press during a move still counts: it goes next
  if(!startDrive(a,'in'))driveHold=null}
function releaseDrive(a){if(a&&driveHold!==a)return;driveHold=null;
  if(!anim||(anim.ease!=='in'&&anim.ease!=='lin'))return;const now=performance.now(),t=Math.min(1,(now-anim.t0)/anim.dur);
  const e=easeOf(anim,t),v=(anim.ease==='in'?2*t:1)/anim.dur,r=1-e;if(r<=0)return;
  const cur={};for(const k in anim.from)cur[k]=anim.from[k]+(anim.to[k]-anim.from[k])*e;
  anim={from:cur,to:anim.to,t0:now,dur:v>0?Math.min(300,Math.max(60,2*r/v)):170,ease:'out'}}
function run(a){
  if(a==='camL'||a==='camR'){ // step to the next 45+90k view in that direction, even after free rotation
    const f=(cam.yaw-45)/90,k=a==='camR'?Math.floor(f+1e-3)+1:Math.ceil(f-1e-3)-1;
    camTo={...camTo,yaw:45+90*k};camAnim={from:{...cam},to:camTo,t0:performance.now()};if(editing)saveLevel();return}
  // any move by the player (button, pad, touch) stops a solution playing back, so the two can't mix
  if(playT&&!playing){stopPlayback();say('Playback stopped.');return}
  if(a==='reset'){reset();return}
  if(a==='undo'){if(hist.length){S=hist.pop();anim={from:{...vis},to:{x:S.x,y:S.y,ang:S.ang,fork:S.fork},t0:performance.now(),dur:170};say('');hud()}return}
  if(anim){pending=a;return}
  if(a==='grab'&&!S.held){ // a pick-up that has to move the empty forks: show the forks moving first, then the lift
    const snap0=JSON.stringify(S),f0=S.fork,ok=!act('grab'),f1=S.fork;S=JSON.parse(snap0);
    if(ok&&f1!==f0){hist.push(JSON.parse(snap0));S.fork=f1;anim={from:{...vis},to:{x:S.x,y:S.y,ang:S.ang,fork:S.fork},t0:performance.now(),dur:170};pending='grab';hud();return}}
  const snap=JSON.stringify(S),r=act(a);if(!r)drop=null;
  /* refusals show no text: the red cell flash, the jolt, the head shake (put-down) or the fork judder (pick-up, Raise/Lower) say it */
  if(r){S=JSON.parse(snap);say('');if(a==='grab'&&S.held)shake={t0:performance.now()};if((a==='grab'&&!S.held)||a==='lift'||a==='raise'||a==='lower')judder={t0:performance.now()};flash={cells:r.cells,t0:performance.now()};bump={dir:r.dir||0,spin:r.spin||0,t0:performance.now()};return}
  const old=JSON.parse(snap),dist=Math.abs(S.x-old.x)+Math.abs(S.y-old.y);
  hist.push(old);rec.push(a);if(countsAsMove(a,old.held))S.moves++;say('');
  if(a==='left'||a==='right')blink={s:a==='left'?-1:1,t0:performance.now()};
  // keep your fewest-move solution for this layout, on any level: Check level (also on an edited copy) starts from it
  if(!editing&&padSet.size&&!S.held&&allPadsOK()){const best=saveMySol(level,rec,S.moves),e=mySol(level);
    if(src==='mine')say('Saved your '+S.moves+'-move solution. Check level in the editor starts from it'+(best||!e?'.':' (your best so far is '+e.best.moves+').'))}
  if(!editing&&src!=='mine'&&padSet.size&&!S.held&&allPadsOK()){recordWin(level,S.moves);lvlButtons()}
  if(old.held&&!S.held){ // put down: lower the crate smoothly from where it was carried to where it now rests
    const fx=S.x+DX[S.d],fy=S.y+DY[S.d],layer=S.g[fy][fx].length-1,from=Math.max(old.z+old.fork,layer)+.19;
    drop={x:fx,y:fy,layer,from,t0:performance.now(),dur:170}} // same speed as Raise/Lower
  anim={from:{...vis},to:{x:S.x,y:S.y,ang:S.ang,fork:S.fork},t0:performance.now(),dur:dist>1?420:170};hud();
}
function hud(){
  $('mv').textContent=S.moves;$('mvl').textContent=S.moves===1?'move':'moves';
  const done=!!(padSet&&padSet.size&&!S.held&&allPadsOK());
  $('par').textContent=done&&bestKnown()?'· best '+bestKnown():''; // best is only revealed once the level is complete
  $('hud').classList.toggle('done',done);
  try{const i=REPO.findIndex(L=>L.id===src);$('nextBig').hidden=editing||i<0||i>=REPO.length-1||!$('hud').classList.contains('done');$('hl').textContent=REPO.length?lvlName(src):'';{const pb=src!=='mine'?prog[src]:0;$('pb').textContent=pb?'· your best '+pb:''}$('backEd').hidden=editing||src!=='mine'}catch(e){} // REPO isn't defined yet on the first call
  $('grabBtn').firstChild.textContent=S.held?'Put down':'Pick up';
  savePlay();
  $('liftBtn').firstChild.textContent=S.fork?'Lower':'Raise';
  let n=0;for(const p of padSet){const[x,y]=p.split(',').map(Number);if(padOK(x,y))n++}
  $('hp').textContent=n+'/'+padSet.size;
}

// ---- rendering ----
// camera: yaw turns the board, pitch is the tilt above the ground (90 = straight down)
// hs scales block height on screen (1 = true proportions for that tilt)
const CAMS=[{id:'iso',name:'2:1 isometric, 70% height',yaw:45,pitch:30,hs:.7}];
let camI=0,camRot=0,cam={yaw:45,pitch:30,hs:1},camTo={...cam},camAnim=null;
let SC,TW,OX,OY,W,Hh,ca,sa,sp,cp;
function size(){
  const r=fig.getBoundingClientRect(),dpr=devicePixelRatio||1;W=r.width;Hh=r.height;
  cv.width=W*dpr;cv.height=Hh*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);
}
function setCam(i,rot,hs){const c=CAMS[i];if(hs==null)hs=camI===i&&rot!==camRot?camTo.hs:c.hs;camI=i;camRot=rot;
  camTo={yaw:c.yaw+90*rot,pitch:c.pitch,hs};camAnim={from:{...cam},to:camTo,t0:performance.now()};
  document.querySelectorAll('[data-ci]').forEach(b=>b.classList.toggle('on',+b.dataset.ci===i));
}
// In play the board is sized to the level's real outline and heights (with room for the bot on any square), at the
// largest scale that still fits at every camera angle, so it stays the same size while it turns; it's centred for the current angle.
let EXT=null;
function extents(){
  const pts=[],add=(x,y,z)=>pts.push([x-GW/2,y-GH/2,z]);
  for(let y=0;y<GH;y++)for(let x=0;x<GW;x++){if(!inb(x,y))continue;const R=RAMP[y][x],h=Math.max(top(x,y),R?R.b+1:0)+1.25;
    for(const[a,b]of[[x,y],[x+1,y],[x,y+1],[x+1,y+1]]){add(a,b,-.15);add(a,b,h)}}
  return pts;
}
function box(pts,yaw){const c=Math.cos(yaw),s=Math.sin(yaw);let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
  for(const[x,y,z]of pts){const X=x*c-y*s,Y=(x*s+y*c)*sp-z*cp*cam.hs;if(X<x0)x0=X;if(X>x1)x1=X;if(Y<y0)y0=Y;if(Y>y1)y1=Y}return[x0,x1,y0,y1]}
function fit(){
  const yr=cam.yaw*Math.PI/180,pr=cam.pitch*Math.PI/180;ca=Math.cos(yr);sa=Math.sin(yr);sp=Math.sin(pr);cp=Math.cos(pr);
  const zc=cp*cam.hs;
  if(editing){const R=(Math.hypot(GW,GH)+2)/2;SC=Math.min((W-24)/(2*R),(Hh-30)/(2*R*sp+3.2*zc));TW=SC*Math.SQRT2;OX=W/2;OY=Hh/2+3.2*zc*SC/2;return}
  const key=W+'x'+Hh+'|'+cam.pitch+'|'+cam.hs;
  /* one fixed scale and centre for every camera angle, so the board doesn't jump about while it rotates */
  if(!EXT||EXT.key!==key){const pts=extents();let X0=1e9,X1=-1e9,Y0=1e9,Y1=-1e9;for(let k=0;k<72;k++){const[x0,x1,y0,y1]=box(pts,k*Math.PI/36);X0=Math.min(X0,x0);X1=Math.max(X1,x1);Y0=Math.min(Y0,y0);Y1=Math.max(Y1,y1)}
    EXT={key,cx:(X0+X1)/2,cy:(Y0+Y1)/2,sc:Math.min((W-(W<600?8:28))/(X1-X0),(Hh-(W<600?80:96))/(Y1-Y0))}}
  SC=EXT.sc;TW=SC*Math.SQRT2;
  OX=W/2-EXT.cx*SC;OY=(Hh+44-30)/2-EXT.cy*SC;
}
const P=(x,y,z)=>{const cx=x-GW/2,cy=y-GH/2;return[OX+(cx*ca-cy*sa)*SC,OY+(cx*sa+cy*ca)*SC*sp-z*SC*cp*cam.hs]};
const D=(x,y)=>(x-GW/2)*sa+(y-GH/2)*ca; // larger = nearer the camera
function poly(pts,fill,stroke){ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.stroke()}}
// box with a (possibly sloped) top: draws only the sides that face the camera
function prism(x0,y0,x1,y1,zb,h,col,edge){
  for(const[a,b,nx,ny]of[[[x1,y0],[x1,y1],1,0],[[x1,y1],[x0,y1],0,1],[[x0,y1],[x0,y0],-1,0],[[x0,y0],[x1,y0],0,-1]]){
    if(nx*sa+ny*ca<=1e-6)continue;
    poly([P(a[0],a[1],zb),P(b[0],b[1],zb),P(b[0],b[1],h(...b)),P(a[0],a[1],h(...a))],nx*ca-ny*sa<0?col[1]:col[2]);
  }
  poly([P(x0,y0,h(x0,y0)),P(x1,y0,h(x1,y0)),P(x1,y1,h(x1,y1)),P(x0,y1,h(x0,y1))],col[0],edge);
}
// prism() turned by rot degrees about its centre (cx,cy); hw is half its width. Used for a carried crate swinging round the bot.
function rprism(cx,cy,hw,rot,zb,h,col,edge){
  const a=rot*Math.PI/180,c=Math.cos(a),sn=Math.sin(a),W=(u,v)=>[cx+u*c-v*sn,cy+u*sn+v*c];
  const A=W(-hw,-hw),B=W(hw,-hw),C=W(hw,hw),D4=W(-hw,hw);
  for(const[p,q,u,v]of[[B,C,1,0],[C,D4,0,1],[D4,A,-1,0],[A,B,0,-1]]){const nx=u*c-v*sn,ny=u*sn+v*c;
    if(nx*sa+ny*ca<=1e-6)continue;
    poly([P(p[0],p[1],zb),P(q[0],q[1],zb),P(q[0],q[1],h(...q)),P(p[0],p[1],h(...p))],nx*ca-ny*sa<0?col[1]:col[2]);
  }
  poly([A,B,C,D4].map(p=>P(p[0],p[1],h(...p))),col[0],edge);
}
const cube=(x,y,z,s,col)=>prism(x,y,x+s,y+s,z,()=>z+s,col,'rgba(0,0,0,.18)');
const CRATE=['#ffa057','#e8670f','#c4540a'],CRATE_ON=['#ffd36b','#e8a20f','#c4860a'],
  // crate colours: orange (above), blue, pink, teal; each with a lighter look when it's on its pad, and the pad ring colour
  CRATES=[CRATE,['#7fb0ff','#3a7bff','#2a5fcc'],['#f282ea','#cf33c6','#a1229a'],['#6fe0d4','#1fb5a6','#168f84']],
  CRATES_ON=[CRATE_ON,['#c2dcff','#74a3ff','#5584e0'],['#fbc6f6','#e277db','#c158ba'],['#b8f4ec','#56d3c6','#3aaea2']],
  PADCOL=['255,211,107','143,184,255','240,140,232','127,232,220'],WALL=['#b9c0c8','#8e969f','#737b84'],RAMPC=['#dfe5ea','#9aa3ad','#7d868f'];
const SYM={arrow:[[.32,0],[0,.22],[0,.09],[-.3,.09],[-.3,-.09],[0,-.09],[0,-.22]],bar:[[.34,0],[.12,.2],[.12,.08],[-.12,.08],[-.12,.2],[-.34,0],[-.12,-.2],[-.12,-.08],[.12,-.08],[.12,-.2]]};
// draw a symbol flat at height z, centred on (cx,cy), pointing at angle deg (0 deg = +x)
function sym(cx,cy,z,kind,deg,sc,fill,stroke){const a=deg*Math.PI/180,dx=Math.cos(a),dy=Math.sin(a);
  poly(SYM[kind].map(([u,v])=>P(cx+(u*dx-v*dy)*sc,cy+(u*dy+v*dx)*sc,z)),fill,stroke)}
function rampCrate(x,y,z,s,c,deg,dark,rot){
  const a=deg*Math.PI/180,dx=Math.cos(a),dy=Math.sin(a),cx=x+s/2,cy=y+s/2,lo=c.ramp==='lo'?0:.5;
  const hf=(px,py)=>z+s*(lo+.5*Math.max(0,Math.min(1,((px-cx)*dx+(py-cy)*dy)/s+.5)));
  rprism(cx,cy,s/2,rot||0,z,hf,CRATE,'rgba(0,0,0,.2)');
  ctx.strokeStyle=dark?'#1a0d04':'#7a3300';ctx.lineWidth=Math.max(1.5,TW*.03);
  for(const t of[-.2,.15]){const mx=cx+dx*t*s,my=cy+dy*t*s,q=[[mx-dy*.34*s-dx*.12*s,my+dx*.34*s-dy*.12*s],[mx,my],[mx+dy*.34*s-dx*.12*s,my-dx*.34*s-dy*.12*s]];
    ctx.beginPath();q.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](...P(p[0],p[1],hf(p[0],p[1])+.01)));ctx.stroke()}
  ctx.lineWidth=1;
}
function crate(x,y,z,s,on,c,deg,dark,rot){
  if(c&&c.ramp){rampCrate(x,y,z,s,c,deg??c.r*90-90,dark,rot);return}
  // crates are 0.9 of a cell across (centred in the cell) and a full level tall, the same height as a wall
  // rot turns the whole crate about its centre (a carried crate swinging round with the bot)
  const K=c&&c.k||0,col=(on?CRATES_ON:CRATES)[K],w=s*.9,cx=x+s/2,cy=y+s/2,r=(rot||0)*Math.PI/180,rc=Math.cos(r),rs=Math.sin(r);
  rprism(cx,cy,w/2,rot||0,z,()=>z+s,col,'rgba(0,0,0,.18)');
  const m=w*.3;poly([[-m,-m],[m,-m],[m,m],[-m,m]].map(([u,v])=>P(cx+u*rc-v*rs,cy+u*rs+v*rc,z+s)),null,'rgba(80,30,0,.35)');
  if(c&&c.s)sym(x+s/2,y+s/2,z+s+.005,c.s,deg??c.r*90-90,w,'#2a1606');
}
function ramp(x,y,R){
  const h=(cx,cy)=>surfaceAt(Math.min(cx,x+.9999),Math.min(cy,y+.9999)),b=R.b;
  prism(x,y,x+1,y+1,b,h,RAMPC,'rgba(0,0,0,.2)');
  ctx.strokeStyle=slopeOK(x,y)?'#ff7a1a':'#4a4f57';ctx.lineWidth=Math.max(1.5,TW*.035);
  for(const s of[.25,.5,.75]){const ew=R.r%2===1,a=ew?[x+s,y+.12]:[x+.12,y+s],c=ew?[x+s,y+.88]:[x+.88,y+s];
    ctx.beginPath();ctx.moveTo(...P(a[0],a[1],h(...a)+.01));ctx.lineTo(...P(c[0],c[1],h(...c)+.01));ctx.stroke()}
  ctx.lineWidth=1;
}
function tileOverlay(x,y,z,col){poly([P(x,y,z),P(x+1,y,z),P(x+1,y+1,z),P(x,y+1,z)],col)}
function draw(now){
  ctx.clearRect(0,0,W,Hh);
  if(camAnim){const t=Math.min(1,(now-camAnim.t0)/380),e=t<.5?2*t*t:1-(-2*t+2)**2/2;for(const k in cam)cam[k]=camAnim.from[k]+(camAnim.to[k]-camAnim.from[k])*e;if(t>=1)camAnim=null}
  fit();
  if(anim){let t=Math.min(1,(now-anim.t0)/anim.dur);const e=easeOf(anim,t);for(const k in vis)vis[k]=anim.from[k]+(anim.to[k]-anim.from[k])*e;if(t>=1){const last=anim;anim=null;if(playT){driveHold=null;if(pending){const p=pending;pending=null;playing=true;try{run(p)}finally{playing=false}}else playStep()}else if(pending){const p=pending;pending=null;if(p===driveHold)chainDrive(last);else run(p)}else if(driveHold)chainDrive(last)}}
  const dark=true; /* the game has one look: dark */
  // floor tiles, far to near, each a thin slab; in edit mode empty cells around them show as outlines
  const M=editing&&tool==='floor'?GHOSTM:editing?1:0,FT=[];for(let y=-M;y<GH+M;y++)for(let x=-M;x<GW+M;x++)FT.push([x,y]);FT.sort((p,q)=>D(p[0]+.5,p[1]+.5)-D(q[0]+.5,q[1]+.5));
  const slab=dark?['#353b47','#262b34','#1c2028']:['#5c6676','#4a5260','#3a414d'];
  for(const[x,y]of FT){
    if(inb(x,y))prism(x,y,x+1,y+1,-.25,()=>0,[(x+y)%2?slab[0]:(dark?'#3b424f':'#636d7e'),slab[1],slab[2]]);
    else if(editing){ctx.setLineDash([4,4]);poly([P(x,y,0),P(x+1,y,0),P(x+1,y+1,0),P(x,y+1,0)],null,dark?'rgba(255,255,255,.18)':'rgba(0,0,0,.18)');ctx.setLineDash([])}
  }
  const L=[];
  const sh=bump?Math.max(0,1-(now-bump.t0)/260):0;if(bump&&!sh)bump=null;
  const a=(vis.ang+(bump?bump.spin*Math.sin(sh*Math.PI)*8:0))*Math.PI/180,ux=Math.cos(a),uy=Math.sin(a);
  const jig=bump?bump.dir*Math.sin(sh*Math.PI*2)*.06:0;
  const bx=vis.x+.5+ux*jig,by=vis.y+.5+uy*jig,bz=surfaceAt(bx,by);
  /* fork judder: a refused pick-up or Raise/Lower twitches the forks up and down */
  let fz=vis.fork;if(judder){const jt=(now-judder.t0)/450;if(jt>=1)judder=null;else fz+=Math.sin(jt*Math.PI*4)*(1-jt)*.09}
  const lz=Math.max(bz+fz,surfaceAt(bx+ux,by+uy)),bd=D(bx,by),bs=P(bx,by,bz),fade=false; // fading blocks in front of the bot is switched off
  // fade blocks that sit between the camera and the bot
  const hides=(x,y,ztop)=>fade&&ztop>bz+.05&&D(x+.5,y+.5)>bd+.3&&Math.abs(P(x+.5,y+.5,0)[0]-bs[0])<SC*1.15;
  const faded=(on,fn)=>on?()=>{ctx.globalAlpha=.28;fn();ctx.globalAlpha=1}:fn;
  let dropZ=null;if(drop){const t=Math.min(1,(now-drop.t0)/drop.dur),e=t*t*(3-2*t);if(t>=1)drop=null;else dropZ=drop.from+(drop.layer-drop.from)*e}
  const dz=(x,y,z)=>dropZ!=null&&x===drop.x&&y===drop.y&&z===drop.layer?dropZ:z;
  for(let y=0;y<GH;y++)for(let x=0;x<GW;x++){
    if(!inb(x,y))continue;
    const st=S.g[y][x],k=D(x+.5,y+.5);let base=0;while(st[base]==='w')base++;
    st.forEach((t,z0)=>{const z=dz(x,y,z0);L.push({k,z,f:faded(hides(x,y,z+1),()=>t==='w'?cube(x,y,z,1,WALL):crate(x,y,z,1,z0===base&&padOK(x,y),t,undefined,t.ramp&&z0===st.length-1&&!slopeOK(x,y)))})});
    if(RAMP[y][x])L.push({k,z:RAMP[y][x].b,f:faded(hides(x,y,RAMP[y][x].b+1),()=>ramp(x,y,RAMP[y][x]))});
    if(padSet.has(x+','+y))L.push({k,z:base-.02,f:()=>{const ring=[];for(let i=0;i<24;i++){const t=i/24*Math.PI*2;ring.push(P(x+.5+Math.cos(t)*.38,y+.5+Math.sin(t)*.38,base))}
      const pd=PADS.get(x+','+y),pc=PADCOL[pd.k];ctx.lineWidth=2.5;poly(ring,null,'rgb('+pc+')');ctx.lineWidth=1;if(pd.s)sym(x+.5,y+.5,base+.005,pd.s,pd.r*90-90,.8,'rgba('+pc+',.85)')}});
  }
  L.push({k:bd,z:bz+.001,f:()=>drawBot(bx,by,bz,ux,uy)});
  // forks stow along the bot's sides when empty and swing out in front to carry
  const out=S.held||dropZ!=null?0:1;stowV+=(out-stowV)*.25;if(Math.abs(stowV-out)<.01)stowV=out;
  const lift=(1-stowV)*.15; // a carried crate rides a little above its resting height, easing up as the forks slide out
  const fh=S.held?lz-bz+lift:dropZ!=null?dropZ-.04-bz:fz,pz=bz+fh+stowV*.25;
  L.push({k:D(bx+ux*.45,by+uy*.45),z:bz+.5,f:()=>drawForks(bx,by,bz,ux,uy,fh)});
  for(const sgn of[-1,1]){const pg=prongGeom(bx,by,ux,uy,sgn,stowV);L.push({k:D((pg[0]+pg[2])/2,(pg[1]+pg[3])/2),z:bz+.51,f:()=>drawProng(pg,pz)})}
  if(S.held)L.push({k:D(bx+ux,by+uy),z:lz,f:()=>crate(bx+ux-.5,by+uy-.5,lz+.04+lift,1,false,S.held,S.held.r*90-90-(S.ang-vis.ang),false,-(S.ang-vis.ang))});
  const ov=[];
  if(flash){const t=(now-flash.t0)/600;if(t>1)flash=null;else for(const cell of flash.cells)if(inb(...cell))ov.push({cell,col:`rgba(229,72,77,${.75*(1-t)})`})}
  if(paint)for(const k of paint.cells){const[x,y]=k.split(',').map(Number);ov.push({cell:[x,y],col:paint.mode==='add'?'rgba(22,201,189,.6)':'rgba(229,72,77,.55)'})}
  const hv=editing&&!paint?edTarget(hover):null;
  if(hv){const[hx,hy]=hv,cells=tool==='ramp'?[hv,[hx+DX[edDir],hy+DY[edDir]]]:[hv];
    for(const cell of cells)if(inb(...cell)||tool==='floor')ov.push({cell,col:tool==='erase'||(tool==='floor'&&inb(...cell))?'rgba(229,72,77,.45)':'rgba(22,201,189,.5)'})}
  for(const o of ov){const[x,y]=o.cell,RR=rampAt(x,y),z=!inb(x,y)?0:RR?RR.b+RR.part*.5+.5:top(x,y);
    L.push({k:D(x+.5,y+.5),z:z+.5,f:()=>{tileOverlay(x,y,z+.01,o.col);if(o.arrow)sym(x+.5,y+.5,z+.02,'arrow',edDir*90-90,.8,'#ffffff','rgba(0,0,0,.4)')}})}
  // depth first, then height; depths are rounded so float noise (e.g. sin(360°) ≈ -2e-16 after a full turn) can't flip a carried crate below the block it's over
  const kq=v=>Math.round(v*1e6);L.sort((p,q)=>kq(p.k)-kq(q.k)||p.z-q.z).forEach(d=>d.f());
  requestAnimationFrame(draw);
}
function drawBot(cx,cy,z,ux,uy){
  const r=.36,h=1.15,b=P(cx,cy,z),t=P(cx,cy,z+h),rx=r*SC,ry=r*SC*sp;
  ctx.fillStyle='rgba(0,0,0,.25)';ctx.beginPath();ctx.ellipse(b[0],b[1]+2,rx*1.08,ry*1.08,0,0,7);ctx.fill();
  const g=ctx.createLinearGradient(b[0]-rx,0,b[0]+rx,0);g.addColorStop(0,'#f4f6f8');g.addColorStop(1,'#a9b2bc');
  ctx.fillStyle=g;ctx.fillRect(b[0]-rx,t[1],rx*2,b[1]-t[1]);ctx.beginPath();ctx.ellipse(b[0],b[1],rx,ry,0,0,Math.PI);ctx.fill();
  // a band round the bot's middle: the left half green, the right half purple (only the side facing the camera is drawn)
  {const dc=D(cx,cy),lx=uy,ly=-ux,N=48,z0=z+h*.47,z1=z+h*.6;
    for(let i=0;i<N;i++){const a0=i/N*Math.PI*2,a1=(i+1)/N*Math.PI*2,am=(a0+a1)/2,mx=Math.cos(am),my=Math.sin(am);
      if(D(cx+mx*r,cy+my*r)<=dc)continue;
      const pts=[[a0,z0],[a1,z0],[a1,z1],[a0,z1]].map(([a,zz])=>P(cx+Math.cos(a)*r*1.01,cy+Math.sin(a)*r*1.01,zz));
      ctx.fillStyle=mx*lx+my*ly>0?'#22b357':'#9a5cf5';ctx.beginPath();ctx.moveTo(...pts[0]);for(const q of pts.slice(1))ctx.lineTo(...q);ctx.closePath();ctx.fill();ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=.6;ctx.stroke()}}
  ctx.fillStyle='#ffffff';ctx.beginPath();ctx.ellipse(t[0],t[1],rx,ry,0,0,7);ctx.fill();ctx.strokeStyle='rgba(0,0,0,.15)';ctx.stroke();
  // a refused put-down: the head (sensor and lights on top) shakes no, side to side, settling over half a second
  if(shake){const st=(performance.now()-shake.t0)/600;if(st>=1)shake=null;else{const a=Math.sin(st*Math.PI*6)*(1-st*.7)*.45,ca=Math.cos(a),sa2=Math.sin(a);[ux,uy]=[ux*ca-uy*sa2,ux*sa2+uy*ca]}}
  const v=P(cx+ux*.2,cy+uy*.2,z+h);ctx.beginPath();ctx.ellipse(v[0],v[1],rx*.32,ry*.32,0,0,7);ctx.fillStyle='#16c9bd';ctx.fill();
  ctx.beginPath();ctx.ellipse(v[0],v[1],rx*.14,ry*.14,0,0,7);ctx.fillStyle='#e9fffd';ctx.fill();
  // turn indicators on the top rim: green on the left, purple on the right; the one for a turn blinks while it turns
  const now=performance.now();
  for(const[s,col]of[[-1,'34,179,87'],[1,'154,92,245']]){
    const sx=s*-uy,sy=s*ux,q=P(cx+sx*r*.72,cy+sy*r*.72,z+h);let k=0;
    if(blink&&blink.s===s){const t=(now-blink.t0)/650;if(t<1)k=Math.abs(Math.sin(t*Math.PI*2));else blink=null}
    if(k>0){const gr=ctx.createRadialGradient(q[0],q[1],0,q[0],q[1],rx*.6);gr.addColorStop(0,'rgba('+col+','+(.75*k)+')');gr.addColorStop(1,'rgba('+col+',0)');
      ctx.fillStyle=gr;ctx.beginPath();ctx.ellipse(q[0],q[1],rx*.6,rx*.6,0,0,7);ctx.fill()}
    ctx.beginPath();ctx.ellipse(q[0],q[1],rx*.13,ry*.13,0,0,7);ctx.fillStyle='rgba('+col+','+(.7+.3*k)+')';ctx.fill();
    if(k>0){ctx.beginPath();ctx.ellipse(q[0],q[1],rx*.06,ry*.06,0,0,7);ctx.fillStyle='rgba(255,255,255,'+k+')';ctx.fill()}
  }
}
let blink=null,shake=null,judder=null; // which turn indicator is blinking: s -1 left, 1 right
function drawForks(cx,cy,z,ux,uy,fz){
  const px=-uy,py=ux,mx=cx+ux*.4,my=cy+uy*.4,top=Math.max(1.2,fz+.75);
  ctx.lineCap='round';ctx.strokeStyle='#2b3038';ctx.lineWidth=Math.max(2,TW*.05);
  for(const s of[-.24,.24]){ctx.beginPath();ctx.moveTo(...P(mx+px*s,my+py*s,z));ctx.lineTo(...P(mx+px*s,my+py*s,z+top));ctx.stroke()}
  ctx.strokeStyle='#16c9bd';ctx.beginPath();ctx.moveTo(...P(mx-px*.27,my-py*.27,z+fz+.08));ctx.lineTo(...P(mx+px*.27,my+py*.27,z+fz+.08));ctx.stroke();
  ctx.strokeStyle='#454c57';ctx.lineWidth=Math.max(2,TW*.045);
  ctx.lineWidth=1;
}
// one fork prong; st 0 = slid out in front (carrying), 1 = slid back along the bot's side (stowed)
function prongGeom(cx,cy,ux,uy,sgn,st){
  const px=-uy,py=ux,off=.42*sgn,a=.4-.85*st,b=a+.85; // prongs keep their sideways position and slide along the facing axis
  return[cx+ux*a+px*off,cy+uy*a+py*off,cx+ux*b+px*off,cy+uy*b+py*off];
}
function drawProng(g,z){ctx.lineCap='round';ctx.strokeStyle='#454c57';ctx.lineWidth=Math.max(2,TW*.045);
  ctx.beginPath();ctx.moveTo(...P(g[0],g[1],z));ctx.lineTo(...P(g[2],g[3],z));ctx.stroke();ctx.lineWidth=1}
const KEYS={ArrowUp:'fwd',w:'fwd',ArrowDown:'back',s:'back',ArrowLeft:'left',a:'left',ArrowRight:'right',d:'right',r:'lift',f:'lift',' ':'grab',q:'camL',e:'camR'};
addEventListener('keydown',e=>{if(/INPUT|TEXTAREA/.test(e.target.tagName))return;if(editing){edKey(e);return}const a=KEYS[e.key.length===1?e.key.toLowerCase():e.key];if(a&&!e.metaKey&&!e.ctrlKey){e.preventDefault();if(a==='fwd'||a==='back'){if(!e.repeat)holdDrive(a)}else run(a)}});
addEventListener('keyup',e=>{const a=KEYS[e.key.length===1?e.key.toLowerCase():e.key];if(a==='fwd'||a==='back')releaseDrive(a)});
addEventListener('blur',()=>releaseDrive());
document.querySelectorAll('[data-a]').forEach(b=>{const a=b.dataset.a,drive=a==='fwd'||a==='back';
  b.addEventListener('click',e=>{if(!drive||e.detail===0)run(a)}); // Forward/Back by pointer go through the hold below; Enter/Space still click
  if(drive){b.addEventListener('contextmenu',e=>e.preventDefault());b.addEventListener('pointerdown',e=>{if(e.button)return;e.preventDefault();b.setPointerCapture?.(e.pointerId);holdDrive(a)});
    for(const ev of['pointerup','pointercancel','lostpointercapture'])b.addEventListener(ev,()=>releaseDrive(a))}});
// reset needs a 2 second hold (button or X key)
const rb=$('resetBtn');let holdT=null;
let holdAt=0;const HOLDMSG='Keep holding to reset…';
const holdStart=()=>{if(holdT||editing)return;rb.classList.add('on');say(HOLDMSG);holdAt=performance.now();holdT=setTimeout(()=>{holdT=null;rb.classList.remove('on');reset();say('Level reset.')},2000)};
// let go early: the hint stays up for at least a second, unless something else has replaced it
const holdStop=()=>{if(!holdT)return;clearTimeout(holdT);holdT=null;rb.classList.remove('on');
  setTimeout(()=>{if(!holdT&&msgEl.textContent===HOLDMSG)say('')},Math.max(0,1000-(performance.now()-holdAt)))};
rb.addEventListener('pointerdown',e=>{e.preventDefault();holdStart()});
for(const ev of['pointerup','pointerleave','pointercancel'])rb.addEventListener(ev,holdStop);
rb.addEventListener('contextmenu',e=>e.preventDefault());
addEventListener('keydown',e=>{if(e.key.toLowerCase()==='x'&&!e.metaKey&&!e.ctrlKey)holdStart()});
addEventListener('keyup',e=>{if(e.key.toLowerCase()==='x')holdStop()});
addEventListener('blur',holdStop);
// ---- gamepad (standard mapping): the on-screen controls hide while a pad is in use, and come back on touch or unplug ----
{const GP={12:'fwd',13:'back',14:'left',15:'right',0:'grab',1:'lift'},prev={},rep={};
  const useGP=on=>{document.body.classList.toggle('gamepad',on);if(on)say('Gamepad ready')};
  addEventListener('gamepadconnected',()=>useGP(true));
  addEventListener('gamepaddisconnected',()=>{if(![...navigator.getGamepads()].some(Boolean))useGP(false)});
  addEventListener('touchstart',()=>{if(document.body.classList.contains('gamepad'))document.body.classList.remove('gamepad')},{passive:true});
  const poll=now=>{requestAnimationFrame(poll);
    const pads=navigator.getGamepads?[...navigator.getGamepads()].filter(Boolean):[];if(!pads.length)return;
    const down={};for(const g of pads){g.buttons.forEach((b,i)=>{if(b.pressed||b.value>.5)down[i]=1});
      // left stick up/down drives (like the D-pad's up/down), right stick left/right turns (like its left/right)
      const ay=g.axes[1]||0,rx=g.axes[2]||0;if(ay<-.6)down[12]=1;if(ay>.6)down[13]=1;if(rx<-.6)down[14]=1;if(rx>.6)down[15]=1}
    if(Object.keys(down).length&&!document.body.classList.contains('gamepad'))useGP(true);
    // LT / RT turn the board, faster the further they're pulled
    {let rx=0;for(const g of pads){const t=((g.buttons[7]||{}).value||0)-((g.buttons[6]||{}).value||0);if(Math.abs(t)>Math.abs(rx))rx=t}
      const dt=Math.min(50,now-(poll.t||now));poll.t=now;
      if(Math.abs(rx)>.1){const v=Math.sign(rx)*((Math.abs(rx)-.1)/.9)**1.5;camAnim=null;cam.yaw-=v*dt*.2;camTo={...camTo,yaw:cam.yaw};
        if(!document.body.classList.contains('gamepad'))useGP(true)}}
    if(editing){Object.assign(prev,down);for(const k in prev)if(!down[k])delete prev[k];return}
    const fin=!$('nextBig').hidden; // level complete: A or B goes on to the next level
    if(fin&&((down[0]&&!prev[0])||(down[1]&&!prev[1]))){nextLevel();for(const k in prev)delete prev[k];Object.assign(prev,down);return}
    for(const i in GP){const a=GP[i];
      if(i==12||i==13){if(down[i]&&!prev[i])holdDrive(a);else if(!down[i]&&prev[i])releaseDrive(a);continue} // Forward/Back drive on while held
      if(down[i]&&!prev[i]){run(a);rep[i]=now+350} // turns repeat while held
      else if(down[i]&&i>=14&&now>=rep[i]){run(a);rep[i]=now+200}}
    if(down[9]&&!prev[9]&&!$('nextBig').hidden)nextLevel();
    const rs=down[2]||down[8],wasRs=prev[2]||prev[8]; // hold X (or Select) for 2 seconds to reset
    if(rs&&!wasRs)holdStart();if(!rs&&wasRs)holdStop();
    for(const k in prev)delete prev[k];Object.assign(prev,down)};
  requestAnimationFrame(poll)}
// ---- level designer ----
const TOOLS=[['floor','Floor tile'],['wall','Wall'],['crate','Crate'],['mark','Pad / arrow'],['lo','Ramp crate, lower'],['hi','Ramp crate, upper'],
  ['ramp','Fixed ramp'],['bot','Bot start'],['spin','Rotate item'],['colour','Colour'],['erase','Erase']];
const DIRTOOLS=['mark','lo','hi','ramp','bot'];
let editing=false,tool='wall',edDir=0,hover=null,edHist=[];
$('tools').innerHTML=TOOLS.map(([id,n])=>`<button data-tool="${id}">${n}</button>`).join('');
function setTool(t){tool=t;document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('on',b.dataset.tool===t))}
function setDir(d){edDir=(d+4)%4;$('dirBtn').firstChild.textContent='Facing '+'NESW'[edDir]}
function saveLevel(){if(editing)level.yaw=((Math.round(camTo.yaw)%360)+360)%360;try{localStorage.setItem(LSKEY,JSON.stringify(level))}catch(e){}$('lvlText').value=JSON.stringify(level)}
function commit(){saveLevel();reset();clearSolve()}
function rampIndexAt(x,y){return level.ramps.findIndex(([rx,ry,r])=>(rx===x&&ry===y)||(rx+DX[r]===x&&ry+DY[r]===y))}
function applyTool(x,y,erase,layer){
  const t=erase?'erase':tool,k=x+','+y,cells=level.cells,st=cells[k]||[],before=JSON.stringify(level);
  const ri=rampIndexAt(x,y),tc=st[st.length-1],sloped=!!tc&&/^[lh]/.test(tc),botHere=level.bot[0]===x&&level.bot[1]===y;
  let err=null,note='';
  if(t==='wall'&&ri>=0){
    // a wall placed on a fixed ramp goes underneath it, raising both halves of the ramp by one
    const[rx,ry,rd]=level.ramps[ri],k2=(rx+DX[rd])+','+(ry+DY[rd]),a=cells[rx+','+ry]||[],b2=cells[k2]||[];
    if(a.length>=4||b2.length>=4)err='Stacks go up to 4 high';
    else{a.push('w');b2.push('w');cells[rx+','+ry]=a;cells[k2]=b2}
  }else if(['wall','crate','arrow','bar','lo','hi'].includes(t)){
    err=ri>=0?"Fixed ramps can't have things on top":sloped?"Can't stack on a sloped top":botHere?'The bot starts here. Move it first':st.length>=4?'Stacks go up to 4 high':null;
    if(!err){st.push(t==='wall'?'w':t==='crate'?'c':{arrow:'a',bar:'b',lo:'l',hi:'h'}[t]+edDir);cells[k]=st}
  }else if(t==='ramp'){
    // try the chosen direction first; if the upper half doesn't fit that way, use the next direction clockwise that does
    const why=d=>{const ux=x+DX[d],uy=y+DY[d],st2=cells[ux+','+uy]||[],t2=st2[st2.length-1];
      return !inb(ux,uy)?'The upper half would be off the board':ri>=0||rampIndexAt(ux,uy)>=0?'Another ramp is in the way':
        st2.length!==st.length?'Both ramp cells need the same stack height':sloped||(t2&&/^[lh]/.test(t2))?"Can't put a ramp on a sloped top":
        botHere||(level.bot[0]===ux&&level.bot[1]===uy)?'The bot starts there. Move it first':null};
    err=why(edDir);
    if(err&&ri<0&&!botHere&&!sloped)for(const k of[1,2,3]){const d=(edDir+k)%4;if(!why(d)){err=null;level.ramps.push([x,y,d]);setDir(d);note='Facing '+'NESW'[d]+': the ramp had no room facing '+'NESW'[(d-k+4)%4]+'.';break}}
    else if(!err)level.ramps.push([x,y,edDir]);
  }else if(t==='mark'){
    // one tool cycles symbols: a crate on top goes plain → arrow → double arrow; an empty tile goes no pad → pad → arrow pad → double-arrow pad
    if(tc&&tc!=='w'&&!sloped){const b=codeBase(tc);st[st.length-1]=withK(b==='c'?'a'+edDir:b[0]==='a'?'b'+b[1]:'c',codeK(tc))}
    else if(tc&&tc!=='w')err="Ramp crates can't carry a symbol"; // a wall top takes a pad, which sits on the wall
    else if(ri>=0)err="Ramps can't have pads";
    else{const old=level.pads.find(p=>p[0]===x&&p[1]===y);level.pads=level.pads.filter(p=>p!==old);
      const ok=old&&old[4]||0,pad=(sy,r)=>ok?[x,y,sy,r,ok]:sy?[x,y,sy,r]:[x,y];
      if(!old)level.pads.push([x,y]);else if(!old[2])level.pads.push(pad('arrow',edDir));else if(old[2]==='arrow')level.pads.push(pad('bar',old[3]||0));else if(ok)level.pads.push(pad(null,0));}
  }else if(t==='bot'){
    if(ri>=0||sloped)err='The bot has to start on flat ground';else level.bot=[x,y,edDir];
  }else if(t==='spin'){
    const pad=level.pads.find(p=>p[0]===x&&p[1]===y&&p[2]);
    const si=layer!=null&&layer<st.length&&/^[abhl]/.test(st[layer])?layer:st.length-1,sc=st[si];
    if(sc&&/^[abhl]/.test(sc))st[si]=sc[0]+(+sc[1]+1)%4+sc.slice(2);
    else if(ri>=0){
      // turn the ramp about the cell that was clicked, to the next direction clockwise that has room (so a blocked quarter turn skips ahead, e.g. to anticlockwise)
      const r=level.ramps[ri],up=!(r[0]===x&&r[1]===y),h=(cells[x+','+y]||[]).length;level.ramps.splice(ri,1);
      const fits=(ox,oy)=>{const so=cells[ox+','+oy]||[],to=so[so.length-1];
        return inb(ox,oy)&&rampIndexAt(ox,oy)<0&&so.length===h&&!(to&&/^[lh]/.test(to))&&!(level.bot[0]===ox&&level.bot[1]===oy)};
      let done=false;
      for(const k of[1,2,3]){const nd=(r[2]+k)%4,ox=up?x-DX[nd]:x+DX[nd],oy=up?y-DY[nd]:y+DY[nd];
        if(fits(ox,oy)){level.ramps.push(up?[ox,oy,nd]:[x,y,nd]);done=true;break}}
      if(!done){level.ramps.splice(ri,0,r);err="No room to turn that ramp"}}
    else if(pad)pad[3]=(pad[3]+1)%4;
    else if(botHere)level.bot[2]=(level.bot[2]+1)%4;
    else err='Nothing here to rotate';
  }else if(t==='colour'){
    // cycles a crate on top, or else a pad, through orange, blue, pink and teal
    const pad=level.pads.find(p=>p[0]===x&&p[1]===y);
    // a tap on the side of a stack picks that block; otherwise the top one
    const li=layer!=null&&layer<st.length?layer:st.length-1,lc=st[li];
    if(lc&&lc!=='w'&&!/^[lh]/.test(lc))st[li]=withK(codeBase(lc),(codeK(lc)+1)%4);
    else if(lc&&/^[lh]/.test(lc))err="Ramp crates don't come in colours";
    else if(lc==='w'&&layer!=null&&layer<st.length-1)err='Walls have no colour';
    else if(pad){const k=((pad[4]||0)+1)%4;pad.length=Math.max(pad.length,2);if(pad.length<4){pad[2]=pad[2]||null;pad[3]=pad[3]||0}
      if(k)pad[4]=k;else{pad.length=4;if(!pad[2])pad.length=2}}
    else err='Nothing here to colour';
  }else if(t==='floor'){
    const f=floorSetOf(level),key=x+','+y;
    if(f.has(key)){
      if(st.length||ri>=0||botHere)err='Clear this cell before removing its floor';
      else if(f.size===1)err="That's the last floor tile";
      else f.delete(key);
    }else f.add(key);
    if(!err)err=setFloor(level,f);
  }else if(t==='erase'){
    const padHere=level.pads.some(p=>p[0]===x&&p[1]===y);
    if(ri>=0)level.ramps.splice(ri,1);
    // a pad on top of a wall goes before the wall (a crate sitting on a pad still goes first)
    else if(padHere&&tc==='w'&&(layer==null||layer>=st.length-1))level.pads=level.pads.filter(p=>p[0]!==x||p[1]!==y);
    else if(st.length){if(layer!=null&&layer<st.length-1)st.splice(layer,1);else st.pop();if(!st.length)delete cells[k]}
    else{const n=level.pads.length;level.pads=level.pads.filter(p=>p[0]!==x||p[1]!==y);if(n===level.pads.length)err='Nothing to erase'}
  }
  if(err){say(err,true);flash={cells:[[x,y]],t0:performance.now()};return}
  edHist.push(before);commit();if(note)say(note);
}
// store a floor set: crop to its bounding box and shift every coordinate so the corner is 0,0
function setFloor(L,f){
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const k of f){const[x,y]=k.split(',').map(Number);x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y)}
  const w=x1-x0+1,h=y1-y0+1;if(w>MAXSIZE||h>MAXSIZE)return'Levels can be up to '+MAXSIZE+' tiles across';
  const cells={};for(const k in L.cells){const[x,y]=k.split(',').map(Number);cells[(x-x0)+','+(y-y0)]=L.cells[k]}
  L.cells=cells;L.ramps=L.ramps.map(([x,y,r])=>[x-x0,y-y0,r]);L.pads=L.pads.filter(([x,y])=>f.has(x+','+y)).map(([x,y,...r])=>[x-x0,y-y0,...r]);L.bot=[L.bot[0]-x0,L.bot[1]-y0,L.bot[2]]; // a pad is removed with its tile
  L.w=w;L.h=h;const rows=[];let full=true;
  for(let y=0;y<h;y++){let r='';for(let x=0;x<w;x++){const on=f.has((x+x0)+','+(y+y0));r+=on?'#':'.';if(!on)full=false}rows.push(r)}
  if(full)delete L.floor;else L.floor=rows;return null;
}
// find the cell under the pointer: nearest column whose top face contains the point
function pick(e){
  const r=cv.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top;let best=null,bd=-1e9;
  const ghosts=editing&&tool==='floor',M=ghosts?GHOSTM:0;
  for(let y=-M;y<GH+M;y++)for(let x=-M;x<GW+M;x++){
    if(!inb(x,y)&&!ghosts)continue;
    const h=(cx,cy)=>surfaceAt(Math.min(cx,x+.9999),Math.min(cy,y+.9999));
    const q=[[x,y],[x+1,y],[x+1,y+1],[x,y+1]].map(([a,b])=>P(a,b,h(a,b)));
    let pos=0,neg=0;for(let i=0;i<4;i++){const[a,b]=[q[i],q[(i+1)%4]],c=(b[0]-a[0])*(my-a[1])-(b[1]-a[1])*(mx-a[0]);if(c>0)pos++;else if(c<0)neg++}
    if((pos&&neg)||pos+neg<3)continue;const d=D(x+.5,y+.5)+surfaceAt(x+.5,y+.5)*.01;if(d>bd){bd=d;best=[x,y]}
  }
  // the camera-facing sides of stacks too: the result then carries .side (outward direction) and .layer (which block of the stack)
  if(!ghosts)for(let y=0;y<GH;y++)for(let x=0;x<GW;x++){
    if(!inb(x,y))continue;const H=top(x,y),hc=(cx,cy)=>surfaceAt(Math.min(cx,x+.9999),Math.min(cy,y+.9999));
    for(const[nx,ny]of[[1,0],[0,1],[-1,0],[0,-1]]){
      if(nx*sa+ny*ca<=1e-6)continue;
      const a=nx>0?[x+1,y]:nx<0?[x,y+1]:ny>0?[x+1,y+1]:[x,y],b=nx>0?[x+1,y+1]:nx<0?[x,y]:ny>0?[x,y+1]:[x+1,y];
      // the face reaches up to the surface along that edge, so the sloped sides and high back of a ramp count too
      const ha=hc(...a),hb=hc(...b);if(Math.max(ha,hb)<=0)continue;
      const q=[P(a[0],a[1],0),P(b[0],b[1],0),P(b[0],b[1],hb),P(a[0],a[1],ha)];
      let pos=0,neg=0;for(let i=0;i<4;i++){const[u,v]=[q[i],q[(i+1)%4]],c=(v[0]-u[0])*(my-u[1])-(v[1]-u[1])*(mx-u[0]);if(c>0)pos++;else if(c<0)neg++}
      if((pos&&neg)||pos+neg<3)continue;
      const d=D(x+.5+nx*.5,y+.5+ny*.5)+Math.max(ha,hb)*.01;
      if(d>bd){bd=d;const bot=(q[0][1]+q[1][1])/2,tp=(q[2][1]+q[3][1])/2,layer=Math.max(0,Math.min(H-1,Math.floor((bot-my)/(bot-tp)*(ha+hb)/2)));
        best=Object.assign([x,y],{side:[nx,ny],layer})}
    }
  }
  return best;
}
// which cell a click acts on: clicking the side of a stack with a placing tool puts the new block in the cell beside it
const PLACERS=['wall','crate','lo','hi'];
function edTarget(c,erase){
  if(!c)return null;if(!c.side||erase||!PLACERS.includes(tool))return c;
  const tx=c[0]+c.side[0],ty=c[1]+c.side[1];return inb(tx,ty)?[tx,ty]:null;
}
function setMode(ed){
  stopPlayback();if(solver||par)stopSolve('');
  if(ed&&src!=='mine'){src='mine';level=mine;lvlButtons()}
  editing=ed;document.body.classList.toggle('editing',ed);hover=null;anim=null;pending=null;
  $('modeBtn').textContent=ed?'Play this level':'Edit level';
  $('sub').textContent=ed?'Build a level. Each change is checked against the same rules the game uses.':'Guide the bot to pick up the crates and place them onto the round pads.';
  reset();startView();if(src==='mine')saveLevel();say(ed?'Pick a tool and click the board.':src==='mine'?'Testing your level. Edit level takes you back.':'');if(!ed)showTip();
}
function edKey(e){
  const k=e.key.toLowerCase();if(e.metaKey||e.ctrlKey)return;
  if(k==='r'){setDir(edDir+1);e.preventDefault()}
  else if(k==='z'){$('edUndo').click();e.preventDefault()}
  else if(k==='q'||k==='e'){run(k==='q'?'camL':'camR');e.preventDefault()}
}
// floor tool: press and drag to paint. Starting on an empty cell adds tiles, starting on a floor tile removes them.
const GHOSTM=4;let paint=null;
fig.addEventListener('pointerdown',e=>{if(!editing||tool!=='floor'||e.button!==0||e.shiftKey)return;const c=pick(e);if(!c)return;
  e.preventDefault();paint={mode:inb(...c)?'erase':'add',cells:new Set([c.join()])};try{fig.setPointerCapture(e.pointerId)}catch(_){}});
fig.addEventListener('pointerup',()=>{if(!paint)return;const p=paint;paint=null;
  const f=floorSetOf(level),busy=new Set(Object.keys(level.cells).concat([level.bot[0]+','+level.bot[1]]));
  for(const r of level.ramps){busy.add(r[0]+','+r[1]);busy.add((r[0]+DX[r[2]])+','+(r[1]+DY[r[2]]))}
  let kept=0;for(const k of p.cells){if(p.mode==='add')f.add(k);else if(busy.has(k))kept++;else if(f.size>1)f.delete(k)}
  const before=JSON.stringify(level),err=setFloor(level,f);
  if(err){level=JSON.parse(before);say(err,true);return}
  edHist.push(before);commit();if(kept)say(kept+(kept>1?' tiles were':' tile was')+' kept because something sits on '+(kept>1?'them':'it'),true);
});
fig.addEventListener('pointercancel',()=>paint=null);
// play mode: drag sideways to turn the camera freely
let spin=null;
// Dragging turns the camera, in play and in the editor. In the editor a click without dragging places (left) or erases (right).
// With the Floor tile tool a left drag paints, so use a right drag or Shift+drag to turn the view there.
fig.addEventListener('pointerdown',e=>{
  if(editing&&tool==='floor'&&e.button===0&&!e.shiftKey)return;
  if(e.button!==0&&!(editing&&e.button===2))return;
  e.preventDefault();fig.focus({preventScroll:true});
  spin={x:e.clientX,y:e.clientY,yaw:cam.yaw,moved:false,btn:e.button,shift:e.shiftKey};try{fig.setPointerCapture(e.pointerId)}catch(_){}});
fig.addEventListener('pointermove',e=>{if(!spin)return;
  if(!spin.moved&&Math.hypot(e.clientX-spin.x,e.clientY-spin.y)>6){spin.moved=true;camAnim=null;spin.yaw=cam.yaw;fig.style.cursor='grabbing'}
  if(spin.moved){cam.yaw=spin.yaw-(e.clientX-spin.x)*.4;camTo={...camTo,yaw:cam.yaw}}});
fig.addEventListener('pointerup',e=>{if(!spin)return;const sp=spin;spin=null;fig.style.cursor='';if(sp.moved&&editing)saveLevel();
  if(!sp.moved&&editing&&!sp.shift){const er=sp.btn===2,c=pick(e),tg=edTarget(c,er);if(tg)applyTool(tg[0],tg[1],er,(er||tool==='erase'||tool==='colour'||tool==='spin')&&c.side?c.layer:undefined)}});
fig.addEventListener('pointercancel',()=>{if(spin){spin=null;fig.style.cursor=''}});
// stop the page scrolling or selecting text while painting
for(const ev of['touchmove','touchstart'])fig.addEventListener(ev,e=>{if(e.target.closest('button'))return;if(editing&&tool==='floor')e.preventDefault()},{passive:false}); // in play the browser keeps vertical swipes (page scroll, via touch-action:pan-y); sideways swipes come to us and turn the board
fig.addEventListener('selectstart',e=>{if(editing)e.preventDefault()});
fig.addEventListener('pointermove',e=>{if(!editing)return;hover=pick(e);
  if(paint&&hover&&(paint.mode==='add')!==inb(...hover))paint.cells.add(hover.join())});
fig.addEventListener('pointerleave',()=>hover=null);
fig.addEventListener('contextmenu',e=>{if(editing)e.preventDefault()});
document.querySelectorAll('[data-tool]').forEach(b=>b.addEventListener('click',()=>setTool(b.dataset.tool)));
$('dirBtn').addEventListener('click',()=>setDir(edDir+1));
$('edUndo').addEventListener('click',()=>{if(edHist.length){level=JSON.parse(edHist.pop());commit();say('Undone.')}else say('Nothing to undo',true)});
$('modeBtn').addEventListener('click',()=>setMode(!editing));
$('tipIn').addEventListener('input',e=>{const v=e.target.value.trim();if(v)level.tip=v;else delete level.tip;saveLevel()});
$('liftOpt').addEventListener('change',e=>{edHist.push(JSON.stringify(level));if(e.target.checked)delete level.noLift;else level.noLift=true;commit();
  say(e.target.checked?'Raise/Lower is available in this level.':'Raise/Lower is turned off in this level.')});
// ---- solver: breadth-first search over every reachable position, using the real move rules ----
// finds the fewest actions (moves, turns, pick-ups, put-downs, lifts) that fill every pad
const SOLVE_LIMIT=2000000;
let solveFallback=true,solveLB=null; // a worker running only the exact search turns the fallback off and reports the proven minimum instead
let solver=null,solution=null,solutionCost=0,playT=null;
const enc=t=>t==='w'?'w':(t.ramp?(t.ramp==='lo'?'l':'h')+t.r:withK(t.s==='arrow'?'a'+t.r:t.s==='bar'?'b'+t.r:'c',t.k))+(t.rg?'r':'');
function encState(T){const gs=[];for(let y=0;y<GH;y++)for(let x=0;x<GW;x++)gs.push(T.g[y][x].map(enc).join(''));
  return[T.x,T.y,T.z,T.d,T.fork,T.held?enc(T.held):'-',gs.join('|')].join(',')}
function decState(k){const p=k.split(','),gs=p[6].split('|'),g=[];
  for(let y=0;y<GH;y++){const row=[];for(let x=0;x<GW;x++)row.push((gs[y*GW+x].match(/w|(?:c[1-3]?|[ab]\d[1-3]?|[hl]\d)r?/g)||[]).map(decode));g.push(row)}
  return{x:+p[0],y:+p[1],z:+p[2],d:+p[3],ang:0,fork:+p[4],held:p[5]==='-'?false:decode(p[5]),g,moves:0}}
const allPadsOK=()=>[...padSet].every(k=>padOK(...k.split(',').map(Number)));
function clearSolve(){if(solver||par)stopSolve('');solution=null;$('playSol').hidden=true}
function stopSolve(m,bad){if(par){par.ws.forEach(w=>w.terminate());par=null}solver=null;$('checkBtn').textContent='Check level';if(m)say(m,bad)}
const MOVEW=10000;
// small binary min-heap of node indices keyed by cost
class Heap{constructor(){this.c=[];this.v=[]}get size(){return this.c.length}
  push(c,v){const C=this.c,V=this.v;let i=C.length;C.push(c);V.push(v);while(i){const p=(i-1)>>1;if(C[p]<=c)break;C[i]=C[p];V[i]=V[p];i=p}C[i]=c;V[i]=v}
  pop(){const C=this.c,V=this.v,top=V[0],c=C.pop(),v=V.pop();const n=C.length;if(n){let i=0;for(;;){let l=2*i+1;if(l>=n)break;if(l+1<n&&C[l+1]<C[l])l++;if(C[l]>=c)break;C[i]=C[l];V[i]=V[l];i=l}C[i]=c;V[i]=v}return top}}
// Search over two kinds of node. A carried-crate position is a node of its own. An empty-handed position stands for every
// place the bot can drive to without a crate on the same layout, because driving empty is free: one node per layout and region.
// A* with a lower bound: each unfilled pad still needs a put-down, and each put-down needs a pick-up unless a crate is held.
const EMPTY_ACTS=['fwd','back','left','right'];
const layoutKey=T=>T.g.map(r=>r.map(st=>st.map(enc).join('')).join('|')).join('|');
function region(T){ // every bot position reachable empty-handed from T, breadth first, so paths are shortest and repeatable
  const P=[[T.x,T.y,T.z,T.d,0]],par=[-1],how=[null],dist=[0],seen=new Map([[P[0].join(','),0]]);
  for(let i=0;i<P.length;i++)for(const a of EMPTY_ACTS){const[x,y,z,d]=P[i];S={x,y,z,d,fork:0,ang:0,held:false,g:T.g,moves:0};if(act(a))continue;
    const p=[S.x,S.y,S.z,S.d,0],k=p.join(',');if(seen.has(k))continue;seen.set(k,P.length);P.push(p);par.push(i);how.push(a);dist.push(dist[i]+1)}
  let mk=P[0].join(',');for(let i=1;i<P.length;i++){const k=P[i].join(',');if(k<mk)mk=k}
  return{P,par,how,dist,canon:mk}}
const regionPath=(R,i)=>{const p=[];for(;i>0;i=R.par[i])p.push(R.how[i]);return p.reverse()};
const unfilled=()=>{let n=0;for(const k of padSet)if(!padOK(...k.split(',').map(Number)))n++;return n};
// lower bound on the moves still needed, in units of moves: every pad needs its own crate, and a crate that isn't held
// needs a pick-up and a put-down plus at least one move per cell it travels (a turn carries it one cell diagonally).
// Movable ramp pieces can make slopes anywhere, so on levels with them only the pick-up and put-down are counted.
// Infinity means some pad can never be filled from here.
let hFar=true,padDist=new Map();
// The bot can't climb higher than the tops of the fixed ramps, so a carried crate can never pass a wall two or more above that.
// For each pad: how many moves a crate needs at least to get there from each cell (a turn carries it one cell diagonally;
// it may overhang the edge by a cell).
// 1e6 = it can never get there.
function padDistances(){padDist=new Map();const W=GW+2,H=GH+2;let zMax=S.z;
  for(const[x,y]of level.ramps)if(ing(x,y)&&RAMP[y][x])zMax=Math.max(zMax,RAMP[y][x].b+1);
  const blocked=(x,y)=>{if(!ing(x,y))return false;let w=0;const st=S.g[y][x];while(st[w]==='w')w++;return w>=zMax+2};
  for(const k of padSet){const[px,py]=k.split(',').map(Number),D=new Array(W*H).fill(1e6),q=[[px,py]];D[(py+1)*W+px+1]=0;
    for(let i=0;i<q.length;i++){const[x,y]=q[i],d=D[(y+1)*W+x+1],nb=[];
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)nb.push([x+dx,y+dy]);
      for(const[nx,ny]of nb){if(nx<-1||ny<-1||nx>GW||ny>GH||blocked(nx,ny))continue;
        const j=(ny+1)*W+nx+1;if(D[j]>d+1){D[j]=d+1;q.push([nx,ny])}}}
    padDist.set(k,D)}}
function hcost(){
  const cs=[];for(let y=0;y<GH;y++)for(let x=0;x<GW;x++)for(const c of S.g[y][x])if(isCrate(c)&&!c.ramp)cs.push([x,y,c,2]);
  if(S.held&&!S.held.ramp)cs.push([S.x+DX[S.d],S.y+DY[S.d],S.held,1]);
  const C=[]; // every pad, so the bound changes by at most one per move: a crate already filling a pad costs nothing there
  for(const k of padSet){const[px,py]=k.split(',').map(Number),pad=PADS.get(k),st=S.g[py][px];let w=0;while(st[w]==='w')w++;const on=padOK(px,py)?st[w]:null;
    const D=hFar&&padDist.get(k);C.push(cs.map(([x,y,c,b])=>c===on?0:(pad.s?c.s!==pad.s:!!c.s)||(c.k||0)!==pad.k?1e6:b+(D?D[(y+1)*(GW+2)+x+1]:0)))}
  if(!C.length)return 0;if(C.length>cs.length)return Infinity;
  const h=assignCost(C);return h>=1e6?Infinity:h} // each unfilled pad gets a different crate
function assignCost(a){ // Hungarian algorithm: cheapest way to give each row (pad) its own column (crate); rows <= columns
  const n=a.length,m=a[0].length,u=new Array(n+1).fill(0),v=new Array(m+1).fill(0),p=new Array(m+1).fill(0),way=new Array(m+1).fill(0);
  for(let i=1;i<=n;i++){p[0]=i;let j0=0;const minv=new Array(m+1).fill(Infinity),used=new Array(m+1).fill(false);
    do{used[j0]=true;const i0=p[j0];let d=Infinity,j1=0;
      for(let j=1;j<=m;j++)if(!used[j]){const cur=a[i0-1][j-1]-u[i0]-v[j];if(cur<minv[j]){minv[j]=cur;way[j]=j0}if(minv[j]<d){d=minv[j];j1=j}}
      for(let j=0;j<=m;j++)if(used[j]){u[p[j]]+=d;v[j]-=d}else minv[j]-=d;
      j0=j1}while(p[j0]!==0);
    do{const j1=way[j0];p[j0]=p[j1];j0=j1}while(j0)}
  let t=0;for(let j=1;j<=m;j++)if(p[j])t+=a[p[j]-1][j-1];return t}
function startSolve(w=1,lb=0,ub=0){ // ub: a solution of ub moves is known, so skip anything that can't beat it // w>1: a quicker search that finds a solution but not always the shortest
  if(solver){stopSolve('Check stopped.');return}
  stopPlayback();reset();
  if(!padSet.size){say('Add some pads first. The solver looks for every pad filled.',true);return}
  if(allPadsOK()){say('Every pad is already filled at the start.',true);return}
  // region() moves S about, so keep the start position
  const e0=encState(S),S0=S,R=region(S),k0='E'+R.canon+'#'+layoutKey(S);S=S0;solution=null;solutionCost=0;$('playSol').hidden=true;
  // cost: counted moves first (empty-handed driving is free), then fewest actions overall as a tie-break
  solver={nodes:[k0],entry:[e0],par:[-1],act:[-1],cost:[0],fin:[false],idx:new Map([[k0,0]]),heap:new Heap(),
    acts:level.noLift?['fwd','back','left','right','grab']:['fwd','back','left','right','grab','lift'],h0:0,w,lb,ub};hFar=!Object.values(level.cells).some(st=>st.some(c=>/^[lh]/.test(c)));/* movable ramp pieces can build slopes anywhere: then only pick-ups and put-downs count */if(hFar)padDistances();solver.h0=hcost();
  $('checkBtn').textContent='Stop checking';say(w>1?'No luck yet. Looking for any solution…':'Checking…');setTimeout(solveStep,0);
}
function solvePath(s,u){const segs=[];
  for(let j=u;j>0;j=s.par[j]){const p=s.par[j];
    if(s.nodes[p][0]==='E'){const R=region(decState(s.entry[p]));segs.push([...regionPath(R,s.act[j]),'grab'])} // drive empty, then pick up
    else segs.push([s.acts[s.act[j]]])}
  return segs.reverse().flat()}
function solveStep(){
  const s=solver;if(!s)return;const keep=S,end=performance.now()+25;
  if(!s.started){s.started=true;s.heap.push(s.w*s.h0*MOVEW,0)}
  const add=(u,nk,nc,a,entry,h)=>{if(h===Infinity||s.ub&&Math.floor(nc/MOVEW)+h>=s.ub)return;let v=s.idx.get(nk);
    if(v===undefined){v=s.nodes.length;s.idx.set(nk,v);s.nodes.push(nk);s.entry.push(entry);s.par.push(u);s.act.push(a);s.cost.push(nc);s.fin.push(false)}
    else if(s.fin[v]||s.cost[v]<=nc)return;
    else{s.par[v]=u;s.act[v]=a;s.cost[v]=nc;s.entry[v]=entry}
    s.heap.push(nc+s.w*h*MOVEW,v)};
  while(s.heap.size&&performance.now()<end){
    const u=s.heap.pop();
    if(s.fin[u])continue;s.fin[u]=true;
    const k=s.nodes[u];
    if(k[0]==='E'){ // empty-handed: drive anywhere for free, then pick up
      const T=decState(s.entry[u]);S=T;
      if(allPadsOK()){S=keep;solution=solvePath(s,u);solutionCost=Math.floor(s.cost[u]/MOVEW);
        stopSolve(s.w>1?'Solvable in '+solutionCost+' moves. That may not be the fewest: at least '+s.lb+' are needed.':'Solvable in '+solutionCost+' moves (checked '+s.idx.size.toLocaleString()+' positions).');$('playSol').hidden=false;hud();return}
      const R=region(T);
      for(let i=0;i<R.P.length;i++){const[x,y,z,d]=R.P[i];
        S={x,y,z,d,fork:0,ang:0,held:false,g:T.g.map(r=>r.map(st=>st.slice())),moves:0};if(act('grab'))continue;
        add(u,encState(S),s.cost[u]+R.dist[i]+MOVEW+1,i,null,hcost())}
    }else{ // carrying a crate: every action counts
      for(let a=0;a<s.acts.length;a++){
        S=decState(k);if(act(s.acts[a]))continue;const nc=s.cost[u]+MOVEW+1;
        if(S.held)add(u,encState(S),nc,a,null,hcost());
        else{const e=encState(S),R=region(S);add(u,'E'+R.canon+'#'+layoutKey(S),nc,a,e,hcost())}
      }
    }
    if(s.idx.size>SOLVE_LIMIT){S=keep;const lb=Math.floor(s.heap.c[0]/MOVEW);
      // too big to find the shortest: look for any solution instead
      if(s.w===1&&solveFallback){solver=null;startSolve(3,lb);return}
      solveLB=lb;
      stopSolve('Gave up after '+SOLVE_LIMIT.toLocaleString()+' positions without a solution. The level may be too big to check fully.',true);return}
  }
  S=keep;
  if(!s.heap.size){stopSolve('No solution. All '+s.idx.size.toLocaleString()+' reachable positions were tried.',true);return}
  say('Checking… '+s.idx.size.toLocaleString()+' positions so far');setTimeout(solveStep,0);
}
// ---- improving a known solution (yours from play-testing): it is cut into carries (drive empty to a crate, pick it up,
// carry it, put it down). After each carry the crates are in a new layout. From each layout a small search looks for a
// cheaper way to any later layout on the route, or to the finish, and the cheapest chain of those becomes the new route.
// Repeats until nothing improves. Driving empty is free, so only where each pick-up happens matters, not how the bot got there.
const EXPLORE_START=40000,EXPLORE_MAX=640000; // each search starts small and widens (x4) whenever a whole pass finds nothing
function emptyKey(T){const R=region(T),k='E'+R.canon+'#'+layoutKey(T);S=T;return k} // region() moves S about
function toCarries(T,acts){S=T;const out=[];let cur=null;
  for(const a of acts){
    if(!S.held){if(a==='grab'){const p=[S.x,S.y,S.z,S.d];if(act('grab'))return null;cur={p,acts:[]};out.push(cur)}else if(act(a))return null;continue}
    if(act(a))return null;cur.acts.push(a)}
  return S.held?null:out}
function playCarries(T,cs,out){ // from state T, do each carry: drive empty to its pick-up spot, pick up, carry, put down
  S=T;for(const c of cs){const cur=S,R=region(cur);S=cur;const i=R.P.findIndex(q=>q[0]===c.p[0]&&q[1]===c.p[1]&&q[2]===c.p[2]&&q[3]===c.p[3]);if(i<0)return false;
    const path=[...regionPath(R,i),'grab',...c.acts];for(const a of path){if(act(a))return false;if(out)out.push(a)}}
  return true}
const carryMoves=cs=>cs.reduce((n,c)=>n+1+c.acts.length,0);
function explore(e0,targets,cap,limit){ // cheapest routes from state e0 to the target layouts (and the finish), each under cap moves
  const T0=decState(e0),k0=emptyKey(T0);
  const s={nodes:[k0],entry:[e0],par:[-1],act:[-1],cost:[0],fin:[false],idx:new Map([[k0,0]]),heap:new Heap(),acts:level.noLift?['fwd','back','left','right','grab']:['fwd','back','left','right','grab','lift']};
  const add=(u,nk,nc,a,entry)=>{if(Math.floor(nc/MOVEW)>=cap)return;let v=s.idx.get(nk);
    if(v===undefined){v=s.nodes.length;s.idx.set(nk,v);s.nodes.push(nk);s.entry.push(entry);s.par.push(u);s.act.push(a);s.cost.push(nc);s.fin.push(false)}
    else if(s.fin[v]||s.cost[v]<=nc)return;else{s.par[v]=u;s.act[v]=a;s.cost[v]=nc;s.entry[v]=entry}
    s.heap.push(nc,v)};
  const found=new Map();s.heap.push(0,0);
  while(s.heap.size&&s.idx.size<limit){const u=s.heap.pop();if(s.fin[u])continue;s.fin[u]=true;const k=s.nodes[u];
    if(k[0]==='E'){const T=decState(s.entry[u]);S=T;
      if(u&&targets.has(k)&&!found.has(targets.get(k)))found.set(targets.get(k),u);
      if(u&&allPadsOK()&&!found.has('goal'))found.set('goal',u);
      const R=region(T);
      for(let i=0;i<R.P.length;i++){const[x,y,z,d]=R.P[i];S={x,y,z,d,fork:0,ang:0,held:false,g:T.g.map(r=>r.map(st=>st.slice())),moves:0};if(act('grab'))continue;
        add(u,encState(S),s.cost[u]+R.dist[i]+MOVEW+1,i,null)}
    }else for(let a=0;a<s.acts.length;a++){S=decState(k);if(act(s.acts[a]))continue;const nc=s.cost[u]+MOVEW+1;
      if(S.held)add(u,encState(S),nc,a,null);else{const e=encState(S);add(u,emptyKey(S),nc,a,e)}}}
  return[...found].map(([j,u])=>({j,moves:Math.floor(s.cost[u]/MOVEW),path:solvePath(s,u)}))}
function improve(acts,report){ // report(actions, moves) each time the route gets shorter; returns the final route
  reset();const e0=encState(S);let cs=toCarries(decState(e0),acts);if(!cs)return null;let best=carryMoves(cs);
  for(let pass=0,lim=EXPLORE_START;pass<12;pass++){
    const W=[{e:e0,k:emptyKey(decState(e0)),n:0}];S=decState(e0);
    for(let i=0;i<cs.length;i++){if(!playCarries(S,[cs[i]]))return null;const e=encState(S);W.push({e,k:emptyKey(decState(e)),n:W[i].n+1+cs[i].acts.length})}
    const m=W.length-1,targets=new Map();W.forEach((w,j)=>{if(j)targets.set(w.k,j)}); // a layout seen twice: aim for the later one
    const dist=W.map(()=>Infinity),via=W.map(()=>null);dist[0]=0;
    for(let i=0;i<m;i++){if(dist[i]===Infinity)continue;
      const sc=1+cs[i].acts.length;if(dist[i]+sc<dist[i+1]){dist[i+1]=dist[i]+sc;via[i+1]={i,cs:[cs[i]]}}
      for(const r of explore(W[i].e,targets,Math.min(dist[m],best)-dist[i],lim)){const j=r.j==='goal'?m:r.j;if(j<=i||dist[i]+r.moves>=dist[j])continue;
        const rc=toCarries(decState(W[i].e),r.path);if(rc){dist[j]=dist[i]+carryMoves(rc);via[j]={i,cs:rc}}}
      if(report)report(null,null,i+1,m)}
    if(dist[m]>=best){if(lim>=EXPLORE_MAX)break;lim*=4;continue}
    const parts=[];for(let j=m;j>0;j=via[j].i)parts.unshift(via[j].cs);const ncs=parts.flat(),out=[];
    if(!playCarries(decState(e0),ncs,out)||!allPadsOK())break; // should not happen: keep what we had
    cs=ncs;best=carryMoves(cs);if(report)report(out,best)}
  const out=[];playCarries(decState(e0),cs,out);return{acts:out,moves:best}}
// ---- Check level runs both searches at once, each in its own Web Worker (so on its own core): the exact one finds the
// fewest moves, the quick one finds some solution fast. The workers load this same script, with stand-ins for the page.
let par=null,solverURL=null;
function makeSolverURL(){
  if(solverURL)return solverURL;
  const code=document.querySelector('script:not([src])').textContent.trim().replace(/^\{/,'').replace(/\}$/,'');
  const boot=`const ctxP=new Proxy({},{get:(t,k)=>k in t?t[k]:()=>({addColorStop(){}}),set:(t,k,v)=>{t[k]=v;return true}});
const el=()=>({style:{},dataset:{},checked:true,hidden:false,closest:()=>null,children:[],firstChild:{},classList:{toggle(){},add(){},remove(){},contains:()=>false},
  addEventListener(){},setPointerCapture(){},getContext:()=>ctxP,getBoundingClientRect:()=>({left:0,top:0,width:800,height:600}),focus(){},select(){},innerHTML:'',textContent:'',value:'',offsetWidth:0});
self.window=self;self.document={body:el(),getElementById:el,querySelector:el,querySelectorAll:()=>[],addEventListener(){},documentElement:{dataset:{}}};
self.localStorage={getItem:()=>null,setItem(){},removeItem(){}};self.sessionStorage=self.localStorage;
self.ResizeObserver=class{observe(){}};self.requestAnimationFrame=()=>0;self.matchMedia=()=>({matches:false,addEventListener(){}});self.devicePixelRatio=1;self.LEVELS=[];
`;
  const tail=`
solveFallback=false;let lastSize=0;
say=function(){if(solver){lastSize=solver.idx.size;postMessage({type:'progress',positions:lastSize})}};
stopSolve=function(m,bad){const n=solver?solver.idx.size:lastSize;solver=null;postMessage({type:'done',msg:m,bad:!!bad,solution,cost:solutionCost,lb:solveLB,positions:n})};
onmessage=e=>{const d=e.data;if(d.ub!=null&&!d.level){if(solver)solver.ub=d.ub;return}
  level=JSON.parse(d.level);solveLB=null;
  if(d.improve){const r=improve(d.improve,(acts,moves,step,of)=>postMessage(acts?{type:'better',solution:acts,cost:moves}:{type:'progress',step,of}));postMessage({type:'done',solution:r&&r.acts,cost:r&&r.moves});return}
  startSolve(d.w,0,d.ub||0)};`;
  return solverURL=URL.createObjectURL(new Blob([boot,code,tail],{type:'text/javascript'}))}
function checkLevel(){
  if(solver||par){stopSolve('Check stopped.');return}
  stopPlayback();reset();
  if(!padSet.size){say('Add some pads first. The solver looks for every pad filled.',true);return}
  if(allPadsOK()){say('Every pad is already filled at the start.',true);return}
  // your own solution from play-testing this layout, if it still works: shown at once, then improved
  // your latest play-through is where the shortcut search starts; the best known is shown at once and is the one to beat
  const works=x=>{if(!x||!Array.isArray(x.acts))return false;let ok=true;for(const a of x.acts)if(act(a)){ok=false;break}ok=ok&&!S.held&&allPadsOK();reset();return ok};
  const mine=mySol(level);let known=null,start=null,stale=0;
  if(mine){start=works(mine.last)?mine.last:null;known=works(mine.best)?mine.best:start;if(!start)start=known;if(!known)stale=mine.last.moves}
  let ws;try{const u=makeSolverURL();ws=[new Worker(u),new Worker(u)]}catch(e){startSolve();return} // no workers here: search on the page instead
  par={ws,pos:[0,0],heard:false,quick:null,exactLB:null,orig:start?start.moves:0,step:''};solution=null;solutionCost=0;$('playSol').hidden=true;
  if(known){solution=known.acts;solutionCost=known.moves;$('playSol').hidden=false;hud()}
  $('checkBtn').textContent='Stop checking';say(known?(start!==known?'Starting from your latest '+start.moves+'-move solution; your best, '+known.moves+' moves, is ready to play. Looking for a shorter one…':'Your '+known.moves+'-move solution is ready to play. Looking for a shorter one…'):stale?'Your saved '+stale+'-move solution no longer works here, so checking from scratch…':'Checking… (no solution of yours for this layout yet)');
  const L=JSON.stringify(level);
  ws.forEach((w,i)=>{w.onmessage=e=>onCheck(i,e.data);w.onerror=e=>{e.preventDefault?.();if(par&&!par.heard){stopSolve('');startSolve()}else if(par)onCheck(i,{type:'done',msg:'',solution:null,lb:0})}});
  ws[0].postMessage({level:L,w:1,ub:known?known.moves:0}); // exact
  ws[1].postMessage(start?{level:L,improve:start.acts}:{level:L,w:3}); // shortcuts in your solution, or else a quick search
}
function onCheck(i,d){const P=par;if(!P)return;P.heard=true;
  const setSol=(sol,cost)=>{if(solution&&solutionCost&&solutionCost<=cost)return;solution=sol;solutionCost=cost;$('playSol').hidden=false;hud();saveBestSol(level,sol,cost);if(P.ws[0])P.ws[0].postMessage({ub:cost})};
  const head=()=>P.orig?(solutionCost<P.orig?'Your '+P.orig+' moves improved to '+solutionCost+'.':'Your '+P.orig+' moves.'):'Solvable in '+solutionCost+' moves.';
  const status=()=>{if(!solution){say('Checking… '+(P.pos[0]+P.pos[1]).toLocaleString()+' positions so far');return}
    say(head()+' Looking for '+(P.orig?'shorter':'fewer')+'… ('+(P.step?'shortcuts '+P.step+', ':'')+P.pos[0].toLocaleString()+' positions)')};
  if(d.type==='progress'){if(d.step)P.step=d.step+'/'+d.of;else P.pos[i]=d.positions;status();return}
  if(d.type==='better'){setSol(d.solution,d.cost);status();return}
  P.ws[i].terminate();if(d.positions)P.pos[i]=d.positions;
  const fewest=n=>(P.orig&&n<P.orig?'Your '+P.orig+' moves improved to '+n:'Solvable in '+n+' moves')+', the fewest possible (checked '+P.pos[0].toLocaleString()+' positions).';
  if(i===0){ // the exact search
    if(d.solution){setSol(d.solution,d.cost);stopSolve(fewest(solutionCost));return}
    if(d.lb==null){ // tried everything below the best known: that one is the fewest, or with nothing known there's no solution
      if(solution)stopSolve(fewest(solutionCost));else stopSolve(d.msg,true);return}
    P.exactLB=d.lb;
  }else{ // the quick search or the shortcut finder
    if(d.solution)setSol(d.solution,d.cost);
    P.quick=solution?{cost:solutionCost}:{fail:true};
  }
  if(P.exactLB!=null&&P.quick){ // both finished without a proven answer
    if(!solution)stopSolve('Gave up after '+SOLVE_LIMIT.toLocaleString()+' positions without a solution. The level may be too big to check fully.',true);
    else stopSolve(head()+(solutionCost>P.exactLB?' That may not be the fewest: at least '+P.exactLB+' are needed.':' That is the fewest possible.'));
  }else status();
}
function stopPlayback(){playT=null}
// playback chains each step from the end of the last one; runs of drives or same-way turns ease in once, glide, and ease out once
const SMOOTH=new Set(['fwd','back','left','right']);
function playStep(){const P=playT;if(!P||anim||pending)return;
  if(P.i>=P.sol.length){stopPlayback();say('Solved in '+S.moves+' moves.');return}
  const i=P.i++,a=P.sol[i],before=anim,run0=SMOOTH.has(a),fromPrev=run0&&P.sol[i-1]===a,toNext=run0&&P.sol[i+1]===a;
  playing=true;try{run(a)}finally{playing=false}if(!anim||anim===before){if(msgEl.className==='bad'){stopPlayback();return}setTimeout(playStep,0);return}
  if(fromPrev||toNext){anim.ease=fromPrev?(toNext?'lin':'out'):'in';if(anim.ease!=='lin')anim.dur*=2}
}
let playing=false; /* true while playback itself runs a step */
function playSolution(){
  if(!solution)return;const sol=solution;setMode(false);driveHold=null;pending=null;playT={sol,i:0};say('Playing the solution. Press any key to stop.');playStep();
}
// the best known solution as JSON (with its level), to share or paste elsewhere
const ACODE={fwd:'F',back:'B',left:'L',right:'R',grab:'G',lift:'T',raise:'U',lower:'D'};
function bestSol(){const m=mySol(level),b=m&&m.best;if(solution&&solutionCost&&(!b||solutionCost<=b.moves))return{acts:solution,moves:solutionCost};return b||null}
$('copySol').addEventListener('click',async()=>{const b=bestSol();if(!b){say('No solution yet: play-test the level or run Check level first.',true);return}
  const L=JSON.parse(JSON.stringify(level));delete L.best;
  const t=JSON.stringify({level:L,moves:b.moves,solution:b.acts.map(a=>ACODE[a]||'?').join('')});
  try{await navigator.clipboard.writeText(t);say('Copied the '+b.moves+'-move solution as JSON.')}catch(e){prompt('Copy this solution:',t)}});
$('checkBtn').addEventListener('click',()=>checkLevel());
$('playSol').addEventListener('click',playSolution);
addEventListener('keydown',()=>{if(playT){stopPlayback();say('Playback stopped.')}},true);
$('testBtn').addEventListener('click',()=>setMode(false));
$('backEd').addEventListener('click',()=>setMode(true));
let clearArm=0;
$('clearBtn').addEventListener('click',()=>{const b=$('clearBtn');
  if(performance.now()-clearArm>3000){clearArm=performance.now();b.textContent='Click again to clear';setTimeout(()=>b.textContent='Clear board',3000);return}
  edHist.push(JSON.stringify(level));level={v:1,w:5,h:5,bot:[0,4,0],cells:{},ramps:[],pads:[]};commit();b.textContent='Clear board';clearArm=0;say('Board cleared. Undo brings it back.')});
// ---- levels from the repo (levels/levels.js, built from levels/*.json) ----
const REPO=Array.isArray(window.LEVELS)?window.LEVELS:[];
// one-off move of older saves, which were keyed by the level's layout, to level ids
try{const old=JSON.parse(localStorage.getItem(OLDPKEY)||'null');
  if(old){for(const L of REPO){const m=old[lvlHash(L)];if(m&&(!prog[L.id]||m<prog[L.id]))prog[L.id]=m}
    localStorage.setItem(PKEY,JSON.stringify(prog));localStorage.removeItem(OLDPKEY)}}catch(e){}
let src='mine',mine=level; // src: 'mine' (the editor's level) or a repo level id
function bestKnown(){return typeof solution!=='undefined'&&solution?solutionCost:level.best||0}
function lvlName(id){const i=REPO.findIndex(L=>L.id===id);return i<0?'My level':'Level '+(i+1)}
function lvlButtons(){
  $('lvls').innerHTML=[...REPO.map((L,i)=>[L.id,String(i+1)+(prog[L.id]?' ✓':''),prog[L.id]]),['mine','My level']].map(([id,n,pb])=>`<button data-lvl="${id}" class="${id===src?'on':pb?'won':''}"${pb?` title="Done, your best ${pb} moves"`:''}>${n}</button>`).join('');
  document.querySelectorAll('[data-lvl]').forEach(b=>b.addEventListener('click',()=>playLevel(b.dataset.lvl)));
  try{showEd()}catch(e){} // not defined yet during start-up

}
function playLevel(id){
  stopPlayback();if(solver||par)stopSolve('');if(src==='mine')mine=level;
  src=id;level=id==='mine'?mine:JSON.parse(JSON.stringify(REPO.find(L=>L.id===id)));
  solution=null;$('playSol').hidden=true;reset();lvlButtons();fig.focus({preventScroll:true});
  startView();say(id==='mine'?'Your level from the editor.':'');showTip();
}
const nextLevel=()=>{const i=REPO.findIndex(L=>L.id===src);if(i>=0&&i<REPO.length-1)playLevel(REPO[i+1].id)};
$('nextBig').addEventListener('pointerdown',e=>e.stopPropagation());
$('nextBig').addEventListener('click',nextLevel);
$('copyLvl').addEventListener('click',()=>{const name=lvlName(src),L=JSON.parse(JSON.stringify(level));delete L.id;delete L.best;
  edHist.push(JSON.stringify(mine));src='mine';level=mine=L;lvlButtons();setMode(true);say('Editing a copy of '+name+'. Undo brings your previous level back.')});
$('levelsCard').hidden=!REPO.length;lvlButtons();
$('sampleBtn').addEventListener('click',()=>{edHist.push(JSON.stringify(level));level=fromLegacy(LEVEL);commit();say('Sample level restored.')});
$('copyBtn').addEventListener('click',async()=>{$('lvlText').select();try{await navigator.clipboard.writeText($('lvlText').value);say('Level copied.')}catch(e){say('Select the text and copy it yourself.',true)}});
$('loadBtn').addEventListener('click',()=>{
  let L;try{L=JSON.parse($('lvlText').value)}catch(e){say("That isn't valid level text",true);return}
  const w=L&&L.w!=null?L.w:N,h=L&&L.h!=null?L.h:N,okWH=Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&w<=MAXSIZE&&h<=MAXSIZE;
  const okXY=(x,y)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<w&&y<h;
  const okFloor=!L||L.floor==null||(Array.isArray(L.floor)&&L.floor.length===h&&L.floor.every(r=>typeof r==='string'&&r.length===w&&/^[#.]*$/.test(r)));
  const ok=okWH&&okFloor&&L&&Array.isArray(L.bot)&&okXY(L.bot[0],L.bot[1])&&L.cells&&typeof L.cells==='object'&&Array.isArray(L.ramps)&&Array.isArray(L.pads)
    &&Object.entries(L.cells).every(([k,v])=>Array.isArray(v)&&v.every(validCode)&&okXY(...k.split(',').map(Number)))
    &&L.ramps.every(r=>okXY(r[0],r[1])&&[0,1,2,3].includes(r[2]))&&L.pads.every(p=>okXY(p[0],p[1]));
  if(!ok){say('That level text is missing parts or has bad values',true);return}
  L.bot[2]=[0,1,2,3].includes(L.bot[2])?L.bot[2]:0;
  delete L.id; // ids belong to the levels in the repo; a pasted copy is a new level
  edHist.push(JSON.stringify(level));level=L;commit();say('Level loaded.');
});
setTool('wall');setDir(0);
const ro=new ResizeObserver(size);ro.observe(fig);
reset();saveLevel();size();setCam(0,0);camAnim=null;cam={...camTo};say('Drive forward and pick up the crate.');fig.focus({preventScroll:true});requestAnimationFrame(draw);
{let P=null;try{P=JSON.parse(localStorage.getItem(PLAYKEY)||'null')}catch(e){}
  if(P&&P.src!=='mine'&&!REPO.some(L=>L.id===P.src)){const L=REPO.find(L=>lvlHash(L)===P.h);if(L)P.src=L.id} // older saves named the level by its number: find it by layout
  const okSrc=!!P&&(P.src==='mine'||REPO.some(L=>L.id===P.src));
  if(okSrc)playLevel(P.src);else if(REPO.length)playLevel(REPO[0].id);
  if(okSrc&&P.h===lvlHash(level)&&P.S&&Array.isArray(P.S.g)){ // same layout as when saved: put the bot and crates back
    S=P.S;hist=Array.isArray(P.hist)?P.hist:[];rec=Array.isArray(P.rec)?P.rec:[];vis={x:S.x,y:S.y,ang:S.ang,fork:S.fork};
    if(typeof P.yaw==='number'){camTo={...camTo,yaw:P.yaw};cam={...camTo};camAnim=null}
    if(S.moves)say('');hud()}
  playReady=true;savePlay()}
// Edit a copy is hidden for players (copying a set level into the editor would let them run the solver on it): hold the title for 2 seconds to show or hide it (remembered in this browser)
const EDKEY='lifterbot.editor';let edOn=false;try{edOn=localStorage.getItem(EDKEY)==='1'}catch(e){}
const showEd=()=>{$('copyLvl').hidden=!edOn||REPO.findIndex(L=>L.id===src)<0};showEd();
{let t=null;const tt=$('ttl');Object.assign(tt.style,{userSelect:'none',webkitUserSelect:'none',webkitTouchCallout:'none',touchAction:'none',transition:'opacity .3s'});
  const down=e=>{if(e.cancelable)e.preventDefault();clearTimeout(t);tt.style.opacity=.5;t=setTimeout(()=>{t=null;tt.style.opacity='';edOn=!edOn;try{localStorage.setItem(EDKEY,edOn?'1':'0')}catch(e){}showEd();
    say(edOn?(REPO.findIndex(L=>L.id===src)<0?'Edit a copy unlocked. Pick a numbered level to see it.':'Edit a copy unlocked in this browser.'):'Edit a copy hidden.')},2000)};
  const up=()=>{clearTimeout(t);t=null;tt.style.opacity=''};
  // touch events on phones (a long press there otherwise turns into text selection or a menu and cancels the hold), mouse elsewhere
  tt.addEventListener('touchstart',down,{passive:false});tt.addEventListener('touchend',up);tt.addEventListener('touchcancel',up);
  tt.addEventListener('mousedown',down);tt.addEventListener('mouseup',up);tt.addEventListener('mouseleave',up);
  tt.addEventListener('contextmenu',e=>e.preventDefault());}
/* hold the Levels heading for 2 seconds to clear completed levels (and their best scores) in this browser */
{let t=null;const h=$('lvlH');Object.assign(h.style,{userSelect:'none',webkitUserSelect:'none',webkitTouchCallout:'none',touchAction:'none',transition:'opacity .3s'});
  const down=e=>{if(e.cancelable)e.preventDefault();clearTimeout(t);h.style.opacity=.5;t=setTimeout(()=>{t=null;h.style.opacity='';prog={};try{localStorage.setItem(PKEY,'{}')}catch(e){}lvlButtons();hud();say('Completed levels reset.')},2000)};
  const up=()=>{clearTimeout(t);t=null;h.style.opacity=''};
  h.addEventListener('touchstart',down,{passive:false});h.addEventListener('touchend',up);h.addEventListener('touchcancel',up);
  h.addEventListener('mousedown',down);h.addEventListener('mouseup',up);h.addEventListener('mouseleave',up);
  h.addEventListener('contextmenu',e=>e.preventDefault());} // open on Level 1; the editor's own level stays under My level
}
