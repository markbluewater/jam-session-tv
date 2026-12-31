// Songs that follow each other without a break: the next singer and song come in as a card over the
// picture before the song ends, and the last picture stays until the next song's own is there.
// Names and titles come from the phone and are only ever set with textContent.
(() => {
  'use strict';
  const CONTROL=/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
  const clean=(value,limit)=>typeof value==='string'?value.replace(CONTROL,' ').replace(/\s+/g,' ').trim().slice(0,limit):'';
  // The card stays this long once its song plays, and at most this long without one.
  const STAY=7000, LIMIT=5*60*1000, OUT=500;
  class JamTvSoon {
    constructor(doc,video) {
      this.root=doc.getElementById('soon');
      this.label=doc.getElementById('soonLabel');
      this.who=doc.getElementById('soonWho');
      this.song=doc.getElementById('soonSong');
      this.by=doc.getElementById('soonBy');
      this.frame=doc.getElementById('hold');
      this.body=doc.body;
      this.video=video;
      this.timer=0;this.fade=0;this.drop=0;
      this.text='';this.title='';this.landed=false;
      if (!this.label||!this.who||!this.song||!this.by) this.root=null;
    }
    get on() { return !!this.root && !this.root.hidden && !this.root.classList.contains('leaving'); }
    get holding() { return !!this.frame && !this.frame.hidden && !this.frame.classList.contains('leaving'); }
    // The title as it would be shown, to compare with the song that loads.
    static title(value) { return clean(value,200); }
    // {singer, title, artist}. Without a song title the card goes. The same card again changes nothing.
    show(card) {
      if (!this.root) return false;
      const title=clean(card&&card.title,200);
      if (!title) { this.hide(); return false; }
      const singer=clean(card.singer,60), artist=clean(card.artist,200), text=singer+'\n'+title+'\n'+artist;
      const same=this.on && !this.landed && text===this.text;
      clearTimeout(this.timer);
      this.timer=setTimeout(()=>this.hide(),LIMIT);
      if (same) return true;
      this.text=text;this.title=title;this.landed=false;
      this.label.textContent='Up next';
      this.who.textContent=singer;
      this.song.textContent=title;
      this.by.textContent=artist;
      clearTimeout(this.fade);
      this.root.classList.remove('leaving','landed','run');
      this.root.hidden=false;
      void this.root.offsetWidth;
      this.root.classList.add('run');
      this.body.dataset.soon='on';
      return true;
    }
    // The announced song plays: the card says so for a moment and leaves.
    land() {
      if (!this.on || this.landed) return;
      this.landed=true;
      this.label.textContent=this.who.textContent?'Now singing':'Now playing';
      this.root.classList.add('landed');
      clearTimeout(this.timer);
      this.timer=setTimeout(()=>this.hide(),STAY);
    }
    hide() {
      clearTimeout(this.timer);
      if (!this.root || this.root.hidden || this.root.classList.contains('leaving')) return;
      this.root.classList.add('leaving');
      this.text=this.title='';
      this.fade=setTimeout(()=>{
        this.root.hidden=true;
        this.root.classList.remove('leaving','landed','run');
        this.landed=false;
        delete this.body.dataset.soon;
      },OUT);
    }
    // The picture that is on now stays over everything below the card. False when there is none to keep:
    // a song without a picture, or a TV that doesn't hand its picture over.
    keep() {
      const v=this.video, c=this.frame;
      if (!c || !v) return false;
      if (this.holding) return true;
      if (!(v.videoWidth>0) || !(v.videoHeight>0) || v.readyState<2) return false;
      try {
        // Full HD is plenty for a still that is on for a few seconds.
        const scale=Math.min(1,1920/v.videoWidth);
        c.width=Math.max(1,Math.round(v.videoWidth*scale));
        c.height=Math.max(1,Math.round(v.videoHeight*scale));
        const g=c.getContext('2d');
        g.clearRect(0,0,c.width,c.height);
        g.drawImage(v,0,0,c.width,c.height);
        if (empty(g,c)) return false;
      } catch (_) { return false; }
      clearTimeout(this.drop);
      c.classList.remove('leaving');
      c.hidden=false;
      this.body.dataset.hold='on';
      return true;
    }
    release() {
      const c=this.frame;
      if (!c || c.hidden || c.classList.contains('leaving')) return;
      c.classList.add('leaving');
      delete this.body.dataset.hold;
      this.drop=setTimeout(()=>{ c.hidden=true; c.classList.remove('leaving'); },OUT);
    }
  }
  // A drawn picture covers the canvas, also a black one. Where nothing arrived the canvas is still clear.
  // A picture this page may not read back counts as drawn.
  function empty(g,c) {
    try {
      for (const [x,y] of [[.5,.5],[.2,.2],[.8,.2],[.2,.8],[.8,.8]]) {
        const d=g.getImageData(Math.floor(c.width*x),Math.floor(c.height*y),1,1).data;
        if (d[3]) return false;
      }
      return true;
    } catch (_) { return false; }
  }
  window.JamTvSoon=JamTvSoon;
})();
