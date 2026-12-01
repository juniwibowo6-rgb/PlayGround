(() => {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const W = 4800, H = 3200;
  const rand = (a,b) => a + Math.random() * (b-a);
  const clamp = (n,a,b) => Math.max(a,Math.min(b,n));
  const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  let dpr=1, vw=innerWidth, vh=innerHeight;
  let started=false, paused=true, over=false, last=0, elapsed=0, mode='duo', toastTimer=0, audioOn=false;
  let keys={}, pointer={x:0,y:0,down:false}, moveTouch={x:0,y:0}, player, ducks=[], bases=[], loot=[], builds=[], shots=[], particles=[];
  let score=0, gatherCount=0, targetBase=null, selectedBuild='wall', buildRotation=0, timerLeft=180, inviteCode='DUCK-4821';
  const inventory={wood:8,metal:4,seeds:4};
  const costs={wall:{wood:4,metal:0,seeds:0},turret:{wood:6,metal:3,seeds:0},decoy:{wood:3,metal:0,seeds:2}};
  const buildNames={wall:'Wall',turret:'Pop-gun',decoy:'Decoy'};
  const clampCanvas=()=>{vw=innerWidth;vh=innerHeight;dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.floor(vw*dpr);canvas.height=Math.floor(vh*dpr);canvas.style.width=vw+'px';canvas.style.height=vh+'px';ctx.setTransform(dpr,0,0,dpr,0,0)};
  addEventListener('resize',clampCanvas); clampCanvas();
  const createDucks=()=>{
    player={x:520,y:1600,team:0,name:'YOU',color:'#f2c75e',hp:100,maxHp:100,rad:17,speed:210,attack:0,ai:false,face:1,invuln:0};
    const count=mode==='solo'?1:mode==='duo'?2:3;
    ducks=[player];
    for(let i=0;i<count-1;i++)ducks.push({x:rand(450,650),y:rand(1520,1700),team:0,name:['PIP','BEANS'][i%2],color:i?'#8fd0cb':'#b8a1dc',hp:90,maxHp:90,rad:16,speed:134,attack:rand(.2,1),ai:true,role:'gather',target:null,face:1});
    const enemyCount=mode==='ffa'?3:mode==='solo'?1:2;
    for(let i=0;i<enemyCount;i++)ducks.push({x:rand(4150,4380),y:rand(2480,2680),team:1,name:['QUACKER','HONK','WADDLES'][i],color:['#ee806b','#dbad59','#b87d6b'][i],hp:90,maxHp:90,rad:16,speed:120,attack:rand(.2,1),ai:true,role:'gather',target:null,face:-1});
    bases=[{x:470,y:1600,team:0,hp:100,maxHp:100,name:'HOME NEST',r:58},{x:4260,y:2580,team:1,hp:100,maxHp:100,name:'RIVAL NEST',r:58}];
    if(mode==='ffa') bases.push({x:2420,y:560,team:2,hp:100,maxHp:100,name:'WILD NEST',r:50});
    loot=[];builds=[];shots=[];particles=[];score=0;gatherCount=0;elapsed=0;timerLeft=0;inventory.wood=8;inventory.metal=4;inventory.seeds=4;targetBase=bases.find(b=>b.team===1);over=false;
    // Guaranteed starter haul and dense resources across six broad regions.
    spawnLoot(570,1600,'wood');spawnLoot(598,1635,'metal');spawnLoot(602,1560,'seeds');
    for(let i=0;i<180;i++){const region=i%6;const bx=[650,1450,2380,3340,3980,2680][region];const by=[900,2150,1450,680,3080,2720][region];spawnLoot(clamp(rand(bx-420,bx+420),100,W-100),clamp(rand(by-380,by+380),100,H-100),['wood','metal','seeds'][Math.floor(Math.random()*3)])}
    for(let i=0;i<50;i++){const bx=rand(180,W-180),by=rand(180,H-180);spawnLoot(bx,by,Math.random()<.58?'wood':'seeds')}
    for(let i=0;i<10;i++)spawnLoot(rand(520,4270),rand(400,2700),'metal');
    syncHUD();
  };
  function spawnLoot(x,y,type){loot.push({x,y,type,amount:type==='wood'?3:type==='metal'?2:2,phase:rand(0,7),taken:false})}
  function notify(message){const el=$('#toast');el.textContent=message;el.classList.add('show');toastTimer=2.2}
  function syncHUD(){
    $('#wood-count').textContent=inventory.wood;$('#metal-count').textContent=inventory.metal;$('#seed-count').textContent=inventory.seeds;
    const home=bases[0], enemy=bases[1]; if(!home||!enemy)return;
    $('#home-health').textContent=Math.ceil(home.hp);$('#enemy-health').textContent=Math.ceil(enemy.hp);
    $('#home-bar').style.width=clamp(home.hp/home.maxHp*100,0,100)+'%';$('#enemy-bar').style.width=clamp(enemy.hp/enemy.maxHp*100,0,100)+'%';
    $('#squad-list').innerHTML=ducks.filter(d=>d.team===0).map(d=>`<div class="duck-row"><div class="avatar ${d===player?'you':'buddy'}">🦆</div><div class="duck-info"><b>${d.name}${d===player?' (YOU)':''}</b><small>${d.hp<=0?'DOWN':d===player?'NEST BUILDER':'FLOCKMATE'}</small></div><i class="duck-status" style="background:${d.hp<=0?'#f08070':'#a9d969'}"></i></div>`).join('');
  }
  function resizeModeLabel(){ $('#match-label').textContent=(mode==='solo'?'SOLO SCRAMBLE':mode==='duo'?'QUACKDOWN · 2v2':'FOUR-WAY FRENZY'); }
  function startGame(){createDucks();started=true;paused=false;$('#start-modal').classList.add('hidden');$('#pause-modal').classList.add('hidden');$('#end-modal').classList.add('hidden');resizeModeLabel();notify('Find the field haul and build your way to victory!')}
  function endGame(won){if(over)return;over=true;paused=true;$('#end-emblem').textContent=won?'🏆':'🪶';$('#end-kicker').textContent=won?'POND CHAMPIONS':'THE FLOCK FLEW';$('#end-title').textContent=won?'Nest secured!':'Your nest needs a little work.';$('#end-copy').textContent=won?'The rival flock has flown the coop. Fine work, feathered friend.':'The rival flock took the nest this time. Fancy a rematch?';$('#end-modal').classList.remove('hidden')}
  function setBuild(kind){selectedBuild=kind;$$('.build-button').forEach(b=>b.classList.toggle('selected',b.dataset.build===kind));notify(`${buildNames[kind]} selected — click nearby ground to place`)}
  function collectItem(item){if(!item||item.taken)return false;item.taken=true;inventory[item.type]+=item.amount;gatherCount++;score+=item.amount;for(let i=0;i<7;i++)particles.push({x:item.x,y:item.y,vx:rand(-45,45),vy:rand(-70,-15),life:.7,max:.7,color:item.type==='wood'?'#e7c47c':item.type==='metal'?'#b9d1c1':'#d5ef80'});notify(`+${item.amount} ${item.type==='wood'?'wood':item.type==='metal'?'scrap':'seeds'} — nice haul!`);syncHUD();return true}
  function gather(){if(!player||player.hp<=0)return;const item=loot.filter(x=>!x.taken&&dist(player,x)<100).sort((a,b)=>dist(player,a)-dist(player,b))[0];if(!item){notify('No field haul nearby — waddle toward the little bundles!');return}collectItem(item)}
  function canAfford(kind){const c=costs[kind];return inventory.wood>=c.wood&&inventory.metal>=c.metal&&inventory.seeds>=c.seeds}
  function placeBuild(wx,wy){if(!canAfford(selectedBuild)){notify('Not enough supplies for that build.');return}if(Math.hypot(wx-player.x,wy-player.y)>245){notify('That spot is too far away — waddle closer.');return}if(bases.some(b=>Math.hypot(b.x-wx,b.y-wy)<90)||builds.some(b=>Math.hypot(b.x-wx,b.y-wy)<50)){notify('That spot is a little crowded.');return}if(wy<100||wy>H-75){notify('Build on the meadow, not the pond edge.');return}const c=costs[selectedBuild];inventory.wood-=c.wood;inventory.metal-=c.metal;inventory.seeds-=c.seeds;builds.push({x:wx,y:wy,rotation:buildRotation,type:selectedBuild,team:0,hp:selectedBuild==='wall'?55:65,maxHp:selectedBuild==='wall'?55:65,attack:0});score+=5;syncHUD();notify(`${buildNames[selectedBuild]} built! Your nest is looking sturdy. (${Math.round(buildRotation*180/Math.PI)}°)`)}
  function shoot(from,to,team,damage=8,speed=480,target=null){const dx=to.x-from.x,dy=to.y-from.y,angle=Math.atan2(dy,dx);shots.push({x:from.x,y:from.y,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,team,damage,speed,target,life:Math.hypot(dx,dy)/speed+.5})}
  function attackAt(wx,wy){if(!player||player.hp<=0)return;let enemy=bases.filter(b=>b.team!==0).sort((a,b)=>Math.hypot(a.x-wx,a.y-wy)-Math.hypot(b.x-wx,b.y-wy))[0];if(enemy&&Math.hypot(enemy.x-wx,enemy.y-wy)<105){targetBase=enemy;shoot(player,{x:enemy.x+rand(-14,14),y:enemy.y+rand(-14,14)},0,8,590);player.attack=.25;return}const foe=ducks.filter(d=>d.team!==0&&d.hp>0).sort((a,b)=>Math.hypot(a.x-wx,a.y-wy)-Math.hypot(b.x-wx,b.y-wy))[0];if(foe&&Math.hypot(foe.x-wx,foe.y-wy)<100){shoot(player,foe,0,18,650,foe);player.attack=.25;return}shoot(player,{x:wx,y:wy},0,7,570);player.attack=.25}
  function attackNearest(){if(!player||player.hp<=0)return;const foe=ducks.filter(d=>d.team!==0&&d.hp>0).sort((a,b)=>dist(player,a)-dist(player,b))[0];if(foe){targetBase=null;shoot(player,foe,0,18,650,foe);player.attack=.25}else attackAt(targetBase?.x??bases[1].x,targetBase?.y??bases[1].y)}
  function screenToWorld(sx,sy){const cam=camera();return{x:sx-cam.x,y:sy-cam.y}}
  function camera(){return{x:clamp(vw/2-player.x,Math.min(-10,vw-W+10),-10),y:clamp(vh/2-player.y,Math.min(-8,vh-H+8),-8)}}
  function onPointer(e){const r=canvas.getBoundingClientRect();pointer.x=e.clientX-r.left;pointer.y=e.clientY-r.top;if(!started||paused||over||e.button!==2)return;const p=screenToWorld(pointer.x,pointer.y);attackAt(p.x,p.y)}
  canvas.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'){pointer.x=e.clientX;pointer.y=e.clientY;return}onPointer(e)});canvas.addEventListener('contextmenu',e=>e.preventDefault());
  addEventListener('keydown',e=>{const k=e.key.toLowerCase();keys[k]=true;if([' ','arrowup','arrowdown','arrowleft','arrowright'].includes(k))e.preventDefault();if(!started)return;if(k==='e')gather();if(k==='1')setBuild('wall');if(k==='2')setBuild('turret');if(k==='3')setBuild('decoy');if(k==='r'||k==='q'){const direction=k==='r'?1:-1;buildRotation=(buildRotation+direction*Math.PI/4)%(Math.PI*2);if(buildRotation<0)buildRotation+=Math.PI*2;notify(`Build rotated ${Math.round(buildRotation*180/Math.PI)}°`)}if(k===' '&&!paused){attackNearest()}if(k==='escape'||k==='p'){if(!over)togglePause()} });addEventListener('keyup',e=>keys[e.key.toLowerCase()]=false);
  function togglePause(){if(!started)return;paused=!paused;$('#pause-modal').classList.toggle('hidden',!paused)}
  $('#play-button').onclick=startGame;$('#rematch-button').onclick=startGame;$('#resume-button').onclick=togglePause;$('#pause-btn').onclick=togglePause;$('#help-btn').onclick=()=>$('#help-modal').classList.remove('hidden');$$('[data-close]').forEach(b=>b.onclick=()=>$('#'+b.dataset.close).classList.add('hidden'));$('#sound-btn').onclick=()=>{audioOn=!audioOn;$('#sound-btn').style.color=audioOn?'#d4f271':'';notify(audioOn?'Quack sounds on!':'Sound turned off')};$$('.mode-option').forEach(b=>b.onclick=()=>{$$('.mode-option').forEach(x=>x.classList.toggle('active',x===b));mode=b.dataset.mode;resizeModeLabel()});$$('.build-button').forEach(b=>b.onclick=()=>setBuild(b.dataset.build));
  $('#copy-code').onclick=async()=>{try{await navigator.clipboard.writeText(inviteCode);notify('Invite code copied: '+inviteCode)}catch{notify('Invite code: '+inviteCode)}};$('#party-btn').onclick=async()=>{try{await navigator.clipboard.writeText(inviteCode);notify('Invite code copied: '+inviteCode+' — share it with your flock!')}catch{notify('Share your invite code: '+inviteCode)}};
  $('#attack-tip').onclick=()=>{if(started)attackNearest()};$('#mobile-attack').onclick=()=>{if(started)attackNearest()};$('#mobile-gather').onclick=gather;
  const touchState={};$$('.dpad button').forEach(btn=>{const d=btn.dataset.dir;const map={up:'w',down:'s',left:'a',right:'d'};const set=(v,e)=>{e.preventDefault();keys[map[d]]=v};btn.addEventListener('pointerdown',e=>{touchState[d]=true;set(true,e)});['pointerup','pointercancel','pointerleave'].forEach(ev=>btn.addEventListener(ev,e=>{touchState[d]=false;set(false,e)}))});
  function drawDuck(d,t){if(d.hp<=0)return;const moving=d.moving||false;const phase=t*(d.walkRate||9)+d.walkPhase||0;const walk=moving?Math.sin(phase)*2.8:0;const height=moving?7+Math.max(0,Math.sin(phase))*1.8:7;const wingSway=moving?Math.sin(phase+1.1)*3.2:0;ctx.save();ctx.translate(d.x,d.y);ctx.scale(d.face||1,1);ctx.globalAlpha=d.invuln>0&&Math.floor(t*14)%2===0?.55:1;
    // soft contact shadow and raised 3D stance
    ctx.fillStyle='#17251b66';ctx.beginPath();ctx.ellipse(4,16,21,8,-.05,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle='#d77936';ctx.lineWidth=3.2;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(-5,11-height*.1);ctx.lineTo(-7+walk,16);ctx.moveTo(6,10-height*.1);ctx.lineTo(7-walk,15);ctx.stroke();
    // dark lower body creates visible depth beneath the feathers
    ctx.fillStyle=d.team===0?'#9e6f32':'#9a5848';ctx.beginPath();ctx.ellipse(0,5-height*.12,17,12,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=d.color;ctx.beginPath();ctx.ellipse(0,-1-height*.18,16,12,-.07,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#fff0c1';ctx.beginPath();ctx.ellipse(2,4-height*.12,8,6,-.06,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#ffffff30';ctx.beginPath();ctx.ellipse(-5,-6-height*.18,7+Math.abs(wingSway)*.12,3,-.5,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=d.color;ctx.beginPath();ctx.ellipse(5,-10-height*.24,10,10,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#655c32';ctx.beginPath();ctx.ellipse(4,-16-height*.24,8,3,-.12,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#e87538';ctx.beginPath();ctx.moveTo(12,-8-height*.24);ctx.lineTo(24,-5-height*.24);ctx.lineTo(12,-1-height*.24);ctx.closePath();ctx.fill();
    ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(8,-12-height*.24,3.3,0,Math.PI*2);ctx.fill();ctx.fillStyle='#253326';ctx.beginPath();ctx.arc(9,-12-height*.24,1.4,0,Math.PI*2);ctx.fill();
    if(d===player){ctx.strokeStyle='#f0f59d';ctx.lineWidth=2;ctx.beginPath();ctx.ellipse(0,-1,19,16,0,0,Math.PI*2);ctx.stroke();ctx.strokeStyle='#d4f27155';ctx.lineWidth=5;ctx.beginPath();ctx.ellipse(0,2,24,18,0,0,Math.PI*2);ctx.stroke()}
    if(d.hp<d.maxHp){ctx.fillStyle='#152218';ctx.fillRect(-14,-28-height*.24,28,3);ctx.fillStyle=d.team===0?'#c9ee75':'#f48470';ctx.fillRect(-14,-28-height*.24,28*Math.max(0,d.hp/d.maxHp),3)}
    ctx.restore();ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='9px DM Mono,monospace';ctx.shadowColor='#17251d';ctx.shadowBlur=4;ctx.fillText(d.name,d.x,d.y-34-height*.24);ctx.shadowBlur=0;
  }
  function drawBase(b,t){ctx.save();ctx.translate(b.x,b.y);const friendly=b.team===0;ctx.fillStyle='#17251b66';ctx.beginPath();ctx.ellipse(12,25,82,38,-.12,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=friendly?'#725638':'#70433a';ctx.beginPath();ctx.ellipse(0,8,64,43,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=friendly?'#b08a54':'#a75b4b';ctx.beginPath();ctx.ellipse(0,3,63,38,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=friendly?'#dec188':'#d48670';ctx.beginPath();ctx.ellipse(0,-8,50,29,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#ffffff30';ctx.beginPath();ctx.ellipse(-18,-18,24,7,-.3,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=friendly?'#856541':'#82493e';ctx.beginPath();ctx.moveTo(-49,-18);ctx.lineTo(-5,-62);ctx.lineTo(49,-18);ctx.lineTo(49,-8);ctx.lineTo(0,-47);ctx.lineTo(-49,-8);ctx.closePath();ctx.fill();
    ctx.fillStyle=friendly?'#bd9455':'#bd6755';ctx.beginPath();ctx.moveTo(-35,-20);ctx.lineTo(0,-53);ctx.lineTo(35,-20);ctx.closePath();ctx.fill();
    ctx.fillStyle='#4b372a';ctx.beginPath();ctx.moveTo(-16,9);ctx.lineTo(-16,31);ctx.quadraticCurveTo(0,38,16,31);ctx.lineTo(16,9);ctx.quadraticCurveTo(0,-3,-16,9);ctx.fill();
    ctx.fillStyle='#f6e8ad';ctx.beginPath();ctx.arc(0,-10,8+Math.sin(t*3)*1,0,Math.PI*2);ctx.fill();ctx.fillStyle='#f3f1cd';ctx.beginPath();ctx.arc(0,-10,3,0,Math.PI*2);ctx.fill();
    if(friendly){ctx.fillStyle='#d7ed7e';ctx.fillRect(-3,-82,6,28);ctx.fillStyle='#d7ed7e';ctx.beginPath();ctx.moveTo(3,-81);ctx.lineTo(28,-74);ctx.lineTo(3,-65);ctx.closePath();ctx.fill()}else{ctx.fillStyle='#f38670';ctx.fillRect(-3,-82,6,28);ctx.fillStyle='#f38670';ctx.beginPath();ctx.moveTo(3,-81);ctx.lineTo(28,-74);ctx.lineTo(3,-65);ctx.closePath();ctx.fill()}
    ctx.restore();
    ctx.fillStyle='#17291f';ctx.fillRect(b.x-35,b.y+53,70,7);ctx.fillStyle=friendly?'#d4f271':'#f28270';ctx.fillRect(b.x-34,b.y+54,68*Math.max(0,b.hp/b.maxHp),5);
    ctx.textAlign='center';ctx.fillStyle='#f6f2dd';ctx.font='10px DM Mono,monospace';ctx.shadowColor='#17251d';ctx.shadowBlur=4;ctx.fillText(b.name,b.x,b.y+78);ctx.shadowBlur=0;
  }
  function drawBuild(b,t){ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.rotation||0);ctx.fillStyle='#18241b66';ctx.beginPath();ctx.ellipse(8,11,b.type==='wall'?28:24,10,-.08,0,Math.PI*2);ctx.fill();
    if(b.type==='wall'){ctx.fillStyle='#654b32';ctx.fillRect(-24,-8,48,18);ctx.fillStyle='#8c6842';ctx.fillRect(-22,-18,44,27);ctx.fillStyle='#bd9865';ctx.fillRect(-22,-18,44,5);ctx.fillStyle='#d7b97e';for(let i=-16;i<22;i+=12){ctx.fillRect(i,-13,4,22);ctx.fillStyle='#efcf90';ctx.fillRect(i,-12,1,18);ctx.fillStyle='#d7b97e'}ctx.fillStyle='#77593b';ctx.fillRect(-22,9,44,5)}
    else if(b.type==='turret'){ctx.fillStyle='#3d4e47';ctx.beginPath();ctx.ellipse(5,6,20,9,0,0,Math.PI*2);ctx.fill();ctx.fillStyle='#53706a';ctx.beginPath();ctx.ellipse(0,-5,18,15,0,0,Math.PI*2);ctx.fill();ctx.fillStyle='#91b9aa';ctx.beginPath();ctx.arc(0,-10,12,0,Math.PI*2);ctx.fill();ctx.fillStyle='#344942';ctx.fillRect(4,-15,22,8);ctx.fillStyle='#26382f';ctx.fillRect(20,-15,7,8);ctx.fillStyle='#d4ed9a';ctx.beginPath();ctx.arc(-3,-11,3,0,Math.PI*2);ctx.fill()}
    else{ctx.fillStyle='#9f7649';ctx.beginPath();ctx.ellipse(5,8,17,7,0,0,Math.PI*2);ctx.fill();ctx.fillStyle='#dbd492';ctx.beginPath();ctx.ellipse(0,-5,13,16,0,0,Math.PI*2);ctx.fill();ctx.fillStyle='#f1eeb3';ctx.beginPath();ctx.ellipse(-5,-10,5,8,-.4,0,Math.PI*2);ctx.fill();ctx.fillStyle='#c37e48';ctx.beginPath();ctx.arc(5,-14,9,0,Math.PI*2);ctx.fill();ctx.fillStyle='#f3b35d';ctx.beginPath();ctx.moveTo(11,-13);ctx.lineTo(20,-9);ctx.lineTo(11,-6);ctx.fill();ctx.fillStyle='#3c4933';ctx.fillRect(-9,10,18,3)}
    if(b.hp<b.maxHp){ctx.fillStyle='#1c271e';ctx.fillRect(-15,-31,30,3);ctx.fillStyle='#cbe67c';ctx.fillRect(-15,-31,30*b.hp/b.maxHp,3)}ctx.restore();
  }
  function drawLoot(item,t){if(item.taken)return;const bob=Math.sin(t*3+item.phase)*2.5;ctx.save();ctx.translate(item.x,item.y+bob);ctx.fillStyle='#25321e66';ctx.beginPath();ctx.ellipse(5,10,15,6,-.08,0,Math.PI*2);ctx.fill();if(item.type==='wood'){ctx.rotate(-.27);ctx.fillStyle='#806039';ctx.fillRect(-10,-5,21,9);ctx.fillStyle='#bd945b';ctx.fillRect(-10,-8,21,5);ctx.fillStyle='#dfbf81';ctx.fillRect(-7,-8,3,12);ctx.fillStyle='#60472d';ctx.fillRect(-10,4,21,3)}else if(item.type==='metal'){ctx.fillStyle='#637c72';ctx.beginPath();ctx.moveTo(-9,5);ctx.lineTo(-8,-5);ctx.lineTo(0,-10);ctx.lineTo(9,-5);ctx.lineTo(7,5);ctx.lineTo(-2,8);ctx.closePath();ctx.fill();ctx.fillStyle='#809e91';ctx.beginPath();ctx.moveTo(-9,-5);ctx.lineTo(0,-10);ctx.lineTo(9,-5);ctx.lineTo(0,-1);ctx.closePath();ctx.fill();ctx.fillStyle='#d0dcc4';ctx.fillRect(-4,-5,6,2)}else{ctx.fillStyle='#899c50';ctx.beginPath();ctx.ellipse(0,2,5,8,.35,0,Math.PI*2);ctx.fill();ctx.beginPath();ctx.ellipse(-7,4,4,7,-.5,0,Math.PI*2);ctx.fill();ctx.beginPath();ctx.ellipse(7,4,4,7,.5,0,Math.PI*2);ctx.fill();ctx.fillStyle='#dbe88a';ctx.beginPath();ctx.ellipse(-1,-2,5,7,.35,0,Math.PI*2);ctx.fill();ctx.fillStyle='#eed98b';ctx.beginPath();ctx.arc(0,-3,2,0,Math.PI*2);ctx.fill()}ctx.restore();}
  function drawGround(t){ctx.fillStyle='#788d5e';ctx.fillRect(0,0,W,H);
    // Large-world landmarks: ponds, meadow regions, and old-growth islands.
    ctx.fillStyle='#5f7f73';ctx.beginPath();ctx.ellipse(820,620,520,240,-.18,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#a9b987';ctx.lineWidth=18;ctx.beginPath();ctx.ellipse(820,620,520,240,-.18,0,Math.PI*2);ctx.stroke();
    ctx.fillStyle='#5d7d87';ctx.beginPath();ctx.ellipse(3580,2050,620,300,.24,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#b1b78b';ctx.lineWidth=20;ctx.beginPath();ctx.ellipse(3580,2050,620,300,.24,0,Math.PI*2);ctx.stroke();
    ctx.fillStyle='#667e58';ctx.beginPath();ctx.ellipse(2360,2780,700,360,.08,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#91a96e22';ctx.beginPath();ctx.ellipse(2400,1600,820,520,0,0,Math.PI*2);ctx.fill();
    // subtle 3D top-view shading: light from upper-left
    const grd=ctx.createLinearGradient(0,0,W,H);grd.addColorStop(0,'#91a87538');grd.addColorStop(.48,'#78905f00');grd.addColorStop(1,'#3f55353f');ctx.fillStyle=grd;ctx.fillRect(0,0,W,H);
    ctx.save();ctx.strokeStyle='#b7ca8940';ctx.lineWidth=1;for(let x=0;x<W;x+=80){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x-420,H);ctx.stroke()}ctx.restore();
    // meadow patches and color variation
    for(let i=0;i<45;i++){const x=((i*371+71)%W),y=((i*197+139)%H);ctx.fillStyle=i%3===0?'#87996a22':'#536e4c15';ctx.beginPath();ctx.ellipse(x,y,randSeed(i,40,130),randSeed(i+3,18,64),.25,0,7);ctx.fill()}
    // Cross-country waddleway connecting the distant nests and settlements.
    ctx.fillStyle='#b2a072';ctx.beginPath();ctx.moveTo(470,1535);ctx.bezierCurveTo(1250,1380,1700,1800,2400,1600);ctx.bezierCurveTo(3000,1420,3580,2350,4260,2515);ctx.lineTo(4260,2645);ctx.bezierCurveTo(3540,2480,2980,1560,2400,1680);ctx.bezierCurveTo(1700,1880,1250,1460,470,1670);ctx.closePath();ctx.fill();ctx.fillStyle='#c2b184';ctx.globalAlpha=.42;ctx.beginPath();ctx.moveTo(470,1580);ctx.bezierCurveTo(1250,1430,1700,1840,2400,1640);ctx.bezierCurveTo(3000,1470,3580,2390,4260,2560);ctx.lineTo(4260,2590);ctx.bezierCurveTo(3540,2520,2980,1510,2400,1660);ctx.bezierCurveTo(1700,1860,1250,1450,470,1620);ctx.closePath();ctx.fill();ctx.globalAlpha=1;
    // pond corner
    ctx.fillStyle='#718d78';ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(260,0);ctx.bezierCurveTo(340,80,265,215,320,280);ctx.bezierCurveTo(250,380,128,303,0,362);ctx.closePath();ctx.fill();ctx.strokeStyle='#b4c092';ctx.lineWidth=9;ctx.beginPath();ctx.moveTo(260,0);ctx.bezierCurveTo(340,80,265,215,320,280);ctx.bezierCurveTo(250,380,128,303,0,362);ctx.stroke();
    ctx.fillStyle='#678493';ctx.beginPath();ctx.moveTo(W,0);ctx.lineTo(W-235,0);ctx.bezierCurveTo(W-335,130,W-190,235,W-295,340);ctx.bezierCurveTo(W-190,405,W-100,333,W,390);ctx.closePath();ctx.fill();ctx.strokeStyle='#b4c092';ctx.lineWidth=9;ctx.beginPath();ctx.moveTo(W-235,0);ctx.bezierCurveTo(W-335,130,W-190,235,W-295,340);ctx.bezierCurveTo(W-190,405,W-100,333,W,390);ctx.stroke();
    // patches of grass clumps
    for(let i=0;i<220;i++){const x=(i*173+31)%W,y=(i*283+84)%H;if((x<335&&y<375)||(x>W-340&&y<400))continue;const s=randSeed(i+4,2,6);ctx.strokeStyle=i%2?'#435d4538':'#d0cb8a36';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-s,y-s*1.8);ctx.moveTo(x,y);ctx.lineTo(x+s,y-s*1.3);ctx.stroke()}
    // decorative flowers
    for(let i=0;i<24;i++){let x=(i*239+89)%W,y=(i*347+97)%H;if(Math.abs(y-530)<80)continue;ctx.fillStyle=i%2?'#e6d18b':'#e5e5bb';ctx.beginPath();ctx.arc(x,y,1.7,0,7);ctx.fill()}
    // soft border
    ctx.strokeStyle='#d3c99499';ctx.lineWidth=12;ctx.strokeRect(10,10,W-20,H-20);
  }
  function randSeed(n,a,b){let v=Math.sin(n*127.1+311.7)*43758.5453;v-=Math.floor(v);return a+v*(b-a)}
  function drawWorld(t){const cam=camera();ctx.save();ctx.translate(cam.x,cam.y);drawGround(t);
    // boundary stakes mark the far frontier
    for(let i=0;i<70;i++){let x=i*(W/69);ctx.fillStyle='#664f37';ctx.fillRect(x,14,5,15);ctx.fillRect(x,H-28,5,15)}
    for(let i=0;i<47;i++){let y=i*(H/46);ctx.fillStyle='#664f37';ctx.fillRect(14,y,15,5);ctx.fillRect(W-29,y,15,5)}
    // map labels
    ctx.font='11px DM Mono,monospace';ctx.textAlign='center';ctx.fillStyle='#e8e2c38a';ctx.fillText('MALLARD MEADOWS',520,1530);ctx.fillText('WADDLEWAY CROSSING',2400,1550);ctx.fillText('THE DEEP REEDS',3580,1980);ctx.fillText('RIVAL LOWLANDS',4260,2510);ctx.fillText('OLD PINE GROVE',2360,2740);
    loot.forEach(x=>drawLoot(x,t));builds.forEach(x=>drawBuild(x,t));bases.forEach(b=>drawBase(b,t));
    ducks.filter(d=>d.team!==0).forEach(d=>drawDuck(d,t));ducks.filter(d=>d.team===0).forEach(d=>drawDuck(d,t));
    shots.forEach(s=>{ctx.fillStyle=s.team===0?'#fff5b2':'#ffb27b';ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=14;ctx.beginPath();ctx.ellipse(s.x,s.y-5,5,3.2,.3,0,7);ctx.fill();ctx.fillStyle='#ffffffaa';ctx.beginPath();ctx.arc(s.x-1,s.y-6,1.4,0,7);ctx.fill();ctx.shadowBlur=0});
    particles.forEach(p=>{ctx.globalAlpha=clamp(p.life/p.max,0,1);ctx.fillStyle=p.color;ctx.beginPath();ctx.arc(p.x,p.y,2.4,0,7);ctx.fill();ctx.globalAlpha=1});
    // build preview ghost
    if(started&&!paused&&canAfford(selectedBuild)){const p=screenToWorld(pointer.x,pointer.y);if(Math.hypot(p.x-player.x,p.y-player.y)<245){ctx.globalAlpha=.42;drawBuild({x:p.x,y:p.y,rotation:buildRotation,type:selectedBuild,hp:1,maxHp:1},t);ctx.globalAlpha=1}}
    ctx.restore();
  }
  function update(dt,t){if(!started||paused||over)return;elapsed+=dt;timerLeft=0;
    const worldMinutes=Math.floor(elapsed/60),worldSeconds=Math.floor(elapsed%60);$('#timer').textContent=`EXPLORE · ${String(worldMinutes).padStart(2,'0')}:${String(worldSeconds).padStart(2,'0')}`;
    const dx=(keys.d||keys.arrowright?1:0)-(keys.a||keys.arrowleft?1:0),dy=(keys.s||keys.arrowdown?1:0)-(keys.w||keys.arrowup?1:0);let mx=dx+moveTouch.x,my=dy+moveTouch.y;const len=Math.hypot(mx,my)||1;if(mx||my){player.x=clamp(player.x+mx/len*player.speed*dt,45,W-45);player.y=clamp(player.y+my/len*player.speed*dt,90,H-45);player.moving=true;if(mx)player.face=mx>0?1:-1}else{player.moving=false}
    player.attack=Math.max(0,player.attack-dt);if(player.invuln>0)player.invuln-=dt;
    if(keys[' ']&&player.attack<=0){attackNearest()}
    // AI flocks forage, then pressure the opponent
    for(const d of ducks){if(!d.ai||d.hp<=0)continue;d.attack-=dt;if(d.invuln>0)d.invuln-=dt;
      if(d.role==='gather'){let item=d.target;if(!item||item.taken||dist(d,item)<18){item=loot.filter(x=>!x.taken&&Math.abs(x.x-d.x)<360).sort((a,b)=>dist(d,a)-dist(d,b))[0];d.target=item;if(!item||Math.random()<.025)d.role='attack'}if(item){moveAI(d,item,dt);if(dist(d,item)<23){item.taken=true;if(d.team===0){inventory[item.type]+=item.amount;gatherCount++;syncHUD()}else{d.reserves=(d.reserves||0)+item.amount}d.target=null;if(Math.random()<.55)d.role='attack'}}}
      if(d.role==='attack'){const b=d.team===0?bases.find(x=>x.team!==0):bases[0];if(!b)continue;moveAI(d,b,dt);if(dist(d,b)<190&&d.attack<=0){shoot(d,{x:b.x+rand(-20,20),y:b.y+rand(-20,20)},d.team,5,340);d.attack=1.35}}
      if(d.hp<d.maxHp&&Math.random()<dt*.018)d.hp=Math.min(d.maxHp,d.hp+1);
    }
    // Enemy nest repairs/builds and sends its flock across the open world
    if(elapsed>34&&elapsed%21<dt){const b=bases[1];if(b.hp<94){b.hp=Math.min(100,b.hp+3);notify('Rival flock patched up their nest!')}else if(Math.random()<.7){builds.push({x:b.x+rand(-100,100),y:b.y+rand(-90,90),type:'turret',team:1,hp:56,maxHp:56,attack:0})}}
    // Turrets find nearby enemies
    for(const b of builds){if(b.type!=='turret'||b.hp<=0)continue;b.attack-=dt;const foe=ducks.filter(d=>d.hp>0&&d.team!==b.team&&dist(d,b)<250).sort((a,c)=>dist(a,b)-dist(c,b))[0];if(foe&&b.attack<=0){shoot(b,foe,b.team,12,440);b.attack=1.2}}
    for(const s of shots){if(s.target?.hp>0){const angle=Math.atan2(s.target.y-s.y,s.target.x-s.x);s.vx=Math.cos(angle)*s.speed;s.vy=Math.sin(angle)*s.speed}s.x+=s.vx*dt;s.y+=s.vy*dt;s.life-=dt;if(s.x<0||s.x>W||s.y<0||s.y>H)s.life=0;
      // Collision with opposing ducks
      const victim=ducks.find(d=>d.hp>0&&d.team!==s.team&&Math.hypot(d.x-s.x,d.y-s.y)<d.rad+5);if(victim){victim.hp-=s.damage;s.life=0;if(victim===player)victim.invuln=.6;if(victim.hp<=0){score+=10;victim.hp=0;if(victim.team!==0){spawnLoot(victim.x-12,victim.y,'wood');spawnLoot(victim.x+12,victim.y,'metal');notify(`${victim.name} is out! Collect the dropped wood and scrap.`)}if(victim===player){setTimeout(()=>{if(player.hp<=0){player.hp=35;player.x=220;player.y=520;notify('Back in the pond! Protect the home nest.')}},900)}syncHUD()}}
      if(s.life>0){const base=bases.find(b=>b.team!==s.team&&Math.hypot(b.x-s.x,b.y-s.y)<b.r+5);if(base){base.hp-=s.damage;s.life=0;if(s.team===0)score+=s.damage;if(base.hp<=0){base.hp=0;syncHUD();endGame(base.team!==0)}}}
      if(s.life>0){const structure=builds.find(b=>b.team!==s.team&&Math.hypot(b.x-s.x,b.y-s.y)<24);if(structure){structure.hp-=s.damage;s.life=0}}
    }
    shots=shots.filter(s=>s.life>0);for(const p of particles){p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt}particles=particles.filter(p=>p.life>0);
    // Ambient duck attacks if approaching their target, otherwise help protect home
    if(elapsed>45&&elapsed%8<dt){for(const d of ducks.filter(x=>x.team===1&&x.role==='gather'))if(Math.random()<.5)d.role='attack'}
    // Open-world mode has no match countdown or automatic match loss.
    if(toastTimer>0){toastTimer-=dt;if(toastTimer<=0)$('#toast').classList.remove('show')}
    const near=loot.filter(x=>!x.taken&&dist(player,x)<100).sort((a,b)=>dist(player,a)-dist(player,b))[0];$('#nearby-prompt').textContent=near?`E  PICK UP ${near.type.toUpperCase()}  +${near.amount}`:'';
    if(Math.floor(elapsed*3)!==Math.floor((elapsed-dt)*3))syncHUD();
  }
  function moveAI(d,target,dt){if(!target){d.moving=false;return}const dx=target.x-d.x,dy=target.y-d.y,l=Math.hypot(dx,dy);if(l<20){d.moving=false;return}d.moving=true;const speed=d.speed*(d.role==='gather'?.9:1);d.x=clamp(d.x+dx/l*speed*dt,45,W-45);d.y=clamp(d.y+dy/l*speed*dt,85,H-45);if(dx)d.face=dx>0?1:-1}
  function frame(now){const t=now/1000,dt=Math.min(.04,(now-last)/1000||0);last=now;update(dt,t);drawWorld(t);requestAnimationFrame(frame)}requestAnimationFrame(frame);
  // Canvas clicks: build placement is intentionally explicit via the selected card; attack with the right mouse button or space.
  canvas.addEventListener('click',e=>{if(!started||paused||over)return;const r=canvas.getBoundingClientRect();const p=screenToWorld(e.clientX-r.left,e.clientY-r.top);const clickedLoot=loot.filter(x=>!x.taken&&Math.hypot(x.x-p.x,x.y-p.y)<28).sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y))[0];if(clickedLoot){if(dist(player,clickedLoot)<120)collectItem(clickedLoot);else notify('Waddle closer to pick up that bundle!');return}const aimed=bases.filter(b=>b.team!==0&&Math.hypot(b.x-p.x,b.y-p.y)<105)[0];const foe=ducks.find(d=>d.team!==0&&d.hp>0&&Math.hypot(d.x-p.x,d.y-p.y)<42);if(aimed||foe){attackAt(p.x,p.y)}else{placeBuild(p.x,p.y)}});
  canvas.addEventListener('pointermove',e=>{const r=canvas.getBoundingClientRect();pointer.x=e.clientX-r.left;pointer.y=e.clientY-r.top});
  // Keyboard descriptions remain interactive on touch screens too.
  $('#mobile-gather').addEventListener('touchstart',e=>e.preventDefault(),{passive:false});
  createDucks();paused=true;resizeModeLabel();
})();
