// Run with node tools/lyrics-theme-check.mjs. Only synthetic songs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ctx = new Proxy({ measureText:s => ({ width:s.length*10 }), globalAlpha:1 }, {
  get:(obj,k) => obj[k] ?? (() => ctx)
});
globalThis.window = globalThis;
globalThis.CanvasRenderingContext2D = function () {};
globalThis.OffscreenCanvas = class { getContext() { return ctx; } };
globalThis.document = { createElement:() => ({ style:{}, setAttribute(){}, getContext:()=>ctx }),
  body:{ append(){} }, addEventListener(){} };
let draw;
globalThis.requestAnimationFrame = cb => { draw = cb; return 1; };
globalThis.innerWidth = 1920;
globalThis.innerHeight = 1080;
function load(path) {
  new Function(readFileSync(new URL("../src/LAIOWallpaper.Host/web/" + path, import.meta.url), "utf8"))();
}
load("lyricsengine.js");
const styles = Object.keys(LaioLyrics.styles);
load("themes/packs.js");
load("themes/walls.js");
assert.deepEqual(Object.keys(LaioLyrics.styles),styles);
const api = LaioThemes, p = api.packs[0];
const song = {t:"song", title:"Synthetic 01", artist:"Test", sync:"LINE_SYNCED", playing:true, progressMs:14000,
  lines:[{t:0,w:"sample one"},{t:4000,w:"sample two"},{t:8000,w:"sample three"}]};
const score = {...song,album:"Attack on Titan Original Soundtrack"};
const assigned = {[api.keyOf(song)]:"sky"};
assert.equal(p.match({},song),null);
assert.equal(p.match({},score).direction,"paths");
assert.equal(p.match({soundtrack:false},score),null);
assert.equal(p.match({mode:"off",assigned},song),null);
assert.equal(p.match({assigned,direction:"march"},song).direction,"sky");
assert.equal(p.match({assigned:{[api.keyOf(song)]:"off"},mode:"always"},score),null);
assert.equal(p.match({instrumental:false},{...score,lines:[]}),null);
assert.equal(p.match({}, {...score,lines:[]}).instrumental,true);
assert.equal(p.match({assigned,disabled:["freedom"]},song).deck.includes("freedom"),false);
const r = LaioLyrics.renderer({size:48},()=>song,()=>1700);
const fixed = LaioLyrics.renderer({size:48,styles:["classic"]},()=>song,()=>1700);
const normal = r.info(650,300).style;
api.bind(()=>null,null,30);
api.update({t:"theme",settings:{assigned}});
api.update(song);
assert.equal(r.info(650,300).style,"freedom");
assert.equal(fixed.info(650,300).style,"classic");
api.update({t:"theme",settings:{assigned,override:true}});
assert.equal(fixed.info(650,300).style,"freedom");
api.layered = true;
draw(1000);
assert.ok(api.rear);
api.update({...song,playing:false});
for(let i=1;i<=6;i++) draw(1000+i*100);
assert.equal(api.rear,null);
assert.equal(r.info(650,300).style,normal);
api.update({...song,lines:[]});
assert.ok(api.current.instrumental);
api.update(song);
assert.ok(!api.current.instrumental);
api.update({...song,title:"Synthetic 02"});
assert.equal(api.current,null);
for (const direction of Object.keys(p.directions)) {
  const match = p.match({mode:"always",direction},song);
  assert.ok(match.particles.length<=2);
  assert.ok(match.deck.every(k=>p.faces[k]));
  const budget = {};
  const play = now => p.make(match,song,budget).paint(ctx,800,400,now,now,40,{lift:now,drive:0.7});
  play(10000); play(14000);
  assert.equal(budget.total,1);
  play(39000); play(80000);
  assert.equal(budget.total,2);
}
console.log("Theme detection, overrides, lyric plans, transitions, layers and event budgets passed.");
