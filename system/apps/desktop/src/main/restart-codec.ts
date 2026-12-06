/** Explicit binary-array encoding keeps restart files readable across Electron/Node serializer versions. */
const arrays={Uint8Array,Int8Array,Uint16Array,Int16Array,Uint32Array,Int32Array,Float32Array,Float64Array};

/** Encode scene data with base64 typed arrays, avoiding numeric-property expansion of emulator heaps. */
export function encodeRestart(value:unknown):Buffer{
  return Buffer.from(JSON.stringify(value,(_key,item)=>{
    if(ArrayBuffer.isView(item)&&!(item instanceof DataView))return{__fboxArray:item.constructor.name,base64:Buffer.from(item.buffer,item.byteOffset,item.byteLength).toString('base64')};
    return item;
  }));
}

/** Decode only whitelisted numeric arrays into fresh buffers; malformed types/lengths reject the scene. */
export function decodeRestart(bytes:Uint8Array):unknown{
  return JSON.parse(Buffer.from(bytes).toString('utf8'),(_key,item)=>{
    if(!item||typeof item!=='object'||!Object.hasOwn(item,'__fboxArray'))return item;
    const ArrayType=arrays[item.__fboxArray as keyof typeof arrays];
    if(!ArrayType||typeof item.base64!=='string')throw Error('Invalid restart array.');
    const data=Buffer.from(item.base64,'base64');
    if(data.byteLength%ArrayType.BYTES_PER_ELEMENT)throw Error('Invalid restart array length.');
    return new ArrayType(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
  });
}
