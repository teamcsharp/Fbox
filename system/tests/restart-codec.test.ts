import {it,expect} from 'vitest';
import {encodeRestart,decodeRestart} from '../apps/desktop/src/main/restart-codec';

/** Array constructors, subview boundaries and metadata must survive an OS-process-independent encoding. */
it('roundtrips every restart array type without exposing bytes outside a view',()=>{
  const memory=new Uint8Array([99,1,2,99]);
  const scene={memory:memory.subarray(1,3),double:new Float64Array([Math.PI,42]),ints:new Int32Array([-1,7]),state:{name:'Stock',enabled:true}};
  const restored=decodeRestart(encodeRestart(scene));
  expect(restored).toEqual({...scene,memory:new Uint8Array([1,2])});
  expect(()=>decodeRestart(Buffer.from('{"__fboxArray":"Function","base64":""}'))).toThrow('Invalid restart array');
});
