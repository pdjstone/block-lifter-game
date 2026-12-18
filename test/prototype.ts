// Loads the prototype's own game code (prototype/index.html) headless in node, to test the game core against it.
// The DOM stubs are the ones the prototype uses to run its solver in a Web Worker.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import type { Action } from '../src/core/rules.ts';
import type { LevelV1 } from '../src/core/format.ts';

const BOOT = `const ctxP=new Proxy({},{get:(t,k)=>k in t?t[k]:()=>({addColorStop(){}}),set:(t,k,v)=>{t[k]=v;return true}});
const el=()=>({style:{},dataset:{},checked:true,hidden:false,closest:()=>null,children:[],firstChild:{},classList:{toggle(){},add(){},remove(){},contains:()=>false},
  addEventListener(){},setPointerCapture(){},getContext:()=>ctxP,getBoundingClientRect:()=>({left:0,top:0,width:800,height:600}),focus(){},select(){},innerHTML:'',textContent:'',value:'',offsetWidth:0});
self.window=self;self.document={body:el(),getElementById:el,querySelector:el,querySelectorAll:()=>[],addEventListener(){},documentElement:{dataset:{}}};
self.localStorage={getItem:()=>null,setItem(){},removeItem(){}};self.sessionStorage=self.localStorage;self.addEventListener=()=>{};self.navigator={getGamepads:()=>[]};
self.ResizeObserver=class{observe(){}};self.requestAnimationFrame=()=>0;self.matchMedia=()=>({matches:false,addEventListener(){}});self.devicePixelRatio=1;self.LEVELS=[];`;

const TAIL = `say=function(){};
self.proto={
  load(L){level=L;reset()},
  act:a=>act(a),
  get S(){return S}, set S(v){S=v},
  won:()=>padSet.size>0&&!S.held&&allPadsOK(),
  countsAsMove,
  solve(L,w,done){level=L;solveLB=null;solveFallback=false;stopSolve=function(m){solver=null;done({msg:m,solution,cost:solutionCost})};startSolve(w,0,0)},
};`;

/** the prototype's state: like the core's, without crate ids, and held is false when empty */
export type ProtoState = Record<string, unknown> & { held: unknown; moves: number };
export interface Prototype {
  load(L: LevelV1): void;
  act(a: Action): { why: string } | null | undefined;
  S: ProtoState;
  won(): boolean;
  countsAsMove(a: Action, held: unknown): boolean;
  solve(L: LevelV1, w: number, done: (r: { msg: string; solution: Action[] | null; cost: number }) => void): void;
}

export function loadPrototype(): Prototype {
  const html = readFileSync(new URL('../prototype/index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  let code = scripts[scripts.length - 1].trim().replace(/^\{/, '').replace(/\}$/, '');
  if (process.env.SOLVE_LIMIT) code = code.replace('const SOLVE_LIMIT=2000000', 'const SOLVE_LIMIT=' + process.env.SOLVE_LIMIT);
  const ctx: Record<string, unknown> = { console, setTimeout, clearTimeout, setInterval, clearInterval, performance, URL, Blob, structuredClone };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(BOOT + code + TAIL, ctx);
  return ctx.proto as Prototype;
}
