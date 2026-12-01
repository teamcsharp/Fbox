/* eslint-disable */
// GENERATED FILE — do not edit. Source: src/kernels.ts (FKL). Regenerate with:
//   pnpm exec jiti packages/instruments/scripts/gen-kernels.ts      (from system/)
// Float32 semantics: every f32 operation is rounded with Math.fround. Library functions and min/max are
// inlined: the kernels are leaf functions, so no floating-point value is passed or returned through a call.
import type { KernelFn, SampleRes } from '../runtime';
import { TABLES } from '../tables';

const f = Math.fround;
const T_pow2 = TABLES.pow2!;
const T_sine = TABLES.sine!;
const T_wavetable = TABLES.wavetable!;

/** fm.op — FM operator */
function k_fm_op(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_phase = F[fo];
  let s_y1 = F[fo + 1];
  let s_y2 = F[fo + 2];
  let s_lvl = F[fo + 3];
  const c_ratio = C[co];
  const c_detune = C[co + 1];
  const c_level = C[co + 2];
  const c_feedback = C[co + 3];
  const c_pitch = C[co + 4];
  const c_env = C[co + 5];
  const a_pm = P[po];
  const a_out = P[po + 1];
  let v_mtof_1_p = f(c_pitch + f(c_detune * 0.009999999776482582));
  let v_exp2_2_x = f(f(v_mtof_1_p - 69) * 0.0833333358168602);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_mtof_1_ret = f(440 * v_exp2_2_ret);
  let v_t_6 = f(f(v_mtof_1_ret * c_ratio) / sr);
  let v_inc = (v_t_6 < 0.5 ? v_t_6 : 0.5);
  let v_target = f(c_level * c_env);
  let v_dg = f(f(v_target - s_lvl) / nf);
  let v_g = s_lvl;
  if (c_feedback > 0) {
    let v_fb = f(c_feedback * 0.5);
    for (let i = 0; i < n; i++) {
      let v_t_8 = A[a_pm + i];
      let v_t_9 = (v_t_8 > (-1000) ? v_t_8 : (-1000));
      let v_sinq_7_p = f(f(s_phase + (v_t_9 < 1000 ? v_t_9 : 1000)) + f(f(s_y1 + s_y2) * v_fb));
      let v_sinq_7_x = f(v_sinq_7_p * 1024);
      let v_sinq_7_k = (v_sinq_7_x | 0);
      let v_sinq_7_fr = f(v_sinq_7_x - f(v_sinq_7_k));
      let v_sinq_7_j = (v_sinq_7_k & 1023);
      let v_sinq_7_a = T_sine[v_sinq_7_j];
      let v_sinq_7_ret = f(v_sinq_7_a + f(f(T_sine[((v_sinq_7_j + 1) | 0)] - v_sinq_7_a) * v_sinq_7_fr));
      let v_y = v_sinq_7_ret;
      s_y2 = s_y1;
      s_y1 = v_y;
      v_g = f(v_g + v_dg);
      A[a_out + i] = f(v_y * v_g);
      s_phase = f(s_phase + v_inc);
      if (s_phase >= 1) {
        s_phase = f(s_phase - 1);
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      v_g = f(v_g + v_dg);
      let v_t_11 = A[a_pm + i];
      let v_t_12 = (v_t_11 > (-1000) ? v_t_11 : (-1000));
      let v_sinq_10_p = f(s_phase + (v_t_12 < 1000 ? v_t_12 : 1000));
      let v_sinq_10_x = f(v_sinq_10_p * 1024);
      let v_sinq_10_k = (v_sinq_10_x | 0);
      let v_sinq_10_fr = f(v_sinq_10_x - f(v_sinq_10_k));
      let v_sinq_10_j = (v_sinq_10_k & 1023);
      let v_sinq_10_a = T_sine[v_sinq_10_j];
      let v_sinq_10_ret = f(v_sinq_10_a + f(f(T_sine[((v_sinq_10_j + 1) | 0)] - v_sinq_10_a) * v_sinq_10_fr));
      A[a_out + i] = f(v_sinq_10_ret * v_g);
      s_phase = f(s_phase + v_inc);
      if (s_phase >= 1) {
        s_phase = f(s_phase - 1);
      }
    }
    s_y1 = 0;
    s_y2 = 0;
  }
  s_lvl = v_target;
  F[fo] = s_phase;
  F[fo + 1] = s_y1;
  F[fo + 2] = s_y2;
  F[fo + 3] = s_lvl;
}

/** osc.sine — Sine oscillator */
function k_osc_sine(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_phase = F[fo];
  const c_coarse = C[co];
  const c_fine = C[co + 1];
  const c_ratio = C[co + 2];
  const c_gain = C[co + 3];
  const c_pitch = C[co + 4];
  const a_pm = P[po];
  const a_out = P[po + 1];
  let v_mtof_1_p = f(f(c_pitch + c_coarse) + f(c_fine * 0.009999999776482582));
  let v_exp2_2_x = f(f(v_mtof_1_p - 69) * 0.0833333358168602);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_mtof_1_ret = f(440 * v_exp2_2_ret);
  let v_t_6 = f(f(v_mtof_1_ret * c_ratio) / sr);
  let v_inc = (v_t_6 < 0.5 ? v_t_6 : 0.5);
  for (let i = 0; i < n; i++) {
    let v_t_8 = A[a_pm + i];
    let v_t_9 = (v_t_8 > (-1000) ? v_t_8 : (-1000));
    let v_sinq_7_p = f(s_phase + (v_t_9 < 1000 ? v_t_9 : 1000));
    let v_sinq_7_x = f(v_sinq_7_p * 1024);
    let v_sinq_7_k = (v_sinq_7_x | 0);
    let v_sinq_7_fr = f(v_sinq_7_x - f(v_sinq_7_k));
    let v_sinq_7_j = (v_sinq_7_k & 1023);
    let v_sinq_7_a = T_sine[v_sinq_7_j];
    let v_sinq_7_ret = f(v_sinq_7_a + f(f(T_sine[((v_sinq_7_j + 1) | 0)] - v_sinq_7_a) * v_sinq_7_fr));
    A[a_out + i] = f(v_sinq_7_ret * c_gain);
    s_phase = f(s_phase + v_inc);
    if (s_phase >= 1) {
      s_phase = f(s_phase - 1);
    }
  }
  F[fo] = s_phase;
}

/** osc.saw — Saw oscillator */
function k_osc_saw(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_phase = F[fo];
  const c_coarse = C[co];
  const c_fine = C[co + 1];
  const c_gain = C[co + 2];
  const c_pitch = C[co + 3];
  const a_out = P[po];
  let v_mtof_1_p = f(f(c_pitch + c_coarse) + f(c_fine * 0.009999999776482582));
  let v_exp2_2_x = f(f(v_mtof_1_p - 69) * 0.0833333358168602);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_mtof_1_ret = f(440 * v_exp2_2_ret);
  let v_t_6 = f(v_mtof_1_ret / sr);
  let v_inc = (v_t_6 < 0.44999998807907104 ? v_t_6 : 0.44999998807907104);
  for (let i = 0; i < n; i++) {
    let v_polyblep_7_t = s_phase;
    let v_polyblep_7_dt = v_inc;
    let v_polyblep_7_r = 0;
    if (v_polyblep_7_t < v_polyblep_7_dt) {
      let v_polyblep_7_u = f(v_polyblep_7_t / v_polyblep_7_dt);
      v_polyblep_7_r = f(f(f(v_polyblep_7_u + v_polyblep_7_u) - f(v_polyblep_7_u * v_polyblep_7_u)) - 1);
    } else {
      if (v_polyblep_7_t > f(1 - v_polyblep_7_dt)) {
        let v_polyblep_7_u = f(f(v_polyblep_7_t - 1) / v_polyblep_7_dt);
        v_polyblep_7_r = f(f(f(f(v_polyblep_7_u * v_polyblep_7_u) + v_polyblep_7_u) + v_polyblep_7_u) + 1);
      }
    }
    let v_polyblep_7_ret = v_polyblep_7_r;
    A[a_out + i] = f(f(f(f(2 * s_phase) - 1) - v_polyblep_7_ret) * c_gain);
    s_phase = f(s_phase + v_inc);
    if (s_phase >= 1) {
      s_phase = f(s_phase - 1);
    }
  }
  F[fo] = s_phase;
}

/** osc.pulse — Pulse oscillator */
function k_osc_pulse(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_phase = F[fo];
  const c_coarse = C[co];
  const c_fine = C[co + 1];
  const c_width = C[co + 2];
  const c_gain = C[co + 3];
  const c_pitch = C[co + 4];
  const a_out = P[po];
  let v_mtof_1_p = f(f(c_pitch + c_coarse) + f(c_fine * 0.009999999776482582));
  let v_exp2_2_x = f(f(v_mtof_1_p - 69) * 0.0833333358168602);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_mtof_1_ret = f(440 * v_exp2_2_ret);
  let v_t_6 = f(v_mtof_1_ret / sr);
  let v_inc = (v_t_6 < 0.44999998807907104 ? v_t_6 : 0.44999998807907104);
  for (let i = 0; i < n; i++) {
    let v_v = ((s_phase < c_width) ? 1 : (-1));
    let v_polyblep_7_t = s_phase;
    let v_polyblep_7_dt = v_inc;
    let v_polyblep_7_r = 0;
    if (v_polyblep_7_t < v_polyblep_7_dt) {
      let v_polyblep_7_u = f(v_polyblep_7_t / v_polyblep_7_dt);
      v_polyblep_7_r = f(f(f(v_polyblep_7_u + v_polyblep_7_u) - f(v_polyblep_7_u * v_polyblep_7_u)) - 1);
    } else {
      if (v_polyblep_7_t > f(1 - v_polyblep_7_dt)) {
        let v_polyblep_7_u = f(f(v_polyblep_7_t - 1) / v_polyblep_7_dt);
        v_polyblep_7_r = f(f(f(f(v_polyblep_7_u * v_polyblep_7_u) + v_polyblep_7_u) + v_polyblep_7_u) + 1);
      }
    }
    let v_polyblep_7_ret = v_polyblep_7_r;
    v_v = f(v_v + v_polyblep_7_ret);
    let v_t2 = f(s_phase - c_width);
    if (v_t2 < 0) {
      v_t2 = f(v_t2 + 1);
    }
    let v_polyblep_8_t = v_t2;
    let v_polyblep_8_dt = v_inc;
    let v_polyblep_8_r = 0;
    if (v_polyblep_8_t < v_polyblep_8_dt) {
      let v_polyblep_8_u = f(v_polyblep_8_t / v_polyblep_8_dt);
      v_polyblep_8_r = f(f(f(v_polyblep_8_u + v_polyblep_8_u) - f(v_polyblep_8_u * v_polyblep_8_u)) - 1);
    } else {
      if (v_polyblep_8_t > f(1 - v_polyblep_8_dt)) {
        let v_polyblep_8_u = f(f(v_polyblep_8_t - 1) / v_polyblep_8_dt);
        v_polyblep_8_r = f(f(f(f(v_polyblep_8_u * v_polyblep_8_u) + v_polyblep_8_u) + v_polyblep_8_u) + 1);
      }
    }
    let v_polyblep_8_ret = v_polyblep_8_r;
    v_v = f(v_v - v_polyblep_8_ret);
    A[a_out + i] = f(f(v_v - f(f(2 * c_width) - 1)) * c_gain);
    s_phase = f(s_phase + v_inc);
    if (s_phase >= 1) {
      s_phase = f(s_phase - 1);
    }
  }
  F[fo] = s_phase;
}

/** osc.tri — Triangle oscillator */
function k_osc_tri(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_phase = F[fo];
  let s_y = F[fo + 1];
  const c_coarse = C[co];
  const c_fine = C[co + 1];
  const c_gain = C[co + 2];
  const c_pitch = C[co + 3];
  const a_out = P[po];
  let v_mtof_1_p = f(f(c_pitch + c_coarse) + f(c_fine * 0.009999999776482582));
  let v_exp2_2_x = f(f(v_mtof_1_p - 69) * 0.0833333358168602);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_mtof_1_ret = f(440 * v_exp2_2_ret);
  let v_t_6 = f(v_mtof_1_ret / sr);
  let v_inc = (v_t_6 < 0.44999998807907104 ? v_t_6 : 0.44999998807907104);
  for (let i = 0; i < n; i++) {
    let v_q = ((s_phase < 0.5) ? 1 : (-1));
    let v_polyblep_7_t = s_phase;
    let v_polyblep_7_dt = v_inc;
    let v_polyblep_7_r = 0;
    if (v_polyblep_7_t < v_polyblep_7_dt) {
      let v_polyblep_7_u = f(v_polyblep_7_t / v_polyblep_7_dt);
      v_polyblep_7_r = f(f(f(v_polyblep_7_u + v_polyblep_7_u) - f(v_polyblep_7_u * v_polyblep_7_u)) - 1);
    } else {
      if (v_polyblep_7_t > f(1 - v_polyblep_7_dt)) {
        let v_polyblep_7_u = f(f(v_polyblep_7_t - 1) / v_polyblep_7_dt);
        v_polyblep_7_r = f(f(f(f(v_polyblep_7_u * v_polyblep_7_u) + v_polyblep_7_u) + v_polyblep_7_u) + 1);
      }
    }
    let v_polyblep_7_ret = v_polyblep_7_r;
    v_q = f(v_q + v_polyblep_7_ret);
    let v_t2 = f(s_phase + 0.5);
    if (v_t2 >= 1) {
      v_t2 = f(v_t2 - 1);
    }
    let v_polyblep_8_t = v_t2;
    let v_polyblep_8_dt = v_inc;
    let v_polyblep_8_r = 0;
    if (v_polyblep_8_t < v_polyblep_8_dt) {
      let v_polyblep_8_u = f(v_polyblep_8_t / v_polyblep_8_dt);
      v_polyblep_8_r = f(f(f(v_polyblep_8_u + v_polyblep_8_u) - f(v_polyblep_8_u * v_polyblep_8_u)) - 1);
    } else {
      if (v_polyblep_8_t > f(1 - v_polyblep_8_dt)) {
        let v_polyblep_8_u = f(f(v_polyblep_8_t - 1) / v_polyblep_8_dt);
        v_polyblep_8_r = f(f(f(f(v_polyblep_8_u * v_polyblep_8_u) + v_polyblep_8_u) + v_polyblep_8_u) + 1);
      }
    }
    let v_polyblep_8_ret = v_polyblep_8_r;
    v_q = f(v_q - v_polyblep_8_ret);
    s_y = f(s_y + f(v_inc * f(f(4 * v_q) - f(0.05000000074505806 * s_y))));
    A[a_out + i] = f(s_y * c_gain);
    s_phase = f(s_phase + v_inc);
    if (s_phase >= 1) {
      s_phase = f(s_phase - 1);
    }
  }
  F[fo] = s_phase;
  F[fo + 1] = s_y;
}

/** osc.noise — Noise */
function k_osc_noise(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_lp = F[fo];
  let s_seed = I[io];
  const c_color = C[co];
  const c_gain = C[co + 1];
  const a_out = P[po];
  let v_a = f(1 - f(c_color * 0.9800000190734863));
  for (let i = 0; i < n; i++) {
    let v_lcg_1_s = s_seed;
    let v_lcg_1_ret = ((Math.imul(v_lcg_1_s, 1664525) + 1013904223) | 0);
    s_seed = v_lcg_1_ret;
    let v_rnd_2_s = s_seed;
    let v_rnd_2_ret = f(f((v_rnd_2_s >> 8)) * 1.1920928955078125e-7);
    s_lp = f(s_lp + f(v_a * f(v_rnd_2_ret - s_lp)));
    A[a_out + i] = f(s_lp * c_gain);
  }
  F[fo] = s_lp;
  I[io] = s_seed;
}

/** wt.osc — Wavetable oscillator */
function k_wt_osc(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_phase = F[fo];
  const c_coarse = C[co];
  const c_fine = C[co + 1];
  const c_position = C[co + 2];
  const c_gain = C[co + 3];
  const c_pitch = C[co + 4];
  const a_pm = P[po];
  const a_out = P[po + 1];
  let v_mtof_1_p = f(f(c_pitch + c_coarse) + f(c_fine * 0.009999999776482582));
  let v_exp2_2_x = f(f(v_mtof_1_p - 69) * 0.0833333358168602);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_mtof_1_ret = f(440 * v_exp2_2_ret);
  let v_t_6 = f(v_mtof_1_ret / sr);
  let v_inc = (v_t_6 < 0.44999998807907104 ? v_t_6 : 0.44999998807907104);
  let v_pos = f(c_position * 6.999000072479248);
  let v_fi = (v_pos | 0);
  let v_ff = f(v_pos - f(v_fi));
  let v_b0 = Math.imul(v_fi, 257);
  let v_b1 = ((v_b0 + 257) | 0);
  for (let i = 0; i < n; i++) {
    let v_fract_7_x = f(s_phase + A[a_pm + i]);
    let v_t_8 = (v_fract_7_x > (-2000000000) ? v_fract_7_x : (-2000000000));
    let v_fract_7_c = (v_t_8 < 2000000000 ? v_t_8 : 2000000000);
    let v_fract_7_r = f(v_fract_7_c - f((v_fract_7_c | 0)));
    let v_fract_7_ret = ((v_fract_7_r < 0) ? f(v_fract_7_r + 1) : v_fract_7_r);
    let v_x = f(v_fract_7_ret * 256);
    let v_k = (v_x | 0);
    let v_fr = f(v_x - f(v_k));
    let v_j = (v_k & 255);
    let v_a = T_wavetable[((v_b0 + v_j) | 0)];
    v_a = f(v_a + f(f(T_wavetable[((((v_b0 + v_j) | 0) + 1) | 0)] - v_a) * v_fr));
    let v_c = T_wavetable[((v_b1 + v_j) | 0)];
    v_c = f(v_c + f(f(T_wavetable[((((v_b1 + v_j) | 0) + 1) | 0)] - v_c) * v_fr));
    A[a_out + i] = f(f(v_a + f(f(v_c - v_a) * v_ff)) * c_gain);
    s_phase = f(s_phase + v_inc);
    if (s_phase >= 1) {
      s_phase = f(s_phase - 1);
    }
  }
  F[fo] = s_phase;
}

/** filter.svf — State-variable filter */
function k_filter_svf(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_ic1 = F[fo];
  let s_ic2 = F[fo + 1];
  const c_cutoff = C[co];
  const c_res = C[co + 1];
  const c_keytrack = C[co + 2];
  const c_mod = C[co + 3];
  const c_pitch = C[co + 4];
  const a_in = P[po];
  const a_lp = P[po + 1];
  const a_bp = P[po + 2];
  const a_hp = P[po + 3];
  let v_exp2_2_x = f(c_mod + f(f(c_keytrack * f(c_pitch - 60)) * 0.0833333358168602));
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_tanpi_1_x = f(f(c_cutoff * v_exp2_2_ret) / sr);
  let v_t_6 = (v_tanpi_1_x > 0.000009999999747378752 ? v_tanpi_1_x : 0.000009999999747378752);
  let v_tanpi_1_h = f((v_t_6 < 0.49000000953674316 ? v_t_6 : 0.49000000953674316) * 0.5);
  let v_sin1_7_p = v_tanpi_1_h;
  let v_fract_8_x = v_sin1_7_p;
  let v_t_9 = (v_fract_8_x > (-2000000000) ? v_fract_8_x : (-2000000000));
  let v_fract_8_c = (v_t_9 < 2000000000 ? v_t_9 : 2000000000);
  let v_fract_8_r = f(v_fract_8_c - f((v_fract_8_c | 0)));
  let v_fract_8_ret = ((v_fract_8_r < 0) ? f(v_fract_8_r + 1) : v_fract_8_r);
  let v_sin1_7_x = f(v_fract_8_ret * 1024);
  let v_sin1_7_k = (v_sin1_7_x | 0);
  let v_sin1_7_fr = f(v_sin1_7_x - f(v_sin1_7_k));
  let v_sin1_7_j = (v_sin1_7_k & 1023);
  let v_sin1_7_a = T_sine[v_sin1_7_j];
  let v_sin1_7_ret = f(v_sin1_7_a + f(f(T_sine[((v_sin1_7_j + 1) | 0)] - v_sin1_7_a) * v_sin1_7_fr));
  let v_sin1_10_p = f(v_tanpi_1_h + 0.25);
  let v_fract_11_x = v_sin1_10_p;
  let v_t_12 = (v_fract_11_x > (-2000000000) ? v_fract_11_x : (-2000000000));
  let v_fract_11_c = (v_t_12 < 2000000000 ? v_t_12 : 2000000000);
  let v_fract_11_r = f(v_fract_11_c - f((v_fract_11_c | 0)));
  let v_fract_11_ret = ((v_fract_11_r < 0) ? f(v_fract_11_r + 1) : v_fract_11_r);
  let v_sin1_10_x = f(v_fract_11_ret * 1024);
  let v_sin1_10_k = (v_sin1_10_x | 0);
  let v_sin1_10_fr = f(v_sin1_10_x - f(v_sin1_10_k));
  let v_sin1_10_j = (v_sin1_10_k & 1023);
  let v_sin1_10_a = T_sine[v_sin1_10_j];
  let v_sin1_10_ret = f(v_sin1_10_a + f(f(T_sine[((v_sin1_10_j + 1) | 0)] - v_sin1_10_a) * v_sin1_10_fr));
  let v_tanpi_1_ret = f(v_sin1_7_ret / v_sin1_10_ret);
  let v_g = v_tanpi_1_ret;
  let v_k = f(2 - f(1.9600000381469727 * c_res));
  let v_a1 = f(1 / f(1 + f(v_g * f(v_g + v_k))));
  let v_a2 = f(v_g * v_a1);
  let v_a3 = f(v_g * v_a2);
  for (let i = 0; i < n; i++) {
    let v_v3 = f(A[a_in + i] - s_ic2);
    let v_v1 = f(f(v_a1 * s_ic1) + f(v_a2 * v_v3));
    let v_v2 = f(f(s_ic2 + f(v_a2 * s_ic1)) + f(v_a3 * v_v3));
    s_ic1 = f(f(2 * v_v1) - s_ic1);
    s_ic2 = f(f(2 * v_v2) - s_ic2);
    A[a_lp + i] = v_v2;
    A[a_bp + i] = v_v1;
    A[a_hp + i] = f(f(A[a_in + i] - f(v_k * v_v1)) - v_v2);
  }
  if (!((Math.abs(s_ic1) < 1000000) && (Math.abs(s_ic2) < 1000000))) {
    s_ic1 = 0;
    s_ic2 = 0;
  }
  F[fo] = s_ic1;
  F[fo + 1] = s_ic2;
}

/** filter.onepole — One-pole filter */
function k_filter_onepole(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_z = F[fo];
  const c_cutoff = C[co];
  const c_mode = C[co + 1];
  const c_mod = C[co + 2];
  const a_in = P[po];
  const a_out = P[po + 1];
  let v_exp2_2_x = c_mod;
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_t_6 = f(c_cutoff * v_exp2_2_ret);
  let v_t_7 = f(sr * 0.49000000953674316);
  let v_exp2_1_x = f(f((-9.064720153808594) * (v_t_6 < v_t_7 ? v_t_6 : v_t_7)) / sr);
  let v_t_8 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
  let v_exp2_1_c = (v_t_8 < 60 ? v_t_8 : 60);
  let v_floor_9_x = f(v_exp2_1_c + 0.5);
  let v_t_10 = (v_floor_9_x > (-2000000000) ? v_floor_9_x : (-2000000000));
  let v_floor_9_c = (v_t_10 < 2000000000 ? v_t_10 : 2000000000);
  let v_floor_9_t = f((v_floor_9_c | 0));
  let v_floor_9_ret = ((v_floor_9_t > v_floor_9_c) ? f(v_floor_9_t - 1) : v_floor_9_t);
  let v_exp2_1_fl = v_floor_9_ret;
  let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
  let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
  let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
  let v_a = f(1 - v_exp2_1_ret);
  for (let i = 0; i < n; i++) {
    s_z = f(s_z + f(v_a * f(A[a_in + i] - s_z)));
    A[a_out + i] = ((c_mode < 0.5) ? s_z : f(A[a_in + i] - s_z));
  }
  if (!(Math.abs(s_z) < 1000000)) {
    s_z = 0;
  }
  F[fo] = s_z;
}

/** filter.ladder — Ladder filter */
function k_filter_ladder(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_z1 = F[fo];
  let s_z2 = F[fo + 1];
  let s_z3 = F[fo + 2];
  let s_z4 = F[fo + 3];
  const c_cutoff = C[co];
  const c_res = C[co + 1];
  const c_drive = C[co + 2];
  const c_keytrack = C[co + 3];
  const c_mod = C[co + 4];
  const c_pitch = C[co + 5];
  const a_in = P[po];
  const a_out = P[po + 1];
  let v_exp2_1_x = f(c_mod + f(f(c_keytrack * f(c_pitch - 60)) * 0.0833333358168602));
  let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
  let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
  let v_floor_3_x = f(v_exp2_1_c + 0.5);
  let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
  let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
  let v_floor_3_t = f((v_floor_3_c | 0));
  let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
  let v_exp2_1_fl = v_floor_3_ret;
  let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
  let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
  let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
  let v_t_5 = f(c_cutoff * v_exp2_1_ret);
  let v_t_6 = f(sr * 0.44999998807907104);
  let v_fc = (v_t_5 < v_t_6 ? v_t_5 : v_t_6);
  let v_exp2_7_x = f(f((-9.064720153808594) * v_fc) / sr);
  let v_t_8 = (v_exp2_7_x > (-60) ? v_exp2_7_x : (-60));
  let v_exp2_7_c = (v_t_8 < 60 ? v_t_8 : 60);
  let v_floor_9_x = f(v_exp2_7_c + 0.5);
  let v_t_10 = (v_floor_9_x > (-2000000000) ? v_floor_9_x : (-2000000000));
  let v_floor_9_c = (v_t_10 < 2000000000 ? v_t_10 : 2000000000);
  let v_floor_9_t = f((v_floor_9_c | 0));
  let v_floor_9_ret = ((v_floor_9_t > v_floor_9_c) ? f(v_floor_9_t - 1) : v_floor_9_t);
  let v_exp2_7_fl = v_floor_9_ret;
  let v_exp2_7_r = f(f(v_exp2_7_c - v_exp2_7_fl) * 0.6931471824645996);
  let v_exp2_7_p = f(1 + f(v_exp2_7_r * f(1 + f(v_exp2_7_r * f(0.5 + f(v_exp2_7_r * f(0.1666666716337204 + f(v_exp2_7_r * f(0.0416666679084301 + f(v_exp2_7_r * f(0.008333333767950535 + f(v_exp2_7_r * 0.0013888889225199819))))))))))));
  let v_exp2_7_ret = f(v_exp2_7_p * T_pow2[(((v_exp2_7_fl | 0) + 64) | 0)]);
  let v_g = f(1 - v_exp2_7_ret);
  let v_k = f(c_res * 4);
  for (let i = 0; i < n; i++) {
    let v_tanh_11_x = f(f(A[a_in + i] * c_drive) - f(v_k * s_z4));
    let v_t_12 = (v_tanh_11_x > (-4) ? v_tanh_11_x : (-4));
    let v_tanh_11_c = (v_t_12 < 4 ? v_t_12 : 4);
    let v_tanh_11_q = f(v_tanh_11_c * v_tanh_11_c);
    let v_tanh_11_y = f(f(v_tanh_11_c * f(945 + f(v_tanh_11_q * f(105 + v_tanh_11_q)))) / f(945 + f(v_tanh_11_q * f(420 + f(v_tanh_11_q * 15)))));
    let v_t_13 = (v_tanh_11_y > (-1) ? v_tanh_11_y : (-1));
    let v_tanh_11_ret = (v_t_13 < 1 ? v_t_13 : 1);
    let v_x = v_tanh_11_ret;
    s_z1 = f(s_z1 + f(v_g * f(v_x - s_z1)));
    s_z2 = f(s_z2 + f(v_g * f(s_z1 - s_z2)));
    s_z3 = f(s_z3 + f(v_g * f(s_z2 - s_z3)));
    s_z4 = f(s_z4 + f(v_g * f(s_z3 - s_z4)));
    A[a_out + i] = s_z4;
  }
  if (!(Math.abs(s_z4) < 1000000)) {
    s_z1 = 0;
    s_z2 = 0;
    s_z3 = 0;
    s_z4 = 0;
  }
  F[fo] = s_z1;
  F[fo + 1] = s_z2;
  F[fo + 2] = s_z3;
  F[fo + 3] = s_z4;
}

/** env.adsr — ADSR envelope */
function k_env_adsr(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_level = F[fo];
  let s_gprev = F[fo + 1];
  let s_stage = I[io];
  const c_attack = C[co];
  const c_decay = C[co + 1];
  const c_sustain = C[co + 2];
  const c_release = C[co + 3];
  const c_gate = C[co + 4];
  const c_trig = C[co + 5];
  if ((c_gate > 0.5) && ((s_gprev <= 0.5) || (c_trig > 0))) {
    s_stage = 1;
  }
  if ((c_gate <= 0.5) && ((s_stage === 1) || (s_stage === 2))) {
    s_stage = 3;
  }
  s_gprev = c_gate;
  if (s_stage === 1) {
    s_level = f(s_level + f(nf / f(c_attack * sr)));
    if (s_level >= 1) {
      s_level = 1;
      s_stage = 2;
    }
  } else {
    if (s_stage === 2) {
      let v_exp2_1_x = f(f((-9.965784072875977) * nf) / f(c_decay * sr));
      let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
      let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
      let v_floor_3_x = f(v_exp2_1_c + 0.5);
      let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
      let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
      let v_floor_3_t = f((v_floor_3_c | 0));
      let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
      let v_exp2_1_fl = v_floor_3_ret;
      let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
      let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
      let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
      s_level = f(c_sustain + f(f(s_level - c_sustain) * v_exp2_1_ret));
    } else {
      if (s_stage === 3) {
        let v_exp2_5_x = f(f((-9.965784072875977) * nf) / f(c_release * sr));
        let v_t_6 = (v_exp2_5_x > (-60) ? v_exp2_5_x : (-60));
        let v_exp2_5_c = (v_t_6 < 60 ? v_t_6 : 60);
        let v_floor_7_x = f(v_exp2_5_c + 0.5);
        let v_t_8 = (v_floor_7_x > (-2000000000) ? v_floor_7_x : (-2000000000));
        let v_floor_7_c = (v_t_8 < 2000000000 ? v_t_8 : 2000000000);
        let v_floor_7_t = f((v_floor_7_c | 0));
        let v_floor_7_ret = ((v_floor_7_t > v_floor_7_c) ? f(v_floor_7_t - 1) : v_floor_7_t);
        let v_exp2_5_fl = v_floor_7_ret;
        let v_exp2_5_r = f(f(v_exp2_5_c - v_exp2_5_fl) * 0.6931471824645996);
        let v_exp2_5_p = f(1 + f(v_exp2_5_r * f(1 + f(v_exp2_5_r * f(0.5 + f(v_exp2_5_r * f(0.1666666716337204 + f(v_exp2_5_r * f(0.0416666679084301 + f(v_exp2_5_r * f(0.008333333767950535 + f(v_exp2_5_r * 0.0013888889225199819))))))))))));
        let v_exp2_5_ret = f(v_exp2_5_p * T_pow2[(((v_exp2_5_fl | 0) + 64) | 0)]);
        s_level = f(s_level * v_exp2_5_ret);
        if (s_level < 0.00009999999747378752) {
          s_level = 0;
          s_stage = 0;
        }
      }
    }
  }
  C[co + 6] = s_level;
  F[fo] = s_level;
  F[fo + 1] = s_gprev;
  I[io] = s_stage;
}

/** env.ar — AR envelope */
function k_env_ar(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_level = F[fo];
  let s_peak = F[fo + 1];
  let s_stage = I[io];
  const c_attack = C[co];
  const c_release = C[co + 1];
  const c_trig = C[co + 2];
  const c_gate = C[co + 3];
  if (c_trig > 0) {
    s_stage = 1;
    s_peak = c_trig;
  }
  if (s_stage === 1) {
    s_level = f(s_level + f(nf / f(c_attack * sr)));
    if (s_level >= 1) {
      s_level = 1;
      s_stage = 2;
    }
  } else {
    if (s_stage === 2) {
      if (c_gate <= 0.5) {
        s_stage = 3;
      }
    } else {
      if (s_stage === 3) {
        let v_exp2_1_x = f(f((-9.965784072875977) * nf) / f(c_release * sr));
        let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
        let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
        let v_floor_3_x = f(v_exp2_1_c + 0.5);
        let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
        let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
        let v_floor_3_t = f((v_floor_3_c | 0));
        let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
        let v_exp2_1_fl = v_floor_3_ret;
        let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
        let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
        let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
        s_level = f(s_level * v_exp2_1_ret);
        if (s_level < 0.00009999999747378752) {
          s_level = 0;
          s_stage = 0;
        }
      }
    }
  }
  C[co + 4] = f(s_level * s_peak);
  F[fo] = s_level;
  F[fo + 1] = s_peak;
  I[io] = s_stage;
}

/** env.multi — Multi-stage envelope */
function k_env_multi(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_level = F[fo];
  let s_from = F[fo + 1];
  let s_gprev = F[fo + 2];
  let s_stage = I[io];
  const c_t1 = C[co];
  const c_l1 = C[co + 1];
  const c_t2 = C[co + 2];
  const c_l2 = C[co + 3];
  const c_t3 = C[co + 4];
  const c_l3 = C[co + 5];
  const c_t4 = C[co + 6];
  const c_l4 = C[co + 7];
  const c_gate = C[co + 8];
  const c_trig = C[co + 9];
  if ((c_gate > 0.5) && ((s_gprev <= 0.5) || (c_trig > 0))) {
    s_stage = 1;
    s_from = s_level;
  }
  if (((c_gate <= 0.5) && (s_stage > 0)) && (s_stage < 4)) {
    s_stage = 4;
    s_from = s_level;
  }
  s_gprev = c_gate;
  if (s_stage > 0) {
    let v_target = ((s_stage === 1) ? c_l1 : ((s_stage === 2) ? c_l2 : ((s_stage === 3) ? c_l3 : c_l4)));
    let v_t = ((s_stage === 1) ? c_t1 : ((s_stage === 2) ? c_t2 : ((s_stage === 3) ? c_t3 : c_t4)));
    let v_step = f(f(Math.abs(f(v_target - s_from)) * nf) / f(v_t * sr));
    let v_d = f(v_target - s_level);
    if (Math.abs(v_d) <= v_step) {
      s_level = v_target;
      s_from = s_level;
      if (s_stage < 3) {
        s_stage = ((s_stage + 1) | 0);
      } else {
        if (s_stage === 4) {
          s_stage = 0;
        }
      }
    } else {
      s_level = f(s_level + ((v_d > 0) ? v_step : (-v_step)));
    }
  }
  C[co + 10] = s_level;
  F[fo] = s_level;
  F[fo + 1] = s_from;
  F[fo + 2] = s_gprev;
  I[io] = s_stage;
}

/** lfo.basic — LFO */
function k_lfo_basic(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_phase = F[fo];
  let s_held = F[fo + 1];
  let s_seed = I[io];
  const c_rate = C[co];
  const c_shape = C[co + 1];
  const c_depth = C[co + 2];
  const c_unipolar = C[co + 3];
  const c_trig = C[co + 4];
  const c_fm = C[co + 5];
  if (c_trig > 0) {
    s_phase = 0;
  }
  let v_v = s_held;
  if (c_shape < 0.5) {
    let v_sin1_1_p = s_phase;
    let v_fract_2_x = v_sin1_1_p;
    let v_t_3 = (v_fract_2_x > (-2000000000) ? v_fract_2_x : (-2000000000));
    let v_fract_2_c = (v_t_3 < 2000000000 ? v_t_3 : 2000000000);
    let v_fract_2_r = f(v_fract_2_c - f((v_fract_2_c | 0)));
    let v_fract_2_ret = ((v_fract_2_r < 0) ? f(v_fract_2_r + 1) : v_fract_2_r);
    let v_sin1_1_x = f(v_fract_2_ret * 1024);
    let v_sin1_1_k = (v_sin1_1_x | 0);
    let v_sin1_1_fr = f(v_sin1_1_x - f(v_sin1_1_k));
    let v_sin1_1_j = (v_sin1_1_k & 1023);
    let v_sin1_1_a = T_sine[v_sin1_1_j];
    let v_sin1_1_ret = f(v_sin1_1_a + f(f(T_sine[((v_sin1_1_j + 1) | 0)] - v_sin1_1_a) * v_sin1_1_fr));
    v_v = v_sin1_1_ret;
  } else {
    if (c_shape < 1.5) {
      v_v = ((s_phase < 0.5) ? f(f(4 * s_phase) - 1) : f(3 - f(4 * s_phase)));
    } else {
      if (c_shape < 2.5) {
        v_v = f(f(2 * s_phase) - 1);
      } else {
        if (c_shape < 3.5) {
          v_v = ((s_phase < 0.5) ? 1 : (-1));
        }
      }
    }
  }
  let v_exp2_4_x = c_fm;
  let v_t_5 = (v_exp2_4_x > (-60) ? v_exp2_4_x : (-60));
  let v_exp2_4_c = (v_t_5 < 60 ? v_t_5 : 60);
  let v_floor_6_x = f(v_exp2_4_c + 0.5);
  let v_t_7 = (v_floor_6_x > (-2000000000) ? v_floor_6_x : (-2000000000));
  let v_floor_6_c = (v_t_7 < 2000000000 ? v_t_7 : 2000000000);
  let v_floor_6_t = f((v_floor_6_c | 0));
  let v_floor_6_ret = ((v_floor_6_t > v_floor_6_c) ? f(v_floor_6_t - 1) : v_floor_6_t);
  let v_exp2_4_fl = v_floor_6_ret;
  let v_exp2_4_r = f(f(v_exp2_4_c - v_exp2_4_fl) * 0.6931471824645996);
  let v_exp2_4_p = f(1 + f(v_exp2_4_r * f(1 + f(v_exp2_4_r * f(0.5 + f(v_exp2_4_r * f(0.1666666716337204 + f(v_exp2_4_r * f(0.0416666679084301 + f(v_exp2_4_r * f(0.008333333767950535 + f(v_exp2_4_r * 0.0013888889225199819))))))))))));
  let v_exp2_4_ret = f(v_exp2_4_p * T_pow2[(((v_exp2_4_fl | 0) + 64) | 0)]);
  s_phase = f(s_phase + f(f(f(c_rate * v_exp2_4_ret) * nf) / sr));
  if (s_phase >= 1) {
    let v_fract_8_x = s_phase;
    let v_t_9 = (v_fract_8_x > (-2000000000) ? v_fract_8_x : (-2000000000));
    let v_fract_8_c = (v_t_9 < 2000000000 ? v_t_9 : 2000000000);
    let v_fract_8_r = f(v_fract_8_c - f((v_fract_8_c | 0)));
    let v_fract_8_ret = ((v_fract_8_r < 0) ? f(v_fract_8_r + 1) : v_fract_8_r);
    s_phase = v_fract_8_ret;
    let v_lcg_10_s = s_seed;
    let v_lcg_10_ret = ((Math.imul(v_lcg_10_s, 1664525) + 1013904223) | 0);
    s_seed = v_lcg_10_ret;
    let v_rnd_11_s = s_seed;
    let v_rnd_11_ret = f(f((v_rnd_11_s >> 8)) * 1.1920928955078125e-7);
    s_held = v_rnd_11_ret;
  }
  C[co + 6] = f(((c_unipolar > 0.5) ? f(f(v_v * 0.5) + 0.5) : v_v) * c_depth);
  F[fo] = s_phase;
  F[fo + 1] = s_held;
  I[io] = s_seed;
}

/** mod.scale — Scale / offset */
function k_mod_scale(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_scale = C[co];
  const c_offset = C[co + 1];
  const c_in = C[co + 2];
  C[co + 3] = f(f(c_in * c_scale) + c_offset);
}

/** mod.mix — Control mixer */
function k_mod_mix(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_amountA = C[co];
  const c_amountB = C[co + 1];
  const c_offset = C[co + 2];
  const c_a = C[co + 3];
  const c_b = C[co + 4];
  C[co + 5] = f(f(f(c_a * c_amountA) + f(c_b * c_amountB)) + c_offset);
}

/** mod.mul — Control multiply */
function k_mod_mul(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_a = C[co];
  const c_b = C[co + 1];
  C[co + 2] = f(c_a * c_b);
}

/** mod.slew — Slew limiter */
function k_mod_slew(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_cur = F[fo];
  const c_rise = C[co];
  const c_fall = C[co + 1];
  const c_in = C[co + 2];
  let v_d = f(c_in - s_cur);
  let v_c = ((v_d > 0) ? c_rise : c_fall);
  let v_exp2_1_x = f(f((-1.4426950216293335) * nf) / f(v_c * sr));
  let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
  let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
  let v_floor_3_x = f(v_exp2_1_c + 0.5);
  let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
  let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
  let v_floor_3_t = f((v_floor_3_c | 0));
  let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
  let v_exp2_1_fl = v_floor_3_ret;
  let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
  let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
  let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
  s_cur = f(s_cur + f(v_d * ((v_c < 0.0005000000237487257) ? 1 : f(1 - v_exp2_1_ret))));
  C[co + 3] = s_cur;
  F[fo] = s_cur;
}

/** mod.sh — Sample & hold */
function k_mod_sh(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_held = F[fo];
  const c_in = C[co];
  const c_trig = C[co + 1];
  if (c_trig > 0) {
    s_held = c_in;
  }
  C[co + 2] = s_held;
  F[fo] = s_held;
}

/** mod.c2a — Control to audio */
function k_mod_c2a(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_prev = F[fo];
  const c_in = C[co];
  const a_out = P[po];
  let v_d = f(f(c_in - s_prev) / nf);
  let v_v = s_prev;
  for (let i = 0; i < n; i++) {
    v_v = f(v_v + v_d);
    A[a_out + i] = v_v;
  }
  s_prev = c_in;
  F[fo] = s_prev;
}

/** mod.follow — Envelope follower */
function k_mod_follow(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_env = F[fo];
  const c_attack = C[co];
  const c_release = C[co + 1];
  const a_in = P[po];
  let v_exp2_1_x = f((-1442.6949462890625) / f(c_attack * sr));
  let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
  let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
  let v_floor_3_x = f(v_exp2_1_c + 0.5);
  let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
  let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
  let v_floor_3_t = f((v_floor_3_c | 0));
  let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
  let v_exp2_1_fl = v_floor_3_ret;
  let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
  let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
  let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
  let v_ca = f(1 - v_exp2_1_ret);
  let v_exp2_5_x = f((-1442.6949462890625) / f(c_release * sr));
  let v_t_6 = (v_exp2_5_x > (-60) ? v_exp2_5_x : (-60));
  let v_exp2_5_c = (v_t_6 < 60 ? v_t_6 : 60);
  let v_floor_7_x = f(v_exp2_5_c + 0.5);
  let v_t_8 = (v_floor_7_x > (-2000000000) ? v_floor_7_x : (-2000000000));
  let v_floor_7_c = (v_t_8 < 2000000000 ? v_t_8 : 2000000000);
  let v_floor_7_t = f((v_floor_7_c | 0));
  let v_floor_7_ret = ((v_floor_7_t > v_floor_7_c) ? f(v_floor_7_t - 1) : v_floor_7_t);
  let v_exp2_5_fl = v_floor_7_ret;
  let v_exp2_5_r = f(f(v_exp2_5_c - v_exp2_5_fl) * 0.6931471824645996);
  let v_exp2_5_p = f(1 + f(v_exp2_5_r * f(1 + f(v_exp2_5_r * f(0.5 + f(v_exp2_5_r * f(0.1666666716337204 + f(v_exp2_5_r * f(0.0416666679084301 + f(v_exp2_5_r * f(0.008333333767950535 + f(v_exp2_5_r * 0.0013888889225199819))))))))))));
  let v_exp2_5_ret = f(v_exp2_5_p * T_pow2[(((v_exp2_5_fl | 0) + 64) | 0)]);
  let v_cr = f(1 - v_exp2_5_ret);
  for (let i = 0; i < n; i++) {
    let v_x = Math.abs(A[a_in + i]);
    s_env = f(s_env + f(((v_x > s_env) ? v_ca : v_cr) * f(v_x - s_env)));
  }
  if (s_env < 9.999999974752427e-7) {
    s_env = 0;
  }
  C[co + 2] = s_env;
  F[fo] = s_env;
}

/** sample.player — Sample player */
function k_sample_player(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_pos = F[fo];
  let s_amp = F[fo + 1];
  let s_playing = I[io];
  const c_root = C[co + 1];
  const c_tune = C[co + 2];
  const c_start = C[co + 3];
  const c_looping = C[co + 4];
  const c_loopStart = C[co + 5];
  const c_loopEnd = C[co + 6];
  const c_gain = C[co + 7];
  const c_pitch = C[co + 8];
  const c_trig = C[co + 9];
  const c_gate = C[co + 10];
  const a_out = P[po];
  const r_sample = R[C[co] | 0], r_sample_d = r_sample.data, r_sample_n = r_sample.frames, r_sample_r = f(r_sample.rate);
  let v_ln = r_sample_n;
  let v_lnf = f(v_ln);
  if (c_trig > 0) {
    s_pos = f(c_start * v_lnf);
    s_playing = 1;
    s_amp = c_trig;
  }
  let v_exp2_1_x = f(f(f(c_pitch - c_root) + f(c_tune * 0.009999999776482582)) * 0.0833333358168602);
  let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
  let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
  let v_floor_3_x = f(v_exp2_1_c + 0.5);
  let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
  let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
  let v_floor_3_t = f((v_floor_3_c | 0));
  let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
  let v_exp2_1_fl = v_floor_3_ret;
  let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
  let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
  let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
  let v_t_5 = f(f(v_exp2_1_ret * r_sample_r) / sr);
  let v_step = (v_t_5 < 64 ? v_t_5 : 64);
  let v_ls = f(c_loopStart * v_lnf);
  let v_t_6 = f(c_loopEnd * v_lnf);
  let v_t_7 = f(v_ls + 2);
  let v_t_8 = (v_t_6 > v_t_7 ? v_t_6 : v_t_7);
  let v_t_9 = f(v_lnf - 1);
  let v_le = (v_t_8 < v_t_9 ? v_t_8 : v_t_9);
  let v_lw = ((((c_looping > 0.5) && (c_gate > 0.5)) && (f(v_le - v_ls) >= 2)) ? 1 : 0);
  for (let i = 0; i < n; i++) {
    let v_y = 0;
    if (s_playing !== 0) {
      let v_k = (s_pos | 0);
      if (v_k >= ((v_ln - 1) | 0)) {
        s_playing = 0;
      } else {
        let v_a = r_sample_d[v_k];
        v_y = f(v_a + f(f(r_sample_d[((v_k + 1) | 0)] - v_a) * f(s_pos - f(v_k))));
        s_pos = f(s_pos + v_step);
        if ((v_lw > 0.5) && (s_pos >= v_le)) {
          let v_fract_10_x = f(f(s_pos - v_le) / f(v_le - v_ls));
          let v_t_11 = (v_fract_10_x > (-2000000000) ? v_fract_10_x : (-2000000000));
          let v_fract_10_c = (v_t_11 < 2000000000 ? v_t_11 : 2000000000);
          let v_fract_10_r = f(v_fract_10_c - f((v_fract_10_c | 0)));
          let v_fract_10_ret = ((v_fract_10_r < 0) ? f(v_fract_10_r + 1) : v_fract_10_r);
          s_pos = f(v_ls + f(v_fract_10_ret * f(v_le - v_ls)));
        }
      }
    }
    A[a_out + i] = f(f(v_y * s_amp) * c_gain);
  }
  F[fo] = s_pos;
  F[fo + 1] = s_amp;
  I[io] = s_playing;
}

/** drum.kick — Kick drum */
function k_drum_kick(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_phase = F[fo];
  let s_env = F[fo + 1];
  let s_penv = F[fo + 2];
  let s_cenv = F[fo + 3];
  let s_amp = F[fo + 4];
  let s_seed = I[io];
  const c_tune = C[co];
  const c_decay = C[co + 1];
  const c_punch = C[co + 2];
  const c_click = C[co + 3];
  const c_level = C[co + 4];
  const c_trig = C[co + 5];
  const a_out = P[po];
  if (c_trig > 0) {
    s_env = 1;
    s_penv = 1;
    s_cenv = 1;
    s_phase = 0;
    s_amp = c_trig;
  }
  let v_t60_1_seconds = c_decay;
  let v_t60_1_fs = sr;
  let v_exp2_2_x = f((-9.965784072875977) / f((v_t60_1_seconds > 0.00009999999747378752 ? v_t60_1_seconds : 0.00009999999747378752) * v_t60_1_fs));
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_t60_1_ret = v_exp2_2_ret;
  let v_ad = v_t60_1_ret;
  let v_t60_6_seconds = 0.05999999865889549;
  let v_t60_6_fs = sr;
  let v_exp2_7_x = f((-9.965784072875977) / f((v_t60_6_seconds > 0.00009999999747378752 ? v_t60_6_seconds : 0.00009999999747378752) * v_t60_6_fs));
  let v_t_8 = (v_exp2_7_x > (-60) ? v_exp2_7_x : (-60));
  let v_exp2_7_c = (v_t_8 < 60 ? v_t_8 : 60);
  let v_floor_9_x = f(v_exp2_7_c + 0.5);
  let v_t_10 = (v_floor_9_x > (-2000000000) ? v_floor_9_x : (-2000000000));
  let v_floor_9_c = (v_t_10 < 2000000000 ? v_t_10 : 2000000000);
  let v_floor_9_t = f((v_floor_9_c | 0));
  let v_floor_9_ret = ((v_floor_9_t > v_floor_9_c) ? f(v_floor_9_t - 1) : v_floor_9_t);
  let v_exp2_7_fl = v_floor_9_ret;
  let v_exp2_7_r = f(f(v_exp2_7_c - v_exp2_7_fl) * 0.6931471824645996);
  let v_exp2_7_p = f(1 + f(v_exp2_7_r * f(1 + f(v_exp2_7_r * f(0.5 + f(v_exp2_7_r * f(0.1666666716337204 + f(v_exp2_7_r * f(0.0416666679084301 + f(v_exp2_7_r * f(0.008333333767950535 + f(v_exp2_7_r * 0.0013888889225199819))))))))))));
  let v_exp2_7_ret = f(v_exp2_7_p * T_pow2[(((v_exp2_7_fl | 0) + 64) | 0)]);
  let v_t60_6_ret = v_exp2_7_ret;
  let v_pd = v_t60_6_ret;
  let v_t60_11_seconds = 0.006000000052154064;
  let v_t60_11_fs = sr;
  let v_exp2_12_x = f((-9.965784072875977) / f((v_t60_11_seconds > 0.00009999999747378752 ? v_t60_11_seconds : 0.00009999999747378752) * v_t60_11_fs));
  let v_t_13 = (v_exp2_12_x > (-60) ? v_exp2_12_x : (-60));
  let v_exp2_12_c = (v_t_13 < 60 ? v_t_13 : 60);
  let v_floor_14_x = f(v_exp2_12_c + 0.5);
  let v_t_15 = (v_floor_14_x > (-2000000000) ? v_floor_14_x : (-2000000000));
  let v_floor_14_c = (v_t_15 < 2000000000 ? v_t_15 : 2000000000);
  let v_floor_14_t = f((v_floor_14_c | 0));
  let v_floor_14_ret = ((v_floor_14_t > v_floor_14_c) ? f(v_floor_14_t - 1) : v_floor_14_t);
  let v_exp2_12_fl = v_floor_14_ret;
  let v_exp2_12_r = f(f(v_exp2_12_c - v_exp2_12_fl) * 0.6931471824645996);
  let v_exp2_12_p = f(1 + f(v_exp2_12_r * f(1 + f(v_exp2_12_r * f(0.5 + f(v_exp2_12_r * f(0.1666666716337204 + f(v_exp2_12_r * f(0.0416666679084301 + f(v_exp2_12_r * f(0.008333333767950535 + f(v_exp2_12_r * 0.0013888889225199819))))))))))));
  let v_exp2_12_ret = f(v_exp2_12_p * T_pow2[(((v_exp2_12_fl | 0) + 64) | 0)]);
  let v_t60_11_ret = v_exp2_12_ret;
  let v_cd = v_t60_11_ret;
  let v_k = f(c_tune / sr);
  for (let i = 0; i < n; i++) {
    let v_lcg_16_s = s_seed;
    let v_lcg_16_ret = ((Math.imul(v_lcg_16_s, 1664525) + 1013904223) | 0);
    s_seed = v_lcg_16_ret;
    let v_sinq_17_p = s_phase;
    let v_sinq_17_x = f(v_sinq_17_p * 1024);
    let v_sinq_17_k = (v_sinq_17_x | 0);
    let v_sinq_17_fr = f(v_sinq_17_x - f(v_sinq_17_k));
    let v_sinq_17_j = (v_sinq_17_k & 1023);
    let v_sinq_17_a = T_sine[v_sinq_17_j];
    let v_sinq_17_ret = f(v_sinq_17_a + f(f(T_sine[((v_sinq_17_j + 1) | 0)] - v_sinq_17_a) * v_sinq_17_fr));
    let v_rnd_18_s = s_seed;
    let v_rnd_18_ret = f(f((v_rnd_18_s >> 8)) * 1.1920928955078125e-7);
    let v_y = f(f(v_sinq_17_ret * s_env) + f(f(f(v_rnd_18_ret * s_cenv) * c_click) * 0.5));
    let v_tanh_19_x = f(f(v_y * s_amp) * 1.5);
    let v_t_20 = (v_tanh_19_x > (-4) ? v_tanh_19_x : (-4));
    let v_tanh_19_c = (v_t_20 < 4 ? v_t_20 : 4);
    let v_tanh_19_q = f(v_tanh_19_c * v_tanh_19_c);
    let v_tanh_19_y = f(f(v_tanh_19_c * f(945 + f(v_tanh_19_q * f(105 + v_tanh_19_q)))) / f(945 + f(v_tanh_19_q * f(420 + f(v_tanh_19_q * 15)))));
    let v_t_21 = (v_tanh_19_y > (-1) ? v_tanh_19_y : (-1));
    let v_tanh_19_ret = (v_t_21 < 1 ? v_t_21 : 1);
    A[a_out + i] = f(v_tanh_19_ret * c_level);
    s_phase = f(s_phase + f(v_k * f(1 + f(f(c_punch * 4) * s_penv))));
    if (s_phase >= 1) {
      s_phase = f(s_phase - 1);
    }
    s_env = f(s_env * v_ad);
    s_penv = f(s_penv * v_pd);
    s_cenv = f(s_cenv * v_cd);
  }
  if (s_env < 0.000009999999747378752) {
    s_env = 0;
    s_penv = 0;
    s_cenv = 0;
  }
  F[fo] = s_phase;
  F[fo + 1] = s_env;
  F[fo + 2] = s_penv;
  F[fo + 3] = s_cenv;
  F[fo + 4] = s_amp;
  I[io] = s_seed;
}

/** drum.snare — Snare drum */
function k_drum_snare(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_ph1 = F[fo];
  let s_ph2 = F[fo + 1];
  let s_env = F[fo + 2];
  let s_nenv = F[fo + 3];
  let s_lp = F[fo + 4];
  let s_amp = F[fo + 5];
  let s_seed = I[io];
  const c_tune = C[co];
  const c_tone = C[co + 1];
  const c_decay = C[co + 2];
  const c_snappy = C[co + 3];
  const c_level = C[co + 4];
  const c_trig = C[co + 5];
  const a_out = P[po];
  if (c_trig > 0) {
    s_env = 1;
    s_nenv = 1;
    s_ph1 = 0;
    s_ph2 = 0;
    s_amp = c_trig;
  }
  let v_t60_1_seconds = f(c_decay * 0.6000000238418579);
  let v_t60_1_fs = sr;
  let v_exp2_2_x = f((-9.965784072875977) / f((v_t60_1_seconds > 0.00009999999747378752 ? v_t60_1_seconds : 0.00009999999747378752) * v_t60_1_fs));
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_t60_1_ret = v_exp2_2_ret;
  let v_ad = v_t60_1_ret;
  let v_t60_6_seconds = f(c_decay * f(0.30000001192092896 + c_snappy));
  let v_t60_6_fs = sr;
  let v_exp2_7_x = f((-9.965784072875977) / f((v_t60_6_seconds > 0.00009999999747378752 ? v_t60_6_seconds : 0.00009999999747378752) * v_t60_6_fs));
  let v_t_8 = (v_exp2_7_x > (-60) ? v_exp2_7_x : (-60));
  let v_exp2_7_c = (v_t_8 < 60 ? v_t_8 : 60);
  let v_floor_9_x = f(v_exp2_7_c + 0.5);
  let v_t_10 = (v_floor_9_x > (-2000000000) ? v_floor_9_x : (-2000000000));
  let v_floor_9_c = (v_t_10 < 2000000000 ? v_t_10 : 2000000000);
  let v_floor_9_t = f((v_floor_9_c | 0));
  let v_floor_9_ret = ((v_floor_9_t > v_floor_9_c) ? f(v_floor_9_t - 1) : v_floor_9_t);
  let v_exp2_7_fl = v_floor_9_ret;
  let v_exp2_7_r = f(f(v_exp2_7_c - v_exp2_7_fl) * 0.6931471824645996);
  let v_exp2_7_p = f(1 + f(v_exp2_7_r * f(1 + f(v_exp2_7_r * f(0.5 + f(v_exp2_7_r * f(0.1666666716337204 + f(v_exp2_7_r * f(0.0416666679084301 + f(v_exp2_7_r * f(0.008333333767950535 + f(v_exp2_7_r * 0.0013888889225199819))))))))))));
  let v_exp2_7_ret = f(v_exp2_7_p * T_pow2[(((v_exp2_7_fl | 0) + 64) | 0)]);
  let v_t60_6_ret = v_exp2_7_ret;
  let v_nd = v_t60_6_ret;
  let v_k1 = f(c_tune / sr);
  let v_k2 = f(v_k1 * 1.8300000429153442);
  let v_exp2_11_x = f(f((-9.064720153808594) * 1500) / sr);
  let v_t_12 = (v_exp2_11_x > (-60) ? v_exp2_11_x : (-60));
  let v_exp2_11_c = (v_t_12 < 60 ? v_t_12 : 60);
  let v_floor_13_x = f(v_exp2_11_c + 0.5);
  let v_t_14 = (v_floor_13_x > (-2000000000) ? v_floor_13_x : (-2000000000));
  let v_floor_13_c = (v_t_14 < 2000000000 ? v_t_14 : 2000000000);
  let v_floor_13_t = f((v_floor_13_c | 0));
  let v_floor_13_ret = ((v_floor_13_t > v_floor_13_c) ? f(v_floor_13_t - 1) : v_floor_13_t);
  let v_exp2_11_fl = v_floor_13_ret;
  let v_exp2_11_r = f(f(v_exp2_11_c - v_exp2_11_fl) * 0.6931471824645996);
  let v_exp2_11_p = f(1 + f(v_exp2_11_r * f(1 + f(v_exp2_11_r * f(0.5 + f(v_exp2_11_r * f(0.1666666716337204 + f(v_exp2_11_r * f(0.0416666679084301 + f(v_exp2_11_r * f(0.008333333767950535 + f(v_exp2_11_r * 0.0013888889225199819))))))))))));
  let v_exp2_11_ret = f(v_exp2_11_p * T_pow2[(((v_exp2_11_fl | 0) + 64) | 0)]);
  let v_hc = f(1 - v_exp2_11_ret);
  let v_bodyGain = f(1 - f(c_tone * 0.699999988079071));
  let v_noiseGain = f(0.30000001192092896 + c_tone);
  for (let i = 0; i < n; i++) {
    let v_lcg_15_s = s_seed;
    let v_lcg_15_ret = ((Math.imul(v_lcg_15_s, 1664525) + 1013904223) | 0);
    s_seed = v_lcg_15_ret;
    let v_rnd_16_s = s_seed;
    let v_rnd_16_ret = f(f((v_rnd_16_s >> 8)) * 1.1920928955078125e-7);
    let v_w = v_rnd_16_ret;
    s_lp = f(s_lp + f(v_hc * f(v_w - s_lp)));
    let v_sinq_17_p = s_ph1;
    let v_sinq_17_x = f(v_sinq_17_p * 1024);
    let v_sinq_17_k = (v_sinq_17_x | 0);
    let v_sinq_17_fr = f(v_sinq_17_x - f(v_sinq_17_k));
    let v_sinq_17_j = (v_sinq_17_k & 1023);
    let v_sinq_17_a = T_sine[v_sinq_17_j];
    let v_sinq_17_ret = f(v_sinq_17_a + f(f(T_sine[((v_sinq_17_j + 1) | 0)] - v_sinq_17_a) * v_sinq_17_fr));
    let v_sinq_18_p = s_ph2;
    let v_sinq_18_x = f(v_sinq_18_p * 1024);
    let v_sinq_18_k = (v_sinq_18_x | 0);
    let v_sinq_18_fr = f(v_sinq_18_x - f(v_sinq_18_k));
    let v_sinq_18_j = (v_sinq_18_k & 1023);
    let v_sinq_18_a = T_sine[v_sinq_18_j];
    let v_sinq_18_ret = f(v_sinq_18_a + f(f(T_sine[((v_sinq_18_j + 1) | 0)] - v_sinq_18_a) * v_sinq_18_fr));
    let v_y = f(f(f(f(v_sinq_17_ret + f(0.6000000238418579 * v_sinq_18_ret)) * s_env) * v_bodyGain) + f(f(f(v_w - s_lp) * s_nenv) * v_noiseGain));
    let v_tanh_19_x = f(v_y * s_amp);
    let v_t_20 = (v_tanh_19_x > (-4) ? v_tanh_19_x : (-4));
    let v_tanh_19_c = (v_t_20 < 4 ? v_t_20 : 4);
    let v_tanh_19_q = f(v_tanh_19_c * v_tanh_19_c);
    let v_tanh_19_y = f(f(v_tanh_19_c * f(945 + f(v_tanh_19_q * f(105 + v_tanh_19_q)))) / f(945 + f(v_tanh_19_q * f(420 + f(v_tanh_19_q * 15)))));
    let v_t_21 = (v_tanh_19_y > (-1) ? v_tanh_19_y : (-1));
    let v_tanh_19_ret = (v_t_21 < 1 ? v_t_21 : 1);
    A[a_out + i] = f(v_tanh_19_ret * c_level);
    s_ph1 = f(s_ph1 + v_k1);
    if (s_ph1 >= 1) {
      s_ph1 = f(s_ph1 - 1);
    }
    s_ph2 = f(s_ph2 + v_k2);
    if (s_ph2 >= 1) {
      s_ph2 = f(s_ph2 - 1);
    }
    s_env = f(s_env * v_ad);
    s_nenv = f(s_nenv * v_nd);
  }
  if (s_env < 0.000009999999747378752) {
    s_env = 0;
  }
  if (s_nenv < 0.000009999999747378752) {
    s_nenv = 0;
  }
  F[fo] = s_ph1;
  F[fo + 1] = s_ph2;
  F[fo + 2] = s_env;
  F[fo + 3] = s_nenv;
  F[fo + 4] = s_lp;
  F[fo + 5] = s_amp;
  I[io] = s_seed;
}

/** drum.hat — Hi-hat */
function k_drum_hat(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_p0 = F[fo];
  let s_p1 = F[fo + 1];
  let s_p2 = F[fo + 2];
  let s_p3 = F[fo + 3];
  let s_p4 = F[fo + 4];
  let s_p5 = F[fo + 5];
  let s_env = F[fo + 6];
  let s_h1 = F[fo + 7];
  let s_h2 = F[fo + 8];
  let s_amp = F[fo + 9];
  let s_seed = I[io];
  const c_tune = C[co];
  const c_decay = C[co + 1];
  const c_tone = C[co + 2];
  const c_level = C[co + 3];
  const c_trig = C[co + 4];
  const a_out = P[po];
  if (c_trig > 0) {
    s_env = 1;
    s_amp = c_trig;
  }
  let v_t60_1_seconds = c_decay;
  let v_t60_1_fs = sr;
  let v_exp2_2_x = f((-9.965784072875977) / f((v_t60_1_seconds > 0.00009999999747378752 ? v_t60_1_seconds : 0.00009999999747378752) * v_t60_1_fs));
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_t60_1_ret = v_exp2_2_ret;
  let v_ad = v_t60_1_ret;
  let v_k = f(c_tune / sr);
  let v_exp2_6_x = f(f((-9.064720153808594) * f(3000 + f(6000 * c_tone))) / sr);
  let v_t_7 = (v_exp2_6_x > (-60) ? v_exp2_6_x : (-60));
  let v_exp2_6_c = (v_t_7 < 60 ? v_t_7 : 60);
  let v_floor_8_x = f(v_exp2_6_c + 0.5);
  let v_t_9 = (v_floor_8_x > (-2000000000) ? v_floor_8_x : (-2000000000));
  let v_floor_8_c = (v_t_9 < 2000000000 ? v_t_9 : 2000000000);
  let v_floor_8_t = f((v_floor_8_c | 0));
  let v_floor_8_ret = ((v_floor_8_t > v_floor_8_c) ? f(v_floor_8_t - 1) : v_floor_8_t);
  let v_exp2_6_fl = v_floor_8_ret;
  let v_exp2_6_r = f(f(v_exp2_6_c - v_exp2_6_fl) * 0.6931471824645996);
  let v_exp2_6_p = f(1 + f(v_exp2_6_r * f(1 + f(v_exp2_6_r * f(0.5 + f(v_exp2_6_r * f(0.1666666716337204 + f(v_exp2_6_r * f(0.0416666679084301 + f(v_exp2_6_r * f(0.008333333767950535 + f(v_exp2_6_r * 0.0013888889225199819))))))))))));
  let v_exp2_6_ret = f(v_exp2_6_p * T_pow2[(((v_exp2_6_fl | 0) + 64) | 0)]);
  let v_hc = f(1 - v_exp2_6_ret);
  for (let i = 0; i < n; i++) {
    let v_lcg_10_s = s_seed;
    let v_lcg_10_ret = ((Math.imul(v_lcg_10_s, 1664525) + 1013904223) | 0);
    s_seed = v_lcg_10_ret;
    let v_rnd_11_s = s_seed;
    let v_rnd_11_ret = f(f((v_rnd_11_s >> 8)) * 1.1920928955078125e-7);
    let v_m = f(v_rnd_11_ret * 2);
    s_p0 = f(s_p0 + f(205.3000030517578 * v_k));
    if (s_p0 >= 1) {
      s_p0 = f(s_p0 - 1);
    }
    v_m = f(v_m + ((s_p0 < 0.5) ? 1 : (-1)));
    s_p1 = f(s_p1 + f(304.3999938964844 * v_k));
    if (s_p1 >= 1) {
      s_p1 = f(s_p1 - 1);
    }
    v_m = f(v_m + ((s_p1 < 0.5) ? 1 : (-1)));
    s_p2 = f(s_p2 + f(369.6000061035156 * v_k));
    if (s_p2 >= 1) {
      s_p2 = f(s_p2 - 1);
    }
    v_m = f(v_m + ((s_p2 < 0.5) ? 1 : (-1)));
    s_p3 = f(s_p3 + f(522.7000122070312 * v_k));
    if (s_p3 >= 1) {
      s_p3 = f(s_p3 - 1);
    }
    v_m = f(v_m + ((s_p3 < 0.5) ? 1 : (-1)));
    s_p4 = f(s_p4 + f(540 * v_k));
    if (s_p4 >= 1) {
      s_p4 = f(s_p4 - 1);
    }
    v_m = f(v_m + ((s_p4 < 0.5) ? 1 : (-1)));
    s_p5 = f(s_p5 + f(800 * v_k));
    if (s_p5 >= 1) {
      s_p5 = f(s_p5 - 1);
    }
    v_m = f(v_m + ((s_p5 < 0.5) ? 1 : (-1)));
    s_h1 = f(s_h1 + f(v_hc * f(v_m - s_h1)));
    let v_s = f(v_m - s_h1);
    s_h2 = f(s_h2 + f(v_hc * f(v_s - s_h2)));
    A[a_out + i] = f(f(f(f(f(v_s - s_h2) * s_env) * s_amp) * c_level) * 0.25);
    s_env = f(s_env * v_ad);
  }
  if (s_env < 0.000009999999747378752) {
    s_env = 0;
  }
  F[fo] = s_p0;
  F[fo + 1] = s_p1;
  F[fo + 2] = s_p2;
  F[fo + 3] = s_p3;
  F[fo + 4] = s_p4;
  F[fo + 5] = s_p5;
  F[fo + 6] = s_env;
  F[fo + 7] = s_h1;
  F[fo + 8] = s_h2;
  F[fo + 9] = s_amp;
  I[io] = s_seed;
}

/** gran.cloud — Granular cloud */
function k_gran_cloud(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_timer = F[fo];
  let s_g0pos = F[fo + 1];
  let s_g0ph = F[fo + 2];
  let s_g0step = F[fo + 3];
  let s_g1pos = F[fo + 4];
  let s_g1ph = F[fo + 5];
  let s_g1step = F[fo + 6];
  let s_g2pos = F[fo + 7];
  let s_g2ph = F[fo + 8];
  let s_g2step = F[fo + 9];
  let s_g3pos = F[fo + 10];
  let s_g3ph = F[fo + 11];
  let s_g3step = F[fo + 12];
  let s_w = I[io];
  let s_next = I[io + 1];
  let s_seed = I[io + 2];
  const b_ring = I[io + 3], bl_ring = I[io + 4];
  const c_size = C[co];
  const c_density = C[co + 1];
  const c_pitch = C[co + 2];
  const c_spray = C[co + 3];
  const c_mix = C[co + 4];
  const a_in = P[po];
  const a_out = P[po + 1];
  let v_ln = bl_ring;
  let v_lnf = f(v_ln);
  let v_exp2_1_x = f(c_pitch * 0.0833333358168602);
  let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
  let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
  let v_floor_3_x = f(v_exp2_1_c + 0.5);
  let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
  let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
  let v_floor_3_t = f((v_floor_3_c | 0));
  let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
  let v_exp2_1_fl = v_floor_3_ret;
  let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
  let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
  let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
  let v_ratio = v_exp2_1_ret;
  let v_t_5 = f(f(c_size * 0.0010000000474974513) * sr);
  let v_t_6 = (v_t_5 > 16 ? v_t_5 : 16);
  let v_t_7 = f(v_lnf * 0.20000000298023224);
  let v_sizeF = (v_t_6 < v_t_7 ? v_t_6 : v_t_7);
  let v_phInc = f(1 / v_sizeF);
  let v_interval = f(sr / c_density);
  let v_t_8 = f(v_ratio - 1);
  let v_lead = f(f((v_t_8 > 0 ? v_t_8 : 0) * v_sizeF) + 2);
  for (let i = 0; i < n; i++) {
    F[b_ring + s_w] = A[a_in + i];
    s_timer = f(s_timer - 1);
    if (s_timer <= 0) {
      s_timer = f(s_timer + v_interval);
      let v_lcg_9_s = s_seed;
      let v_lcg_9_ret = ((Math.imul(v_lcg_9_s, 1664525) + 1013904223) | 0);
      s_seed = v_lcg_9_ret;
      let v_rnd_10_s = s_seed;
      let v_rnd_10_ret = f(f((v_rnd_10_s >> 8)) * 1.1920928955078125e-7);
      let v_t_11 = f(v_lead + f(f(f(c_spray * f(f(v_rnd_10_ret * 0.5) + 0.5)) * v_lnf) * 0.4000000059604645));
      let v_t_12 = f(v_lnf - 4);
      let v_back = (v_t_11 < v_t_12 ? v_t_11 : v_t_12);
      let v_st = f(f(s_w) - v_back);
      if (v_st < 0) {
        v_st = f(v_st + v_lnf);
      }
      if (s_next === 0) {
        s_g0pos = v_st;
        s_g0ph = 0;
        s_g0step = v_ratio;
      } else {
        if (s_next === 1) {
          s_g1pos = v_st;
          s_g1ph = 0;
          s_g1step = v_ratio;
        } else {
          if (s_next === 2) {
            s_g2pos = v_st;
            s_g2ph = 0;
            s_g2step = v_ratio;
          } else {
            if (s_next === 3) {
              s_g3pos = v_st;
              s_g3ph = 0;
              s_g3step = v_ratio;
            }
          }
        }
      }
      s_next = (((s_next + 1) | 0) & 3);
    }
    let v_acc = 0;
    if (s_g0ph < 1) {
      let v_k = (s_g0pos | 0);
      let v_fr = f(s_g0pos - f(v_k));
      if (v_k >= v_ln) {
        v_k = ((v_k - v_ln) | 0);
      }
      let v_j = ((v_k + 1) | 0);
      if (v_j >= v_ln) {
        v_j = 0;
      }
      let v_a = F[b_ring + v_k];
      let v_sinq_13_p = f(s_g0ph * 0.5);
      let v_sinq_13_x = f(v_sinq_13_p * 1024);
      let v_sinq_13_k = (v_sinq_13_x | 0);
      let v_sinq_13_fr = f(v_sinq_13_x - f(v_sinq_13_k));
      let v_sinq_13_j = (v_sinq_13_k & 1023);
      let v_sinq_13_a = T_sine[v_sinq_13_j];
      let v_sinq_13_ret = f(v_sinq_13_a + f(f(T_sine[((v_sinq_13_j + 1) | 0)] - v_sinq_13_a) * v_sinq_13_fr));
      let v_h = v_sinq_13_ret;
      v_acc = f(v_acc + f(f(f(v_a + f(f(F[b_ring + v_j] - v_a) * v_fr)) * v_h) * v_h));
      s_g0ph = f(s_g0ph + v_phInc);
      s_g0pos = f(s_g0pos + s_g0step);
      if (s_g0pos >= v_lnf) {
        s_g0pos = f(s_g0pos - v_lnf);
      }
    }
    if (s_g1ph < 1) {
      let v_k = (s_g1pos | 0);
      let v_fr = f(s_g1pos - f(v_k));
      if (v_k >= v_ln) {
        v_k = ((v_k - v_ln) | 0);
      }
      let v_j = ((v_k + 1) | 0);
      if (v_j >= v_ln) {
        v_j = 0;
      }
      let v_a = F[b_ring + v_k];
      let v_sinq_14_p = f(s_g1ph * 0.5);
      let v_sinq_14_x = f(v_sinq_14_p * 1024);
      let v_sinq_14_k = (v_sinq_14_x | 0);
      let v_sinq_14_fr = f(v_sinq_14_x - f(v_sinq_14_k));
      let v_sinq_14_j = (v_sinq_14_k & 1023);
      let v_sinq_14_a = T_sine[v_sinq_14_j];
      let v_sinq_14_ret = f(v_sinq_14_a + f(f(T_sine[((v_sinq_14_j + 1) | 0)] - v_sinq_14_a) * v_sinq_14_fr));
      let v_h = v_sinq_14_ret;
      v_acc = f(v_acc + f(f(f(v_a + f(f(F[b_ring + v_j] - v_a) * v_fr)) * v_h) * v_h));
      s_g1ph = f(s_g1ph + v_phInc);
      s_g1pos = f(s_g1pos + s_g1step);
      if (s_g1pos >= v_lnf) {
        s_g1pos = f(s_g1pos - v_lnf);
      }
    }
    if (s_g2ph < 1) {
      let v_k = (s_g2pos | 0);
      let v_fr = f(s_g2pos - f(v_k));
      if (v_k >= v_ln) {
        v_k = ((v_k - v_ln) | 0);
      }
      let v_j = ((v_k + 1) | 0);
      if (v_j >= v_ln) {
        v_j = 0;
      }
      let v_a = F[b_ring + v_k];
      let v_sinq_15_p = f(s_g2ph * 0.5);
      let v_sinq_15_x = f(v_sinq_15_p * 1024);
      let v_sinq_15_k = (v_sinq_15_x | 0);
      let v_sinq_15_fr = f(v_sinq_15_x - f(v_sinq_15_k));
      let v_sinq_15_j = (v_sinq_15_k & 1023);
      let v_sinq_15_a = T_sine[v_sinq_15_j];
      let v_sinq_15_ret = f(v_sinq_15_a + f(f(T_sine[((v_sinq_15_j + 1) | 0)] - v_sinq_15_a) * v_sinq_15_fr));
      let v_h = v_sinq_15_ret;
      v_acc = f(v_acc + f(f(f(v_a + f(f(F[b_ring + v_j] - v_a) * v_fr)) * v_h) * v_h));
      s_g2ph = f(s_g2ph + v_phInc);
      s_g2pos = f(s_g2pos + s_g2step);
      if (s_g2pos >= v_lnf) {
        s_g2pos = f(s_g2pos - v_lnf);
      }
    }
    if (s_g3ph < 1) {
      let v_k = (s_g3pos | 0);
      let v_fr = f(s_g3pos - f(v_k));
      if (v_k >= v_ln) {
        v_k = ((v_k - v_ln) | 0);
      }
      let v_j = ((v_k + 1) | 0);
      if (v_j >= v_ln) {
        v_j = 0;
      }
      let v_a = F[b_ring + v_k];
      let v_sinq_16_p = f(s_g3ph * 0.5);
      let v_sinq_16_x = f(v_sinq_16_p * 1024);
      let v_sinq_16_k = (v_sinq_16_x | 0);
      let v_sinq_16_fr = f(v_sinq_16_x - f(v_sinq_16_k));
      let v_sinq_16_j = (v_sinq_16_k & 1023);
      let v_sinq_16_a = T_sine[v_sinq_16_j];
      let v_sinq_16_ret = f(v_sinq_16_a + f(f(T_sine[((v_sinq_16_j + 1) | 0)] - v_sinq_16_a) * v_sinq_16_fr));
      let v_h = v_sinq_16_ret;
      v_acc = f(v_acc + f(f(f(v_a + f(f(F[b_ring + v_j] - v_a) * v_fr)) * v_h) * v_h));
      s_g3ph = f(s_g3ph + v_phInc);
      s_g3pos = f(s_g3pos + s_g3step);
      if (s_g3pos >= v_lnf) {
        s_g3pos = f(s_g3pos - v_lnf);
      }
    }
    A[a_out + i] = f(f(A[a_in + i] * f(1 - c_mix)) + f(f(v_acc * c_mix) * 0.699999988079071));
    s_w = ((s_w + 1) | 0);
    if (s_w >= v_ln) {
      s_w = 0;
    }
  }
  F[fo] = s_timer;
  F[fo + 1] = s_g0pos;
  F[fo + 2] = s_g0ph;
  F[fo + 3] = s_g0step;
  F[fo + 4] = s_g1pos;
  F[fo + 5] = s_g1ph;
  F[fo + 6] = s_g1step;
  F[fo + 7] = s_g2pos;
  F[fo + 8] = s_g2ph;
  F[fo + 9] = s_g2step;
  F[fo + 10] = s_g3pos;
  F[fo + 11] = s_g3ph;
  F[fo + 12] = s_g3step;
  I[io] = s_w;
  I[io + 1] = s_next;
  I[io + 2] = s_seed;
}

/** phys.pluck — Plucked string */
function k_phys_pluck(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_lp = F[fo];
  let s_amp = F[fo + 1];
  let s_w = I[io];
  let s_exc = I[io + 1];
  let s_seed = I[io + 2];
  const b_line = I[io + 3], bl_line = I[io + 4];
  const c_tune = C[co];
  const c_decay = C[co + 1];
  const c_bright = C[co + 2];
  const c_level = C[co + 3];
  const c_pitch = C[co + 4];
  const c_trig = C[co + 5];
  const a_out = P[po];
  let v_ln = bl_line;
  let v_a = f(0.25 + f(0.75 * c_bright));
  let v_mtof_1_p = f(c_pitch + f(c_tune * 0.009999999776482582));
  let v_exp2_2_x = f(f(v_mtof_1_p - 69) * 0.0833333358168602);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_mtof_1_ret = f(440 * v_exp2_2_ret);
  let v_t_6 = f(f(sr / v_mtof_1_ret) - f(f(1 - v_a) / v_a));
  let v_t_7 = (v_t_6 > 2 ? v_t_6 : 2);
  let v_t_8 = f(((v_ln - 2) | 0));
  let v_per = (v_t_7 < v_t_8 ? v_t_7 : v_t_8);
  let v_exp2_9_x = f(f((-9.965784072875977) * v_per) / f(c_decay * sr));
  let v_t_10 = (v_exp2_9_x > (-60) ? v_exp2_9_x : (-60));
  let v_exp2_9_c = (v_t_10 < 60 ? v_t_10 : 60);
  let v_floor_11_x = f(v_exp2_9_c + 0.5);
  let v_t_12 = (v_floor_11_x > (-2000000000) ? v_floor_11_x : (-2000000000));
  let v_floor_11_c = (v_t_12 < 2000000000 ? v_t_12 : 2000000000);
  let v_floor_11_t = f((v_floor_11_c | 0));
  let v_floor_11_ret = ((v_floor_11_t > v_floor_11_c) ? f(v_floor_11_t - 1) : v_floor_11_t);
  let v_exp2_9_fl = v_floor_11_ret;
  let v_exp2_9_r = f(f(v_exp2_9_c - v_exp2_9_fl) * 0.6931471824645996);
  let v_exp2_9_p = f(1 + f(v_exp2_9_r * f(1 + f(v_exp2_9_r * f(0.5 + f(v_exp2_9_r * f(0.1666666716337204 + f(v_exp2_9_r * f(0.0416666679084301 + f(v_exp2_9_r * f(0.008333333767950535 + f(v_exp2_9_r * 0.0013888889225199819))))))))))));
  let v_exp2_9_ret = f(v_exp2_9_p * T_pow2[(((v_exp2_9_fl | 0) + 64) | 0)]);
  let v_fbk = v_exp2_9_ret;
  if (c_trig > 0) {
    s_exc = (((v_per | 0) + 1) | 0);
    s_amp = c_trig;
  }
  for (let i = 0; i < n; i++) {
    let v_dp = f(f(s_w) - v_per);
    if (v_dp < 0) {
      v_dp = f(v_dp + f(v_ln));
    }
    let v_dk = (v_dp | 0);
    let v_df = f(v_dp - f(v_dk));
    if (v_dk >= v_ln) {
      v_dk = ((v_dk - v_ln) | 0);
    }
    let v_dj = ((v_dk + 1) | 0);
    if (v_dj >= v_ln) {
      v_dj = 0;
    }
    let v_d = F[b_line + v_dk];
    v_d = f(v_d + f(f(F[b_line + v_dj] - v_d) * v_df));
    let v_x = 0;
    if (s_exc > 0) {
      let v_lcg_13_s = s_seed;
      let v_lcg_13_ret = ((Math.imul(v_lcg_13_s, 1664525) + 1013904223) | 0);
      s_seed = v_lcg_13_ret;
      let v_rnd_14_s = s_seed;
      let v_rnd_14_ret = f(f((v_rnd_14_s >> 8)) * 1.1920928955078125e-7);
      v_x = f(v_rnd_14_ret * s_amp);
      s_exc = ((s_exc - 1) | 0);
    }
    s_lp = f(s_lp + f(v_a * f(v_d - s_lp)));
    let v_y = f(v_x + f(s_lp * v_fbk));
    F[b_line + s_w] = v_y;
    s_w = ((s_w + 1) | 0);
    if (s_w >= v_ln) {
      s_w = 0;
    }
    A[a_out + i] = f(v_y * c_level);
  }
  if (!(Math.abs(s_lp) < 100)) {
    s_lp = 0;
  }
  F[fo] = s_lp;
  F[fo + 1] = s_amp;
  I[io] = s_w;
  I[io + 1] = s_exc;
  I[io + 2] = s_seed;
}

/** mix.vca — VCA */
function k_mix_vca(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_g = F[fo];
  const c_gain = C[co];
  const c_cv = C[co + 1];
  const a_in = P[po];
  const a_out = P[po + 1];
  let v_target = f(c_gain * c_cv);
  let v_dg = f(f(v_target - s_g) / nf);
  let v_v = s_g;
  for (let i = 0; i < n; i++) {
    v_v = f(v_v + v_dg);
    A[a_out + i] = f(A[a_in + i] * v_v);
  }
  s_g = v_target;
  F[fo] = s_g;
}

/** mix.mixer4 — 4-channel mixer */
function k_mix_mixer4(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_level1 = C[co];
  const c_level2 = C[co + 1];
  const c_level3 = C[co + 2];
  const c_level4 = C[co + 3];
  const c_master = C[co + 4];
  const a_in1 = P[po];
  const a_in2 = P[po + 1];
  const a_in3 = P[po + 2];
  const a_in4 = P[po + 3];
  const a_out = P[po + 4];
  for (let i = 0; i < n; i++) {
    A[a_out + i] = f(f(f(f(f(A[a_in1 + i] * c_level1) + f(A[a_in2 + i] * c_level2)) + f(A[a_in3 + i] * c_level3)) + f(A[a_in4 + i] * c_level4)) * c_master);
  }
}

/** mix.pan — Pan */
function k_mix_pan(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_pan = C[co];
  const a_in = P[po];
  const a_l = P[po + 1];
  const a_r = P[po + 2];
  let v_a = f(f(c_pan + 1) * 0.125);
  let v_sin1_1_p = f(v_a + 0.25);
  let v_fract_2_x = v_sin1_1_p;
  let v_t_3 = (v_fract_2_x > (-2000000000) ? v_fract_2_x : (-2000000000));
  let v_fract_2_c = (v_t_3 < 2000000000 ? v_t_3 : 2000000000);
  let v_fract_2_r = f(v_fract_2_c - f((v_fract_2_c | 0)));
  let v_fract_2_ret = ((v_fract_2_r < 0) ? f(v_fract_2_r + 1) : v_fract_2_r);
  let v_sin1_1_x = f(v_fract_2_ret * 1024);
  let v_sin1_1_k = (v_sin1_1_x | 0);
  let v_sin1_1_fr = f(v_sin1_1_x - f(v_sin1_1_k));
  let v_sin1_1_j = (v_sin1_1_k & 1023);
  let v_sin1_1_a = T_sine[v_sin1_1_j];
  let v_sin1_1_ret = f(v_sin1_1_a + f(f(T_sine[((v_sin1_1_j + 1) | 0)] - v_sin1_1_a) * v_sin1_1_fr));
  let v_gl = v_sin1_1_ret;
  let v_sin1_4_p = v_a;
  let v_fract_5_x = v_sin1_4_p;
  let v_t_6 = (v_fract_5_x > (-2000000000) ? v_fract_5_x : (-2000000000));
  let v_fract_5_c = (v_t_6 < 2000000000 ? v_t_6 : 2000000000);
  let v_fract_5_r = f(v_fract_5_c - f((v_fract_5_c | 0)));
  let v_fract_5_ret = ((v_fract_5_r < 0) ? f(v_fract_5_r + 1) : v_fract_5_r);
  let v_sin1_4_x = f(v_fract_5_ret * 1024);
  let v_sin1_4_k = (v_sin1_4_x | 0);
  let v_sin1_4_fr = f(v_sin1_4_x - f(v_sin1_4_k));
  let v_sin1_4_j = (v_sin1_4_k & 1023);
  let v_sin1_4_a = T_sine[v_sin1_4_j];
  let v_sin1_4_ret = f(v_sin1_4_a + f(f(T_sine[((v_sin1_4_j + 1) | 0)] - v_sin1_4_a) * v_sin1_4_fr));
  let v_gr = v_sin1_4_ret;
  for (let i = 0; i < n; i++) {
    A[a_l + i] = f(A[a_in + i] * v_gl);
    A[a_r + i] = f(A[a_in + i] * v_gr);
  }
}

/** mix.xfade — Crossfade */
function k_mix_xfade(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_mix = C[co];
  const a_a = P[po];
  const a_b = P[po + 1];
  const a_out = P[po + 2];
  for (let i = 0; i < n; i++) {
    A[a_out + i] = f(A[a_a + i] + f(f(A[a_b + i] - A[a_a + i]) * c_mix));
  }
}

/** mix.mul — Ring modulator */
function k_mix_mul(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_gain = C[co];
  const a_a = P[po];
  const a_b = P[po + 1];
  const a_out = P[po + 2];
  for (let i = 0; i < n; i++) {
    A[a_out + i] = f(f(A[a_a + i] * A[a_b + i]) * c_gain);
  }
}

/** bus.voiceMix — Voice mix bus */
function k_bus_voiceMix(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_gain = C[co];
  const a_in = P[po];
  const a_out = P[po + 1];
  for (let i = 0; i < n; i++) {
    A[a_out + i] = f(A[a_in + i] * c_gain);
  }
}

/** fx.delay — Delay */
function k_fx_delay(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_lp = F[fo];
  let s_w = I[io];
  const b_line = I[io + 1], bl_line = I[io + 2];
  const c_time = C[co];
  const c_feedback = C[co + 1];
  const c_damp = C[co + 2];
  const c_mix = C[co + 3];
  const a_in = P[po];
  const a_out = P[po + 1];
  let v_ln = bl_line;
  let v_t_1 = f(f(c_time * 0.0010000000474974513) * sr);
  let v_t_2 = (v_t_1 > 1 ? v_t_1 : 1);
  let v_t_3 = f(((v_ln - 2) | 0));
  let v_t = (v_t_2 < v_t_3 ? v_t_2 : v_t_3);
  let v_a = f(1 - f(c_damp * 0.8999999761581421));
  for (let i = 0; i < n; i++) {
    let v_dp = f(f(s_w) - v_t);
    if (v_dp < 0) {
      v_dp = f(v_dp + f(v_ln));
    }
    let v_dk = (v_dp | 0);
    let v_df = f(v_dp - f(v_dk));
    if (v_dk >= v_ln) {
      v_dk = ((v_dk - v_ln) | 0);
    }
    let v_dj = ((v_dk + 1) | 0);
    if (v_dj >= v_ln) {
      v_dj = 0;
    }
    let v_d = F[b_line + v_dk];
    v_d = f(v_d + f(f(F[b_line + v_dj] - v_d) * v_df));
    s_lp = f(s_lp + f(v_a * f(v_d - s_lp)));
    F[b_line + s_w] = f(A[a_in + i] + f(s_lp * c_feedback));
    s_w = ((s_w + 1) | 0);
    if (s_w >= v_ln) {
      s_w = 0;
    }
    A[a_out + i] = f(f(A[a_in + i] * f(1 - c_mix)) + f(v_d * c_mix));
  }
  if (!(Math.abs(s_lp) < 1000000)) {
    s_lp = 0;
  }
  F[fo] = s_lp;
  I[io] = s_w;
}

/** fx.chorus — Chorus */
function k_fx_chorus(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_phase = F[fo];
  let s_w = I[io];
  const b_line = I[io + 1], bl_line = I[io + 2];
  const c_rate = C[co];
  const c_depth = C[co + 1];
  const c_mix = C[co + 2];
  const a_in = P[po];
  const a_l = P[po + 1];
  const a_r = P[po + 2];
  let v_ln = bl_line;
  let v_top = f(((v_ln - 2) | 0));
  let v_base = f(0.012000000104308128 * sr);
  let v_dep = f(f(c_depth * 0.006000000052154064) * sr);
  let v_inc = f(c_rate / sr);
  for (let i = 0; i < n; i++) {
    F[b_line + s_w] = A[a_in + i];
    let v_sinq_1_p = s_phase;
    let v_sinq_1_x = f(v_sinq_1_p * 1024);
    let v_sinq_1_k = (v_sinq_1_x | 0);
    let v_sinq_1_fr = f(v_sinq_1_x - f(v_sinq_1_k));
    let v_sinq_1_j = (v_sinq_1_k & 1023);
    let v_sinq_1_a = T_sine[v_sinq_1_j];
    let v_sinq_1_ret = f(v_sinq_1_a + f(f(T_sine[((v_sinq_1_j + 1) | 0)] - v_sinq_1_a) * v_sinq_1_fr));
    let v_t_2 = f(v_base + f(v_dep * v_sinq_1_ret));
    let v_da = (v_t_2 < v_top ? v_t_2 : v_top);
    let v_sinq_3_p = f(s_phase + 0.25);
    let v_sinq_3_x = f(v_sinq_3_p * 1024);
    let v_sinq_3_k = (v_sinq_3_x | 0);
    let v_sinq_3_fr = f(v_sinq_3_x - f(v_sinq_3_k));
    let v_sinq_3_j = (v_sinq_3_k & 1023);
    let v_sinq_3_a = T_sine[v_sinq_3_j];
    let v_sinq_3_ret = f(v_sinq_3_a + f(f(T_sine[((v_sinq_3_j + 1) | 0)] - v_sinq_3_a) * v_sinq_3_fr));
    let v_t_4 = f(v_base + f(v_dep * v_sinq_3_ret));
    let v_db = (v_t_4 < v_top ? v_t_4 : v_top);
    let v_xp = f(f(s_w) - v_da);
    if (v_xp < 0) {
      v_xp = f(v_xp + f(v_ln));
    }
    let v_xk = (v_xp | 0);
    let v_xf = f(v_xp - f(v_xk));
    if (v_xk >= v_ln) {
      v_xk = ((v_xk - v_ln) | 0);
    }
    let v_xj = ((v_xk + 1) | 0);
    if (v_xj >= v_ln) {
      v_xj = 0;
    }
    let v_x = F[b_line + v_xk];
    v_x = f(v_x + f(f(F[b_line + v_xj] - v_x) * v_xf));
    let v_yp = f(f(s_w) - v_db);
    if (v_yp < 0) {
      v_yp = f(v_yp + f(v_ln));
    }
    let v_yk = (v_yp | 0);
    let v_yf = f(v_yp - f(v_yk));
    if (v_yk >= v_ln) {
      v_yk = ((v_yk - v_ln) | 0);
    }
    let v_yj = ((v_yk + 1) | 0);
    if (v_yj >= v_ln) {
      v_yj = 0;
    }
    let v_y = F[b_line + v_yk];
    v_y = f(v_y + f(f(F[b_line + v_yj] - v_y) * v_yf));
    A[a_l + i] = f(A[a_in + i] + f(f(v_x - A[a_in + i]) * c_mix));
    A[a_r + i] = f(A[a_in + i] + f(f(v_y - A[a_in + i]) * c_mix));
    s_phase = f(s_phase + v_inc);
    if (s_phase >= 1) {
      s_phase = f(s_phase - 1);
    }
    s_w = ((s_w + 1) | 0);
    if (s_w >= v_ln) {
      s_w = 0;
    }
  }
  F[fo] = s_phase;
  I[io] = s_w;
}

/** fx.reverb — Reverb */
function k_fx_reverb(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_cf0 = F[fo];
  let s_cf1 = F[fo + 1];
  let s_cf2 = F[fo + 2];
  let s_cf3 = F[fo + 3];
  let s_ci0 = I[io];
  let s_ci1 = I[io + 1];
  let s_ci2 = I[io + 2];
  let s_ci3 = I[io + 3];
  let s_ai0 = I[io + 4];
  let s_ai1 = I[io + 5];
  let s_ai2 = I[io + 6];
  let s_ai3 = I[io + 7];
  const b_comb0 = I[io + 8], bl_comb0 = I[io + 9];
  const b_comb1 = I[io + 10], bl_comb1 = I[io + 11];
  const b_comb2 = I[io + 12], bl_comb2 = I[io + 13];
  const b_comb3 = I[io + 14], bl_comb3 = I[io + 15];
  const b_ap0 = I[io + 16], bl_ap0 = I[io + 17];
  const b_ap1 = I[io + 18], bl_ap1 = I[io + 19];
  const b_ap2 = I[io + 20], bl_ap2 = I[io + 21];
  const b_ap3 = I[io + 22], bl_ap3 = I[io + 23];
  const c_size = C[co];
  const c_damp = C[co + 1];
  const c_mix = C[co + 2];
  const a_in = P[po];
  const a_l = P[po + 1];
  const a_r = P[po + 2];
  let v_fb = f(0.699999988079071 + f(0.2800000011920929 * c_size));
  let v_d1 = f(0.05000000074505806 + f(0.75 * c_damp));
  let v_d2 = f(1 - v_d1);
  for (let i = 0; i < n; i++) {
    let v_x = f(A[a_in + i] * 0.029999999329447746);
    let v_acc = 0;
    let v_c0 = F[b_comb0 + s_ci0];
    v_acc = f(v_acc + v_c0);
    s_cf0 = f(f(v_c0 * v_d2) + f(s_cf0 * v_d1));
    F[b_comb0 + s_ci0] = f(v_x + f(s_cf0 * v_fb));
    s_ci0 = ((s_ci0 + 1) | 0);
    if (s_ci0 >= bl_comb0) {
      s_ci0 = 0;
    }
    let v_c1 = F[b_comb1 + s_ci1];
    v_acc = f(v_acc + v_c1);
    s_cf1 = f(f(v_c1 * v_d2) + f(s_cf1 * v_d1));
    F[b_comb1 + s_ci1] = f(v_x + f(s_cf1 * v_fb));
    s_ci1 = ((s_ci1 + 1) | 0);
    if (s_ci1 >= bl_comb1) {
      s_ci1 = 0;
    }
    let v_c2 = F[b_comb2 + s_ci2];
    v_acc = f(v_acc + v_c2);
    s_cf2 = f(f(v_c2 * v_d2) + f(s_cf2 * v_d1));
    F[b_comb2 + s_ci2] = f(v_x + f(s_cf2 * v_fb));
    s_ci2 = ((s_ci2 + 1) | 0);
    if (s_ci2 >= bl_comb2) {
      s_ci2 = 0;
    }
    let v_c3 = F[b_comb3 + s_ci3];
    v_acc = f(v_acc + v_c3);
    s_cf3 = f(f(v_c3 * v_d2) + f(s_cf3 * v_d1));
    F[b_comb3 + s_ci3] = f(v_x + f(s_cf3 * v_fb));
    s_ci3 = ((s_ci3 + 1) | 0);
    if (s_ci3 >= bl_comb3) {
      s_ci3 = 0;
    }
    let v_u = v_acc;
    let v_v = v_acc;
    let v_b0 = F[b_ap0 + s_ai0];
    F[b_ap0 + s_ai0] = f(v_u + f(v_b0 * 0.5));
    v_u = f(v_b0 - v_u);
    s_ai0 = ((s_ai0 + 1) | 0);
    if (s_ai0 >= bl_ap0) {
      s_ai0 = 0;
    }
    let v_b1 = F[b_ap1 + s_ai1];
    F[b_ap1 + s_ai1] = f(v_u + f(v_b1 * 0.5));
    v_u = f(v_b1 - v_u);
    s_ai1 = ((s_ai1 + 1) | 0);
    if (s_ai1 >= bl_ap1) {
      s_ai1 = 0;
    }
    let v_b2 = F[b_ap2 + s_ai2];
    F[b_ap2 + s_ai2] = f(v_v + f(v_b2 * 0.5));
    v_v = f(v_b2 - v_v);
    s_ai2 = ((s_ai2 + 1) | 0);
    if (s_ai2 >= bl_ap2) {
      s_ai2 = 0;
    }
    let v_b3 = F[b_ap3 + s_ai3];
    F[b_ap3 + s_ai3] = f(v_v + f(v_b3 * 0.5));
    v_v = f(v_b3 - v_v);
    s_ai3 = ((s_ai3 + 1) | 0);
    if (s_ai3 >= bl_ap3) {
      s_ai3 = 0;
    }
    A[a_l + i] = f(A[a_in + i] + f(f(v_u - A[a_in + i]) * c_mix));
    A[a_r + i] = f(A[a_in + i] + f(f(v_v - A[a_in + i]) * c_mix));
  }
  if (!(Math.abs(s_cf0) < 1000000)) {
    s_cf0 = 0;
    s_cf1 = 0;
    s_cf2 = 0;
    s_cf3 = 0;
  }
  F[fo] = s_cf0;
  F[fo + 1] = s_cf1;
  F[fo + 2] = s_cf2;
  F[fo + 3] = s_cf3;
  I[io] = s_ci0;
  I[io + 1] = s_ci1;
  I[io + 2] = s_ci2;
  I[io + 3] = s_ci3;
  I[io + 4] = s_ai0;
  I[io + 5] = s_ai1;
  I[io + 6] = s_ai2;
  I[io + 7] = s_ai3;
}

/** fx.dist — Distortion */
function k_fx_dist(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_drive = C[co];
  const c_mode = C[co + 1];
  const c_level = C[co + 2];
  const a_in = P[po];
  const a_out = P[po + 1];
  let v_db2lin_1_d = c_drive;
  let v_exp2_2_x = f(v_db2lin_1_d * 0.16609640419483185);
  let v_t_3 = (v_exp2_2_x > (-60) ? v_exp2_2_x : (-60));
  let v_exp2_2_c = (v_t_3 < 60 ? v_t_3 : 60);
  let v_floor_4_x = f(v_exp2_2_c + 0.5);
  let v_t_5 = (v_floor_4_x > (-2000000000) ? v_floor_4_x : (-2000000000));
  let v_floor_4_c = (v_t_5 < 2000000000 ? v_t_5 : 2000000000);
  let v_floor_4_t = f((v_floor_4_c | 0));
  let v_floor_4_ret = ((v_floor_4_t > v_floor_4_c) ? f(v_floor_4_t - 1) : v_floor_4_t);
  let v_exp2_2_fl = v_floor_4_ret;
  let v_exp2_2_r = f(f(v_exp2_2_c - v_exp2_2_fl) * 0.6931471824645996);
  let v_exp2_2_p = f(1 + f(v_exp2_2_r * f(1 + f(v_exp2_2_r * f(0.5 + f(v_exp2_2_r * f(0.1666666716337204 + f(v_exp2_2_r * f(0.0416666679084301 + f(v_exp2_2_r * f(0.008333333767950535 + f(v_exp2_2_r * 0.0013888889225199819))))))))))));
  let v_exp2_2_ret = f(v_exp2_2_p * T_pow2[(((v_exp2_2_fl | 0) + 64) | 0)]);
  let v_db2lin_1_ret = v_exp2_2_ret;
  let v_g = v_db2lin_1_ret;
  for (let i = 0; i < n; i++) {
    let v_x = f(A[a_in + i] * v_g);
    let v_tanh_6_x = v_x;
    let v_t_7 = (v_tanh_6_x > (-4) ? v_tanh_6_x : (-4));
    let v_tanh_6_c = (v_t_7 < 4 ? v_t_7 : 4);
    let v_tanh_6_q = f(v_tanh_6_c * v_tanh_6_c);
    let v_tanh_6_y = f(f(v_tanh_6_c * f(945 + f(v_tanh_6_q * f(105 + v_tanh_6_q)))) / f(945 + f(v_tanh_6_q * f(420 + f(v_tanh_6_q * 15)))));
    let v_t_8 = (v_tanh_6_y > (-1) ? v_tanh_6_y : (-1));
    let v_tanh_6_ret = (v_t_8 < 1 ? v_t_8 : 1);
    let v_y = v_tanh_6_ret;
    if (c_mode >= 1.5) {
      let v_fract_9_x = f(f(v_x * 0.25) + 0.25);
      let v_t_10 = (v_fract_9_x > (-2000000000) ? v_fract_9_x : (-2000000000));
      let v_fract_9_c = (v_t_10 < 2000000000 ? v_t_10 : 2000000000);
      let v_fract_9_r = f(v_fract_9_c - f((v_fract_9_c | 0)));
      let v_fract_9_ret = ((v_fract_9_r < 0) ? f(v_fract_9_r + 1) : v_fract_9_r);
      v_y = f(1 - Math.abs(f(f(v_fract_9_ret * 4) - 2)));
    } else {
      if (c_mode >= 0.5) {
        let v_t_11 = (v_x > (-1) ? v_x : (-1));
        v_y = (v_t_11 < 1 ? v_t_11 : 1);
      }
    }
    A[a_out + i] = f(v_y * c_level);
  }
}

/** fx.bitcrush — Bit crusher */
function k_fx_bitcrush(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_count = F[fo];
  let s_held = F[fo + 1];
  const c_bits = C[co];
  const c_downsample = C[co + 1];
  const c_mix = C[co + 2];
  const a_in = P[po];
  const a_out = P[po + 1];
  let v_exp2_1_x = f(c_bits - 1);
  let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
  let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
  let v_floor_3_x = f(v_exp2_1_c + 0.5);
  let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
  let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
  let v_floor_3_t = f((v_floor_3_c | 0));
  let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
  let v_exp2_1_fl = v_floor_3_ret;
  let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
  let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
  let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
  let v_q = v_exp2_1_ret;
  let v_iq = f(1 / v_q);
  for (let i = 0; i < n; i++) {
    s_count = f(s_count - 1);
    if (s_count <= 0) {
      s_count = c_downsample;
      let v_floor_5_x = f(f(A[a_in + i] * v_q) + 0.5);
      let v_t_6 = (v_floor_5_x > (-2000000000) ? v_floor_5_x : (-2000000000));
      let v_floor_5_c = (v_t_6 < 2000000000 ? v_t_6 : 2000000000);
      let v_floor_5_t = f((v_floor_5_c | 0));
      let v_floor_5_ret = ((v_floor_5_t > v_floor_5_c) ? f(v_floor_5_t - 1) : v_floor_5_t);
      s_held = f(v_floor_5_ret * v_iq);
    }
    A[a_out + i] = f(f(s_held * c_mix) + f(A[a_in + i] * f(1 - c_mix)));
  }
  F[fo] = s_count;
  F[fo + 1] = s_held;
}

/** midi.note — MIDI note */
function k_midi_note(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_note = F[fo];
  let s_gateS = F[fo + 1];
  let s_velS = F[fo + 2];
  let s_trigS = F[fo + 3];
  let s_bend = F[fo + 4];
  let s_cur = F[fo + 5];
  const c_transpose = C[co];
  const c_bendRange = C[co + 1];
  const c_glide = C[co + 2];
  let v_target = f(f(s_note + c_transpose) + f(s_bend * c_bendRange));
  if ((c_glide < 0.0010000000474974513) || (s_cur < 0.5)) {
    s_cur = v_target;
  } else {
    let v_exp2_1_x = f(f((-9.965784072875977) * nf) / f(c_glide * sr));
    let v_t_2 = (v_exp2_1_x > (-60) ? v_exp2_1_x : (-60));
    let v_exp2_1_c = (v_t_2 < 60 ? v_t_2 : 60);
    let v_floor_3_x = f(v_exp2_1_c + 0.5);
    let v_t_4 = (v_floor_3_x > (-2000000000) ? v_floor_3_x : (-2000000000));
    let v_floor_3_c = (v_t_4 < 2000000000 ? v_t_4 : 2000000000);
    let v_floor_3_t = f((v_floor_3_c | 0));
    let v_floor_3_ret = ((v_floor_3_t > v_floor_3_c) ? f(v_floor_3_t - 1) : v_floor_3_t);
    let v_exp2_1_fl = v_floor_3_ret;
    let v_exp2_1_r = f(f(v_exp2_1_c - v_exp2_1_fl) * 0.6931471824645996);
    let v_exp2_1_p = f(1 + f(v_exp2_1_r * f(1 + f(v_exp2_1_r * f(0.5 + f(v_exp2_1_r * f(0.1666666716337204 + f(v_exp2_1_r * f(0.0416666679084301 + f(v_exp2_1_r * f(0.008333333767950535 + f(v_exp2_1_r * 0.0013888889225199819))))))))))));
    let v_exp2_1_ret = f(v_exp2_1_p * T_pow2[(((v_exp2_1_fl | 0) + 64) | 0)]);
    s_cur = f(s_cur + f(f(v_target - s_cur) * f(1 - v_exp2_1_ret)));
  }
  C[co + 5] = s_cur;
  let v_mtof_5_p = s_cur;
  let v_exp2_6_x = f(f(v_mtof_5_p - 69) * 0.0833333358168602);
  let v_t_7 = (v_exp2_6_x > (-60) ? v_exp2_6_x : (-60));
  let v_exp2_6_c = (v_t_7 < 60 ? v_t_7 : 60);
  let v_floor_8_x = f(v_exp2_6_c + 0.5);
  let v_t_9 = (v_floor_8_x > (-2000000000) ? v_floor_8_x : (-2000000000));
  let v_floor_8_c = (v_t_9 < 2000000000 ? v_t_9 : 2000000000);
  let v_floor_8_t = f((v_floor_8_c | 0));
  let v_floor_8_ret = ((v_floor_8_t > v_floor_8_c) ? f(v_floor_8_t - 1) : v_floor_8_t);
  let v_exp2_6_fl = v_floor_8_ret;
  let v_exp2_6_r = f(f(v_exp2_6_c - v_exp2_6_fl) * 0.6931471824645996);
  let v_exp2_6_p = f(1 + f(v_exp2_6_r * f(1 + f(v_exp2_6_r * f(0.5 + f(v_exp2_6_r * f(0.1666666716337204 + f(v_exp2_6_r * f(0.0416666679084301 + f(v_exp2_6_r * f(0.008333333767950535 + f(v_exp2_6_r * 0.0013888889225199819))))))))))));
  let v_exp2_6_ret = f(v_exp2_6_p * T_pow2[(((v_exp2_6_fl | 0) + 64) | 0)]);
  let v_mtof_5_ret = f(440 * v_exp2_6_ret);
  C[co + 6] = v_mtof_5_ret;
  C[co + 7] = s_gateS;
  C[co + 8] = s_velS;
  C[co + 9] = s_trigS;
  s_trigS = 0;
  F[fo] = s_note;
  F[fo + 1] = s_gateS;
  F[fo + 2] = s_velS;
  F[fo + 3] = s_trigS;
  F[fo + 4] = s_bend;
  F[fo + 5] = s_cur;
}

/** midi.trig — MIDI note trigger */
function k_midi_trig(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_trigS = F[fo];
  let s_gateS = F[fo + 1];
  let s_velS = F[fo + 2];
  C[co + 1] = s_trigS;
  s_trigS = 0;
  C[co + 2] = s_gateS;
  C[co + 3] = s_velS;
  F[fo] = s_trigS;
  F[fo + 1] = s_gateS;
  F[fo + 2] = s_velS;
}

/** midi.cc — MIDI CC */
function k_midi_cc(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  let s_value = F[fo];
  const c_initial = C[co + 1];
  C[co + 2] = ((s_value < 0) ? c_initial : s_value);
  F[fo] = s_value;
}

/** util.const — Constant */
function k_util_const(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_value = C[co];
  C[co + 1] = c_value;
}

/** util.clock — Clock */
function k_util_clock(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const nf = f(n);
  let s_ph = F[fo];
  const c_bpm = C[co];
  const c_division = C[co + 1];
  const c_run = C[co + 2];
  const c_reset = C[co + 3];
  if (c_reset > 0) {
    s_ph = 1;
  }
  let v_t = 0;
  if (c_run > 0.5) {
    if (s_ph >= 1) {
      s_ph = f(s_ph - 1);
      v_t = 1;
    }
    s_ph = f(s_ph + f(f(f(c_bpm * c_division) * nf) / f(60 * sr)));
  }
  C[co + 4] = v_t;
  C[co + 5] = s_ph;
  F[fo] = s_ph;
}

/** util.tap — Scope tap */
function k_util_tap(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const a_in = P[po];
  const a_out = P[po + 1];
  for (let i = 0; i < n; i++) {
    A[a_out + i] = A[a_in + i];
  }
}

/** fb.delay — Feedback delay (audio) */
function k_fb_delay(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_gain = C[co];
  const a_in = P[po];
  const a_out = P[po + 1];
  for (let i = 0; i < n; i++) {
    A[a_out + i] = f(A[a_in + i] * c_gain);
  }
}

/** fb.hold — Feedback delay (control) */
function k_fb_hold(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_gain = C[co];
  const c_in = C[co + 1];
  C[co + 2] = f(c_in * c_gain);
}

/** out.stereo — Stereo output */
function k_out_stereo(F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]): void {
  const c_gain = C[co];
  const a_in = P[po];
  const a_l = P[po + 1];
  const a_r = P[po + 2];
  const a_outL = P[po + 3];
  const a_outR = P[po + 4];
  for (let i = 0; i < n; i++) {
    let v_a = f(f(A[a_in + i] + A[a_l + i]) * c_gain);
    let v_b = f(f(A[a_in + i] + A[a_r + i]) * c_gain);
    let v_t_1 = (v_a > (-8) ? v_a : (-8));
    A[a_outL + i] = ((v_a === v_a) ? (v_t_1 < 8 ? v_t_1 : 8) : 0);
    let v_t_2 = (v_b > (-8) ? v_b : (-8));
    A[a_outR + i] = ((v_b === v_b) ? (v_t_2 < 8 ? v_t_2 : 8) : 0);
  }
}

/**
 * Host kernels for every built-in FKL kernel, keyed by kernel id (e.g. `osc.sine`). Each follows the KernelFn
 * calling convention (runtime.ts), uses float32 arithmetic and is bit-identical to `interpretKernel` (kernels.equiv.test.ts).
 */
export const GENERATED_KERNELS: Record<string, KernelFn> = {
  'fm.op': k_fm_op,
  'osc.sine': k_osc_sine,
  'osc.saw': k_osc_saw,
  'osc.pulse': k_osc_pulse,
  'osc.tri': k_osc_tri,
  'osc.noise': k_osc_noise,
  'wt.osc': k_wt_osc,
  'filter.svf': k_filter_svf,
  'filter.onepole': k_filter_onepole,
  'filter.ladder': k_filter_ladder,
  'env.adsr': k_env_adsr,
  'env.ar': k_env_ar,
  'env.multi': k_env_multi,
  'lfo.basic': k_lfo_basic,
  'mod.scale': k_mod_scale,
  'mod.mix': k_mod_mix,
  'mod.mul': k_mod_mul,
  'mod.slew': k_mod_slew,
  'mod.sh': k_mod_sh,
  'mod.c2a': k_mod_c2a,
  'mod.follow': k_mod_follow,
  'sample.player': k_sample_player,
  'drum.kick': k_drum_kick,
  'drum.snare': k_drum_snare,
  'drum.hat': k_drum_hat,
  'gran.cloud': k_gran_cloud,
  'phys.pluck': k_phys_pluck,
  'mix.vca': k_mix_vca,
  'mix.mixer4': k_mix_mixer4,
  'mix.pan': k_mix_pan,
  'mix.xfade': k_mix_xfade,
  'mix.mul': k_mix_mul,
  'bus.voiceMix': k_bus_voiceMix,
  'fx.delay': k_fx_delay,
  'fx.chorus': k_fx_chorus,
  'fx.reverb': k_fx_reverb,
  'fx.dist': k_fx_dist,
  'fx.bitcrush': k_fx_bitcrush,
  'midi.note': k_midi_note,
  'midi.trig': k_midi_trig,
  'midi.cc': k_midi_cc,
  'util.const': k_util_const,
  'util.clock': k_util_clock,
  'util.tap': k_util_tap,
  'fb.delay': k_fb_delay,
  'fb.hold': k_fb_hold,
  'out.stereo': k_out_stereo,
};
