// The Google Cast media channel handles play/pause/seek and the current item.
// Custom requests carry only timing references, session control and gains.
(() => {
  'use strict';
  const NS='urn:x-cast:com.henning.jamsession.stage.v1';
  const video=document.getElementById('movie');
  const stage=new JamStage(document.getElementById('stage'));
  const welcome=window.JamTvWelcome ? new JamTvWelcome(document) : null;
  const badge=window.JamTvBadge ? new JamTvBadge(document) : null;
  const soon=window.JamTvSoon ? new JamTvSoon(document,video) : null;
  if (!window.cast || !window.cast.framework) return;
  const caf=window.cast.framework;
  const context=caf.CastReceiverContext.getInstance();
  const manager=context.getPlayerManager();
  let active=null, inactive, resting, between, host='';
  // With nothing loaded for a moment (the TV starts, a song ends or stops), the opening plays.
  // A new song loads within this moment, so a song change never flashes it. Nor does it play
  // while the card names the song that comes next.
  function rest() {
    if (!welcome) return;
    clearTimeout(resting);
    resting=setTimeout(()=>{ if (!active && welcome && !(soon && soon.on)) welcome.opening(); },1500);
  }
  // Songs without a break. The phone names the next one on a card before the song ends:
  // {type:'soon', singer, title, artist}, or no title to take the card off. It carries only display
  // text and never controls playback. When the song ends or is stopped with the card on, the card and
  // the last picture stay until the next song plays. A song that doesn't come within WAIT is given up.
  const WAIT=15000;
  function bridge() {
    if (!soon || !soon.on) return;
    soon.keep();
    clearTimeout(between);
    between=setTimeout(()=>{
      if (active && document.body.dataset.playback==='playing') return;
      unbridge();
    },WAIT);
  }
  function unbridge() {
    if (!soon) return;
    clearTimeout(between);
    soon.hide();soon.release();
    if (!active) rest();
  }
  function playback(state) {
    if (document.body.dataset.playback===state) return;
    document.body.dataset.playback=state;
    idle();
  }
  // Close after a while without playback: an hour while a phone is connected, so the TV
  // waits between songs and singers, otherwise 5 minutes idle or 20 minutes paused.
  function idle(event) {
    // The party ends with its phone, also in the middle of a song.
    if (badge && event && event.type===caf.system.EventType.SENDER_DISCONNECTED && event.senderId===host) badge.hide();
    clearTimeout(inactive);
    const state=document.body.dataset.playback;
    if (state==='playing') return;
    // A sender that has just left can still be listed.
    const gone=event && event.type===caf.system.EventType.SENDER_DISCONNECTED ? event.senderId : null;
    let phone=false;
    try { phone=context.getSenders().some(s=>s.id!==gone); } catch (_) {}
    // A held next-singer card goes when the last phone leaves.
    if (!phone && welcome && welcome.next) { welcome.close(); rest(); }
    if (!phone && soon && (soon.on || soon.holding)) unbridge();
    inactive=setTimeout(()=>{
      stop();
      clearTimeout(inactive);
      memo('idle');
      context.stop();
    },(phone?60:state==='paused'?20:5)*60*1000);
  }
  // What this TV was doing, for the phone's TV log: numbers and states only, never a title or an address.
  // The last note outlives a page that was closed or that broke down, so the next one can tell.
  const MEMO='jam-tv-last', born=Date.now();
  let songs=0, before='';
  try { before=String(localStorage.getItem(MEMO)||''); } catch (_) {}
  function health(end) {
    const c=mixer.ctx, m=window.performance&&performance.memory;
    const n=x=>Number.isFinite(x)?Math.round(x*100)/100:'-';
    return ['up='+Math.round((Date.now()-born)/1000)+'s','songs='+songs,
      'state='+(document.body.dataset.playback||'-'),'at='+Math.round(video.currentTime||0),
      'muted='+(video.muted?1:0),'vol='+n(video.volume),'mixer='+(mixer.state||'-'),
      'cuts='+(mixer.cuts||0)+(mixer.why?'/'+mixer.why:''),
      'key='+(mixer.key||0)+(mixer.keyState?'/'+mixer.keyState:'')+(mixer.tool?'/'+mixer.tool.kind+'/'+Math.round(mixer.tool.load*100)+'%':''),
      'out='+(c?c.state+'/'+n(c.currentTime)+'/'+n(c.baseLatency)+'/'+n(c.outputLatency)+'/'+c.sampleRate:'none'),
      'heap='+(m?Math.round(m.usedJSHeapSize/1048576):'-'),'end='+(end||'none')].join(' ');
  }
  function memo(end) { try { localStorage.setItem(MEMO,Math.round(Date.now()/1000)+' '+health(end)); } catch (_) {} }
  // What the page before this one last noted, and how long ago that was when this one started.
  function past() {
    const gap=before.indexOf(' '), at=Number(before.slice(0,gap));
    return gap>0&&at ? Math.max(0,Math.round(born/1000-at))+'s earlier: '+before.slice(gap+1).slice(0,300) : '';
  }
  const mixer=new JamTvMixer(video, () => {
    if (active && !active.changing) report(active);
  });
  const isLevel=x=>Number.isFinite(x)&&x>=0&&x<=1.5;
  function send(a, type, extra) {
    if (!a || !a.owner || a!==active) return;
    try { context.sendCustomMessage(NS,a.owner,Object.assign({type,nonce:a.nonce},extra)); }
    catch (_) {} // A disconnect may race a pending reply.
  }
  function report(a, override) {
    if (!a.seq) return;
    send(a,'status',{seq:a.seq,audio:override||mixer.state||'saved',cuts:mixer.cuts||0,why:mixer.why||'',
      key:mixer.key||0,keyState:mixer.keyState||'',health:health()});
  }
  function stop() {
    const old=active;active=null;
    if (old) { old.abort.abort(); clearTimeout(old.deadline); }
    mixer.reset();stage.clear();
    playback('idle');
    rest();
  }
  // The HTTPS host supplies only static UI. Each new track chooses a fresh
  // private phone address and port. No DNS names or alternate URL spellings.
  function local(url, match, source) {
    if (typeof url!=='string' || url.length>128) throw Error();
    const u=new URL(url);
    if (url!==u.origin+u.pathname || u.protocol!=='http:' || +u.port<1024 ||
        !match.test(u.pathname) || (source && u.origin!==source)) throw Error();
    if (!/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(u.hostname)||
        !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) throw Error();
    return u;
  }
  async function lyrics(a,url) {
    try {
      local(url,/^\/[0-9a-f]{48}\.json$/,a.origin);
      a.deadline=setTimeout(()=>a.abort.abort(),10000);
      // Private IP literals let a runtime with local network access support
      // classify the request without resolving or contacting a public host.
      const r=await fetch(url,{mode:'cors',cache:'no-store',credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',signal:a.abort.signal});
      const length=Number(r.headers.get('content-length'));
      if (r.status!==200 || r.redirected || (r.url && r.url!==url) ||
          r.headers.get('content-type')!=='application/json' ||
          !(length>=2 && length<=2097152)) throw Error();
      const cues=await r.json();
      if (a!==active || a.abort.signal.aborted) return;
      if (!Array.isArray(cues)||!cues.length||cues.length>10000) throw Error();
      stage.set(Object.assign({},a.scene,{cues}));stage.paint(video.currentTime);
    } catch (_) {
      if (a===active) { a.failed=true;send(a,'lyricsFailed'); }
    } finally { clearTimeout(a.deadline); }
  }
  // The phone offers the song's seven tracks with the song: {pack, levels, master}. Without them, or
  // when they aren't ready in time, the song plays its own sound.
  // A TV that missed the time once gets less of it for the next song.
  const READY=6000,SHORT=1500;
  let patience=READY;
  function offered(data,origin) {
    const t=data.tracks;
    if (!t || !t.pack || !Array.isArray(t.levels) || t.levels.length!==7 || !t.levels.every(isLevel) ||
        !isLevel(t.master)) return null;
    try { local(t.pack.base,/^\/[0-9a-f]{48}\/$/,origin); return t; } catch (_) { return null; }
  }
  function load(request) {
    const data=request && request.customData && request.customData.jam;
    let media;
    try {
      if (!data || data.v!==1 || typeof data.nonce!=='string' || !/^[a-f0-9]{32}$/.test(data.nonce) ||
          !['both','video','lyrics','audio'].includes(data.mode)) throw Error();
      const item=request.media;
      media=local(item.contentId,/^\/[0-9a-f]{48}\.(mp4|m4a)$/);
      const movie=media.pathname.endsWith('.mp4');
      const type=movie?'video/mp4':'audio/mp4';
      // CAF may prefer contentUrl over contentId or load tracks/artwork on its
      // own. JAM sends one progressive file, never an external playlist.
      if ((item.contentUrl && item.contentUrl!==media.href) ||
          (item.contentType && item.contentType!==type) ||
          movie!==(data.mode==='video'||data.mode==='both') ||
          request.queueData || request.credentials || item.vmapAdsRequest ||
          (item.breakClips && item.breakClips.length) || (item.tracks && item.tracks.length)) throw Error();
      item.contentType=type;
      if (item.metadata) delete item.metadata.images;
      // Keep the handshake nonce and timing capability out of media status.
      delete request.customData;
    } catch (_) {
      return new caf.messages.ErrorData(caf.messages.ErrorType.LOAD_FAILED);
    }
    // The song the card names: the card and the last picture stay until it plays. Any other song takes them off.
    const named=!!soon && soon.on && soon.title===JamTvSoon.title(data.title);
    if (named) bridge(); else unbridge();
    stop();clearTimeout(resting);songs++;
    const a=active={nonce:data.nonce,owner:'',seq:0,origin:media.origin,abort:new AbortController(),named,
      scene:{mode:data.mode,title:String(data.title||'').slice(0,300),artist:String(data.artist||'').slice(0,300)}};
    stage.set(a.scene);
    if (welcome) welcome.close();
    if (data.mode==='both'||data.mode==='lyrics') lyrics(a,data.timing);
    // The mixer's master. It would otherwise stay from the song before. Older phones don't send it.
    video.volume=isLevel(data.volume)?Math.min(1,data.volume):1;
    const tracks=offered(data,media.origin);
    if (!tracks || typeof mixer.start!=='function') {
      if (typeof mixer.release==='function') mixer.release();
      return request;
    }
    // The song before this one must not go on while the tracks get ready.
    if (!video.paused && video.pause) video.pause();
    let late;
    const limit=new Promise(done=>{ late=setTimeout(()=>{ patience=SHORT; done(false); },patience); });
    return Promise.race([mixer.start(tracks.pack,tracks.levels,tracks.master,request.currentTime),limit]).then(ok=>{
      clearTimeout(late);
      // Stopped, or another song was chosen meanwhile.
      if (a!==active) return new caf.messages.ErrorData(caf.messages.ErrorType.LOAD_CANCELLED||caf.messages.ErrorType.LOAD_FAILED);
      if (ok) patience=READY; else mixer.reset();
      return request;
    });
  }
  // Between songs the phone names the next singer and song: {type:'next', singer, title, artist, ms}.
  // It needs no loaded song, carries only display text and never controls playback. 'clear' hides it.
  function announce(d) {
    if (d.type==='soon') {
      if (!soon) return;
      // Not over the full-screen card of a phone that takes a break between songs.
      if (!(welcome && welcome.next) && soon.show(d)) return;
      unbridge();
      return;
    }
    if (!welcome) return;
    if (d.type==='clear') { if (welcome.next) { welcome.close(); rest(); } return; }
    if (welcome.upNext(d)) unbridge();
  }
  // The party code stays through song changes until the phone takes it off: {type:'party', url, wifi}, or no url to hide it.
  // The answer tells the phone what the TV really shows.
  function party(sender,d) {
    if (!badge) return;
    const on=d.url ? badge.show(d.url,d.wifi) : (badge.hide(),false);
    if (on) host=sender;
    try { context.sendCustomMessage(NS,sender,{type:'party',on}); }
    catch (_) {} // The phone asks again.
  }
  function controls(event) {
    if (!event.senderId) return;
    let d=event.data;
    try {
      if (typeof d==='string') { if (d.length>4096) return; d=JSON.parse(d); }
    } catch (_) { return; }
    if (d && (d.type==='next'||d.type==='clear'||d.type==='soon')) { announce(d); return; }
    if (d && d.type==='party') { party(event.senderId,d); return; }
    const a=active;
    if (!a) return;
    try {
      if (!d||d.nonce!==a.nonce||(a.owner&&a.owner!==event.senderId))return;
      if (d.type==='hello') {
        a.owner=event.senderId;send(a,'ready',{health:health(),past:past()});
        if (a.failed)send(a,'lyricsFailed');
        return;
      }
      if (!a.owner || !Number.isSafeInteger(d.seq) || d.seq<=a.seq ||
          (d.type!=='warm'&&d.type!=='mix') || !d.pack) return;
      local(d.pack.base,/^\/[0-9a-f]{48}\/$/,a.origin);
      if (d.type==='mix' && (!Array.isArray(d.levels)||d.levels.length!==7||
            !d.levels.every(isLevel)||!isLevel(d.master)||
            (d.key!==undefined&&!(Number.isInteger(d.key)&&Math.abs(d.key)<=6))))return;
      a.seq=d.seq;
      a.changing=true;
      let ok=mixer.configure(d.pack);
      if (ok && d.type==='warm')mixer.warm();
      if (ok && d.type==='mix')ok=mixer.set(d.levels,d.master,d.key||0);
      report(a,ok?null:'error');
    } catch (_) { if (a.changing) report(a,'error'); }
    finally { a.changing=false; }
  }
  manager.setMessageInterceptor(caf.messages.MessageType.LOAD,load);
  // With no explicit PRELOAD interceptor CAF can invoke LOAD early and
  // replace the current lyrics and mix. Queue management stays on the phone.
  for (const name of ['PRELOAD','QUEUE_LOAD','QUEUE_INSERT','QUEUE_UPDATE']) {
    const type=caf.messages.MessageType[name];
    if (type!==undefined) manager.setMessageInterceptor(type,()=>null);
  }
  manager.setMessageInterceptor(caf.messages.MessageType.STOP,request=>{bridge();stop();return request;});
  const options=new caf.CastReceiverOptions();
  options.customNamespaces={[NS]:caf.system.MessageType.JSON};
  // idle() decides when to close. The framework's own idle timeout would close sooner.
  options.disableIdleTimeout=true;
  for (const name of ['SENDER_CONNECTED','SENDER_DISCONNECTED']) {
    const type=caf.system.EventType[name];
    if (type!==undefined) context.addEventListener(type,idle);
  }
  context.addEventListener(caf.system.EventType.READY,()=>context.addCustomMessageListener(NS,controls));
  playback('idle');
  setInterval(memo,5000);
  context.start(options);
  rest();
  function draw() {
    if (active) stage.paint(video.currentTime);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  video.addEventListener('playing',()=>{
    if (!active) return;
    playback('playing');
    // The picture of the song before makes way for this one's.
    if (soon) { soon.release(); if (active.named) { active.named=false; clearTimeout(between); soon.land(); } }
  });
  video.addEventListener('pause',()=>{if(active) playback('paused');});
  video.addEventListener('waiting',()=>{if(active && !video.paused) playback('idle');});
  video.addEventListener('ended',()=>{bridge();stop();});
  video.addEventListener('error',stop);
  window.addEventListener('pagehide',()=>{memo('closed');stop();clearTimeout(inactive);clearTimeout(resting);clearTimeout(between);mixer.dispose();});
})();
