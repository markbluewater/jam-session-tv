// The JAM Session opening while the TV waits, and the next singer during the break between songs.
// Names and titles come from the phone and are only ever set with textContent.
(() => {
  'use strict';
  const CONTROL=/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
  const clean=(value,limit)=>typeof value==='string'?value.replace(CONTROL,' ').replace(/\s+/g,' ').trim().slice(0,limit):'';
  class JamTvWelcome {
    constructor(doc) {
      this.root=doc.getElementById('welcome');
      this.who=doc.getElementById('wlWho');
      this.song=doc.getElementById('wlSong');
      this.by=doc.getElementById('wlBy');
      this.timer=0;
      this.fade=0;
      // The moving light, the glowing lamps and the dust of the Desktop TV screen take the place of the single beam.
      const air=window.JamAir, plate=this.root&&this.root.querySelector&&this.root.querySelector('.wl-breath'), over=plate&&this.root.querySelector('.wl-air');
      if (air && plate && over) {
        const fine=air.canvas();
        plate.append(air.glow());
        over.replaceChildren(air.light(),fine,air.dust());
        // The fine dust is drawn. Not during the short break before a song, while the TV gets the song ready.
        air.run(fine,()=>this.open&&!this.next,this.root);
      }
    }
    get next() { return !!this.root && !this.root.hidden && this.root.classList.contains('next'); }
    get open() { return !!this.root && !this.root.hidden && !this.root.classList.contains('closing'); }
    restart() {
      this.root.classList.remove('run');
      void this.root.offsetWidth;
      this.root.classList.add('run');
    }
    show(next) {
      clearTimeout(this.fade);
      this.root.classList.toggle('next',next);
      this.root.classList.remove('closing');
      this.root.hidden=false;
      this.restart();
    }
    // The opening plays when the TV starts and whenever it is left waiting with nothing to show.
    opening() {
      if (!this.root || this.next) return;
      clearTimeout(this.timer);
      this.root.classList.remove('held');
      this.show(false);
    }
    // {singer, title, artist, ms}. ms counts down the break; 0 holds the card until the song loads.
    // Returns false for a message without a song title.
    upNext(card) {
      if (!this.root || !card) return false;
      const title=clean(card.title,200);
      if (!title) return false;
      const ms=Number.isSafeInteger(card.ms) && card.ms>=0 && card.ms<=15000 ? card.ms : 0;
      this.who.textContent=clean(card.singer,60);
      this.song.textContent=title;
      this.by.textContent=clean(card.artist,200);
      this.root.style.setProperty('--wait',ms+'ms');
      this.root.classList.toggle('held',!ms);
      this.show(true);
      // The phone normally loads the song when the break ends. This only covers a lost message.
      clearTimeout(this.timer);
      this.timer=setTimeout(()=>this.close(),ms ? ms+8000 : 30*60*1000);
      return true;
    }
    close() {
      clearTimeout(this.timer);
      if (!this.root || this.root.hidden || this.root.classList.contains('closing')) return;
      this.root.classList.add('closing');
      this.fade=setTimeout(()=>{
        this.root.hidden=true;
        this.root.classList.remove('closing','next','held','run');
      },450);
    }
  }
  window.JamTvWelcome=JamTvWelcome;
})();
