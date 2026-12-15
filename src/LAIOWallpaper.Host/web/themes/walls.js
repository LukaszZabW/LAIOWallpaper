// Beyond the Walls. The catalogue holds normalized title hashes and artist families only.
// All timings come from the live listener and lyric clock. There are no track timelines.
(() => {
  "use strict";
  const { hash, norm, keyOf } = LaioThemes;
  const labels = { regiment:"Regiment", rumbling:"Rumbling", freedom:"Freedom", memories:"Memories", paths:"Paths", transformation:"Transformation", requiem:"Requiem" };
  const effects = { embers:"Embers", feathers:"Feathers", steam:"Steam", ash:"Ash", dust:"Dust impacts", lightning:"Lightning",
    cracks:"Wall fractures", birds:"Birds", wind:"Wind streaks", paper:"Burning paper", march:"Footsteps", clouds:"Storm clouds",
    links:"Branching light", leaves:"Leaves", flowers:"Petals", banners:"Banners", grade:"Colour grading", grain:"Film grain" };
  const presets = {
    subtle:{ intensity:34, density:25, grade:16, events:"off" },
    cinematic:{ intensity:65, density:50, grade:30, events:"rare" },
    epic:{ intensity:86, density:75, grade:46, events:"normal" }
  };
  const defaults = { ...presets.cinematic, mode:"auto", preset:"cinematic", openings:true, soundtrack:true, instrumental:true,
    title:true, performance:"balanced", direction:"auto", disabled:[], assigned:{}, override:false, artwork:"" };
  // Each direction favours three faces, two atmospheric families, and a pair of occasional events.
  const directions = {
    march:["The March","#ff9652","regiment rumbling transformation","embers steam","march cracks"],
    ember:["Last leaves","#e68071","requiem memories freedom","leaves feathers","dawn memory"],
    honor:["Regiment","#edc678","regiment transformation rumbling","banners dust","march transformation"],
    rush:["Red horizon","#ff7951","regiment rumbling transformation","wind embers","breaking transformation"],
    sky:["Open sky","#addfff","freedom regiment paths","feathers wind","freedom dawn"],
    memory:["Memories","#e7ccb3","memories freedom requiem","feathers paper","memory dawn"],
    chaos:["Disorder","#e79e94","requiem rumbling transformation","clouds ash","breaking aftermath"],
    garden:["Falling petals","#efa699","freedom requiem memories","flowers birds","freedom dawn"],
    mist:["Still air","#bcdce9","freedom paths memories","feathers ash","connection freedom"],
    storm:["Transformation","#ffd573","paths transformation rumbling","steam embers","transformation connection"],
    cage:["Requiem","#cd9a9d","requiem memories freedom","ash feathers","aftermath memory"],
    stone:["Stone and fire","#ffa468","rumbling regiment transformation","dust steam","breaking march"],
    ruins:["Ruins","#d4b68f","memories requiem regiment","paper dust","memory aftermath"],
    dawn:["Daybreak","#ffe1a3","freedom regiment paths","birds clouds","dawn freedom"],
    sunset:["Last light","#efbb85","regiment freedom memories","wind ash","dawn memory"],
    paths:["Paths","#f7df9d","paths freedom transformation","ash wind","connection transformation"]
  };
  const catalogue = [
    ["sim", "march", [2689560082, 3353842375, 809588509]],
    ["sim", "ember", [2465412756, 779888230]],
    ["linked", "honor", [1692822347, 4147286418, 650571748, 3730252237, 1506681880, 1359909573]],
    ["linked", "rush", [3406776243, 599921981, 142764686, 2743967496]],
    ["linked", "sky", [2673282959, 286612942, 1785425062, 1488015569, 2857378264]],
    ["yoshiki", "memory", [1152082137]],
    ["shinsei", "chaos", [647952479, 4284728551, 348382962, 1902976243, 950754760]],
    ["higuchi", "garden", [164990243, 3459438653, 3891172017]],
    ["score", "mist", [3399246895]],
    ["score", "storm", [2658789101, 2488089053]],
    ["score", "cage", [413707778]],
    ["score", "stone", [1403753226, 1631738121, 1321699554, 602313891, 2830553765]],
    ["score", "ruins", [3921050686]],
    ["score", "dawn", [872767385, 3441137052]],
    ["score", "sunset", [2779304318, 2698152508, 3153205906]],
    ["linked", "honor", [956782899, 2681369838, 1222633958, 1673393937, 3991056134, 810873687]],
  ];
  const artists = {
    sim:["sim"], linked:["linkedhorizon","リンクトホライズン"], yoshiki:["yoshiki","hyde"], shinsei:["神聖かまってちゃん","shinseikamattechan"],
    higuchi:["aihiguchi","higuchiai","ヒグチアイ","樋口愛"], score:["hiroyukisawano","sawanohiroyuki","澤野弘之","沢野弘之","kohtayamamoto","山本康太"]
  };
  const clamp = x => Math.max(0, Math.min(1, x));
  const ease = x => 1 - (1 - clamp(x)) ** 3;
  const valid = k => Object.hasOwn(directions, k);
  function identify(song, o) {
    const id = keyOf(song), assigned = o.assigned?.[id];
    if (o.mode === "off" || assigned === "off") return null;
    if (valid(assigned)) return assigned;
    const artist = String(song.artist || "").split(/,|;|&| feat\.? | featuring | × /i).map(norm);
    const album = norm(song.album), series = /attackontitan|進撃の巨人|shingekinokyojin/.test(album);
    const raw = String(song.title || "");
    const clean = raw.replace(/\s*(?:[-–—]|\(|\[)\s*(?:tv|full|anime|season|remaster|opening|ending|from |instrumental|feat\.|original|movie|attack on titan).*$/i,"");
    const keys = [hash(norm(raw)), hash(norm(clean))];
    for (const [family, direction, titles] of catalogue) {
      if (!keys.some(k => titles.includes(k))) continue;
      if (family === "score" ? !o.soundtrack : !o.openings) continue;
      if (series || artists[family].some(a => artist.includes(norm(a)))) return direction;
    }
    if (series && o.soundtrack && /soundtrack|ost|劇伴/.test(album)) return "paths";
    if (series && o.openings && /opening|ending|主題歌/.test(album)) return "honor";
    return o.mode === "always" ? "paths" : null;
  }
  function match(settings, song) {
    const o = { ...defaults, ...settings }, found = identify(song, o);
    const instrumental = song.sync !== "LINE_SYNCED" || !song.lines?.some(l => /[\p{L}\p{N}]/u.test(l.w));
    if (!found || (instrumental && !o.instrumental) || !o.intensity) return null;
    const direction = valid(o.assigned?.[keyOf(song)]) ? found : valid(o.direction) ? o.direction : found;
    const [,tint,faces,particles,events] = directions[direction];
    const enabled = k => !Array.isArray(o.disabled) || !o.disabled.includes(k);
    const deck = faces.split(" ").filter(enabled);
    const other = Object.keys(labels).filter(enabled);
    return { id:"walls", pack, o, direction, tint, enabled, instrumental, deck:deck.length ? deck : other,
      particles:particles.split(" ").filter(enabled), events:events.split(" "), power:clamp(o.intensity / 100) };
  }
  function compose(theme, chunks, personality) {
    const deck = theme.deck;
    if (!deck.length) return;
    const calm = ["dream","intimate","cinematic"].includes(personality?.names[0]);
    const pick = (i, fallback) => deck[i] || deck[fallback] || deck[0];
    for (const cu of chunks) {
      if (!cu.n) continue;
      const hook = cu.role === "peak" || cu.role === "chorus" || cu.hook;
      const quiet = cu.role === "outro" || cu.role === "bridge" || calm && !hook;
      const loud = cu.role === "peak" && !calm;
      cu.style = hook ? pick(loud ? 2 : 1, 0) : quiet ? deck.find(n => pack.faces[n].energy === "calm") || deck[0] : deck[0];
      if (loud && theme.direction === "storm" && deck.includes("transformation")) cu.style = "transformation";
      if (cu.style === "transformation" && !hook && deck.length > 1) cu.style = deck.find(n => n !== "transformation");
      if (cu.ref != null && !loud && chunks[cu.ref].role === cu.role) cu.style = chunks[cu.ref].style;
      cu.beatK = (cu.beatK ?? 1) * (0.55 + 0.4 * theme.power);
    }
  }

  const serif = '"Palatino Linotype", Georgia, serif';
  const face = (name, font, weight, energy) => ({
    kind:"line", font, weight, energy, beatHollow:false, leaveRows:true, leave:"fade",
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, name === "rumbling" ? 2 : 3, 17);
      const hero = L.words.reduce((b, w, i) => w.length > L.words[b].length ? i : b, 0);
      for (const row of rows) row.f = hero >= row.from && hero < row.to ? 1.15 : 0.87;
      const items = L.placeRows(rows, L.base, name === "memories" ? "left" : "center");
      for (const it of items) {
        it.seed = hash(it.text + it.word); it.hero = it.word === hero;
        it.color = it.hero ? "accent" : "main";
        if (name === "memories") it.rot = (it.rot || 0) + (L.rnd() - 0.5) * 0.045;
      }
      return { items, tilt:0, zoom:energy === "calm" ? 0.018 : 0 };
    },
    animate(it, ms, st) {
      const age = ms - it.t;
      if (age < 0) return null;
      const slow = energy === "calm", d = 1 - ease(age / (slow ? 430 : 200));
      const end = clamp((st.t1 - ms) / (slow ? 280 : 140));
      const power = st.themePower ?? 0.65;
      const drift = name === "freedom" ? 0.24 : name === "requiem" ? -0.14 : name === "memories" ? 0.04 : 0;
      const stamp = name === "regiment" || name === "rumbling";
      return { age, alpha:clamp(age / (slow ? 230 : 85)) * end, sc:1 + (stamp ? 0.2 : -0.08) * d * power,
        dy:it.px * power * (drift * (d + end - 1) - (stamp ? d * 0.29 : 0)), pad:it.px * 0.24 };
    },
    paint(ctx, it, a, color, st) {
      const p = it.px, w = it.w, tint = st.colors.accent, strength = st.themePower ?? 0.65;
      const hit = Math.max(a.themeHit || 0, (1 - ease(a.age / 410)) * strength);
      const low = it.ink[3], top = it.ink[1];
      ctx.save();
      const rule = (x,y,x2,y2,size) => {
        ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x2,y2); ctx.lineWidth = size; ctx.strokeStyle = tint; ctx.stroke();
      };
      if (name === "rumbling" || name === "regiment") {
        ctx.fillStyle = name === "rumbling" ? "#392b27" : "#40331e";
        ctx.fillText(it.text,0,p * (name === "rumbling" ? 0.065 : 0.028));
        ctx.lineWidth = p * 0.022; ctx.strokeStyle = "#281e19"; ctx.strokeText(it.text,0,0);
      }
      if (name === "paths" || name === "transformation") { ctx.shadowBlur = p * (0.09 + hit * 0.22); ctx.shadowColor = tint; }
      if (name === "memories" && a.age < 380) {
        ctx.beginPath(); ctx.rect(-w/2-p*0.1,-p,(w+p*0.2)*ease(a.age/380),2*p); ctx.clip();
      }
      LaioLyrics.heavy(ctx,a,color,it.text);
      ctx.fillStyle = a.plain && !it.hero && name === "memories" ? "#f5e4c6" : color;
      ctx.fillText(it.text,0,0); ctx.shadowColor = "transparent";
      if (name === "rumbling" && st.fx?.("cracks") !== false) {
        ctx.globalAlpha *= 0.48 + 0.4 * hit;
        for (let i=0;i<Math.min(7,it.text.length);i++) {
          const x = w * ((hash(it.seed + "-" + i) % 900) / 1000 - 0.45);
          rule(x,top,x-p*0.06,0,p*0.009); rule(x-p*0.06,0,x+p*0.04,low,p*0.009);
        }
      } else if (name === "transformation" && hit > 0.04 && it.hero && st.fx?.("lightning") !== false) {
        ctx.globalAlpha *= hit;
        bolt(ctx,-w/2,low,w/2,top,p*0.12,tint,it.seed,p*0.014);
      } else if (name === "paths" && st.fx?.("links") !== false) {
        const prev = st.items[it.word-1], y = low + p*0.075;
        ctx.globalAlpha *= 0.75;
        if (prev && prev.row === it.row) {
          const x = (prev.cx-it.cx)*ease(a.age/300);
          rule(0,y,x,prev.cy-it.cy+prev.ink[3]+prev.px*0.075,p*0.012);
        }
        ctx.fillStyle = tint; ctx.beginPath(); ctx.arc(0,y,p*(0.024+hit*0.025),0,Math.PI*2); ctx.fill();
      } else if (it.hero) {
        const y = low+p*0.083, r = w*0.45*ease(a.age/360);
        ctx.globalAlpha *= name === "requiem" ? 0.52 : 0.85;
        if (name === "regiment") {
          rule(-r,y,-p*0.07,y,p*0.012); rule(p*0.07,y,r,y,p*0.012);
          ctx.translate(0,y);ctx.rotate(Math.PI/4);ctx.fillStyle=tint;ctx.fillRect(-p*0.027,-p*0.027,p*0.054,p*0.054);
        } else rule(-r,y,r,y,p*0.009);
      }
      ctx.restore();
    }
  });
  const faces = {
    regiment:face("regiment",serif,"bold","mid"), rumbling:face("rumbling",'Impact, "Arial Black"',"","loud"),
    freedom:face("freedom",'Georgia, serif',"italic","calm"), memories:face("memories",'"Ink Free", Georgia, serif',"bold","calm"),
    paths:face("paths",'"Segoe UI Light", sans-serif',"300","mid"), transformation:face("transformation",'"Bahnschrift", sans-serif',"900","loud"),
    requiem:face("requiem",'"Times New Roman", serif',"","calm")
  };
  function bolt(c,x,y,u,v,jitter,col,seed,line) {
    c.strokeStyle=col; c.lineWidth=line; c.beginPath(); c.moveTo(x,y);
    for(let i=1;i<12;i++){
      const d=(Math.sin(seed+i*14.23)*0.7+Math.sin(seed+i*5.2)*0.3)*jitter;
      const a=x+(u-x)*i/12+d, b=y+(v-y)*i/12+d*0.55;
      c.lineTo(a,b);
      if(i%4===0){ c.lineTo(a+1.6*d,b+jitter); c.lineTo(a,b); }
    }
    c.lineTo(u,v); c.stroke();
  }
  function make(theme, song, budget = {}) {
    const {o,tint,enabled,power,direction,particles,events} = theme;
    const seed=hash(keyOf(song)+direction);
    let s=seed;
    const rnd=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
    const eco=o.performance==="eco", high=o.performance==="high";
    const count=Math.floor((eco?24:high?70:44)*clamp(o.density/100));
    const pool=Array.from({length:count},(_,i)=>({x:rnd(),y:rnd(),r:0.4+rnd(),phase:rnd()*6.28,type:particles[i%particles.length]}));
    const art=o.artwork && /^data:image\/(png|jpeg|webp);base64,/.test(o.artwork) ? new Image() : null;
    if(art) art.src=o.artwork;
    let lastMajor=-Infinity, lastBeat=-Infinity, lastLift=-Infinity, lastBack=-Infinity, event="", total=0, step=-Infinity, quality=1, slow=0;
    const delay=o.events==="normal"?16000:27000;
    lastMajor=budget.lastMajor ?? -Infinity;
    total=budget.total || 0;
    const limit=o.events==="normal"?3:2;
    const requirements={transformation:"lightning",march:"march",breaking:"cracks",cracks:"cracks",dawn:"grade",memory:"grain",aftermath:"ash",connection:"links",freedom:"birds"};
    function trigger(now,pos,snd,preview) {
      const beat=snd.per && (snd.n-(snd.down??0))%4===0 && snd.beat>0.38;
      if(beat && snd.drive>0.48 && now-lastBeat>1400) {
        lastBeat=now;
        if(enabled("march") && direction==="march" && now-lastMajor>3200) step=now;
      }
      const lift=snd.lift>0 && now-snd.lift<240 && snd.lift!==lastLift, back=snd.back>0 && now-snd.back<180 && snd.back!==lastBack;
      lastLift=snd.lift; lastBack=snd.back;
      if(o.events==="off" || total>=limit || now-lastMajor<delay || snd.cut || (!preview && pos<6500)) return;
      if(!preview && !(lift || back || beat && now===lastBeat && snd.drive>0.52 && snd.loud>0.3)) return;
      const key=events[total%events.length];
      if(!enabled(requirements[key])) {
        const alt=events.find(e=>enabled(requirements[e]));
        if(!alt)return;
        event=alt;
      } else event=key;
      budget.total=++total; budget.lastMajor=lastMajor=now;
      if(!preview) LaioThemes.blockedUntil=now+2700;
    }
    let gust = 0;
    function particle(c,p,w,h,t,u,type) {
      const down=["ash","feathers","leaves","flowers","paper"].includes(type);
      const dx=type==="wind"?0.21:type==="birds"?0.055:0.015, dy=type==="birds" || type==="wind"?0:down?0.046:-0.056;
      const x=((p.x+(t*0.85+gust)*dx*p.r)%1.14-0.07)*w+Math.sin(t+p.phase)*u*9;
      const y=((p.y+t*dy*p.r%1.14+1.14)%1.14-0.07)*h;
      const r=p.r*u, wave=Math.sin(p.phase+t*1.7);
      c.save(); c.translate(x,y); c.scale(r,r);
      c.globalAlpha*=0.5+0.28*wave;
      c.fillStyle=tint; c.strokeStyle=tint;
      if(type==="birds"){
        c.strokeStyle="#181920"; c.lineWidth=1.6; c.beginPath(); c.moveTo(-11,-wave*6); c.quadraticCurveTo(-3,-3,0,2);c.quadraticCurveTo(3,-3,11,-wave*6);c.stroke();
      } else if(type==="feathers" || type==="leaves" || type==="flowers") {
        c.rotate(p.phase+wave); c.fillStyle=type==="feathers"?(p.phase<2?"#161a22":"#f2ede0"):type==="flowers"?"#ffc4c5":"#bc5940";
        if(type==="flowers") {c.beginPath();c.ellipse(0,0,3,6,0,0,6.29);c.fill();}
        else {
          c.beginPath();c.moveTo(0,-14);c.bezierCurveTo(-8,-5,-5,8,1,13);c.bezierCurveTo(7,8,5,-5,0,-14);c.fill();
          c.strokeStyle="#ab9a83";c.lineWidth=0.85;c.beginPath();c.moveTo(0,-9);c.quadraticCurveTo(-2,1,1,17);c.stroke();
        }
      } else if(type==="steam" || type==="clouds") {
        c.globalAlpha*=0.32;
        c.drawImage(mist,-115,-70,230,140);
      } else if(type==="banners") {
        c.globalAlpha*=0.45;c.fillStyle="#923e34"; c.beginPath();c.moveTo(-9,-32);c.lineTo(9,-32);c.lineTo(wave*12+6,30);c.lineTo(wave*12,18);c.lineTo(wave*12-7,30);c.fill();
      } else if(type==="wind") {
        c.globalAlpha*=0.5;c.fillRect(-65,0,80,0.9);
      } else if(type==="paper") {
        c.rotate(t+p.phase); c.fillStyle="#ad8059";c.fillRect(-4,-6,9,13);c.fillStyle="#ffb562";c.fillRect(-4,6,9,1.5);
      } else {
        const ember=type==="embers";
        if(ember){c.fillStyle="#ff993d";c.shadowColor="#ff6500";c.shadowBlur=6;}
        c.beginPath();c.arc(0,0,ember?1.9:1.55,0,6.29);c.fill();
      }
      c.restore();
    }
    const mist=new OffscreenCanvas(128,128), mc=mist.getContext("2d");
    const fog=mc.createRadialGradient(64,64,0,64,64,64);
    fog.addColorStop(0,"#ddd8ce");fog.addColorStop(1,"rgba(204,199,190,0)");mc.fillStyle=fog;mc.fillRect(0,0,128,128);
    const rear = document.createElement("canvas"), rearCtx=rear.getContext("2d");
    function paint(c,w,h,now,pos,dt,snd,preview=false) {
      if(!preview && dt>0 && dt<500) {
        slow=clamp(slow+(dt>(eco?110:78)?0.035:-0.008));
        quality=1-slow*0.65;
      }
      const t=pos/1000, u=Math.min(w/1200,h/670);
      gust += Math.min(dt,100)*0.00055*(snd.drive||0);
      trigger(now,pos,snd,preview);
      const age=now-lastMajor, progress=clamp(age/2700), pulse=Math.sin(progress*Math.PI)**2;
      const active=age<2700, quiet=snd.cut?0.28:1;
      const layered=!preview && LaioThemes.layered;
      const bg=layered?rearCtx:c;
      if(layered){
        if(rear.width!==w || rear.height!==h){rear.width=w;rear.height=h;}
        bg.clearRect(0,0,w,h);
      }
      bg.save();
      if(layered)bg.globalAlpha=c.globalAlpha;
      bg.globalAlpha*=power*quiet;
      if(enabled("grade")){
        bg.save(); bg.globalAlpha*=clamp(o.grade/100);
        const grad=bg.createLinearGradient(0,0,0,h);
        grad.addColorStop(0,"#0d1629");grad.addColorStop(0.6,"rgba(12,14,24,0.12)");grad.addColorStop(1,tint);
        bg.fillStyle=grad;bg.fillRect(0,0,w,h);bg.restore();
      }
      if(art?.naturalWidth){
        const scale=Math.min(w/art.width,h/art.height);
        bg.save();bg.globalAlpha*=0.38;bg.drawImage(art,(w-art.width*scale)/2,(h-art.height*scale)/2,art.width*scale,art.height*scale);bg.restore();
      }
      if(enabled("grain") && ["memory","ruins","chaos"].includes(direction)){
        bg.save();bg.globalAlpha*=0.15;bg.fillStyle="#ffe7c0";
        for(let i=0;i<180;i++)bg.fillRect((i*457+Math.floor(t*8)*31)%w,(i*391)%h,u*2,u*2);
        bg.restore();
      }
      if(enabled("march") && (now-step<430 || active && event==="march")){
        const a=active && event==="march"?pulse:clamp(1-(now-step)/430);
        bg.save();bg.globalAlpha*=0.58*a;bg.drawImage(mist,w*0.04,h*0.78,w*0.92,h*0.42);bg.restore();
      }
      if(active){
        bg.save();bg.globalAlpha*=pulse*0.68;
        if(event==="transformation" || event==="connection" || event==="breaking" || event==="cracks"){
          const root=event==="connection"?h*0.92:event==="transformation"?0:h;
          for(let i=0;i<6;i++) bolt(bg,w*0.49,root,w*(0.07+0.17*i),root?h*(i%2?0.4:0.12):h*0.7,h*0.055,
            event==="transformation"?"#ffd982":event==="connection"?tint:"#382d26",seed+i*17,u*(event==="transformation"?2.4:1.25));
        } else if(event==="dawn" || event==="memory"){
          const g=bg.createLinearGradient(0,h,0,0);
          g.addColorStop(0,event==="dawn"?"#ffc477":"#bf9164");g.addColorStop(1,"rgba(223,188,144,0)");
          bg.fillStyle=g;bg.globalAlpha*=0.68;bg.fillRect(0,0,w,h);
        }
        bg.restore();
      }
      const n=Math.floor(count*quality);
      for(let i=0;i<n;i++){
        const p=pool[i];
        const type=active && event==="freedom" && i%2===0?"birds":active && event==="aftermath" && i%2===0?"ash":p.type;
        if(!type)continue;
        const front=layered && i%5===3;
        if(front){c.save();c.globalAlpha*=power*quiet*0.58;}
        particle(front?c:bg,p,w,h,t,u,type);
        if(front)c.restore();
      }
      bg.restore();
      if(layered && !preview)LaioThemes.rear=rear;
      if(theme.instrumental && o.title && !LaioThemes.hasTitle && pos>=0 && pos<5300 && song.title){
        c.save();c.globalAlpha*=power*clamp(pos/750)*clamp((5300-pos)/1250);
        c.textAlign="center"; c.font="italic "+Math.round(h*0.048)+"px Georgia";c.fillStyle="#fff6e6";
        c.shadowBlur=8;c.shadowColor="#000";c.fillText(song.title,w/2,h*0.77,w*0.8);c.restore();
      }
    }
    return {paint,width:eco?850:high?1920:1280,fps:eco?15:high?30:24};
  }
  const pack={id:"walls",labels,effects,directions,presets,defaults,faces,match,identify,compose,make};
  LaioThemes.register(pack);
})();
