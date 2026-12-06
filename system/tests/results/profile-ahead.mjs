import { readFileSync,writeFileSync } from 'node:fs';
import { Fm1Emulator } from '../../packages/twin/src/emulator.ts';
const wasm=readFileSync('packages/twin/assets/fm1_web.wasm'),pkg=readFileSync('tests/results/seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc');
const e=Fm1Emulator.createSync(wasm,{jit:true,ahead:1024});e.bootPackage(pkg,{profile:process.argv.includes('--profile')});
const rows=[];
for(const mode of ['boot','idle','note']){
 if(mode==='note')e.setPressed('key.00',true);
 const start=performance.now();let peak=0;
 for(let n=0;n<2000;n++){const a=e.render(128,e.realtimeBudget(128));for(let i=0;i<128;i++)peak=Math.max(peak,Math.abs(a.l[i]));}
 rows.push({mode,ms:performance.now()-start,audioMs:2000*128/44.1,peak,stats:e.stats(),profile:e.profileReport()});
 console.log(mode,JSON.stringify(rows.at(-1)));
}
writeFileSync('tests/results/stock-core-ahead-baseline.json',JSON.stringify(rows,null,2));

