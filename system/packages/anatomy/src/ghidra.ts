/**
 * Optional Ghidra integration (pure part): command line for `analyzeHeadless`, the bundled exporter script and
 * the parser for its JSON output. Detection and process spawning live in node.ts. Ghidra and a JDK are not
 * shipped; real runs are BLOCKED until the operator provides both (blocker B-3), and the public pi32v2 language
 * module is early-stage, so decompiler output must be treated as approximate.
 */
export const GHIDRA_LANGUAGE = 'pi32v2:LE:32:default';
/** File name of the Ghidra post-script FM1box writes before a headless run. */
export const GHIDRA_EXPORT_SCRIPT = 'Fm1boxExport.java';
/** Schema version of the JSON the post-script writes. */
export const GHIDRA_EXPORT_SCHEMA = 1;

/** A detected Ghidra installation (headless launcher, JDK, version, pi32v2 module present). */
export interface GhidraInstall { home: string; analyzeHeadless: string; javaHome: string | null; version: string | null; hasPi32v2: boolean }

/** Command line, environment and output path of one analyzeHeadless run. */
export interface GhidraRunPlan {
  command: string;
  args: string[];
  projectDir: string;
  projectName: string;
  outputJson: string;
  scriptDir: string;
  env: Record<string, string>;
}

/** `analyzeHeadless <projectDir> <projectName> -import <image> -loader BinaryLoader -loader-baseAddr … -processor … -scriptPath … -postScript Fm1boxExport.java <out> <maxFns> -deleteProject` */
export function planGhidraRun(install: GhidraInstall, o: { imagePath: string; baseAddress: number; workDir: string; scriptDir: string; maxFunctions?: number; timeoutPerFileSec?: number }): GhidraRunPlan {
  const projectName = 'fm1box_anatomy';
  const outputJson = `${o.workDir.replace(/[\\/]+$/, '')}/ghidra-export.json`;
  const args = [
    o.workDir, projectName,
    '-import', o.imagePath,
    '-loader', 'BinaryLoader',
    '-loader-baseAddr', `0x${(o.baseAddress >>> 0).toString(16)}`,
    '-processor', GHIDRA_LANGUAGE,
    '-scriptPath', o.scriptDir,
    '-postScript', GHIDRA_EXPORT_SCRIPT, outputJson, String(o.maxFunctions ?? 4000),
    '-analysisTimeoutPerFile', String(o.timeoutPerFileSec ?? 900),
    '-deleteProject', '-overwrite',
  ];
  return { command: install.analyzeHeadless, args, projectDir: o.workDir, projectName, outputJson, scriptDir: o.scriptDir, env: install.javaHome ? { JAVA_HOME: install.javaHome } : {} };
}

/** One function of the Ghidra export (decompiled C when it succeeded). */
export interface GhidraFunction { address: number; name: string; size: number; callers: number[]; callees: number[]; decompiled: string | null; decompileError: string | null }
/** Parsed Ghidra export. */
export interface GhidraExport { schema: number; program: string; language: string; imageBase: number; functions: GhidraFunction[]; warnings: string[] }

/** Raised when the export file is malformed or of another schema. */
export class GhidraOutputError extends Error {
  constructor(message: string) { super(message); this.name = 'GhidraOutputError'; }
}

const addr = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v >>> 0 : NaN;
  if (typeof v !== 'string' || !/^(0x)?[0-9a-fA-F]{1,16}$/.test(v)) return NaN;
  return Number.parseInt(v.replace(/^0x/i, '').slice(-8), 16) >>> 0;
};

/** Parse and validate the exporter's JSON. Throws GhidraOutputError on anything malformed. */
export function parseGhidraExport(text: string): GhidraExport {
  let j: unknown;
  try { j = JSON.parse(text); } catch (err) { throw new GhidraOutputError(`Ghidra export is not valid JSON: ${err instanceof Error ? err.message : String(err)}`); }
  if (!j || typeof j !== 'object') throw new GhidraOutputError('Ghidra export is not an object.');
  const o = j as Record<string, unknown>;
  if (o.schema !== GHIDRA_EXPORT_SCHEMA) throw new GhidraOutputError(`Ghidra export has schema ${String(o.schema)}; expected ${GHIDRA_EXPORT_SCHEMA}.`);
  if (!Array.isArray(o.functions)) throw new GhidraOutputError('Ghidra export has no "functions" array.');
  const warnings: string[] = Array.isArray(o.warnings) ? o.warnings.map(String) : [];
  const functions: GhidraFunction[] = [];
  for (const f of o.functions as Array<Record<string, unknown>>) {
    const a = addr(f.address);
    if (!Number.isFinite(a)) { warnings.push(`skipped a function with a bad address: ${String(f.address)}`); continue; }
    functions.push({
      address: a, name: typeof f.name === 'string' ? f.name : `FUN_${a.toString(16)}`, size: Number(f.size) || 0,
      callers: Array.isArray(f.callers) ? f.callers.map(addr).filter(Number.isFinite) : [], callees: Array.isArray(f.callees) ? f.callees.map(addr).filter(Number.isFinite) : [],
      decompiled: typeof f.c === 'string' && f.c.length ? f.c : null, decompileError: typeof f.error === 'string' ? f.error : null,
    });
  }
  functions.sort((x, y) => x.address - y.address);
  return { schema: GHIDRA_EXPORT_SCHEMA, program: String(o.program ?? ''), language: String(o.language ?? ''), imageBase: addr(o.imageBase) || 0, functions, warnings };
}

/**
 * The exporter post-script (Ghidra's Java script API). It only reads the analysed program and writes JSON:
 * functions with address, size, callers, callees and decompiled C (the decompiler's approximation).
 */
export const GHIDRA_EXPORT_SCRIPT_SOURCE = String.raw`// Fm1boxExport.java — FM1box Firmware Anatomy exporter (post-script for analyzeHeadless).
// Usage: -postScript Fm1boxExport.java <output.json> <maxFunctions>
// Writes functions, cross-references and decompiled C as JSON. Reads the program; changes nothing.
//@category FM1box
import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.FunctionIterator;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.util.Set;

public class Fm1boxExport extends GhidraScript {
    private static String esc(String s) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default: if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.toString();
    }
    private static String addrs(Set<Function> fs) {
        StringBuilder b = new StringBuilder("[");
        boolean first = true;
        for (Function f : fs) { if (!first) b.append(','); first = false; b.append('"').append(f.getEntryPoint().toString()).append('"'); }
        return b.append(']').toString();
    }
    @Override
    public void run() throws Exception {
        String[] args = getScriptArgs();
        if (args.length < 1) { printerr("Fm1boxExport: output path missing"); return; }
        int max = args.length > 1 ? Integer.parseInt(args[1]) : 4000;
        DecompInterface dec = new DecompInterface();
        dec.openProgram(currentProgram);
        try (PrintWriter out = new PrintWriter(args[0], StandardCharsets.UTF_8)) {
            out.print("{\"schema\":1,\"program\":\"" + esc(currentProgram.getName()) + "\",\"language\":\"" + esc(currentProgram.getLanguageID().getIdAsString()) + "\",\"imageBase\":\"" + currentProgram.getImageBase().toString() + "\",\"functions\":[");
            FunctionIterator it = currentProgram.getFunctionManager().getFunctions(true);
            int n = 0;
            while (it.hasNext() && n < max && !monitor.isCancelled()) {
                Function f = it.next();
                if (n++ > 0) out.print(',');
                out.print("{\"address\":\"" + f.getEntryPoint().toString() + "\",\"name\":\"" + esc(f.getName()) + "\",\"size\":" + f.getBody().getNumAddresses());
                out.print(",\"callers\":" + addrs(f.getCallingFunctions(monitor)) + ",\"callees\":" + addrs(f.getCalledFunctions(monitor)));
                DecompileResults r = dec.decompileFunction(f, 30, monitor);
                if (r != null && r.decompileCompleted() && r.getDecompiledFunction() != null) out.print(",\"c\":\"" + esc(r.getDecompiledFunction().getC()) + "\"");
                else out.print(",\"error\":\"" + esc(r == null ? "no result" : String.valueOf(r.getErrorMessage())) + "\"");
                out.print('}');
            }
            out.print("],\"warnings\":[]}");
        } finally {
            dec.dispose();
        }
    }
}
`;

/** What to install for decompilation (Ghidra, a JDK, the pi32v2 language module). */
export const GHIDRA_REMEDIATION = 'Ghidra is optional and not bundled. Install Ghidra (https://github.com/NationalSecurityAgency/ghidra/releases) and a JDK 21, add the JieLi language module (https://github.com/kagaimiq/ghidra-jieli, language id pi32v2:LE:32:default) to Ghidra/Processors, then set GHIDRA_INSTALL_DIR (and JAVA_HOME) or pass the paths in settings. Without it, FM1box\'s own disassembly remains the binary path.';
