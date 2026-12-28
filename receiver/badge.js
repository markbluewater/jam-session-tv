// The party code in a corner of the TV, so people can join while the music plays.
// With the guests' Wi-Fi set on the phone, that network's code stands beside it.
// It sits above the video and lyrics and never touches playback.
(() => {
  'use strict';
  const INK='#1b120a', LONGEST=6*3600000+600000;
  // Only a party page on a private network, with its invite. Nothing else is ever drawn as a code.
  function partyLink(url) {
    const m=typeof url==='string' && url.length<=80 &&
      /^http:\/\/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{4,5})\/#[0-9a-f]{32}$/.exec(url);
    if (!m) return false;
    const [a,b,c,d,port]=m.slice(1).map(Number);
    return [a,b,c,d].every(n=>n<256) && port>=1024 && port<65536 &&
      (a===10 || (a===192 && b===168) || (a===172 && b>=16 && b<=31));
  }
  // {name, pass} for the guests' Wi-Fi, as the phone's owner typed it. An empty pass is an open network.
  function wifiCode(wifi) {
    if (!wifi || typeof wifi.name!=='string' || typeof wifi.pass!=='string') return '';
    let bytes;
    try { bytes=encodeURIComponent(wifi.name).replace(/%../g,'.').length; } catch (_) { return ''; }
    if (bytes<1 || bytes>32 || /[\u0000-\u001f\u007f]/.test(wifi.name) || !/^(?:[ -~]{8,63})?$/.test(wifi.pass)) return '';
    const safe=text=>text.replace(/([\\;,":])/g,'\\$1');
    return 'WIFI:T:'+(wifi.pass?'WPA':'nopass')+';S:'+safe(wifi.name)+';'+(wifi.pass?'P:'+safe(wifi.pass)+';':'')+';';
  }
  // Marks that could turn or hide the name's letters on the TV.
  const plain=text=>text.replace(/[\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,'');
  // Rounded ink on champagne. Neighbouring squares stay joined, so a camera reads it like a plain code.
  function paint(canvas,code,step,waves) {
    const n=code.size, g=canvas.getContext('2d');
    canvas.width=canvas.height=n*step;
    const middle=(n-1)/2;
    // The JAM bars, or the Wi-Fi sign, take a small square in the middle. The code's own error correction covers it.
    const bars=(r,c)=>Math.abs(r-middle)<=2 && Math.abs(c-middle)<=2;
    const corner=(r,c)=>(r<7 && (c<7 || c>=n-7)) || (r>=n-7 && c<7);
    const dark=(r,c)=>r>=0 && c>=0 && r<n && c<n && !bars(r,c) && !corner(r,c) && code.dark(r,c);
    // A box with its own radius for each corner: top left, top right, bottom right, bottom left.
    function box(x,y,w,h,radii) {
      const [tl,tr,br,bl]=radii;
      g.moveTo(x+tl,y);
      g.lineTo(x+w-tr,y);g.arcTo(x+w,y,x+w,y+tr,tr);
      g.lineTo(x+w,y+h-br);g.arcTo(x+w,y+h,x+w-br,y+h,br);
      g.lineTo(x+bl,y+h);g.arcTo(x,y+h,x,y+h-bl,bl);
      g.lineTo(x,y+tl);g.arcTo(x,y,x+tl,y,tl);
      g.closePath();
    }
    g.clearRect(0,0,canvas.width,canvas.height);
    g.fillStyle=INK;
    g.beginPath();
    for (let r=0;r<n;r++) for (let c=0;c<n;c++) if (dark(r,c)) {
      const up=dark(r-1,c),down=dark(r+1,c),left=dark(r,c-1),right=dark(r,c+1),round=step*.42;
      box(c*step,r*step,step,step,[up||left?0:round,up||right?0:round,down||right?0:round,down||left?0:round]);
    }
    g.fill();
    // The three finder corners. More rounding than this and some cameras no longer find the code.
    for (const [r,c] of [[0,0],[0,n-7],[n-7,0]]) {
      const x=c*step,y=r*step,all=v=>[v,v,v,v].map(k=>k*step);
      g.beginPath();box(x,y,7*step,7*step,all(.5));box(x+step,y+step,5*step,5*step,all(.2));g.fill('evenodd');
      g.beginPath();box(x+2*step,y+2*step,3*step,3*step,all(.6));g.fill();
    }
    const x=n*step/2,y=n*step/2,w=step*.86;
    if (waves) {
      g.strokeStyle=INK;g.lineWidth=step*.72;g.lineCap='round';
      const foot=y+step*1.45;
      g.beginPath();g.arc(x,foot,step*.55,0,Math.PI*2);g.fill();
      for (const size of [1.6,2.9]) { g.beginPath();g.arc(x,foot,size*step,Math.PI*1.27,Math.PI*1.73);g.stroke(); }
      return;
    }
    // The bars from the JAM logo.
    g.beginPath();
    for (const [at,h] of [[-1.35,2],[0,3.9],[1.35,2]]) box(x+at*step-w/2,y-h*step/2,w,h*step,[w/2,w/2,w/2,w/2]);
    g.fill();
  }
  class JamTvBadge {
    constructor(doc) {
      this.root=doc.getElementById('partyBadge');
      this.canvas=doc.getElementById('partyBadgeCode');
      this.wifiStep=doc.getElementById('partyBadgeWifi');
      this.wifiCanvas=doc.getElementById('partyBadgeWifiCode');
      this.network=doc.getElementById('partyBadgeName');
      this.join=doc.getElementById('partyBadgeJoin');
      this.hint=doc.getElementById('partyBadgeHint');
      this.body=doc.body;
      this.url=this.wifi='';
      this.timer=this.fade=0;
      if (window.addEventListener) window.addEventListener('resize',()=>{if (this.url) this.draw();});
    }
    get on() { return !!this.url; }
    draw() {
      // Whole screen pixels for every square keep the edges sharp. Each code is about a fifth of the screen's height.
      const ratio=window.devicePixelRatio||1;
      let side=0;
      const one=(canvas,text,waves)=>{
        const code=window.partyCode(text),step=Math.max(3,Math.round(window.innerHeight*ratio*.185/code.size));
        paint(canvas,code,step,waves);
        canvas.style.width=canvas.style.height=code.size*step/ratio+'px';
        // Four empty squares around the code, which cameras need to find it.
        side=Math.max(side,(code.size+8)*step/ratio);
      };
      one(this.canvas,this.url);
      if (this.wifi) one(this.wifiCanvas,this.wifi,true);
      this.root.style.setProperty('--side',side+'px');
    }
    // Returns whether the party code is on screen, which is what the phone is told.
    show(url,network) {
      if (!this.root || !partyLink(url)) { this.hide(); return false; }
      const wifi=wifiCode(network);
      if (url!==this.url || wifi!==this.wifi) {
        this.url=url;this.wifi=wifi;
        this.wifiStep.hidden=!wifi;
        this.root.classList.toggle('pair',!!wifi);
        this.network.textContent=wifi?plain(network.name):'';
        this.join.textContent=wifi?'Join the party':'Scan to join';
        this.hint.textContent=wifi?'Then scan this one':'Use this Wi-Fi';
        try { this.draw(); } catch (_) { this.hide(); return false; }
      }
      clearTimeout(this.fade);clearTimeout(this.timer);
      this.root.classList.remove('leaving');
      this.root.hidden=false;
      this.body.dataset.party='on';
      // A party lasts six hours at most.
      this.timer=setTimeout(()=>this.hide(),LONGEST);
      return true;
    }
    hide() {
      clearTimeout(this.timer);
      this.url=this.wifi='';
      if (!this.root || this.root.hidden || this.root.classList.contains('leaving')) return;
      this.root.classList.add('leaving');
      this.body.dataset.party='';
      this.fade=setTimeout(()=>{
        this.root.hidden=true;
        this.root.classList.remove('leaving');
        this.canvas.width=this.canvas.height=this.wifiCanvas.width=this.wifiCanvas.height=0;
        this.network.textContent='';
      },350);
    }
  }
  window.JamTvBadge=JamTvBadge;
})();
