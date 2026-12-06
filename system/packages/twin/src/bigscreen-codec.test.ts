import {describe,it,expect} from 'vitest';
import {BigScreenFrame} from './bigscreen-codec';
describe('Big Screen wire compatibility',()=>{
  it('paints v1 RGB565 rows and rejects malformed rows atomically',()=>{const f=new BigScreenFrame();expect(f.apply(Uint8Array.from([240,125,70,83,1,2,0,3,0,2,0,124,3,247]))).toBe(true);expect(f.pixels[483]).toBe(65024);const prior=f.pixels.slice();expect(f.apply(Uint8Array.from([240,125,70,83,1,2,0,3,0,127,0,0,0,127,0,0,0,247]))).toBe(false);expect(f.pixels).toEqual(prior);});
  it('negotiates v2 and publishes rectangles only on sync or fallback',()=>{const f=new BigScreenFrame();expect(f.apply(Uint8Array.from([240,125,66,83,1,2,112,1,112,1,0,247]))).toBe(true);expect(f.apply(Uint8Array.from([240,125,66,83,2,0,0,0,0,2,0,1,0,115,127,127,64,247]),100)).toBe(true);expect(f.revision).toBe(0);f.publish(159,false);expect(f.revision).toBe(0);f.publish(160,false);expect([...f.pixels.slice(0,2)]).toEqual([65535,65535]);expect(f.revision).toBe(1);});
  it('rejects incomplete runs, oversized rectangles and unsupported formats',()=>{const f=new BigScreenFrame();for(const message of [[240,125,66,83,1,2,112,1,112,1,1,247],[240,125,66,83,2,0,0,0,0,113,1,1,0,64,247],[240,125,66,83,2,0,0,0,0,1,0,1,0,112,247]])expect(f.apply(Uint8Array.from(message))).toBe(false);expect(f.revision).toBe(0);});
});
