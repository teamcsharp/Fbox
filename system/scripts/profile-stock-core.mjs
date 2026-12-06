/** Offline stock-core A/B throughput and bit-exact output check. Run from system with
 * node scripts/profile-stock-core.mjs <baseline.wasm> [report.json]. Uses the cached V15
 * fixture and current core; produces no device/audio output. Times include sample hashing,
 * exclude optional profiler instrumentation, and do not establish live playback continuity.
 * --quick uses one isolated before/after pair; --skip-selftest requires a separately recorded self-test. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Fm1Emulator} from '../packages/twin/src/emulator.ts';

const current = readFileSync('packages/twin/assets/fm1_web.wasm');
const pkg = readFileSync('tests/results/seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc');
/** SHA-256 for byte views, including only their represented bytes. */
function sha(view) { return createHash('sha256').update(view).digest('hex'); }
/** Exercise identical boot, idle and held-key quanta; retain stereo/LCD/flash hashes and core counters. */
function measure(wasm, label) {
  const emu = Fm1Emulator.createSync(wasm, {jit:true, ahead:1024, now:()=>performance.now()});
  emu.bootPackage(pkg);
  const stages=[];
  for(const mode of ['boot','idle','note']) {
    if(mode==='note')emu.setPressed('key.00',true);
    const hash=createHash('sha256'), start=performance.now();
    for(let n=0;n<2000;n++) {
      const a=emu.render(128,emu.realtimeBudget(128));
      hash.update(a.l.subarray(0,128)); hash.update(a.r.subarray(0,128));
    }
    const ms=performance.now()-start;
    stages.push({mode,ms,audioMs:2000*128/44.1,audio:hash.digest('hex'),lcd:sha(emu.lcd()),flash:sha(emu.flashImage()),stats:emu.stats()});
    console.error(label,mode,Math.round(ms),'ms for 5805 ms audio');
  }
  return {label,sha256:sha(wasm),stages};
}
if(process.argv[2]==='--measure') {
  console.log(JSON.stringify(measure(readFileSync(process.argv[3]),process.argv[4])));
  process.exit(0);
}
if(process.argv[2]==='--selftest') {
  const failures=Fm1Emulator.createSync(current,{jit:true}).jitSelfTest();
  console.log(JSON.stringify(failures));process.exit(failures ? 1 : 0);
}
/** Run each case in its own process so prior JIT self-test modules/GC cannot distort later runs. */
function isolated(args) {
  return JSON.parse(execFileSync(process.execPath,[fileURLToPath(import.meta.url),...args],{encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000}));
}
const selftest=process.argv.includes('--skip-selftest') ? 'previously run separately' : isolated(['--selftest']);
const rows=[];
for(const label of process.argv.includes('--quick') ? ['before','after'] : ['before','after','after','before'])rows.push(isolated(['--measure',label==='before' ? process.argv[2] : 'packages/twin/assets/fm1_web.wasm',label]));
const report={at:new Date().toISOString(),node:process.version,fixture:sha(pkg),selftest,rows};
writeFileSync(process.argv[3]||'tests/results/stock-core-comparison.json',JSON.stringify(report,null,2));
for(const row of rows)for(let i=0;i<row.stages.length;i++) {
  const stage=row.stages[i], ref=rows[0].stages[i];
  for(const key of ['audio','lcd','flash'])assert.equal(stage[key],ref[key],`${row.label}/${stage.mode} ${key} differs`);
  assert.equal(stage.stats.jit.failed,0);assert.equal(stage.stats.shortRenders,0);assert.equal(stage.stats.halted,false);
}
console.log(`${selftest === 0 ? 'Interpreter self-test passed; ' : 'Self-test not rerun; '}all A/B audio, LCD and flash hashes match.`);
