/** Independent bounded implementation of FM-1 Big Screen v1/v2 wire formats.
 * Protocols: pfkellogg/fm1-mirror and konsumer/foma/bigscreen (MIT protocol implementation).
 * Only display messages are decoded; no updater or remote code is executed.
 */
export class BigScreenFrame {
  readonly pixels=new Uint16Array(240*240);
  version=0;revision=0;sound='';private back=new Uint16Array(240*240);private dirtyAt=0;
  /** Decode one complete SysEx; reject malformed bounds/encoding before publishing pixels. Returns whether it is supported display traffic. */
  apply(m:Uint8Array,now=Date.now()):boolean {
    if(m.length<6||m.length>120000||m[0]!==240||m[1]!==125||m[3]!==83||m.at(-1)!==247||m.subarray(1,-1).some(b=>b>127))return false;
    const n=(i:number)=>m[i]!+(m[i+1]!<<7);
    if(m[2]===70){
      if(m[4]===2){this.sound=String.fromCharCode(...m.subarray(5,Math.min(m.length-1,205))).replace(/[^\x20-\x7e]/g,'');return true;}
      if(m[4]!==1||m.length<14||(m.length-10)%4)return false;
      const y=n(5);let x=n(7);if(y>=240||x>=240)return false;
      const row=this.pixels.slice(y*240,(y+1)*240);
      for(let i=9;i<m.length-1;i+=4){const count=m[i]!,color=m[i+1]!+(m[i+2]!<<7)+(m[i+3]!<<14);if(!count||x+count>240||m[i+3]!>3)return false;row.fill(color,x,x+count);x+=count;}
      this.pixels.set(row,y*240);this.version=1;this.revision++;return true;
    }
    if(m[2]!==66)return false;
    if(m[4]===1){if(m.length!==12||m[5]!==2||n(6)!==240||n(8)!==240||m[10]!==0)return false;this.version=2;return true;}
    if(m[4]===3&&m.length===6){this.publish();return true;}
    if(m[4]!==2||m.length<15)return false;
    const x=n(5),y=n(7),w=n(9),h=n(11),total=w*h;
    if(!w||!h||x+w>240||y+h>240)return false;
    const decoded=new Uint16Array(total),cache=new Uint16Array(64);let at=13,p=0,color=0;
    while(at<m.length-1&&p<total){const token=m[at++]!;let count=1;
      if(token<64)color=cache[token]!;
      else if(token<96)count=(token&31)+1;
      else if(token<112){if(at>=m.length-1)return false;count=((token&15)<<7)+m[at++]!+33;}
      else if(token<116){if(at+1>=m.length-1)return false;color=((token&3)<<14)+(m[at++]!<<7)+m[at++]!;cache[((color>>11)*3+((color>>5)&63)*5+(color&31)*7)&63]=color;}
      else return false;
      if(p+count>total)return false;decoded.fill(color,p,p+count);p+=count;
    }
    if(p!==total||at!==m.length-1)return false;
    for(let row=0;row<h;row++)this.back.set(decoded.subarray(row*w,(row+1)*w),(y+row)*240+x);
    this.version=2;if(!this.dirtyAt)this.dirtyAt=now;return true;
  }
  /** Publish v2 rectangles on SYNC or after a 60 ms fallback to avoid indefinitely stale displays. */
  publish(now=Date.now(),force=true){if(this.dirtyAt&&(force||now-this.dirtyAt>=60)){this.pixels.set(this.back);this.dirtyAt=0;this.revision++;}}
}
