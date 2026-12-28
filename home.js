(()=>{
  const byId=id=>document.getElementById(id);
  const demo=byId('demo'),intro=byId('intro');
  const stage=new JamStage(byId('stage'));
  const lines=['Step up to the mic','The room is yours','Sing the first line','We’ll take the next one','All together now'];
  const cues=lines.map((text,i)=>({t:2+3.3*i,text,
    words:text.split(' ').map((text,j)=>({text,t:2+3.3*i+.52*j}))}));
  let frame;
  function exit(){
    if(demo.hidden)return;
    cancelAnimationFrame(frame);stage.clear();demo.hidden=true;intro.hidden=false;byId('start').focus();
  }
  byId('start').onclick=()=>{
    demo.hidden=false;intro.hidden=true;byId('exit').focus();
    stage.set({mode:'lyrics',title:'JAM Session',cues});
    const begin=performance.now();
    function tick(now){
      const time=(now-begin)/1000;
      if(time>18.9)return exit();
      stage.paint(time);frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
  };
  byId('exit').onclick=exit;
  document.addEventListener('keydown',e=>{if(e.key==='Escape')exit()});
  byId('help').onclick=()=>byId('info').showModal();
})();
