// Playback feedback follows the media clock even when the remote seeks.
(()=>{
  'use strict';
  const movie=document.getElementById('movie'),notice=document.getElementById('notice');
  const stage=document.getElementById('stage'),action=document.getElementById('action');
  const elapsed=document.getElementById('elapsed');
  let timer;
  function format(t){return Math.floor(t/60)+':'+('0'+Math.floor(t%60)).slice(-2)}
  function show(kind,label,ms) {
    clearTimeout(timer);
    document.body.dataset.notice=notice.dataset.action=kind;
    action.textContent=label;
    elapsed.textContent=(kind==='pause'||kind==='seek')&&isFinite(movie.duration)?
      format(movie.currentTime)+' / '+format(movie.duration):'';
    if(ms)timer=setTimeout(()=>show('',''),ms);
  }
  function paused(){if(!movie.ended&&stage.dataset.mode!=='idle')show('pause','Paused')}
  function clear(){show('','')}
  movie.addEventListener('loadstart',()=>show('load','Loading song'));
  movie.addEventListener('waiting',()=>{if(!movie.paused)show('load','Buffering')});
  movie.addEventListener('playing',()=>show('play','Playing',1200));
  movie.addEventListener('pause',paused);
  movie.addEventListener('seeking',()=>show('seek','Seeking'));
  movie.addEventListener('seeked',()=>movie.paused?paused():clear());
  movie.addEventListener('ended',clear);
  movie.addEventListener('error',()=>show('error','Couldn’t play this song. Check the connection on your phone.',7000));
  new MutationObserver(()=>{
    if(stage.dataset.mode==='idle'&&notice.dataset.action!=='error')clear();
  }).observe(stage,{attributes:true,attributeFilter:['data-mode']});
  window.addEventListener('load',()=>{
    if(stage.dataset.mode==='idle'){
      show('ready','Choose a song in JAM Session on your phone.',12000);
    }
  });
})();
