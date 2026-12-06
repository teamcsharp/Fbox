// \0rolldown/runtime.js
var e = (e, t) => () => (t || (e((t = { exports: {} }).exports, t, t.exports), e = null), t.exports), t = /* @__PURE__ */ e(((e) => {
	var t = Symbol.for("react.transitional.element"), n = Symbol.for("react.portal"), r = Symbol.for("react.fragment"), i = Symbol.for("react.strict_mode"), a = Symbol.for("react.profiler"), o = Symbol.for("react.consumer"), s = Symbol.for("react.context"), c = Symbol.for("react.forward_ref"), l = Symbol.for("react.suspense"), u = Symbol.for("react.memo"), d = Symbol.for("react.lazy"), f = Symbol.for("react.activity"), p = Symbol.for("react.view_transition"), m = Symbol.iterator;
	function h(e) {
		return typeof e != "object" || !e ? null : (e = m && e[m] || e["@@iterator"], typeof e == "function" ? e : null);
	}
	var g = {
		isMounted: function() {
			return !1;
		},
		enqueueForceUpdate: function() {},
		enqueueReplaceState: function() {},
		enqueueSetState: function() {}
	}, _ = Object.assign, v = {};
	function y(e, t, n) {
		this.props = e, this.context = t, this.refs = v, this.updater = n || g;
	}
	y.prototype.isReactComponent = {}, y.prototype.setState = function(e, t) {
		if (typeof e != "object" && typeof e != "function" && e != null) throw Error("takes an object of state variables to update or a function which returns an object of state variables.");
		this.updater.enqueueSetState(this, e, t, "setState");
	}, y.prototype.forceUpdate = function(e) {
		this.updater.enqueueForceUpdate(this, e, "forceUpdate");
	};
	function b() {}
	b.prototype = y.prototype;
	function x(e, t, n) {
		this.props = e, this.context = t, this.refs = v, this.updater = n || g;
	}
	var S = x.prototype = new b();
	S.constructor = x, _(S, y.prototype), S.isPureReactComponent = !0;
	var ee = Array.isArray;
	function te() {}
	var C = {
		H: null,
		A: null,
		T: null,
		S: null
	}, w = Object.prototype.hasOwnProperty;
	function T(e, n, r) {
		var i = r.ref;
		return {
			$$typeof: t,
			type: e,
			key: n,
			ref: i === void 0 ? null : i,
			props: r
		};
	}
	function E(e, t) {
		return T(e.type, t, e.props);
	}
	function D(e) {
		return typeof e == "object" && !!e && e.$$typeof === t;
	}
	function O(e) {
		var t = {
			"=": "=0",
			":": "=2"
		};
		return "$" + e.replace(/[=:]/g, function(e) {
			return t[e];
		});
	}
	var k = /\/+/g;
	function ne(e, t) {
		return typeof e == "object" && e && e.key != null ? O("" + e.key) : t.toString(36);
	}
	function A(e) {
		switch (e.status) {
			case "fulfilled": return e.value;
			case "rejected": throw e.reason;
			default: switch (typeof e.status == "string" ? e.then(te, te) : (e.status = "pending", e.then(function(t) {
				e.status === "pending" && (e.status = "fulfilled", e.value = t);
			}, function(t) {
				e.status === "pending" && (e.status = "rejected", e.reason = t);
			})), e.status) {
				case "fulfilled": return e.value;
				case "rejected": throw e.reason;
			}
		}
		throw e;
	}
	function re(e, r, i, a, o) {
		var s = typeof e;
		(s === "undefined" || s === "boolean") && (e = null);
		var c = !1;
		if (e === null) c = !0;
		else switch (s) {
			case "bigint":
			case "string":
			case "number":
				c = !0;
				break;
			case "object": switch (e.$$typeof) {
				case t:
				case n:
					c = !0;
					break;
				case d: return c = e._init, re(c(e._payload), r, i, a, o);
			}
		}
		if (c) return o = o(e), c = a === "" ? "." + ne(e, 0) : a, ee(o) ? (i = "", c != null && (i = c.replace(k, "$&/") + "/"), re(o, r, i, "", function(e) {
			return e;
		})) : o != null && (D(o) && (o = E(o, i + (o.key == null || e && e.key === o.key ? "" : ("" + o.key).replace(k, "$&/") + "/") + c)), r.push(o)), 1;
		c = 0;
		var l = a === "" ? "." : a + ":";
		if (ee(e)) for (var u = 0; u < e.length; u++) a = e[u], s = l + ne(a, u), c += re(a, r, i, s, o);
		else if (u = h(e), typeof u == "function") for (e = u.call(e), u = 0; !(a = e.next()).done;) a = a.value, s = l + ne(a, u++), c += re(a, r, i, s, o);
		else if (s === "object") {
			if (typeof e.then == "function") return re(A(e), r, i, a, o);
			throw r = String(e), Error("Objects are not valid as a React child (found: " + (r === "[object Object]" ? "object with keys {" + Object.keys(e).join(", ") + "}" : r) + "). If you meant to render a collection of children, use an array instead.");
		}
		return c;
	}
	function ie(e, t, n) {
		if (e == null) return e;
		var r = [], i = 0;
		return re(e, r, "", "", function(e) {
			return t.call(n, e, i++);
		}), r;
	}
	function ae(e) {
		if (e._status === -1) {
			var t = (0, e._result)();
			t.then(function(n) {
				(e._status === 0 || e._status === -1) && (e._status = 1, e._result = n, t.status === void 0 && (t.status = "fulfilled", t.value = n));
			}, function(n) {
				(e._status === 0 || e._status === -1) && (e._status = 2, e._result = n, t.status === void 0 && (t.status = "rejected", t.reason = n));
			}), e._status === -1 && (e._status = 0, e._result = t);
		}
		if (e._status === 1) return e._result.default;
		throw e._result;
	}
	var j = typeof reportError == "function" ? reportError : function(e) {
		if (typeof window == "object" && typeof window.ErrorEvent == "function") {
			var t = new window.ErrorEvent("error", {
				bubbles: !0,
				cancelable: !0,
				message: typeof e == "object" && e && typeof e.message == "string" ? String(e.message) : String(e),
				error: e
			});
			if (!window.dispatchEvent(t)) return;
		} else if (typeof process == "object" && typeof process.emit == "function") {
			process.emit("uncaughtException", e);
			return;
		}
		console.error(e);
	};
	function M(e) {
		var t = C.T, n = {};
		n.types = t === null ? null : t.types, C.T = n;
		try {
			var r = e(), i = C.S;
			i !== null && i(n, r), typeof r == "object" && r && typeof r.then == "function" && r.then(te, j);
		} catch (e) {
			j(e);
		} finally {
			t !== null && n.types !== null && (t.types = n.types), C.T = t;
		}
	}
	function N(e) {
		var t = C.T;
		if (t !== null) {
			var n = t.types;
			n === null ? t.types = [e] : n.indexOf(e) === -1 && n.push(e);
		} else M(N.bind(null, e));
	}
	var P = {
		map: ie,
		forEach: function(e, t, n) {
			ie(e, function() {
				t.apply(this, arguments);
			}, n);
		},
		count: function(e) {
			var t = 0;
			return ie(e, function() {
				t++;
			}), t;
		},
		toArray: function(e) {
			return ie(e, function(e) {
				return e;
			}) || [];
		},
		only: function(e) {
			if (!D(e)) throw Error("React.Children.only expected to receive a single React element child.");
			return e;
		}
	};
	e.Activity = f, e.Children = P, e.Component = y, e.Fragment = r, e.Profiler = a, e.PureComponent = x, e.StrictMode = i, e.Suspense = l, e.ViewTransition = p, e.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = C, e.__COMPILER_RUNTIME = {
		__proto__: null,
		c: function(e) {
			return C.H.useMemoCache(e);
		}
	}, e.addTransitionType = N, e.cache = function(e) {
		return function() {
			return e.apply(null, arguments);
		};
	}, e.cacheSignal = function() {
		return null;
	}, e.cloneElement = function(e, t, n) {
		if (e == null) throw Error("The argument must be a React element, but you passed " + e + ".");
		var r = _({}, e.props), i = e.key;
		if (t != null) for (a in t.key !== void 0 && (i = "" + t.key), t) !w.call(t, a) || a === "key" || a === "__self" || a === "__source" || a === "ref" && t.ref === void 0 || (r[a] = t[a]);
		var a = arguments.length - 2;
		if (a === 1) r.children = n;
		else if (1 < a) {
			for (var o = Array(a), s = 0; s < a; s++) o[s] = arguments[s + 2];
			r.children = o;
		}
		return T(e.type, i, r);
	}, e.createContext = function(e) {
		return e = {
			$$typeof: s,
			_currentValue: e,
			_currentValue2: e,
			_threadCount: 0,
			Provider: null,
			Consumer: null
		}, e.Provider = e, e.Consumer = {
			$$typeof: o,
			_context: e
		}, e;
	}, e.createElement = function(e, t, n) {
		var r, i = {}, a = null;
		if (t != null) for (r in t.key !== void 0 && (a = "" + t.key), t) w.call(t, r) && r !== "key" && r !== "__self" && r !== "__source" && (i[r] = t[r]);
		var o = arguments.length - 2;
		if (o === 1) i.children = n;
		else if (1 < o) {
			for (var s = Array(o), c = 0; c < o; c++) s[c] = arguments[c + 2];
			i.children = s;
		}
		if (e && e.defaultProps) for (r in o = e.defaultProps, o) i[r] === void 0 && (i[r] = o[r]);
		return T(e, a, i);
	}, e.createRef = function() {
		return { current: null };
	}, e.forwardRef = function(e) {
		return {
			$$typeof: c,
			render: e
		};
	}, e.isValidElement = D, e.lazy = function(e) {
		return {
			$$typeof: d,
			_payload: {
				_status: -1,
				_result: e
			},
			_init: ae
		};
	}, e.memo = function(e, t) {
		return {
			$$typeof: u,
			type: e,
			compare: t === void 0 ? null : t
		};
	}, e.startTransition = M, e.unstable_useCacheRefresh = function() {
		return C.H.useCacheRefresh();
	}, e.use = function(e) {
		return C.H.use(e);
	}, e.useActionState = function(e, t, n) {
		return C.H.useActionState(e, t, n);
	}, e.useCallback = function(e, t) {
		return C.H.useCallback(e, t);
	}, e.useContext = function(e) {
		return C.H.useContext(e);
	}, e.useDebugValue = function() {}, e.useDeferredValue = function(e, t) {
		return C.H.useDeferredValue(e, t);
	}, e.useEffect = function(e, t) {
		return C.H.useEffect(e, t);
	}, e.useEffectEvent = function(e) {
		return C.H.useEffectEvent(e);
	}, e.useId = function() {
		return C.H.useId();
	}, e.useImperativeHandle = function(e, t, n) {
		return C.H.useImperativeHandle(e, t, n);
	}, e.useInsertionEffect = function(e, t) {
		return C.H.useInsertionEffect(e, t);
	}, e.useLayoutEffect = function(e, t) {
		return C.H.useLayoutEffect(e, t);
	}, e.useMemo = function(e, t) {
		return C.H.useMemo(e, t);
	}, e.useOptimistic = function(e, t) {
		return C.H.useOptimistic(e, t);
	}, e.useReducer = function(e, t, n) {
		return C.H.useReducer(e, t, n);
	}, e.useRef = function(e) {
		return C.H.useRef(e);
	}, e.useState = function(e) {
		return C.H.useState(e);
	}, e.useSyncExternalStore = function(e, t, n) {
		return C.H.useSyncExternalStore(e, t, n);
	}, e.useTransition = function() {
		return C.H.useTransition();
	}, e.version = "19.3.1";
})), n = /* @__PURE__ */ e(((e, n) => {
	n.exports = t();
})), r = /* @__PURE__ */ e(((e) => {
	function t(e, t) {
		var n = e.length;
		for (e.push(t); 0 < n;) {
			var r = n - 1 >>> 1, a = e[r];
			if (0 < i(a, t)) e[r] = t, e[n] = a, n = r;
			else break;
		}
	}
	function n(e) {
		return e.length === 0 ? null : e[0];
	}
	function r(e) {
		if (e.length === 0) return null;
		var t = e[0], n = e.pop();
		if (n !== t) {
			e[0] = n;
			for (var r = 0, a = e.length, o = a >>> 1; r < o;) {
				var s = 2 * (r + 1) - 1, c = e[s], l = s + 1, u = e[l];
				if (0 > i(c, n)) l < a && 0 > i(u, c) ? (e[r] = u, e[l] = n, r = l) : (e[r] = c, e[s] = n, r = s);
				else if (l < a && 0 > i(u, n)) e[r] = u, e[l] = n, r = l;
				else break;
			}
		}
		return t;
	}
	function i(e, t) {
		var n = e.sortIndex - t.sortIndex;
		return n === 0 ? e.id - t.id : n;
	}
	if (e.unstable_now = void 0, typeof performance == "object" && typeof performance.now == "function") {
		var a = performance;
		e.unstable_now = function() {
			return a.now();
		};
	} else {
		var o = Date, s = o.now();
		e.unstable_now = function() {
			return o.now() - s;
		};
	}
	var c = [], l = [], u = 1, d = null, f = 3, p = !1, m = !1, h = !1, g = !1, _ = typeof setTimeout == "function" ? setTimeout : null, v = typeof clearTimeout == "function" ? clearTimeout : null, y = typeof setImmediate < "u" ? setImmediate : null;
	function b(e) {
		for (var i = n(l); i !== null;) {
			if (i.callback === null) r(l);
			else if (i.startTime <= e) r(l), i.sortIndex = i.expirationTime, t(c, i);
			else break;
			i = n(l);
		}
	}
	function x(e) {
		if (h = !1, b(e), !m) {
			if (n(c) !== null) m = !0, S || (S = !0, E());
			else {
				var t = n(l);
				t !== null && k(x, t.startTime - e);
			}
		}
	}
	var S = !1, ee = -1, te = 5, C = -1;
	function w() {
		return g ? !0 : !(e.unstable_now() - C < te);
	}
	function T() {
		if (g = !1, S) {
			var t = e.unstable_now();
			C = t;
			var i = !0;
			try {
				e: {
					m = !1, h && (h = !1, v(ee), ee = -1), p = !0;
					var a = f;
					try {
						t: {
							for (b(t), d = n(c); d !== null && !(d.expirationTime > t && w());) {
								var o = d.callback;
								if (typeof o == "function") {
									d.callback = null, f = d.priorityLevel;
									var s = o(d.expirationTime <= t);
									if (t = e.unstable_now(), typeof s == "function") {
										d.callback = s, b(t), i = !0;
										break t;
									}
									d === n(c) && r(c), b(t);
								} else r(c);
								d = n(c);
							}
							if (d !== null) i = !0;
							else {
								var u = n(l);
								u !== null && k(x, u.startTime - t), i = !1;
							}
						}
						break e;
					} finally {
						d = null, f = a, p = !1;
					}
					i = void 0;
				}
			} finally {
				i ? E() : S = !1;
			}
		}
	}
	var E;
	if (typeof y == "function") E = function() {
		y(T);
	};
	else if (typeof MessageChannel < "u") {
		var D = new MessageChannel(), O = D.port2;
		D.port1.onmessage = T, E = function() {
			O.postMessage(null);
		};
	} else E = function() {
		_(T, 0);
	};
	function k(t, n) {
		ee = _(function() {
			t(e.unstable_now());
		}, n);
	}
	e.unstable_IdlePriority = 5, e.unstable_ImmediatePriority = 1, e.unstable_LowPriority = 4, e.unstable_NormalPriority = 3, e.unstable_Profiling = null, e.unstable_UserBlockingPriority = 2, e.unstable_cancelCallback = function(e) {
		e.callback = null;
	}, e.unstable_forceFrameRate = function(e) {
		0 > e || 125 < e ? console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported") : te = 0 < e ? Math.floor(1e3 / e) : 5;
	}, e.unstable_getCurrentPriorityLevel = function() {
		return f;
	}, e.unstable_next = function(e) {
		switch (f) {
			case 1:
			case 2:
			case 3:
				var t = 3;
				break;
			default: t = f;
		}
		var n = f;
		f = t;
		try {
			return e();
		} finally {
			f = n;
		}
	}, e.unstable_requestPaint = function() {
		g = !0;
	}, e.unstable_runWithPriority = function(e, t) {
		switch (e) {
			case 1:
			case 2:
			case 3:
			case 4:
			case 5: break;
			default: e = 3;
		}
		var n = f;
		f = e;
		try {
			return t();
		} finally {
			f = n;
		}
	}, e.unstable_scheduleCallback = function(r, i, a) {
		var o = e.unstable_now();
		switch (typeof a == "object" && a ? (a = a.delay, a = typeof a == "number" && 0 < a ? o + a : o) : a = o, r) {
			case 1:
				var s = -1;
				break;
			case 2:
				s = 250;
				break;
			case 5:
				s = 0x3fffffff;
				break;
			case 4:
				s = 1e4;
				break;
			default: s = 5e3;
		}
		return s = a + s, r = {
			id: u++,
			callback: i,
			priorityLevel: r,
			startTime: a,
			expirationTime: s,
			sortIndex: -1
		}, a > o ? (r.sortIndex = a, t(l, r), n(c) === null && r === n(l) && (h ? (v(ee), ee = -1) : h = !0, k(x, a - o))) : (r.sortIndex = s, t(c, r), m || p || (m = !0, S || (S = !0, E()))), r;
	}, e.unstable_shouldYield = w, e.unstable_wrapCallback = function(e) {
		var t = f;
		return function() {
			var n = f;
			f = t;
			try {
				return e.apply(this, arguments);
			} finally {
				f = n;
			}
		};
	};
})), i = /* @__PURE__ */ e(((e, t) => {
	t.exports = r();
})), a = /* @__PURE__ */ e(((e) => {
	var t = n();
	function r(e) {
		var t = "https://react.dev/errors/" + e;
		if (1 < arguments.length) {
			t += "?args[]=" + encodeURIComponent(arguments[1]);
			for (var n = 2; n < arguments.length; n++) t += "&args[]=" + encodeURIComponent(arguments[n]);
		}
		return "Minified React error #" + e + "; visit " + t + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
	}
	function i() {}
	var a = {
		d: {
			f: i,
			r: function() {
				throw Error(r(522));
			},
			D: i,
			C: i,
			L: i,
			m: i,
			X: i,
			S: i,
			M: i
		},
		p: 0,
		findDOMNode: null
	}, o = Symbol.for("react.portal"), s = Symbol.for("react.recoverable"), c = Symbol.for("react.optimistic_key");
	function l(e, t, n) {
		var r = 3 < arguments.length && arguments[3] !== void 0 ? arguments[3] : null;
		return {
			$$typeof: o,
			key: r == null ? null : r === c ? c : "" + r,
			children: e,
			containerInfo: t,
			implementation: n
		};
	}
	var u = t.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
	function d(e, t) {
		if (e === "font") return "";
		if (typeof t == "string") return t === "use-credentials" ? t : "";
	}
	e.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = a, e.browser = function(e) {
		return {
			$$typeof: s,
			_reason: e
		};
	}, e.createPortal = function(e, t) {
		var n = 2 < arguments.length && arguments[2] !== void 0 ? arguments[2] : null;
		if (!t || t.nodeType !== 1 && t.nodeType !== 9 && t.nodeType !== 11) throw Error(r(299));
		return l(e, t, null, n);
	}, e.flushSync = function(e) {
		var t = u.T, n = a.p;
		try {
			if (u.T = null, a.p = 2, e) return e();
		} finally {
			u.T = t, a.p = n, a.d.f();
		}
	}, e.preconnect = function(e, t) {
		typeof e == "string" && (t ? (t = t.crossOrigin, t = typeof t == "string" ? t === "use-credentials" ? t : "" : void 0) : t = null, a.d.C(e, t));
	}, e.prefetchDNS = function(e) {
		typeof e == "string" && a.d.D(e);
	}, e.preinit = function(e, t) {
		if (typeof e == "string" && t && typeof t.as == "string") {
			var n = t.as, r = d(n, t.crossOrigin), i = typeof t.integrity == "string" ? t.integrity : void 0, o = typeof t.fetchPriority == "string" ? t.fetchPriority : void 0;
			n === "style" ? a.d.S(e, typeof t.precedence == "string" ? t.precedence : void 0, {
				crossOrigin: r,
				integrity: i,
				fetchPriority: o
			}) : n === "script" && a.d.X(e, {
				crossOrigin: r,
				integrity: i,
				fetchPriority: o,
				nonce: typeof t.nonce == "string" ? t.nonce : void 0
			});
		}
	}, e.preinitModule = function(e, t) {
		if (typeof e == "string") {
			if (typeof t == "object" && t) {
				if (t.as == null || t.as === "script") {
					var n = d(t.as, t.crossOrigin);
					a.d.M(e, {
						crossOrigin: n,
						integrity: typeof t.integrity == "string" ? t.integrity : void 0,
						nonce: typeof t.nonce == "string" ? t.nonce : void 0,
						fetchPriority: typeof t.fetchPriority == "string" ? t.fetchPriority : void 0
					});
				}
			} else t ?? a.d.M(e);
		}
	}, e.preload = function(e, t) {
		if (typeof e == "string" && typeof t == "object" && t && typeof t.as == "string") {
			var n = t.as, r = d(n, t.crossOrigin);
			a.d.L(e, n, {
				crossOrigin: r,
				integrity: typeof t.integrity == "string" ? t.integrity : void 0,
				nonce: typeof t.nonce == "string" ? t.nonce : void 0,
				type: typeof t.type == "string" ? t.type : void 0,
				fetchPriority: typeof t.fetchPriority == "string" ? t.fetchPriority : void 0,
				referrerPolicy: typeof t.referrerPolicy == "string" ? t.referrerPolicy : void 0,
				imageSrcSet: typeof t.imageSrcSet == "string" ? t.imageSrcSet : void 0,
				imageSizes: typeof t.imageSizes == "string" ? t.imageSizes : void 0,
				media: typeof t.media == "string" ? t.media : void 0
			});
		}
	}, e.preloadModule = function(e, t) {
		if (typeof e == "string") {
			if (t) {
				var n = d(t.as, t.crossOrigin);
				a.d.m(e, {
					as: typeof t.as == "string" && t.as !== "script" ? t.as : void 0,
					crossOrigin: n,
					integrity: typeof t.integrity == "string" ? t.integrity : void 0,
					nonce: typeof t.nonce == "string" ? t.nonce : void 0,
					fetchPriority: typeof t.fetchPriority == "string" ? t.fetchPriority : void 0
				});
			} else a.d.m(e);
		}
	}, e.requestFormReset = function(e) {
		a.d.r(e);
	}, e.unstable_batchedUpdates = function(e, t) {
		return e(t);
	}, e.useFormState = function(e, t, n) {
		return u.H.useFormState(e, t, n);
	}, e.useFormStatus = function() {
		return u.H.useHostTransitionStatus();
	}, e.version = "19.3.1";
})), o = /* @__PURE__ */ e(((e, t) => {
	function n() {
		if (typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ < "u" && typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE == "function") try {
			__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(n);
		} catch (e) {
			console.error(e);
		}
	}
	n(), t.exports = a();
})), s = /* @__PURE__ */ e(((e) => {
	var t = i(), r = n(), a = o();
	function s(e) {
		var t = "https://react.dev/errors/" + e;
		if (1 < arguments.length) {
			t += "?args[]=" + encodeURIComponent(arguments[1]);
			for (var n = 2; n < arguments.length; n++) t += "&args[]=" + encodeURIComponent(arguments[n]);
		}
		return "Minified React error #" + e + "; visit " + t + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
	}
	function c(e) {
		return !(!e || e.nodeType !== 1 && e.nodeType !== 9 && e.nodeType !== 11);
	}
	function l(e) {
		for (var t = e, n = t; n && !n.alternate;) t = n, t.flags & 4098 && (e = t.return), n = t.return;
		for (; t.return;) t = t.return;
		return t.tag === 3 ? e : null;
	}
	function u(e) {
		if (e.tag === 13) {
			var t = e.memoizedState;
			if (t === null && (e = e.alternate, e !== null && (t = e.memoizedState)), t !== null) return t.dehydrated;
		}
		return null;
	}
	function d(e) {
		if (e.tag === 31) {
			var t = e.memoizedState;
			if (t === null && (e = e.alternate, e !== null && (t = e.memoizedState)), t !== null) return t.dehydrated;
		}
		return null;
	}
	function f(e) {
		if (l(e) !== e) throw Error(s(188));
	}
	function p(e) {
		var t = e.alternate;
		if (!t) {
			if (t = l(e), t === null) throw Error(s(188));
			return t === e ? e : null;
		}
		for (var n = e, r = t;;) {
			var i = n.return;
			if (i === null) break;
			var a = i.alternate;
			if (a === null) {
				if (r = i.return, r !== null) {
					n = r;
					continue;
				}
				break;
			}
			if (i.child === a.child) {
				for (a = i.child; a;) {
					if (a === n) return f(i), e;
					if (a === r) return f(i), t;
					a = a.sibling;
				}
				throw Error(s(188));
			}
			if (n.return !== r.return) n = i, r = a;
			else {
				for (var o = !1, c = i.child; c;) {
					if (c === n) {
						o = !0, n = i, r = a;
						break;
					}
					if (c === r) {
						o = !0, r = i, n = a;
						break;
					}
					c = c.sibling;
				}
				if (!o) {
					for (c = a.child; c;) {
						if (c === n) {
							o = !0, n = a, r = i;
							break;
						}
						if (c === r) {
							o = !0, r = a, n = i;
							break;
						}
						c = c.sibling;
					}
					if (!o) throw Error(s(189));
				}
			}
			if (n.alternate !== r) throw Error(s(190));
		}
		if (n.tag !== 3) throw Error(s(188));
		return n.stateNode.current === n ? e : t;
	}
	function m(e) {
		var t = e.tag;
		if (t === 5 || t === 26 || t === 27 || t === 6) return e;
		for (e = e.child; e !== null;) {
			if (t = m(e), t !== null) return t;
			e = e.sibling;
		}
		return null;
	}
	function h(e, t, n, r, i, a) {
		for (; e !== null;) {
			if ((e.tag === 5 || e.tag === 27 || e.tag === 6) && n(e, r, i, a) || (e.tag !== 22 || e.memoizedState === null) && (t || e.tag !== 5 && e.tag !== 27) && h(e.child, t, n, r, i, a)) return !0;
			e = e.sibling;
		}
		return !1;
	}
	function g(e) {
		for (e = e.return; e !== null;) {
			if (e.tag === 3 || e.tag === 5 || e.tag === 27) return e;
			e = e.return;
		}
		return null;
	}
	function _(e) {
		var t = !1;
		for (e = e.return; e !== null && (e.tag === 4 && (t = !0), e.tag !== 3 && e.tag !== 5 && e.tag !== 27);) e = e.return;
		return t;
	}
	function v(e) {
		var t = [null, null], n = g(e);
		return n === null || y(t, e, n.child, { foundSelf: !1 }), t;
	}
	function y(e, t, n, r) {
		for (; n !== null;) {
			if (n === t) r.foundSelf = !0;
			else if (n.tag === 5 || n.tag === 27 || n.tag === 6) {
				if (r.foundSelf) return e[1] = n, !0;
				e[0] = n;
			} else if ((n.tag !== 22 || n.memoizedState === null) && y(e, t, n.child, r)) return !0;
			n = n.sibling;
		}
		return !1;
	}
	function b(e) {
		switch (e.tag) {
			case 5:
			case 27:
			case 6: return e.stateNode;
			case 3: return e.stateNode.containerInfo;
			default: throw Error(s(559));
		}
	}
	var x = null, S = null;
	function ee(e, t, n) {
		return e === n || e === t && (x = e, !0);
	}
	function te(e, t, n) {
		return e === n ? (S = e, !1) : e === t && (S !== null && (x = e), !0);
	}
	function C(e) {
		if (e === null) return null;
		do
			e = e === null ? null : e.return;
		while (e && e.tag !== 5 && e.tag !== 27 && e.tag !== 3);
		return e || null;
	}
	function w(e, t, n) {
		for (var r = 0, i = e; i; i = n(i)) r++;
		i = 0;
		for (var a = t; a; a = n(a)) i++;
		for (; 0 < r - i;) e = n(e), r--;
		for (; 0 < i - r;) t = n(t), i--;
		for (; r--;) {
			if (e === t || t !== null && e === t.alternate) return e;
			e = n(e), t = n(t);
		}
		return null;
	}
	var T = Object.assign, E = Symbol.for("react.element"), D = Symbol.for("react.transitional.element"), O = Symbol.for("react.portal"), k = Symbol.for("react.fragment"), ne = Symbol.for("react.strict_mode"), A = Symbol.for("react.profiler"), re = Symbol.for("react.consumer"), ie = Symbol.for("react.context"), ae = Symbol.for("react.forward_ref"), j = Symbol.for("react.suspense"), M = Symbol.for("react.suspense_list"), N = Symbol.for("react.memo"), P = Symbol.for("react.lazy"), oe = Symbol.for("react.activity"), se = Symbol.for("react.legacy_hidden"), F = Symbol.for("react.memo_cache_sentinel"), I = Symbol.for("react.view_transition"), ce = Symbol.for("react.recoverable"), le = Symbol.iterator;
	function ue(e) {
		return typeof e != "object" || !e ? null : (e = le && e[le] || e["@@iterator"], typeof e == "function" ? e : null);
	}
	var de = Symbol.for("react.client.reference");
	function fe(e) {
		if (e == null) return null;
		if (typeof e == "function") return e.$$typeof === de ? null : e.displayName || e.name || null;
		if (typeof e == "string") return e;
		switch (e) {
			case k: return "Fragment";
			case A: return "Profiler";
			case ne: return "StrictMode";
			case j: return "Suspense";
			case M: return "SuspenseList";
			case oe: return "Activity";
			case I: return "ViewTransition";
		}
		if (typeof e == "object") switch (e.$$typeof) {
			case O: return "Portal";
			case ie: return e.displayName || "Context";
			case re: return (e._context.displayName || "Context") + ".Consumer";
			case ae:
				var t = e.render;
				return e = e.displayName, e ||= (e = t.displayName || t.name || "", e === "" ? "ForwardRef" : "ForwardRef(" + e + ")"), e;
			case N: return t = e.displayName || null, t === null ? fe(e.type) || "Memo" : t;
			case P:
				t = e._payload, e = e._init;
				try {
					return fe(e(t));
				} catch {}
		}
		return null;
	}
	var pe = Array.isArray, L = r.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, R = a.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, me = {
		pending: !1,
		data: null,
		method: null,
		action: null
	}, he = [], z = -1;
	function ge(e) {
		return { current: e };
	}
	function _e(e) {
		0 > z || (e.current = he[z], he[z] = null, z--);
	}
	function B(e, t) {
		z++, he[z] = e.current, e.current = t;
	}
	var ve = ge(null), ye = ge(null), be = ge(null), xe = ge(null);
	function Se(e, t) {
		switch (B(be, t), B(ye, e), B(ve, null), t.nodeType) {
			case 9:
			case 11:
				e = (e = t.documentElement) && (e = e.namespaceURI) ? up(e) : 0;
				break;
			default: if (e = t.tagName, t = t.namespaceURI) t = up(t), e = dp(t, e);
			else switch (e) {
				case "svg":
					e = 1;
					break;
				case "math":
					e = 2;
					break;
				default: e = 0;
			}
		}
		_e(ve), B(ve, e);
	}
	function Ce() {
		_e(ve), _e(ye), _e(be);
	}
	function we(e) {
		var t = e.memoizedState;
		t !== null && (sh._currentValue = t.memoizedState, B(xe, e)), t = ve.current;
		var n = dp(t, e.type);
		t !== n && (B(ye, e), B(ve, n));
	}
	function Te(e) {
		ye.current === e && (_e(ve), _e(ye)), xe.current === e && (_e(xe), sh._currentValue = me);
	}
	var Ee, V;
	function De(e) {
		if (Ee === void 0) try {
			throw Error();
		} catch (e) {
			var t = e.stack.trim().match(/\n( *(at )?)/);
			Ee = t && t[1] || "", V = -1 < e.stack.indexOf("\n    at") ? " (<anonymous>)" : -1 < e.stack.indexOf("@") ? "@unknown:0:0" : "";
		}
		return "\n" + Ee + e + V;
	}
	var Oe = !1;
	function ke(e, t) {
		if (!e || Oe) return "";
		Oe = !0;
		var n = Error.prepareStackTrace;
		Error.prepareStackTrace = void 0;
		try {
			var r = { DetermineComponentFrameRoot: function() {
				try {
					if (t) {
						var n = function() {
							throw Error();
						};
						if (Object.defineProperty(n.prototype, "props", { set: function() {
							throw Error();
						} }), typeof Reflect == "object" && Reflect.construct) {
							try {
								Reflect.construct(n, []);
							} catch (e) {
								var r = e;
							}
							Reflect.construct(e, [], n);
						} else {
							try {
								n.call();
							} catch (e) {
								r = e;
							}
							n = !1;
							try {
								var i = Object.getOwnPropertyDescriptor(e.prototype, "props");
								Object.defineProperty(e.prototype, "props", {
									configurable: !0,
									set: function() {
										throw Error();
									}
								}), n = !0, new e();
							} finally {
								n && (i === void 0 ? delete e.prototype.props : Object.defineProperty(e.prototype, "props", i));
							}
						}
					} else {
						try {
							throw Error();
						} catch (e) {
							r = e;
						}
						(n = e()) && typeof n.catch == "function" && n.catch(function() {});
					}
				} catch (e) {
					if (e && r && typeof e.stack == "string") return [e.stack, r.stack];
				}
				return [null, null];
			} };
			r.DetermineComponentFrameRoot.displayName = "DetermineComponentFrameRoot";
			var i = Object.getOwnPropertyDescriptor(r.DetermineComponentFrameRoot, "name");
			i && i.configurable && Object.defineProperty(r.DetermineComponentFrameRoot, "name", { value: "DetermineComponentFrameRoot" });
			var a = r.DetermineComponentFrameRoot(), o = a[0], s = a[1];
			if (o && s) {
				var c = o.split("\n"), l = s.split("\n");
				for (i = r = 0; r < c.length && !c[r].includes("DetermineComponentFrameRoot");) r++;
				for (; i < l.length && !l[i].includes("DetermineComponentFrameRoot");) i++;
				if (r === c.length || i === l.length) for (r = c.length - 1, i = l.length - 1; 1 <= r && 0 <= i && c[r] !== l[i];) i--;
				for (; 1 <= r && 0 <= i; r--, i--) if (c[r] !== l[i]) {
					if (r !== 1 || i !== 1) do
						if (r--, i--, 0 > i || c[r] !== l[i]) {
							var u = "\n" + c[r].replace(" at new ", " at ");
							return e.displayName && u.includes("<anonymous>") && (u = u.replace("<anonymous>", e.displayName)), u;
						}
					while (1 <= r && 0 <= i);
					break;
				}
			}
		} finally {
			Oe = !1, Error.prepareStackTrace = n;
		}
		return (n = e ? e.displayName || e.name : "") ? De(n) : "";
	}
	function Ae(e, t) {
		switch (e.tag) {
			case 26:
			case 27:
			case 5: return De(e.type);
			case 16: return De("Lazy");
			case 13: return e.child !== t && t !== null ? De("Suspense Fallback") : De("Suspense");
			case 19: return De("SuspenseList");
			case 0:
			case 15: return ke(e.type, !1);
			case 11: return ke(e.type.render, !1);
			case 1: return ke(e.type, !0);
			case 31: return De("Activity");
			case 30: return De("ViewTransition");
			default: return "";
		}
	}
	function je(e) {
		try {
			var t = "", n = null;
			do
				t += Ae(e, n), n = e, e = e.return;
			while (e);
			return t;
		} catch (e) {
			return "\nError generating stack: " + e.message + "\n" + e.stack;
		}
	}
	var Me = Object.prototype.hasOwnProperty, Ne = t.unstable_scheduleCallback, Pe = t.unstable_cancelCallback, Fe = t.unstable_shouldYield, Ie = t.unstable_requestPaint, Le = t.unstable_now, Re = t.unstable_getCurrentPriorityLevel, ze = t.unstable_ImmediatePriority, H = t.unstable_UserBlockingPriority, Be = t.unstable_NormalPriority, Ve = t.unstable_LowPriority, He = t.unstable_IdlePriority, Ue = t.log, We = t.unstable_setDisableYieldValue, Ge = null, Ke = null;
	function qe(e) {
		if (typeof Ue == "function" && We(e), Ke && typeof Ke.setStrictMode == "function") try {
			Ke.setStrictMode(Ge, e);
		} catch {}
	}
	var U = Math.clz32 ? Math.clz32 : Xe, Je = Math.log, Ye = Math.LN2;
	function Xe(e) {
		return e >>>= 0, e === 0 ? 32 : 31 - (Je(e) / Ye | 0) | 0;
	}
	var W = 256, Ze = 262144, Qe = 4194304;
	function $e(e) {
		var t = e & 42;
		if (t !== 0) return t;
		switch (e & -e) {
			case 1: return 1;
			case 2: return 2;
			case 4: return 4;
			case 8: return 8;
			case 16: return 16;
			case 32: return 32;
			case 64: return 64;
			case 128: return 128;
			case 256:
			case 512:
			case 1024:
			case 2048:
			case 4096:
			case 8192:
			case 16384:
			case 32768:
			case 65536:
			case 131072: return e & -e;
			case 262144:
			case 524288:
			case 1048576:
			case 2097152: return e & 3932160;
			case 4194304:
			case 8388608:
			case 16777216:
			case 33554432: return e & 62914560;
			case 67108864: return 67108864;
			case 0x8000000: return 0x8000000;
			case 268435456: return 268435456;
			case 536870912: return 536870912;
			case 0x40000000: return 0;
			default: return e;
		}
	}
	function G(e, t, n) {
		var r = e.pendingLanes;
		if (r === 0) return 0;
		var i = 0, a = e.suspendedLanes, o = e.pingedLanes;
		e = e.warmLanes;
		var s = r & 0x7ffffff;
		return s === 0 ? (s = r & ~a, s === 0 ? o === 0 ? n || (n = r & ~e, n !== 0 && (i = $e(n))) : i = $e(o) : i = $e(s)) : (r = s & ~a, r === 0 ? (o &= s, o === 0 ? n || (n = s & ~e, n !== 0 && (i = $e(n))) : i = $e(o)) : i = $e(r)), i === 0 ? 0 : t !== 0 && t !== i && (t & a) === 0 && (a = i & -i, n = t & -t, a >= n || a === 32 && n & 4194048) ? t : i;
	}
	function et(e, t) {
		return (e.pendingLanes & ~(e.suspendedLanes & ~e.pingedLanes) & t) === 0;
	}
	function K(e, t) {
		t & 8 && (t |= t & 32);
		var n = e.entangledLanes;
		if (n !== 0) for (e = e.entanglements, n &= t; 0 < n;) {
			var r = 31 - U(n), i = 1 << r;
			t |= e[r], n &= ~i;
		}
		return t;
	}
	function tt(e, t) {
		switch (e) {
			case 1:
			case 2:
			case 4:
			case 8:
			case 64: return t + 250;
			case 16:
			case 32:
			case 128:
			case 256:
			case 512:
			case 1024:
			case 2048:
			case 4096:
			case 8192:
			case 16384:
			case 32768:
			case 65536:
			case 131072:
			case 262144:
			case 524288:
			case 1048576:
			case 2097152: return t + 5e3;
			default: return -1;
		}
	}
	function nt() {
		var e = Qe;
		return Qe <<= 1, !(Qe & 62914560) && (Qe = 4194304), e;
	}
	function rt(e) {
		for (var t = [], n = 0; 31 > n; n++) t.push(e);
		return t;
	}
	function it(e, t) {
		e.pendingLanes |= t, t !== 268435456 && (e.suspendedLanes = 0, e.pingedLanes = 0, e.warmLanes = 0);
	}
	function at(e, t, n, r, i, a) {
		var o = e.pendingLanes;
		e.pendingLanes = n, e.suspendedLanes = 0, e.pingedLanes = 0, e.warmLanes = 0, e.expiredLanes &= n, e.entangledLanes &= n, e.errorRecoveryDisabledLanes &= n, e.shellSuspendCounter = 0;
		var s = e.entanglements, c = e.expirationTimes, l = e.hiddenUpdates;
		for (n = o & ~n; 0 < n;) {
			var u = 31 - U(n), d = 1 << u;
			s[u] = 0, c[u] = -1;
			var f = l[u];
			if (f !== null) for (l[u] = null, u = 0; u < f.length; u++) {
				var p = f[u];
				p !== null && (p.lane &= -536870913);
			}
			n &= ~d;
		}
		r !== 0 && ot(e, r, 0), a !== 0 && i === 0 && e.tag !== 0 && (e.suspendedLanes |= a & ~(o & ~t));
	}
	function ot(e, t, n) {
		e.pendingLanes |= t, e.suspendedLanes &= ~t;
		var r = 31 - U(t);
		e.entangledLanes |= t, e.entanglements[r] = e.entanglements[r] | 0x40000000 | n & 261930;
	}
	function st(e, t) {
		var n = e.entangledLanes |= t;
		for (e = e.entanglements; n;) {
			var r = 31 - U(n), i = 1 << r;
			i & t | e[r] & t && (e[r] |= t), n &= ~i;
		}
	}
	function q(e, t) {
		var n = t & -t;
		return n = n & 42 ? 1 : ct(n), (n & (e.suspendedLanes | t)) === 0 ? n : 0;
	}
	function ct(e) {
		switch (e) {
			case 2:
				e = 1;
				break;
			case 8:
				e = 4;
				break;
			case 32:
				e = 16;
				break;
			case 256:
			case 512:
			case 1024:
			case 2048:
			case 4096:
			case 8192:
			case 16384:
			case 32768:
			case 65536:
			case 131072:
			case 262144:
			case 524288:
			case 1048576:
			case 2097152:
			case 4194304:
			case 8388608:
			case 16777216:
			case 33554432:
				e = 128;
				break;
			case 268435456:
				e = 0x8000000;
				break;
			default: e = 0;
		}
		return e;
	}
	function lt(e) {
		return e &= -e, 2 < e ? 8 < e ? e & 0x7ffffff ? 32 : 268435456 : 8 : 2;
	}
	function ut() {
		var e = R.p;
		return e === 0 ? (e = window.event, e === void 0 ? 32 : Ch(e.type)) : e;
	}
	function dt(e, t) {
		var n = R.p;
		try {
			return R.p = e, t();
		} finally {
			R.p = n;
		}
	}
	var ft = Math.random().toString(36).slice(2), pt = "__reactFiber$" + ft, mt = "__reactProps$" + ft, ht = "__reactContainer$" + ft, gt = "__reactEvents$" + ft, _t = "__reactListeners$" + ft, vt = "__reactHandles$" + ft, yt = "__reactResources$" + ft, bt = "__reactMarker$" + ft, xt = "__reactLoad$" + ft;
	function St(e) {
		delete e[pt], delete e[mt], delete e[_t], delete e[vt];
	}
	function Ct(e) {
		var t;
		if (t = e[pt]) return t;
		for (var n = e.parentNode; n;) {
			if (t = n[ht] || n[pt]) {
				if (n = t.alternate, t.child !== null || n !== null && n.child !== null) for (e = fm(e); e !== null;) {
					if (n = e[pt]) return n;
					e = fm(e);
				}
				return t;
			}
			e = n, n = e.parentNode;
		}
		return null;
	}
	function wt(e) {
		if (e = e[pt] || e[ht]) {
			var t = e.tag;
			if (t === 5 || t === 6 || t === 13 || t === 31 || t === 26 || t === 27 || t === 3) return e;
		}
		return null;
	}
	function Tt(e) {
		var t = e.tag;
		if (t === 5 || t === 26 || t === 27 || t === 6) return e.stateNode;
		throw Error(s(33));
	}
	function Et(e) {
		var t = e[yt];
		return t ||= e[yt] = {
			hoistableStyles: /* @__PURE__ */ new Map(),
			hoistableScripts: /* @__PURE__ */ new Map()
		}, t;
	}
	function Dt(e) {
		e[bt] = !0;
	}
	function Ot(e) {
		e[xt] = void 0;
	}
	var kt = /* @__PURE__ */ new Set(), At = {};
	function J(e, t) {
		jt(e, t), jt(e + "Capture", t);
	}
	function jt(e, t) {
		for (At[e] = t, e = 0; e < t.length; e++) kt.add(t[e]);
	}
	var Mt = RegExp("^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"), Y = {}, Nt = {};
	function Pt(e) {
		return Me.call(Nt, e) ? !0 : Me.call(Y, e) ? !1 : Mt.test(e) ? Nt[e] = !0 : (Y[e] = !0, !1);
	}
	var X = !1;
	function Ft() {
		var e = X;
		return X = !1, e;
	}
	function It(e, t, n) {
		if (Pt(t)) {
			if (n === null) e.removeAttribute(t);
			else {
				switch (typeof n) {
					case "undefined":
					case "function":
					case "symbol":
						e.removeAttribute(t);
						return;
					case "boolean":
						var r = t.toLowerCase().slice(0, 5);
						if (r !== "data-" && r !== "aria-") {
							e.removeAttribute(t);
							return;
						}
				}
				e.setAttribute(t, n);
			}
		}
	}
	function Lt(e, t, n) {
		if (n === null) e.removeAttribute(t);
		else {
			switch (typeof n) {
				case "undefined":
				case "function":
				case "symbol":
				case "boolean":
					e.removeAttribute(t);
					return;
			}
			e.setAttribute(t, n);
		}
	}
	function Rt(e, t, n, r) {
		if (r === null) e.removeAttribute(n);
		else {
			switch (typeof r) {
				case "undefined":
				case "function":
				case "symbol":
				case "boolean":
					e.removeAttribute(n);
					return;
			}
			e.setAttributeNS(t, n, r);
		}
	}
	function Z(e) {
		switch (typeof e) {
			case "bigint":
			case "boolean":
			case "number":
			case "string":
			case "undefined":
			case "object": return e;
			default: return "";
		}
	}
	function zt(e) {
		var t = e.type;
		return (e = e.nodeName) && e.toLowerCase() === "input" && (t === "checkbox" || t === "radio");
	}
	function Bt(e, t, n) {
		var r = Object.getOwnPropertyDescriptor(e.constructor.prototype, t);
		if (!e.hasOwnProperty(t) && r !== void 0 && typeof r.get == "function" && typeof r.set == "function") {
			var i = r.get, a = r.set;
			return Object.defineProperty(e, t, {
				configurable: !0,
				get: function() {
					return i.call(this);
				},
				set: function(e) {
					n = "" + e, a.call(this, e);
				}
			}), Object.defineProperty(e, t, { enumerable: r.enumerable }), {
				getValue: function() {
					return n;
				},
				setValue: function(e) {
					n = "" + e;
				},
				stopTracking: function() {
					e._valueTracker = null, delete e[t];
				}
			};
		}
	}
	function Vt(e) {
		if (!e._valueTracker) {
			var t = zt(e) ? "checked" : "value";
			e._valueTracker = Bt(e, t, "" + e[t]);
		}
	}
	function Ht(e) {
		if (!e) return !1;
		var t = e._valueTracker;
		if (!t) return !0;
		var n = t.getValue(), r = "";
		return e && (r = zt(e) ? e.checked ? "true" : "false" : e.value), e = r, e !== n && (t.setValue(e), !0);
	}
	var Ut = /[\n"\\]/g;
	function Wt(e) {
		return e.replace(Ut, function(e) {
			return "\\" + e.charCodeAt(0).toString(16) + " ";
		});
	}
	function Gt(e, t, n, r, i, a, o, s) {
		e.name = "", o != null && typeof o != "function" && typeof o != "symbol" && typeof o != "boolean" ? e.type = o : e.removeAttribute("type"), t == null ? o !== "submit" && o !== "reset" || e.removeAttribute("value") : o === "number" ? (t === 0 && e.value === "" || e.value != t) && (e.value = "" + Z(t)) : e.value !== "" + Z(t) && (e.value = "" + Z(t)), t == null ? n == null ? r != null && e.removeAttribute("value") : qt(e, Z(n)) : o === "number" && e.value == t ? qt(e, Z(e.value)) : qt(e, Z(t)), i == null && a != null && (e.defaultChecked = !!a), i != null && (e.checked = i && typeof i != "function" && typeof i != "symbol"), s != null && typeof s != "function" && typeof s != "symbol" && typeof s != "boolean" ? e.name = "" + Z(s) : e.removeAttribute("name");
	}
	function Kt(e, t, n, r, i, a, o, s) {
		if (a != null && typeof a != "function" && typeof a != "symbol" && typeof a != "boolean" && (e.type = a), t != null || n != null) {
			if (!(a !== "submit" && a !== "reset" || t != null)) {
				Vt(e);
				return;
			}
			n = n == null ? "" : "" + Z(n), t = t == null ? n : "" + Z(t), s || t === e.value || (e.value = t), e.defaultValue = t;
		}
		r ??= i, r = typeof r != "function" && typeof r != "symbol" && !!r, e.checked = s ? e.checked : !!r, e.defaultChecked = !!r, o != null && typeof o != "function" && typeof o != "symbol" && typeof o != "boolean" && (e.name = o), Vt(e);
	}
	function qt(e, t) {
		e.defaultValue !== "" + t && (e.defaultValue = "" + t);
	}
	function Jt(e, t, n, r) {
		if (e = e.options, t) {
			t = {};
			for (var i = 0; i < n.length; i++) t["$" + n[i]] = !0;
			for (n = 0; n < e.length; n++) i = t.hasOwnProperty("$" + e[n].value), e[n].selected !== i && (e[n].selected = i), i && r && (e[n].defaultSelected = !0);
		} else {
			for (n = "" + Z(n), t = null, i = 0; i < e.length; i++) {
				if (e[i].value === n) {
					e[i].selected = !0, r && (e[i].defaultSelected = !0);
					return;
				}
				t !== null || e[i].disabled || (t = e[i]);
			}
			t !== null && (t.selected = !0);
		}
	}
	function Yt(e, t, n) {
		t != null && (t = "" + Z(t), t !== e.value && (e.value = t), n == null) ? e.defaultValue !== t && (e.defaultValue = t) : e.defaultValue = n == null ? "" : "" + Z(n);
	}
	function Xt(e, t, n, r) {
		if (t == null) {
			if (r != null) {
				if (n != null) throw Error(s(92));
				if (pe(r)) {
					if (1 < r.length) throw Error(s(93));
					r = r[0];
				}
				n = r;
			}
			n ??= "", t = n;
		}
		n = Z(t), e.defaultValue = n, r = e.textContent, r === n && r !== "" && r !== null && (e.value = r), Vt(e);
	}
	function Zt(e, t) {
		if (t) {
			var n = e.firstChild;
			if (n && n === e.lastChild && n.nodeType === 3) {
				n.nodeValue = t;
				return;
			}
		}
		e.textContent = t;
	}
	var Qt = new Set("animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(" "));
	function $t(e, t, n) {
		var r = t.indexOf("--") === 0;
		n == null || typeof n == "boolean" || n === "" ? r ? e.setProperty(t, "") : t === "float" ? e.cssFloat = "" : e[t] = "" : r ? e.setProperty(t, n) : typeof n != "number" || n === 0 || Qt.has(t) ? t === "float" ? e.cssFloat = n : e[t] = ("" + n).trim() : e[t] = n + "px";
	}
	function en(e, t, n) {
		if (t != null && typeof t != "object") throw Error(s(62));
		if (e = e.style, n != null) {
			for (var r in n) !n.hasOwnProperty(r) || t != null && t.hasOwnProperty(r) || (r.indexOf("--") === 0 ? e.setProperty(r, "") : r === "float" ? e.cssFloat = "" : e[r] = "", X = !0);
			for (var i in t) r = t[i], t.hasOwnProperty(i) && n[i] !== r && ($t(e, i, r), X = !0);
		} else for (var a in t) t.hasOwnProperty(a) && $t(e, a, t[a]);
	}
	function tn(e) {
		if (e.indexOf("-") === -1) return !1;
		switch (e) {
			case "annotation-xml":
			case "color-profile":
			case "font-face":
			case "font-face-src":
			case "font-face-uri":
			case "font-face-format":
			case "font-face-name":
			case "missing-glyph": return !1;
			default: return !0;
		}
	}
	var nn = /* @__PURE__ */ new Map([
		["acceptCharset", "accept-charset"],
		["htmlFor", "for"],
		["httpEquiv", "http-equiv"],
		["crossOrigin", "crossorigin"],
		["accentHeight", "accent-height"],
		["alignmentBaseline", "alignment-baseline"],
		["arabicForm", "arabic-form"],
		["baselineShift", "baseline-shift"],
		["capHeight", "cap-height"],
		["clipPath", "clip-path"],
		["clipRule", "clip-rule"],
		["colorInterpolation", "color-interpolation"],
		["colorInterpolationFilters", "color-interpolation-filters"],
		["colorProfile", "color-profile"],
		["colorRendering", "color-rendering"],
		["dominantBaseline", "dominant-baseline"],
		["enableBackground", "enable-background"],
		["fillOpacity", "fill-opacity"],
		["fillRule", "fill-rule"],
		["floodColor", "flood-color"],
		["floodOpacity", "flood-opacity"],
		["fontFamily", "font-family"],
		["fontSize", "font-size"],
		["fontSizeAdjust", "font-size-adjust"],
		["fontStretch", "font-stretch"],
		["fontStyle", "font-style"],
		["fontVariant", "font-variant"],
		["fontWeight", "font-weight"],
		["glyphName", "glyph-name"],
		["glyphOrientationHorizontal", "glyph-orientation-horizontal"],
		["glyphOrientationVertical", "glyph-orientation-vertical"],
		["horizAdvX", "horiz-adv-x"],
		["horizOriginX", "horiz-origin-x"],
		["imageRendering", "image-rendering"],
		["letterSpacing", "letter-spacing"],
		["lightingColor", "lighting-color"],
		["markerEnd", "marker-end"],
		["markerMid", "marker-mid"],
		["markerStart", "marker-start"],
		["maskType", "mask-type"],
		["overlinePosition", "overline-position"],
		["overlineThickness", "overline-thickness"],
		["paintOrder", "paint-order"],
		["panose-1", "panose-1"],
		["pointerEvents", "pointer-events"],
		["renderingIntent", "rendering-intent"],
		["shapeRendering", "shape-rendering"],
		["stopColor", "stop-color"],
		["stopOpacity", "stop-opacity"],
		["strikethroughPosition", "strikethrough-position"],
		["strikethroughThickness", "strikethrough-thickness"],
		["strokeDasharray", "stroke-dasharray"],
		["strokeDashoffset", "stroke-dashoffset"],
		["strokeLinecap", "stroke-linecap"],
		["strokeLinejoin", "stroke-linejoin"],
		["strokeMiterlimit", "stroke-miterlimit"],
		["strokeOpacity", "stroke-opacity"],
		["strokeWidth", "stroke-width"],
		["textAnchor", "text-anchor"],
		["textDecoration", "text-decoration"],
		["textRendering", "text-rendering"],
		["transformOrigin", "transform-origin"],
		["underlinePosition", "underline-position"],
		["underlineThickness", "underline-thickness"],
		["unicodeBidi", "unicode-bidi"],
		["unicodeRange", "unicode-range"],
		["unitsPerEm", "units-per-em"],
		["vAlphabetic", "v-alphabetic"],
		["vHanging", "v-hanging"],
		["vIdeographic", "v-ideographic"],
		["vMathematical", "v-mathematical"],
		["vectorEffect", "vector-effect"],
		["vertAdvY", "vert-adv-y"],
		["vertOriginX", "vert-origin-x"],
		["vertOriginY", "vert-origin-y"],
		["wordSpacing", "word-spacing"],
		["writingMode", "writing-mode"],
		["xmlnsXlink", "xmlns:xlink"],
		["xHeight", "x-height"]
	]), rn = /^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;
	function an(e) {
		return rn.test("" + e) ? "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')" : e;
	}
	function on() {}
	var sn = null;
	function cn(e) {
		return e = e.target || e.srcElement || window, e.correspondingUseElement && (e = e.correspondingUseElement), e.nodeType === 3 ? e.parentNode : e;
	}
	var ln = null, un = null;
	function dn(e) {
		var t = wt(e);
		if (t && (e = t.stateNode)) {
			var n = e[mt] || null;
			switch (e = t.stateNode, t.type) {
				case "input":
					if (Gt(e, n.value, n.defaultValue, n.defaultValue, n.checked, n.defaultChecked, n.type, n.name), t = n.name, n.type === "radio" && t != null) {
						for (n = e; n.parentNode;) n = n.parentNode;
						for (n = n.querySelectorAll("input[name=\"" + Wt("" + t) + "\"][type=\"radio\"]"), t = 0; t < n.length; t++) {
							var r = n[t];
							if (r !== e && r.form === e.form) {
								var i = r[mt] || null;
								if (!i) throw Error(s(90));
								Gt(r, i.value, i.defaultValue, i.defaultValue, i.checked, i.defaultChecked, i.type, i.name);
							}
						}
						for (t = 0; t < n.length; t++) r = n[t], r.form === e.form && Ht(r);
					}
					break;
				case "textarea":
					Yt(e, n.value, n.defaultValue);
					break;
				case "select": t = n.value, t != null && Jt(e, !!n.multiple, t, !1);
			}
		}
	}
	var fn = !1;
	function pn(e, t, n) {
		if (fn) return e(t, n);
		fn = !0;
		try {
			return e(t);
		} finally {
			if (fn = !1, (ln !== null || un !== null) && (Id(), ln && (t = ln, e = un, un = ln = null, dn(t), e))) for (t = 0; t < e.length; t++) dn(e[t]);
		}
	}
	function mn(e, t) {
		var n = e.stateNode;
		if (n === null) return null;
		var r = n[mt] || null;
		if (r === null) return null;
		switch (n = r[t], t) {
			case "onClick":
			case "onClickCapture":
			case "onDoubleClick":
			case "onDoubleClickCapture":
			case "onMouseDown":
			case "onMouseDownCapture":
			case "onMouseMove":
			case "onMouseMoveCapture":
			case "onMouseUp":
			case "onMouseUpCapture":
			case "onMouseEnter":
				(r = !r.disabled) || (e = e.type, r = e !== "button" && e !== "input" && e !== "select" && e !== "textarea"), e = !r;
				break;
			default: e = !1;
		}
		if (e) return null;
		if (n && typeof n != "function") throw Error(s(231, t, typeof n));
		return n;
	}
	var hn = typeof window < "u" && window.document !== void 0 && window.document.createElement !== void 0, gn = !1;
	if (hn) try {
		var _n = {};
		Object.defineProperty(_n, "passive", { get: function() {
			gn = !0;
		} }), window.addEventListener("test", _n, _n), window.removeEventListener("test", _n, _n);
	} catch {
		gn = !1;
	}
	var vn = null, yn = null, bn = null;
	function xn() {
		if (bn) return bn;
		var e, t = yn, n = t.length, r, i = "value" in vn ? vn.value : vn.textContent, a = i.length;
		for (e = 0; e < n && t[e] === i[e]; e++);
		var o = n - e;
		for (r = 1; r <= o && t[n - r] === i[a - r]; r++);
		return bn = i.slice(e, 1 < r ? 1 - r : void 0);
	}
	function Sn(e) {
		var t = e.keyCode;
		return "charCode" in e ? (e = e.charCode, e === 0 && t === 13 && (e = 13)) : e = t, e === 10 && (e = 13), 32 <= e || e === 13 ? e : 0;
	}
	function Cn() {
		return !0;
	}
	function wn() {
		return !1;
	}
	function Tn(e) {
		function t(t, n, r, i, a) {
			for (var o in this._reactName = t, this._targetInst = r, this.type = n, this.nativeEvent = i, this.target = a, this.currentTarget = null, e) e.hasOwnProperty(o) && (t = e[o], this[o] = t ? t(i) : i[o]);
			return this.isDefaultPrevented = (i.defaultPrevented == null ? !1 === i.returnValue : i.defaultPrevented) ? Cn : wn, this.isPropagationStopped = wn, this;
		}
		return T(t.prototype, {
			preventDefault: function() {
				this.defaultPrevented = !0;
				var e = this.nativeEvent;
				e && (e.preventDefault ? e.preventDefault() : typeof e.returnValue != "unknown" && (e.returnValue = !1), this.isDefaultPrevented = Cn);
			},
			stopPropagation: function() {
				var e = this.nativeEvent;
				e && (e.stopPropagation ? e.stopPropagation() : typeof e.cancelBubble != "unknown" && (e.cancelBubble = !0), this.isPropagationStopped = Cn);
			},
			persist: function() {},
			isPersistent: Cn
		}), t;
	}
	var En = {
		eventPhase: 0,
		bubbles: 0,
		cancelable: 0,
		timeStamp: function(e) {
			return e.timeStamp || Date.now();
		},
		defaultPrevented: 0,
		isTrusted: 0
	}, Dn = Tn(En), On = T({}, En, {
		view: 0,
		detail: 0
	}), kn = Tn(On), An, jn, Mn, Nn = T({}, On, {
		screenX: 0,
		screenY: 0,
		clientX: 0,
		clientY: 0,
		pageX: 0,
		pageY: 0,
		ctrlKey: 0,
		shiftKey: 0,
		altKey: 0,
		metaKey: 0,
		getModifierState: Wn,
		button: 0,
		buttons: 0,
		relatedTarget: function(e) {
			return e.relatedTarget === void 0 ? e.fromElement === e.srcElement ? e.toElement : e.fromElement : e.relatedTarget;
		},
		movementX: function(e) {
			return "movementX" in e ? e.movementX : (e !== Mn && (Mn && e.type === "mousemove" ? (An = e.screenX - Mn.screenX, jn = e.screenY - Mn.screenY) : jn = An = 0, Mn = e), An);
		},
		movementY: function(e) {
			return "movementY" in e ? e.movementY : jn;
		}
	}), Pn = Tn(Nn), Fn = Tn(T({}, Nn, { dataTransfer: 0 })), In = Tn(T({}, On, { relatedTarget: 0 })), Ln = Tn(T({}, En, {
		animationName: 0,
		elapsedTime: 0,
		pseudoElement: 0
	})), Rn = Tn(T({}, En, { clipboardData: function(e) {
		return "clipboardData" in e ? e.clipboardData : window.clipboardData;
	} })), zn = Tn(T({}, En, { data: 0 })), Bn = {
		Esc: "Escape",
		Spacebar: " ",
		Left: "ArrowLeft",
		Up: "ArrowUp",
		Right: "ArrowRight",
		Down: "ArrowDown",
		Del: "Delete",
		Win: "OS",
		Menu: "ContextMenu",
		Apps: "ContextMenu",
		Scroll: "ScrollLock",
		MozPrintableKey: "Unidentified"
	}, Vn = {
		8: "Backspace",
		9: "Tab",
		12: "Clear",
		13: "Enter",
		16: "Shift",
		17: "Control",
		18: "Alt",
		19: "Pause",
		20: "CapsLock",
		27: "Escape",
		32: " ",
		33: "PageUp",
		34: "PageDown",
		35: "End",
		36: "Home",
		37: "ArrowLeft",
		38: "ArrowUp",
		39: "ArrowRight",
		40: "ArrowDown",
		45: "Insert",
		46: "Delete",
		112: "F1",
		113: "F2",
		114: "F3",
		115: "F4",
		116: "F5",
		117: "F6",
		118: "F7",
		119: "F8",
		120: "F9",
		121: "F10",
		122: "F11",
		123: "F12",
		144: "NumLock",
		145: "ScrollLock",
		224: "Meta"
	}, Hn = {
		Alt: "altKey",
		Control: "ctrlKey",
		Meta: "metaKey",
		Shift: "shiftKey"
	};
	function Un(e) {
		var t = this.nativeEvent;
		return t.getModifierState ? t.getModifierState(e) : (e = Hn[e]) ? !!t[e] : !1;
	}
	function Wn() {
		return Un;
	}
	var Gn = Tn(T({}, On, {
		key: function(e) {
			if (e.key) {
				var t = Bn[e.key] || e.key;
				if (t !== "Unidentified") return t;
			}
			return e.type === "keypress" ? (e = Sn(e), e === 13 ? "Enter" : String.fromCharCode(e)) : e.type === "keydown" || e.type === "keyup" ? Vn[e.keyCode] || "Unidentified" : "";
		},
		code: 0,
		location: 0,
		ctrlKey: 0,
		shiftKey: 0,
		altKey: 0,
		metaKey: 0,
		repeat: 0,
		locale: 0,
		getModifierState: Wn,
		charCode: function(e) {
			return e.type === "keypress" ? Sn(e) : 0;
		},
		keyCode: function(e) {
			return e.type === "keydown" || e.type === "keyup" ? e.keyCode : 0;
		},
		which: function(e) {
			return e.type === "keypress" ? Sn(e) : e.type === "keydown" || e.type === "keyup" ? e.keyCode : 0;
		}
	})), Kn = Tn(T({}, Nn, {
		pointerId: 0,
		width: 0,
		height: 0,
		pressure: 0,
		tangentialPressure: 0,
		tiltX: 0,
		tiltY: 0,
		twist: 0,
		pointerType: 0,
		isPrimary: 0
	})), qn = Tn(T({}, En, { submitter: 0 })), Jn = Tn(T({}, On, {
		touches: 0,
		targetTouches: 0,
		changedTouches: 0,
		altKey: 0,
		metaKey: 0,
		ctrlKey: 0,
		shiftKey: 0,
		getModifierState: Wn
	})), Yn = Tn(T({}, En, {
		propertyName: 0,
		elapsedTime: 0,
		pseudoElement: 0
	})), Xn = Tn(T({}, Nn, {
		deltaX: function(e) {
			return "deltaX" in e ? e.deltaX : "wheelDeltaX" in e ? -e.wheelDeltaX : 0;
		},
		deltaY: function(e) {
			return "deltaY" in e ? e.deltaY : "wheelDeltaY" in e ? -e.wheelDeltaY : "wheelDelta" in e ? -e.wheelDelta : 0;
		},
		deltaZ: 0,
		deltaMode: 0
	})), Zn = Tn(T({}, En, {
		newState: 0,
		oldState: 0,
		source: 0
	})), Qn = [
		9,
		13,
		27,
		32
	], $n = hn && "CompositionEvent" in window, er = null;
	hn && "documentMode" in document && (er = document.documentMode);
	var tr = hn && "TextEvent" in window && !er, nr = hn && (!$n || er && 8 < er && 11 >= er), rr = " ", ir = !1;
	function ar(e, t) {
		switch (e) {
			case "keyup": return Qn.indexOf(t.keyCode) !== -1;
			case "keydown": return t.keyCode !== 229;
			case "keypress":
			case "mousedown":
			case "focusout": return !0;
			default: return !1;
		}
	}
	function or(e) {
		return e = e.detail, typeof e == "object" && "data" in e ? e.data : null;
	}
	var sr = !1;
	function cr(e, t) {
		switch (e) {
			case "compositionend": return or(t);
			case "keypress": return t.which === 32 ? (ir = !0, rr) : null;
			case "textInput": return e = t.data, e === rr && ir ? null : e;
			default: return null;
		}
	}
	function lr(e, t) {
		if (sr) return e === "compositionend" || !$n && ar(e, t) ? (e = xn(), bn = yn = vn = null, sr = !1, e) : null;
		switch (e) {
			case "paste": return null;
			case "keypress":
				if (!(t.ctrlKey || t.altKey || t.metaKey) || t.ctrlKey && t.altKey) {
					if (t.char && 1 < t.char.length) return t.char;
					if (t.which) return String.fromCharCode(t.which);
				}
				return null;
			case "compositionend": return nr && t.locale !== "ko" ? null : t.data;
			default: return null;
		}
	}
	var ur = {
		color: !0,
		date: !0,
		datetime: !0,
		"datetime-local": !0,
		email: !0,
		month: !0,
		number: !0,
		password: !0,
		range: !0,
		search: !0,
		tel: !0,
		text: !0,
		time: !0,
		url: !0,
		week: !0
	};
	function dr(e) {
		var t = e && e.nodeName && e.nodeName.toLowerCase();
		return t === "input" ? !!ur[e.type] : t === "textarea";
	}
	function fr(e, t, n, r) {
		ln ? un ? un.push(r) : un = [r] : ln = r, t = qf(t, "onChange"), 0 < t.length && (n = new Dn("onChange", "change", null, n, r), e.push({
			event: n,
			listeners: t
		}));
	}
	var pr = null, mr = null;
	function hr(e) {
		zf(e, 0);
	}
	function gr(e) {
		if (Ht(Tt(e))) return e;
	}
	function _r(e, t) {
		if (e === "change") return t;
	}
	var vr = !1;
	if (hn) {
		var yr;
		if (hn) {
			var br = "oninput" in document;
			if (!br) {
				var xr = document.createElement("div");
				xr.setAttribute("oninput", "return;"), br = typeof xr.oninput == "function";
			}
			yr = br;
		} else yr = !1;
		vr = yr && (!document.documentMode || 9 < document.documentMode);
	}
	function Sr() {
		pr && (pr.detachEvent("onpropertychange", Cr), mr = pr = null);
	}
	function Cr(e) {
		if (e.propertyName === "value" && gr(mr)) {
			var t = [];
			fr(t, mr, e, cn(e)), pn(hr, t);
		}
	}
	function wr(e, t, n) {
		e === "focusin" ? (Sr(), pr = t, mr = n, pr.attachEvent("onpropertychange", Cr)) : e === "focusout" && Sr();
	}
	function Tr(e) {
		if (e === "selectionchange" || e === "keyup" || e === "keydown") return gr(mr);
	}
	function Er(e, t) {
		if (e === "click") return gr(t);
	}
	function Dr(e, t) {
		if (e === "input" || e === "change") return gr(t);
	}
	function Or(e, t) {
		return e === t && (e !== 0 || 1 / e == 1 / t) || e !== e && t !== t;
	}
	var kr = typeof Object.is == "function" ? Object.is : Or;
	function Ar(e, t) {
		if (kr(e, t)) return !0;
		if (typeof e != "object" || !e || typeof t != "object" || !t) return !1;
		var n = Object.keys(e), r = Object.keys(t);
		if (n.length !== r.length) return !1;
		for (r = 0; r < n.length; r++) {
			var i = n[r];
			if (!Me.call(t, i) || !kr(e[i], t[i])) return !1;
		}
		return !0;
	}
	function jr(e) {
		if (e ||= typeof document < "u" ? document : void 0, e === void 0) return null;
		try {
			return e.activeElement || e.body;
		} catch {
			return e.body;
		}
	}
	function Mr(e) {
		for (; e && e.firstChild;) e = e.firstChild;
		return e;
	}
	function Nr(e, t) {
		var n = Mr(e);
		e = 0;
		for (var r; n;) {
			if (n.nodeType === 3) {
				if (r = e + n.textContent.length, e <= t && r >= t) return {
					node: n,
					offset: t - e
				};
				e = r;
			}
			e: {
				for (; n;) {
					if (n.nextSibling) {
						n = n.nextSibling;
						break e;
					}
					n = n.parentNode;
				}
				n = void 0;
			}
			n = Mr(n);
		}
	}
	function Pr(e, t) {
		return e && t ? e === t ? !0 : e && e.nodeType === 3 ? !1 : t && t.nodeType === 3 ? Pr(e, t.parentNode) : "contains" in e ? e.contains(t) : e.compareDocumentPosition ? !!(e.compareDocumentPosition(t) & 16) : !1 : !1;
	}
	function Fr(e) {
		e = e != null && e.ownerDocument != null && e.ownerDocument.defaultView != null ? e.ownerDocument.defaultView : window;
		for (var t = jr(e.document); t instanceof e.HTMLIFrameElement;) {
			try {
				var n = typeof t.contentWindow.location.href == "string";
			} catch {
				n = !1;
			}
			if (n) e = t.contentWindow;
			else break;
			t = jr(e.document);
		}
		return t;
	}
	function Ir(e) {
		var t = e && e.nodeName && e.nodeName.toLowerCase();
		return t && (t === "input" && (e.type === "text" || e.type === "search" || e.type === "tel" || e.type === "url" || e.type === "password") || t === "textarea" || e.contentEditable === "true");
	}
	var Lr = hn && "documentMode" in document && 11 >= document.documentMode, Rr = null, zr = null, Br = null, Vr = !1;
	function Hr(e, t, n) {
		var r = n.window === n ? n.document : n.nodeType === 9 ? n : n.ownerDocument;
		Vr || Rr == null || Rr !== jr(r) || (r = Rr, "selectionStart" in r && Ir(r) ? r = {
			start: r.selectionStart,
			end: r.selectionEnd
		} : (r = (r.ownerDocument && r.ownerDocument.defaultView || window).getSelection(), r = {
			anchorNode: r.anchorNode,
			anchorOffset: r.anchorOffset,
			focusNode: r.focusNode,
			focusOffset: r.focusOffset
		}), Br && Ar(Br, r) || (Br = r, r = qf(zr, "onSelect"), 0 < r.length && (t = new Dn("onSelect", "select", null, t, n), e.push({
			event: t,
			listeners: r
		}), t.target = Rr)));
	}
	function Ur(e, t) {
		var n = {};
		return n[e.toLowerCase()] = t.toLowerCase(), n["Webkit" + e] = "webkit" + t, n["Moz" + e] = "moz" + t, n;
	}
	var Wr = {
		animationend: Ur("Animation", "AnimationEnd"),
		animationiteration: Ur("Animation", "AnimationIteration"),
		animationstart: Ur("Animation", "AnimationStart"),
		transitionrun: Ur("Transition", "TransitionRun"),
		transitionstart: Ur("Transition", "TransitionStart"),
		transitioncancel: Ur("Transition", "TransitionCancel"),
		transitionend: Ur("Transition", "TransitionEnd")
	}, Gr = {}, Kr = {};
	hn && (Kr = document.createElement("div").style, "AnimationEvent" in window || (delete Wr.animationend.animation, delete Wr.animationiteration.animation, delete Wr.animationstart.animation), "TransitionEvent" in window || delete Wr.transitionend.transition);
	function qr(e) {
		if (Gr[e]) return Gr[e];
		if (!Wr[e]) return e;
		var t = Wr[e], n;
		for (n in t) if (t.hasOwnProperty(n) && n in Kr) return Gr[e] = t[n];
		return e;
	}
	var Jr = qr("animationend"), Yr = qr("animationiteration"), Xr = qr("animationstart"), Zr = qr("transitionrun"), Qr = qr("transitionstart"), $r = qr("transitioncancel"), ei = qr("transitionend"), ti = /* @__PURE__ */ new Map(), ni = "abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error fullscreenChange fullscreenError gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");
	ni.push("scrollEnd");
	function ri(e, t) {
		ti.set(e, t), J(t, [e]);
	}
	var ii = 0;
	function ai(e, t) {
		if (e.name != null && e.name !== "auto") return e.name;
		if (t.autoName !== null) return t.autoName;
		e = _d.identifierPrefix;
		var n = ii++;
		return e = "_" + e + "t_" + n.toString(32) + "_", t.autoName = e;
	}
	function oi(e) {
		if (e == null || typeof e == "string") return e;
		var t = null, n = Td;
		if (n !== null) for (var r = 0; r < n.length; r++) {
			var i = e[n[r]];
			if (i != null) {
				if (i === "none") return "none";
				t = t == null ? i : t + (" " + i);
			}
		}
		return t ?? e.default;
	}
	function si(e, t) {
		return e = oi(e), t = oi(t), t == null ? e === "auto" ? null : e : t === "auto" ? null : t;
	}
	var ci = typeof reportError == "function" ? reportError : function(e) {
		if (typeof window == "object" && typeof window.ErrorEvent == "function") {
			var t = new window.ErrorEvent("error", {
				bubbles: !0,
				cancelable: !0,
				message: typeof e == "object" && e && typeof e.message == "string" ? String(e.message) : String(e),
				error: e
			});
			if (!window.dispatchEvent(t)) return;
		} else if (typeof process == "object" && typeof process.emit == "function") {
			process.emit("uncaughtException", e);
			return;
		}
		console.error(e);
	}, li = [], ui = 0, di = 0;
	function fi() {
		for (var e = ui, t = di = ui = 0; t < e;) {
			var n = li[t];
			li[t++] = null;
			var r = li[t];
			li[t++] = null;
			var i = li[t];
			li[t++] = null;
			var a = li[t];
			if (li[t++] = null, r !== null && i !== null) {
				var o = r.pending;
				o === null ? i.next = i : (i.next = o.next, o.next = i), r.pending = i;
			}
			a !== 0 && gi(n, i, a);
		}
	}
	function pi(e, t, n, r) {
		li[ui++] = e, li[ui++] = t, li[ui++] = n, li[ui++] = r, di |= r, e.lanes |= r, e = e.alternate, e !== null && (e.lanes |= r);
	}
	function mi(e, t, n, r) {
		return pi(e, t, n, r), _i(e);
	}
	function hi(e, t) {
		return pi(e, null, null, t), _i(e);
	}
	function gi(e, t, n) {
		e.lanes |= n;
		var r = e.alternate;
		r !== null && (r.lanes |= n);
		for (var i = !1, a = e.return; a !== null;) a.childLanes |= n, r = a.alternate, r !== null && (r.childLanes |= n), a.tag === 22 && (e = a.stateNode, e === null || e._visibility & 1 || (i = !0)), e = a, a = a.return;
		return e.tag === 3 ? (a = e.stateNode, i && t !== null && (i = 31 - U(n), e = a.hiddenUpdates, r = e[i], r === null ? e[i] = [t] : r.push(t), t.lane = n | 536870912), a) : null;
	}
	function _i(e) {
		if (50 < Ed) throw Ed = 0, Dd = null, Error(s(185));
		for (var t = e.return; t !== null;) e = t, t = e.return;
		return e.tag === 3 ? e.stateNode : null;
	}
	var vi = {};
	function yi(e, t, n, r) {
		this.tag = e, this.key = n, this.sibling = this.child = this.return = this.stateNode = this.type = this.elementType = null, this.index = 0, this.refCleanup = this.ref = null, this.pendingProps = t, this.dependencies = this.memoizedState = this.updateQueue = this.memoizedProps = null, this.mode = r, this.subtreeFlags = this.flags = 0, this.deletions = null, this.childLanes = this.lanes = 0, this.alternate = null;
	}
	function bi(e, t, n, r) {
		return new yi(e, t, n, r);
	}
	function xi(e) {
		return e = e.prototype, !(!e || !e.isReactComponent);
	}
	function Si(e, t) {
		var n = e.alternate;
		return n === null ? (n = bi(e.tag, t, e.key, e.mode), n.elementType = e.elementType, n.type = e.type, n.stateNode = e.stateNode, n.alternate = e, e.alternate = n) : (n.pendingProps = t, n.type = e.type, n.flags = 0, n.subtreeFlags = 0, n.deletions = null), n.flags = e.flags & 0x47f00000, n.childLanes = e.childLanes, n.lanes = e.lanes, n.child = e.child, n.memoizedProps = e.memoizedProps, n.memoizedState = e.memoizedState, n.updateQueue = e.updateQueue, t = e.dependencies, n.dependencies = t === null ? null : {
			lanes: t.lanes,
			firstContext: t.firstContext
		}, n.sibling = e.sibling, n.index = e.index, n.ref = e.ref, n.refCleanup = e.refCleanup, n;
	}
	function Ci(e, t) {
		e.flags &= 0x47f00002;
		var n = e.alternate;
		return n === null ? (e.childLanes = 0, e.lanes = t, e.child = null, e.subtreeFlags = 0, e.memoizedProps = null, e.memoizedState = null, e.updateQueue = null, e.dependencies = null, e.stateNode = null) : (e.childLanes = n.childLanes, e.lanes = n.lanes, e.child = n.child, e.subtreeFlags = 0, e.deletions = null, e.memoizedProps = n.memoizedProps, e.memoizedState = n.memoizedState, e.updateQueue = n.updateQueue, e.type = n.type, t = n.dependencies, e.dependencies = t === null ? null : {
			lanes: t.lanes,
			firstContext: t.firstContext
		}), e;
	}
	function wi(e, t, n, r, i, a) {
		var o = 0;
		if (r = e, typeof r == "function") xi(r) && (o = 1);
		else if (typeof r == "string") o = qm(e, n, ve.current) ? 26 : e === "html" || e === "head" || e === "body" ? 27 : 5;
		else e: switch (r) {
			case oe: return e = bi(31, n, t, i), e.elementType = oe, e.lanes = a, e;
			case k: return Ti(n.children, i, a, t);
			case ne:
				o = 8, i |= 24;
				break;
			case A: return e = bi(12, n, t, i | 2), e.elementType = A, e.lanes = a, e;
			case j: return e = bi(13, n, t, i), e.elementType = j, e.lanes = a, e;
			case M: return e = bi(19, n, t, i), e.elementType = M, e.lanes = a, e;
			case se:
			case I: return e = i | 32, e = bi(30, n, t, e), e.elementType = I, e.lanes = a, e.stateNode = {
				autoName: null,
				paired: null,
				clones: null,
				ref: null
			}, e;
			default:
				if (typeof r == "object" && r) switch (r.$$typeof) {
					case ie:
						o = 10;
						break e;
					case re:
						o = 9;
						break e;
					case ae:
						o = 11;
						break e;
					case N:
						o = 14;
						break e;
					case P:
						o = 16, r = null;
						break e;
				}
				o = 29, n = Error(s(130, e === null ? "null" : typeof e, "")), r = null;
		}
		return t = bi(o, n, t, i), t.elementType = e, t.type = r, t.lanes = a, t;
	}
	function Ti(e, t, n, r) {
		return e = bi(7, e, r, t), e.lanes = n, e;
	}
	function Ei(e, t, n) {
		return e = bi(6, e, null, t), e.lanes = n, e;
	}
	function Di(e) {
		var t = bi(18, null, null, 0);
		return t.stateNode = e, t;
	}
	function Oi(e, t, n) {
		return t = bi(4, e.children === null ? [] : e.children, e.key, t), t.lanes = n, t.stateNode = {
			containerInfo: e.containerInfo,
			pendingChildren: null,
			implementation: e.implementation
		}, t;
	}
	var ki = /* @__PURE__ */ new WeakMap();
	function Ai(e, t) {
		if (typeof e == "object" && e) {
			var n = ki.get(e);
			return n === void 0 ? (t = {
				value: e,
				source: t,
				stack: je(t)
			}, ki.set(e, t), t) : n;
		}
		return {
			value: e,
			source: t,
			stack: je(t)
		};
	}
	var ji = [], Mi = 0, Ni = null, Pi = 0, Fi = [], Ii = 0, Li = null, Ri = 1, zi = "";
	function Bi(e, t) {
		ji[Mi++] = Pi, ji[Mi++] = Ni, Ni = e, Pi = t;
	}
	function Vi(e, t, n) {
		Fi[Ii++] = Ri, Fi[Ii++] = zi, Fi[Ii++] = Li, Li = e;
		var r = Ri;
		e = zi;
		var i = 32 - U(r) - 1;
		r &= ~(1 << i), n += 1;
		var a = 32 - U(t) + i;
		if (30 < a) {
			var o = i - i % 5;
			a = (r & (1 << o) - 1).toString(32), r >>= o, i -= o, Ri = 1 << 32 - U(t) + i | n << i | r, zi = a + e;
		} else Ri = 1 << a | n << i | r, zi = e;
	}
	function Hi(e) {
		e.return !== null && (Bi(e, 1), Vi(e, 1, 0));
	}
	function Ui(e) {
		for (; e === Ni;) Ni = ji[--Mi], ji[Mi] = null, Pi = ji[--Mi], ji[Mi] = null;
		for (; e === Li;) Li = Fi[--Ii], Fi[Ii] = null, zi = Fi[--Ii], Fi[Ii] = null, Ri = Fi[--Ii], Fi[Ii] = null;
	}
	function Wi(e, t) {
		Fi[Ii++] = Ri, Fi[Ii++] = zi, Fi[Ii++] = Li, Ri = t.id, zi = t.overflow, Li = e;
	}
	var Gi = null, Ki = null, Q = !1, qi = null, Ji = !1, Yi = Error(s(519));
	function Xi(e) {
		throw na(Ai(Error(s(418, 1 < arguments.length && arguments[1] !== void 0 && arguments[1] ? "text" : "HTML", "")), e)), Yi;
	}
	function Zi(e) {
		var t = e.stateNode, n = e.type, r = e.memoizedProps;
		switch (t[pt] = e, t[mt] = r, n) {
			case "dialog":
				Bf("cancel", t), Bf("close", t);
				break;
			case "iframe":
			case "object":
			case "embed":
				Bf("load", t);
				break;
			case "video":
			case "audio":
				for (n = 0; n < Lf.length; n++) Bf(Lf[n], t);
				break;
			case "source":
				Bf("error", t);
				break;
			case "img":
			case "image":
			case "link":
				Bf("error", t), Bf("load", t);
				break;
			case "details":
				Bf("toggle", t);
				break;
			case "input":
				Bf("invalid", t), Kt(t, r.value, r.defaultValue, r.checked, r.defaultChecked, r.type, r.name, !0);
				break;
			case "select":
				Bf("invalid", t);
				break;
			case "textarea": Bf("invalid", t), Xt(t, r.value, r.defaultValue, r.children);
		}
		n = r.children, typeof n != "string" && typeof n != "number" && typeof n != "bigint" || t.textContent === "" + n || !0 === r.suppressHydrationWarning || $f(t.textContent, n) ? (r.popover != null && (Bf("beforetoggle", t), Bf("toggle", t)), r.onScroll != null && Bf("scroll", t), r.onScrollEnd != null && Bf("scrollend", t), r.onClick != null && (t.onclick = on), t = !0) : t = !1, t || Xi(e, !0);
	}
	function Qi(e) {
		for (Gi = e.return; Gi;) switch (Gi.tag) {
			case 5:
			case 31:
			case 13:
				Ji = !1;
				return;
			case 27:
			case 3:
				Ji = !0;
				return;
			default: Gi = Gi.return;
		}
	}
	function $i(e) {
		if (e !== Gi) return !1;
		if (!Q) return Qi(e), Q = !0, !1;
		var t = e.tag, n;
		if ((n = t !== 3 && t !== 27) && ((n = t === 5) && (n = e.type, n = n === "form" || n === "button" || pp(e.type, e.memoizedProps)), n = !n), n && Ki && Xi(e), Qi(e), t === 13) {
			if (e = e.memoizedState, e = e === null ? null : e.dehydrated, !e) throw Error(s(317));
			Ki = dm(e);
		} else if (t === 31) {
			if (e = e.memoizedState, e = e === null ? null : e.dehydrated, !e) throw Error(s(317));
			Ki = dm(e);
		} else t === 27 ? (t = Ki, Sp(e.type) ? (e = um, um = null, Ki = e) : Ki = t) : Ki = Gi ? lm(e.stateNode.nextSibling) : null;
		return !0;
	}
	function ea() {
		Ki = Gi = null, Q = !1;
	}
	function ta() {
		var e = qi;
		return e !== null && (ld === null ? ld = e : ld.push.apply(ld, e), qi = null), e;
	}
	function na(e) {
		qi === null ? qi = [e] : qi.push(e);
	}
	var ra = ge(null), ia = null, aa = null;
	function oa(e, t, n) {
		B(ra, t._currentValue), t._currentValue = n;
	}
	function sa(e) {
		e._currentValue = ra.current, _e(ra);
	}
	function ca(e, t, n) {
		for (; e !== null;) {
			var r = e.alternate;
			if ((e.childLanes & t) === t ? r !== null && (r.childLanes & t) !== t && (r.childLanes |= t) : (e.childLanes |= t, r !== null && (r.childLanes |= t)), e === n) break;
			e = e.return;
		}
	}
	function la(e, t, n, r) {
		var i = e.child;
		for (i !== null && (i.return = e); i !== null;) {
			var a = i.dependencies;
			if (a !== null) {
				var o = i.child;
				a = a.firstContext;
				e: for (; a !== null;) {
					var c = a;
					a = i;
					for (var l = 0; l < t.length; l++) if (c.context === t[l]) {
						a.lanes |= n, c = a.alternate, c !== null && (c.lanes |= n), ca(a.return, n, e), r || (o = null);
						break e;
					}
					a = c.next;
				}
			} else if (i.tag === 18) {
				if (o = i.return, o === null) throw Error(s(341));
				o.lanes |= n, a = o.alternate, a !== null && (a.lanes |= n), ca(o, n, e), o = null;
			} else i.tag === 13 && i.memoizedState !== null && i.memoizedState.dehydrated === null ? (i.lanes |= n, o = i.alternate, o !== null && (o.lanes |= n), ca(i.return, n, e), o = i.child, o = o === null ? null : o.sibling) : o = i.child;
			if (o !== null) o.return = i;
			else for (o = i; o !== null;) {
				if (o === e) {
					o = null;
					break;
				}
				if (i = o.sibling, i !== null) {
					i.return = o.return, o = i;
					break;
				}
				o = o.return;
			}
			i = o;
		}
	}
	function ua(e, t, n, r) {
		e = null;
		for (var i = t, a = !1; i !== null;) {
			if (!a) {
				if (i.flags & 524288) a = !0;
				else if (i.flags & 262144) break;
			}
			if (i.tag === 10) {
				var o = i.alternate;
				if (o === null) throw Error(s(387));
				if (o = o.memoizedProps, o !== null) {
					var c = i.type;
					kr(i.pendingProps.value, o.value) || (e === null ? e = [c] : e.push(c));
				}
			} else if (i === xe.current) {
				if (o = i.alternate, o === null) throw Error(s(387));
				o.memoizedState.memoizedState !== i.memoizedState.memoizedState && (e === null ? e = [sh] : e.push(sh));
			}
			i = i.return;
		}
		return e !== null && la(t, e, n, r), t.flags |= 262144, e !== null;
	}
	function da(e) {
		for (e = e.firstContext; e !== null;) {
			if (!kr(e.context._currentValue, e.memoizedValue)) return !0;
			e = e.next;
		}
		return !1;
	}
	function fa(e) {
		ia = e, aa = null, e = e.dependencies, e !== null && (e.firstContext = null);
	}
	function pa(e) {
		return ha(ia, e);
	}
	function ma(e, t) {
		return ia === null && fa(e), ha(e, t);
	}
	function ha(e, t) {
		var n = t._currentValue;
		if (t = {
			context: t,
			memoizedValue: n,
			next: null
		}, aa === null) {
			if (e === null) throw Error(s(308));
			aa = t, e.dependencies = {
				lanes: 0,
				firstContext: t
			}, e.flags |= 524288;
		} else aa = aa.next = t;
		return n;
	}
	var ga = typeof AbortController < "u" ? AbortController : function() {
		var e = [], t = this.signal = {
			aborted: !1,
			addEventListener: function(t, n) {
				e.push(n);
			}
		};
		this.abort = function() {
			t.aborted = !0, e.forEach(function(e) {
				return e();
			});
		};
	}, _a = t.unstable_scheduleCallback, va = t.unstable_NormalPriority, ya = {
		$$typeof: ie,
		Consumer: null,
		Provider: null,
		_currentValue: null,
		_currentValue2: null,
		_threadCount: 0
	};
	function ba() {
		return {
			controller: new ga(),
			data: /* @__PURE__ */ new Map(),
			refCount: 0
		};
	}
	function xa(e) {
		e.refCount--, e.refCount === 0 && _a(va, function() {
			e.controller.abort();
		});
	}
	function Sa(e, t) {
		if (e.pendingLanes & 4194048) {
			var n = e.transitionTypes;
			for (n === null && (n = e.transitionTypes = []), e = 0; e < t.length; e++) {
				var r = t[e];
				n.indexOf(r) === -1 && n.push(r);
			}
		}
	}
	var Ca = null;
	function wa(e) {
		var t = e.transitionTypes;
		return e.transitionTypes = null, t;
	}
	var Ta = null, Ea = 0, Da = 0, Oa = null;
	function ka(e, t) {
		if (Ta === null) {
			var n = Ta = [];
			Ea = 0, Da = Mf(), Oa = {
				status: "pending",
				value: void 0,
				then: function(e) {
					n.push(e);
				}
			};
		}
		return Ea++, t.then(Aa, Aa), t;
	}
	function Aa() {
		if (--Ea === 0 && (Ca = null, Ta !== null)) {
			Oa !== null && (Oa.status = "fulfilled");
			var e = Ta;
			Ta = null, Da = 0, Oa = null;
			for (var t = 0; t < e.length; t++) (0, e[t])();
		}
	}
	function ja(e, t) {
		var n = [], r = {
			status: "pending",
			value: null,
			reason: null,
			then: function(e) {
				n.push(e);
			}
		};
		return e.then(function() {
			r.status = "fulfilled", r.value = t;
			for (var e = 0; e < n.length; e++) (0, n[e])(t);
		}, function(e) {
			for (r.status = "rejected", r.reason = e, e = 0; e < n.length; e++) (0, n[e])(void 0);
		}), r;
	}
	var Ma = L.S;
	L.S = function(e, t) {
		if (fd = Le(), typeof t == "object" && t && typeof t.then == "function" && ka(e, t), Ca !== null) for (var n = vf; n !== null;) Sa(n, Ca), n = n.next;
		if (n = e.types, n !== null) {
			for (var r = vf; r !== null;) Sa(r, n), r = r.next;
			if (Da !== 0) {
				r = Ca, r === null && (r = Ca = []);
				for (var i = 0; i < n.length; i++) {
					var a = n[i];
					r.indexOf(a) === -1 && r.push(a);
				}
			}
		}
		Ma !== null && Ma(e, t);
	};
	var Na = ge(null);
	function Pa() {
		var e = Na.current;
		return e === null ? qu.pooledCache : e;
	}
	function Fa(e, t) {
		t === null ? B(Na, Na.current) : B(Na, t.pool);
	}
	function Ia() {
		var e = Pa();
		return e === null ? null : {
			parent: ya._currentValue,
			pool: e
		};
	}
	var La = Error(s(460)), Ra = Error(s(474)), za = Error(s(542)), Ba = { then: function() {} };
	function Va(e) {
		return e = e.status, e === "fulfilled" || e === "rejected";
	}
	function Ha(e, t, n) {
		switch (n = e[n], n === void 0 ? e.push(t) : n !== t && (t.then(on, on), t = n), t.status) {
			case "fulfilled": return t.value;
			case "rejected": throw e = t.reason, Ka(e), e === void 0 && !("reason" in t) ? Error(s(600)) : e;
			default:
				if (typeof t.status == "string") t.then(on, on);
				else {
					if (e = qu, e !== null && 100 < e.shellSuspendCounter) throw Error(s(482));
					e = t, e.status = "pending", e.then(function(e) {
						if (t.status === "pending") {
							var n = t;
							n.status = "fulfilled", n.value = e;
						}
					}, function(e) {
						if (t.status === "pending") {
							var n = t;
							n.status = "rejected", n.reason = e;
						}
					});
				}
				switch (t.status) {
					case "fulfilled": return t.value;
					case "rejected": throw e = t.reason, Ka(e), e;
				}
				throw Wa = t, La;
		}
	}
	function Ua(e) {
		try {
			return (0, e._init)(e._payload);
		} catch (e) {
			throw typeof e == "object" && e && typeof e.then == "function" ? (Wa = e, La) : e;
		}
	}
	var Wa = null;
	function Ga() {
		if (Wa === null) throw Error(s(459));
		var e = Wa;
		return Wa = null, e;
	}
	function Ka(e) {
		if (e === La || e === za) throw Error(s(483));
	}
	var qa = null, Ja = 0;
	function Ya(e) {
		var t = Ja;
		return Ja += 1, qa === null && (qa = []), Ha(qa, e, t);
	}
	function Xa(e, t) {
		t = t.props.ref, e.ref = t === void 0 ? null : t;
	}
	function Za(e, t) {
		throw t.$$typeof === E ? Error(s(525)) : (e = Object.prototype.toString.call(t), Error(s(31, e === "[object Object]" ? "object with keys {" + Object.keys(t).join(", ") + "}" : e)));
	}
	function Qa(e) {
		function t(t, n) {
			if (e) {
				var r = t.deletions;
				r === null ? (t.deletions = [n], t.flags |= 16) : r.push(n);
			}
		}
		function n(n, r) {
			if (!e) return null;
			for (; r !== null;) t(n, r), r = r.sibling;
			return null;
		}
		function r(e) {
			for (var t = /* @__PURE__ */ new Map(); e !== null;) e.key === null ? t.set(e.index, e) : t.set(e.key, e), e = e.sibling;
			return t;
		}
		function i(e, t) {
			return e = Si(e, t), e.index = 0, e.sibling = null, e;
		}
		function a(t, n, r) {
			return t.index = r, e ? (r = t.alternate, r === null ? (t.flags |= 0x8000002, n) : (r = r.index, r < n ? (t.flags |= 2, n) : r)) : (t.flags |= 1048576, n);
		}
		function o(t) {
			return e && t.alternate === null && (t.flags |= 0x8000002), t;
		}
		function c(e, t, n, r) {
			return t === null || t.tag !== 6 ? (t = Ei(n, e.mode, r), t.return = e, t) : (t = i(t, n), t.return = e, t);
		}
		function l(e, t, n, r) {
			var a = n.type;
			return a === k ? (e = d(e, t, n.props.children, r, n.key), Xa(e, n), e) : t !== null && (t.elementType === a || typeof a == "object" && a && a.$$typeof === P && Ua(a) === t.type) ? (t = i(t, n.props), Xa(t, n), t.return = e, t) : (t = wi(n.type, n.key, n.props, null, e.mode, r), Xa(t, n), t.return = e, t);
		}
		function u(e, t, n, r) {
			return t === null || t.tag !== 4 || t.stateNode.containerInfo !== n.containerInfo || t.stateNode.implementation !== n.implementation ? (t = Oi(n, e.mode, r), t.return = e, t) : (t = i(t, n.children || []), t.return = e, t);
		}
		function d(e, t, n, r, a) {
			return t === null || t.tag !== 7 ? (t = Ti(n, e.mode, r, a), t.return = e, t) : (t = i(t, n), t.return = e, t);
		}
		function f(e, t, n) {
			if (typeof t == "string" && t !== "" || typeof t == "number" || typeof t == "bigint") return t = Ei("" + t, e.mode, n), t.return = e, t;
			if (typeof t == "object" && t) {
				switch (t.$$typeof) {
					case D: return n = wi(t.type, t.key, t.props, null, e.mode, n), Xa(n, t), n.return = e, n;
					case O: return t = Oi(t, e.mode, n), t.return = e, t;
					case P: return t = Ua(t), f(e, t, n);
				}
				if (pe(t) || ue(t)) return t = Ti(t, e.mode, n, null), t.return = e, t;
				if (typeof t.then == "function") return f(e, Ya(t), n);
				if (t.$$typeof === ie) return f(e, ma(e, t), n);
				Za(e, t);
			}
			return null;
		}
		function p(e, t, n, r) {
			var i = t === null ? null : t.key;
			if (typeof n == "string" && n !== "" || typeof n == "number" || typeof n == "bigint") return i === null ? c(e, t, "" + n, r) : null;
			if (typeof n == "object" && n) {
				switch (n.$$typeof) {
					case D: return n.key === i ? l(e, t, n, r) : null;
					case O: return n.key === i ? u(e, t, n, r) : null;
					case P: return n = Ua(n), p(e, t, n, r);
				}
				if (pe(n) || ue(n)) return i === null ? d(e, t, n, r, null) : null;
				if (typeof n.then == "function") return p(e, t, Ya(n), r);
				if (n.$$typeof === ie) return p(e, t, ma(e, n), r);
				Za(e, n);
			}
			return null;
		}
		function m(e, t, n, r, i) {
			if (typeof r == "string" && r !== "" || typeof r == "number" || typeof r == "bigint") return e = e.get(n) || null, c(t, e, "" + r, i);
			if (typeof r == "object" && r) {
				switch (r.$$typeof) {
					case D: return e = e.get(r.key === null ? n : r.key) || null, l(t, e, r, i);
					case O: return e = e.get(r.key === null ? n : r.key) || null, u(t, e, r, i);
					case P: return r = Ua(r), m(e, t, n, r, i);
				}
				if (pe(r) || ue(r)) return e = e.get(n) || null, d(t, e, r, i, null);
				if (typeof r.then == "function") return m(e, t, n, Ya(r), i);
				if (r.$$typeof === ie) return m(e, t, n, ma(t, r), i);
				Za(t, r);
			}
			return null;
		}
		function h(i, o, s, c) {
			for (var l = null, u = null, d = o, h = o = 0, g = null; d !== null && h < s.length; h++) {
				d.index > h ? (g = d, d = null) : g = d.sibling;
				var _ = p(i, d, s[h], c);
				if (_ === null) {
					d === null && (d = g);
					break;
				}
				e && d && _.alternate === null && t(i, d), o = a(_, o, h), u === null ? l = _ : u.sibling = _, u = _, d = g;
			}
			if (h === s.length) return n(i, d), Q && Bi(i, h), l;
			if (d === null) {
				for (; h < s.length; h++) d = f(i, s[h], c), d !== null && (o = a(d, o, h), u === null ? l = d : u.sibling = d, u = d);
				return Q && Bi(i, h), l;
			}
			for (d = r(d); h < s.length; h++) g = m(d, i, h, s[h], c), g !== null && (e && (_ = g.alternate, _ !== null && d.delete(_.key === null ? h : _.key)), o = a(g, o, h), u === null ? l = g : u.sibling = g, u = g);
			return e && d.forEach(function(e) {
				return t(i, e);
			}), Q && Bi(i, h), l;
		}
		function g(i, o, c, l) {
			if (c == null) throw Error(s(151));
			for (var u = null, d = null, h = o, g = o = 0, _ = null, v = c.next(); h !== null && !v.done; g++, v = c.next()) {
				h.index > g ? (_ = h, h = null) : _ = h.sibling;
				var y = p(i, h, v.value, l);
				if (y === null) {
					h === null && (h = _);
					break;
				}
				e && h && y.alternate === null && t(i, h), o = a(y, o, g), d === null ? u = y : d.sibling = y, d = y, h = _;
			}
			if (v.done) return n(i, h), Q && Bi(i, g), u;
			if (h === null) {
				for (; !v.done; g++, v = c.next()) v = f(i, v.value, l), v !== null && (o = a(v, o, g), d === null ? u = v : d.sibling = v, d = v);
				return Q && Bi(i, g), u;
			}
			for (h = r(h); !v.done; g++, v = c.next()) v = m(h, i, g, v.value, l), v !== null && (e && (_ = v.alternate, _ !== null && h.delete(_.key === null ? g : _.key)), o = a(v, o, g), d === null ? u = v : d.sibling = v, d = v);
			return e && h.forEach(function(e) {
				return t(i, e);
			}), Q && Bi(i, g), u;
		}
		function _(e, r, a, c) {
			if (typeof a == "object" && a && a.type === k && a.key === null && a.props.ref === void 0 && (a = a.props.children), typeof a == "object" && a) {
				switch (a.$$typeof) {
					case D:
						e: {
							for (var l = a.key; r !== null;) {
								if (r.key === l) {
									if (l = a.type, l === k) {
										if (r.tag === 7) {
											n(e, r.sibling), c = i(r, a.props.children), Xa(c, a), c.return = e, e = c;
											break e;
										}
									} else if (r.elementType === l || typeof l == "object" && l && l.$$typeof === P && Ua(l) === r.type) {
										n(e, r.sibling), c = i(r, a.props), Xa(c, a), c.return = e, e = c;
										break e;
									}
									n(e, r);
									break;
								}
								t(e, r), r = r.sibling;
							}
							a.type === k ? (c = Ti(a.props.children, e.mode, c, a.key), Xa(c, a), c.return = e, e = c) : (c = wi(a.type, a.key, a.props, null, e.mode, c), Xa(c, a), c.return = e, e = c);
						}
						return o(e);
					case O:
						e: {
							for (l = a.key; r !== null;) {
								if (r.key === l) {
									if (r.tag === 4 && r.stateNode.containerInfo === a.containerInfo && r.stateNode.implementation === a.implementation) {
										n(e, r.sibling), c = i(r, a.children || []), c.return = e, e = c;
										break e;
									}
									n(e, r);
									break;
								}
								t(e, r), r = r.sibling;
							}
							c = Oi(a, e.mode, c), c.return = e, e = c;
						}
						return o(e);
					case P: return a = Ua(a), _(e, r, a, c);
				}
				if (pe(a)) return h(e, r, a, c);
				if (ue(a)) {
					if (l = ue(a), typeof l != "function") throw Error(s(150));
					return a = l.call(a), g(e, r, a, c);
				}
				if (typeof a.then == "function") return _(e, r, Ya(a), c);
				if (a.$$typeof === ie) return _(e, r, ma(e, a), c);
				Za(e, a);
			}
			return typeof a == "string" && a !== "" || typeof a == "number" || typeof a == "bigint" ? (a = "" + a, r !== null && r.tag === 6 ? (n(e, r.sibling), c = i(r, a), c.return = e, e = c) : (n(e, r), c = Ei(a, e.mode, c), c.return = e, e = c), o(e)) : n(e, r);
		}
		return function(e, t, n, r) {
			try {
				Ja = 0;
				var i = _(e, t, n, r);
				return qa = null, i;
			} catch (t) {
				if (t === La || t === za) throw t;
				var a = bi(29, t, null, e.mode);
				return a.lanes = r, a.return = e, a;
			}
		};
	}
	var $a = Qa(!0), eo = Qa(!1), to = !1;
	function no(e) {
		e.updateQueue = {
			baseState: e.memoizedState,
			firstBaseUpdate: null,
			lastBaseUpdate: null,
			shared: {
				pending: null,
				lanes: 0,
				hiddenCallbacks: null
			},
			callbacks: null
		};
	}
	function ro(e, t) {
		e = e.updateQueue, t.updateQueue === e && (t.updateQueue = {
			baseState: e.baseState,
			firstBaseUpdate: e.firstBaseUpdate,
			lastBaseUpdate: e.lastBaseUpdate,
			shared: e.shared,
			callbacks: null
		});
	}
	function io(e) {
		return {
			lane: e,
			tag: 0,
			payload: null,
			callback: null,
			next: null
		};
	}
	function ao(e, t, n) {
		var r = e.updateQueue;
		if (r === null) return null;
		if (r = r.shared, Ku & 2) {
			var i = r.pending;
			return i === null ? t.next = t : (t.next = i.next, i.next = t), r.pending = t, t = _i(e), gi(e, null, n), t;
		}
		return pi(e, r, t, n), _i(e);
	}
	function oo(e, t, n) {
		if (t = t.updateQueue, t !== null && (t = t.shared, n & 4194048)) {
			var r = t.lanes;
			r &= e.pendingLanes, n |= r, t.lanes = n, st(e, n);
		}
	}
	function so(e, t) {
		var n = e.updateQueue, r = e.alternate;
		if (r !== null && (r = r.updateQueue, n === r)) {
			var i = null, a = null;
			if (n = n.firstBaseUpdate, n !== null) {
				do {
					var o = {
						lane: n.lane,
						tag: n.tag,
						payload: n.payload,
						callback: null,
						next: null
					};
					a === null ? i = a = o : a = a.next = o, n = n.next;
				} while (n !== null);
				a === null ? i = a = t : a = a.next = t;
			} else i = a = t;
			n = {
				baseState: r.baseState,
				firstBaseUpdate: i,
				lastBaseUpdate: a,
				shared: r.shared,
				callbacks: r.callbacks
			}, e.updateQueue = n;
		} else e = n.lastBaseUpdate, e === null ? n.firstBaseUpdate = t : e.next = t, n.lastBaseUpdate = t;
	}
	var co = !1;
	function lo() {
		if (co) {
			var e = Oa;
			if (e !== null) throw e;
		}
	}
	function uo(e, t, n, r) {
		co = !1;
		var i = e.updateQueue;
		to = !1;
		var a = i.firstBaseUpdate, o = i.lastBaseUpdate, s = i.shared.pending;
		if (s !== null) {
			i.shared.pending = null;
			var c = s, l = c.next;
			c.next = null, o === null ? a = l : o.next = l, o = c;
			var u = e.alternate;
			u !== null && (u = u.updateQueue, s = u.lastBaseUpdate, s !== o && (s === null ? u.firstBaseUpdate = l : s.next = l, u.lastBaseUpdate = c));
		}
		if (a !== null) {
			var d = i.baseState;
			o = 0, u = l = c = null, s = a;
			do {
				var f = s.lane & -536870913, p = f !== s.lane;
				if (p ? (Yu & f) === f : (r & f) === f) {
					f !== 0 && f === Da && (co = !0), u !== null && (u = u.next = {
						lane: 0,
						tag: s.tag,
						payload: s.payload,
						callback: null,
						next: null
					});
					e: {
						var m = e, h = s;
						f = t;
						var g = n;
						switch (h.tag) {
							case 1:
								if (m = h.payload, typeof m == "function") {
									d = m.call(g, d, f);
									break e;
								}
								d = m;
								break e;
							case 3: m.flags = m.flags & -65537 | 128;
							case 0:
								if (m = h.payload, f = typeof m == "function" ? m.call(g, d, f) : m, f == null) break e;
								d = T({}, d, f);
								break e;
							case 2: to = !0;
						}
					}
					f = s.callback, f !== null && (e.flags |= 64, p && (e.flags |= 8192), p = i.callbacks, p === null ? i.callbacks = [f] : p.push(f));
				} else p = {
					lane: f,
					tag: s.tag,
					payload: s.payload,
					callback: s.callback,
					next: null
				}, u === null ? (l = u = p, c = d) : u = u.next = p, o |= f;
				if (s = s.next, s === null) {
					if (s = i.shared.pending, s === null) break;
					p = s, s = p.next, p.next = null, i.lastBaseUpdate = p, i.shared.pending = null;
				}
			} while (1);
			u === null && (c = d), i.baseState = c, i.firstBaseUpdate = l, i.lastBaseUpdate = u, a === null && (i.shared.lanes = 0), rd |= o, e.lanes = o, e.memoizedState = d;
		}
	}
	function fo(e, t) {
		if (typeof e != "function") throw Error(s(191, e));
		e.call(t);
	}
	function po(e, t) {
		var n = e.callbacks;
		if (n !== null) for (e.callbacks = null, e = 0; e < n.length; e++) fo(n[e], t);
	}
	var mo = ge(null), ho = ge(0);
	function go(e, t) {
		e = td, B(ho, e), B(mo, t), td = e | t.baseLanes;
	}
	function _o() {
		B(ho, td), B(mo, mo.current);
	}
	function vo() {
		td = ho.current, _e(mo), _e(ho);
	}
	var yo = ge(null), bo = null;
	function xo(e) {
		var t = e.alternate;
		B(Eo, Eo.current & 1), B(yo, e), bo === null && (t === null || mo.current !== null || t.memoizedState !== null) && (bo = e);
	}
	function So(e) {
		B(Eo, Eo.current), B(yo, e), bo === null && (bo = e);
	}
	function Co(e) {
		e.tag === 22 ? (B(Eo, Eo.current), B(yo, e), bo === null && (bo = e)) : wo();
	}
	function wo() {
		B(Eo, Eo.current), B(yo, yo.current);
	}
	function To(e) {
		_e(yo), bo === e && (bo = null), _e(Eo);
	}
	var Eo = ge(0);
	function Do(e, t) {
		B(yo, yo.current), B(Eo, t);
	}
	function Oo(e) {
		_e(Eo), _e(yo), bo === e && (bo = null);
	}
	function ko(e) {
		for (var t = e; t !== null;) {
			if (t.tag === 13) {
				var n = t.memoizedState;
				if (n !== null && (n = n.dehydrated, n === null || om(n) || sm(n))) return t;
			} else if (t.tag === 19 && t.memoizedProps.revealOrder !== "independent") {
				if (t.flags & 128) return t;
			} else if (t.child !== null) {
				t.child.return = t, t = t.child;
				continue;
			}
			if (t === e) break;
			for (; t.sibling === null;) {
				if (t.return === null || t.return === e) return null;
				t = t.return;
			}
			t.sibling.return = t.return, t = t.sibling;
		}
		return null;
	}
	var Ao = 0, $ = null, jo = null, Mo = null, No = !1, Po = !1, Fo = !1, Io = 0, Lo = 0, Ro = null, zo = 0;
	function Bo() {
		throw Error(s(321));
	}
	function Vo(e, t) {
		if (t === null) return !1;
		for (var n = 0; n < t.length && n < e.length; n++) if (!kr(e[n], t[n])) return !1;
		return !0;
	}
	function Ho(e, t, n, r, i, a) {
		return Ao = a, $ = t, t.memoizedState = null, t.updateQueue = null, t.lanes = 0, L.H = e === null || e.memoizedState === null ? ac : oc, Fo = !1, a = n(r, i), Fo = !1, Po && (a = Wo(t, n, r, i)), Uo(e), a;
	}
	function Uo(e) {
		L.H = ic;
		var t = jo !== null && jo.next !== null;
		if (Ao = 0, Mo = jo = $ = null, No = !1, Lo = 0, Ro = null, t) throw Error(s(300));
		e === null || Cc || (e = e.dependencies, e !== null && da(e) && (Cc = !0));
	}
	function Wo(e, t, n, r) {
		$ = e;
		var i = 0;
		do {
			if (Po && (Ro = null), Lo = 0, Po = !1, 25 <= i) throw Error(s(301));
			if (i += 1, Mo = jo = null, e.updateQueue != null) {
				var a = e.updateQueue;
				a.lastEffect = null, a.events = null, a.stores = null, a.memoCache != null && (a.memoCache.index = 0);
			}
			L.H = sc, a = t(n, r);
		} while (Po);
		return a;
	}
	function Go() {
		var e = L.H, t = e.useState()[0];
		return t = typeof t.then == "function" ? Qo(t) : t, e = e.useState()[0], (jo === null ? null : jo.memoizedState) !== e && ($.flags |= 1024), t;
	}
	function Ko() {
		var e = Io !== 0;
		return Io = 0, e;
	}
	function qo(e, t, n) {
		t.updateQueue = e.updateQueue, t.flags &= -2053, e.lanes &= ~n;
	}
	function Jo(e) {
		if (No) {
			for (e = e.memoizedState; e !== null;) {
				var t = e.queue;
				t !== null && (t.pending = null), e = e.next;
			}
			No = !1;
		}
		Ao = 0, Mo = jo = $ = null, Po = !1, Lo = Io = 0, Ro = null;
	}
	function Yo() {
		var e = {
			memoizedState: null,
			baseState: null,
			baseQueue: null,
			queue: null,
			next: null
		};
		return Mo === null ? $.memoizedState = Mo = e : Mo = Mo.next = e, Mo;
	}
	function Xo() {
		if (jo === null) {
			var e = $.alternate;
			e = e === null ? null : e.memoizedState;
		} else e = jo.next;
		var t = Mo === null ? $.memoizedState : Mo.next;
		if (t !== null) Mo = t, jo = e;
		else {
			if (e === null) throw $.alternate === null ? Error(s(467)) : Error(s(310));
			jo = e, e = {
				memoizedState: jo.memoizedState,
				baseState: jo.baseState,
				baseQueue: jo.baseQueue,
				queue: jo.queue,
				next: null
			}, Mo === null ? $.memoizedState = Mo = e : Mo = Mo.next = e;
		}
		return Mo;
	}
	function Zo() {
		return {
			lastEffect: null,
			events: null,
			stores: null,
			memoCache: null
		};
	}
	function Qo(e) {
		var t = Lo;
		return Lo += 1, Ro === null && (Ro = []), e = Ha(Ro, e, t), t = $, (Mo === null ? t.memoizedState : Mo.next) === null && (t = t.alternate, L.H = t === null || t.memoizedState === null ? ac : oc), e;
	}
	function $o(e) {
		if (typeof e == "object" && e) {
			if (typeof e.then == "function") return Qo(e);
			if (e.$$typeof === ce) return;
			if (e.$$typeof === ie) return pa(e);
		}
		throw Error(s(438, String(e)));
	}
	function es(e) {
		var t = null, n = $.updateQueue;
		if (n !== null && (t = n.memoCache), t == null) {
			var r = $.alternate;
			r !== null && (r = r.updateQueue, r !== null && (r = r.memoCache, r != null && (t = {
				data: r.data.map(function(e) {
					return e.slice();
				}),
				index: 0
			})));
		}
		if (t ??= {
			data: [],
			index: 0
		}, n === null && (n = Zo(), $.updateQueue = n), n.memoCache = t, n = t.data[t.index], n === void 0) for (n = t.data[t.index] = Array(e), r = 0; r < e; r++) n[r] = F;
		return t.index++, n;
	}
	function ts(e, t) {
		return typeof t == "function" ? t(e) : t;
	}
	function ns(e) {
		return rs(Xo(), jo, e);
	}
	function rs(e, t, n) {
		var r = e.queue;
		if (r === null) throw Error(s(311));
		r.lastRenderedReducer = n;
		var i = e.baseQueue, a = r.pending;
		if (a !== null) {
			if (i !== null) {
				var o = i.next;
				i.next = a.next, a.next = o;
			}
			t.baseQueue = i = a, r.pending = null;
		}
		if (a = e.baseState, i === null) e.memoizedState = a;
		else {
			t = i.next;
			var c = o = null, l = null, u = t, d = !1;
			do {
				var f = u.lane & -536870913;
				if (f === u.lane ? (Ao & f) === f : (Yu & f) === f) {
					var p = u.revertLane;
					if (p === 0) l !== null && (l = l.next = {
						lane: 0,
						revertLane: 0,
						gesture: null,
						action: u.action,
						hasEagerState: u.hasEagerState,
						eagerState: u.eagerState,
						next: null
					}), f === Da && (d = !0);
					else if ((Ao & p) === p) {
						u = u.next, p === Da && (d = !0);
						continue;
					} else f = {
						lane: 0,
						revertLane: u.revertLane,
						gesture: null,
						action: u.action,
						hasEagerState: u.hasEagerState,
						eagerState: u.eagerState,
						next: null
					}, l === null ? (c = l = f, o = a) : l = l.next = f, $.lanes |= p, rd |= p;
					f = u.action, Fo && n(a, f), a = u.hasEagerState ? u.eagerState : n(a, f);
				} else p = {
					lane: f,
					revertLane: u.revertLane,
					gesture: u.gesture,
					action: u.action,
					hasEagerState: u.hasEagerState,
					eagerState: u.eagerState,
					next: null
				}, l === null ? (c = l = p, o = a) : l = l.next = p, $.lanes |= f, rd |= f;
				u = u.next;
			} while (u !== null && u !== t);
			if (l === null ? o = a : l.next = c, !kr(a, e.memoizedState) && (Cc = !0, d && (n = Oa, n !== null))) throw n;
			e.memoizedState = a, e.baseState = o, e.baseQueue = l, r.lastRenderedState = a;
		}
		return i === null && (r.lanes = 0), [e.memoizedState, r.dispatch];
	}
	function is(e) {
		var t = Xo(), n = t.queue;
		if (n === null) throw Error(s(311));
		n.lastRenderedReducer = e;
		var r = n.dispatch, i = n.pending, a = t.memoizedState;
		if (i !== null) {
			n.pending = null;
			var o = i = i.next;
			do
				a = e(a, o.action), o = o.next;
			while (o !== i);
			kr(a, t.memoizedState) || (Cc = !0), t.memoizedState = a, t.baseQueue === null && (t.baseState = a), n.lastRenderedState = a;
		}
		return [a, r];
	}
	function as(e, t, n) {
		var r = $, i = Xo(), a = Q;
		if (a) {
			if (n === void 0) throw Error(s(407));
			n = n();
		} else n = t();
		var o = !kr((jo || i).memoizedState, n);
		if (o && (i.memoizedState = n, Cc = !0), i = i.queue, As(cs.bind(null, r, i, e), [e]), e = i.getSnapshot !== t || o || Mo !== null && !!(Mo.memoizedState.tag & 1), Ts(e ? 9 : 8, { destroy: void 0 }, ss.bind(null, r, i, n, t), null), e) {
			if (r.flags |= 2048, qu === null) throw Error(s(349));
			a || Ao & 127 || os(r, t, n);
		}
		return n;
	}
	function os(e, t, n) {
		e.flags |= 16384, e = {
			getSnapshot: t,
			value: n
		}, t = $.updateQueue, t === null ? (t = Zo(), $.updateQueue = t, t.stores = [e]) : (n = t.stores, n === null ? t.stores = [e] : n.push(e));
	}
	function ss(e, t, n, r) {
		t.value = n, t.getSnapshot = r, ls(t) && us(e);
	}
	function cs(e, t, n) {
		return n(function() {
			ls(t) && us(e);
		});
	}
	function ls(e) {
		var t = e.getSnapshot;
		e = e.value;
		try {
			var n = t();
			return !kr(e, n);
		} catch {
			return !0;
		}
	}
	function us(e) {
		var t = hi(e, 2);
		t !== null && jd(t, e, 2);
	}
	function ds(e) {
		var t = Yo();
		if (typeof e == "function") {
			var n = e;
			if (e = n(), Fo) {
				qe(!0);
				try {
					n();
				} finally {
					qe(!1);
				}
			}
		}
		return t.memoizedState = t.baseState = e, t.queue = {
			pending: null,
			lanes: 0,
			dispatch: null,
			lastRenderedReducer: ts,
			lastRenderedState: e
		}, t;
	}
	function fs(e, t, n, r) {
		return e.baseState = n, rs(e, jo, typeof r == "function" ? r : ts);
	}
	function ps(e, t, n, r, i) {
		if (tc(e)) throw Error(s(485));
		if (e = t.action, e !== null) {
			var a = {
				payload: i,
				action: e,
				next: null,
				isTransition: !0,
				status: "pending",
				value: null,
				reason: null,
				listeners: [],
				then: function(e) {
					a.listeners.push(e);
				}
			};
			L.T === null ? a.isTransition = !1 : n(!0), r(a), n = t.pending, n === null ? (a.next = t.pending = a, ms(t, a)) : (a.next = n.next, t.pending = n.next = a);
		}
	}
	function ms(e, t) {
		var n = t.action, r = t.payload, i = e.state;
		if (t.isTransition) {
			var a = L.T, o = {};
			o.types = a === null ? null : a.types, L.T = o;
			try {
				var s = n(i, r), c = L.S;
				c !== null && c(o, s), hs(e, t, s);
			} catch (n) {
				_s(e, t, n);
			} finally {
				a !== null && o.types !== null && (a.types = o.types), L.T = a;
			}
		} else try {
			a = n(i, r), hs(e, t, a);
		} catch (n) {
			_s(e, t, n);
		}
	}
	function hs(e, t, n) {
		typeof n == "object" && n && typeof n.then == "function" ? n.then(function(n) {
			gs(e, t, n);
		}, function(n) {
			return _s(e, t, n);
		}) : gs(e, t, n);
	}
	function gs(e, t, n) {
		t.status = "fulfilled", t.value = n, vs(t), e.state = n, t = e.pending, t !== null && (n = t.next, n === t ? e.pending = null : (n = n.next, t.next = n, ms(e, n)));
	}
	function _s(e, t, n) {
		var r = e.pending;
		if (e.pending = null, r !== null) {
			r = r.next;
			do
				t.status = "rejected", t.reason = n, vs(t), t = t.next;
			while (t !== r);
		}
		e.action = null;
	}
	function vs(e) {
		e = e.listeners;
		for (var t = 0; t < e.length; t++) (0, e[t])();
	}
	function ys(e, t) {
		return t;
	}
	function bs(e, t) {
		if (Q) {
			var n = qu.formState;
			if (n !== null) {
				e: {
					var r = $;
					if (Q) {
						if (Ki) {
							t: {
								for (var i = Ki, a = Ji; i.nodeType !== 8;) if (!a || (i = lm(i.nextSibling), i === null)) {
									i = null;
									break t;
								}
								a = i.data, i = a === "F!" || a === "F" ? i : null;
							}
							if (i) {
								Ki = lm(i.nextSibling), r = i.data === "F!";
								break e;
							}
						}
						Xi(r);
					}
					r = !1;
				}
				r && (t = n[0]);
			}
		}
		return n = Yo(), n.memoizedState = n.baseState = t, r = {
			pending: null,
			lanes: 0,
			dispatch: null,
			lastRenderedReducer: ys,
			lastRenderedState: t
		}, n.queue = r, n = Qs.bind(null, $, r), r.dispatch = n, r = ds(!1), a = ec.bind(null, $, !1, r.queue), r = Yo(), i = {
			state: t,
			dispatch: null,
			action: e,
			pending: null
		}, r.queue = i, n = ps.bind(null, $, i, a, n), i.dispatch = n, r.memoizedState = e, [
			t,
			n,
			!1
		];
	}
	function xs(e) {
		return Ss(Xo(), jo, e);
	}
	function Ss(e, t, n) {
		if (t = rs(e, t, ys)[0], e = ns(ts)[0], typeof t == "object" && t && typeof t.then == "function") try {
			var r = Qo(t);
		} catch (e) {
			throw e === La ? za : e;
		}
		else r = t;
		t = Xo();
		var i = t.queue, a = i.dispatch;
		return n !== t.memoizedState && ($.flags |= 2048, Ts(9, { destroy: void 0 }, Cs.bind(null, i, n), null)), [
			r,
			a,
			e
		];
	}
	function Cs(e, t) {
		e.action = t;
	}
	function ws(e) {
		var t = Xo(), n = jo;
		if (n !== null) return Ss(t, n, e);
		Xo(), t = t.memoizedState, n = Xo();
		var r = n.queue.dispatch;
		return n.memoizedState = e, [
			t,
			r,
			!1
		];
	}
	function Ts(e, t, n, r) {
		return e = {
			tag: e,
			create: n,
			deps: r,
			inst: t,
			next: null
		}, t = $.updateQueue, t === null && (t = Zo(), $.updateQueue = t), n = t.lastEffect, n === null ? t.lastEffect = e.next = e : (r = n.next, n.next = e, e.next = r, t.lastEffect = e), e;
	}
	function Es() {
		return Xo().memoizedState;
	}
	function Ds(e, t, n, r) {
		var i = Yo();
		$.flags |= e, i.memoizedState = Ts(1 | t, { destroy: void 0 }, n, r === void 0 ? null : r);
	}
	function Os(e, t, n, r) {
		var i = Xo();
		r = r === void 0 ? null : r;
		var a = i.memoizedState.inst;
		jo !== null && r !== null && Vo(r, jo.memoizedState.deps) ? i.memoizedState = Ts(t, a, n, r) : ($.flags |= e, i.memoizedState = Ts(1 | t, a, n, r));
	}
	function ks(e, t) {
		Ds(8390656, 8, e, t);
	}
	function As(e, t) {
		Os(2048, 8, e, t);
	}
	function js(e) {
		$.flags |= 4;
		var t = $.updateQueue;
		if (t === null) t = Zo(), $.updateQueue = t, t.events = [e];
		else {
			var n = t.events;
			n === null ? t.events = [e] : n.push(e);
		}
	}
	function Ms(e) {
		var t = Xo().memoizedState;
		return js({
			ref: t,
			nextImpl: e
		}), function() {
			if (Ku & 2) throw Error(s(440));
			return t.impl.apply(void 0, arguments);
		};
	}
	function Ns(e, t) {
		return Os(4, 2, e, t);
	}
	function Ps(e, t) {
		return Os(4, 4, e, t);
	}
	function Fs(e, t) {
		if (typeof t == "function") {
			e = e();
			var n = t(e);
			return function() {
				typeof n == "function" ? n() : t(null);
			};
		}
		if (t != null) return e = e(), t.current = e, function() {
			t.current = null;
		};
	}
	function Is(e, t, n) {
		n = n == null ? null : n.concat([e]), Os(4, 4, Fs.bind(null, t, e), n);
	}
	function Ls() {}
	function Rs(e, t) {
		var n = Xo();
		t = t === void 0 ? null : t;
		var r = n.memoizedState;
		return t !== null && Vo(t, r[1]) ? r[0] : (n.memoizedState = [e, t], e);
	}
	function zs(e, t) {
		var n = Xo();
		t = t === void 0 ? null : t;
		var r = n.memoizedState;
		if (t !== null && Vo(t, r[1])) return r[0];
		if (r = e(), Fo) {
			qe(!0);
			try {
				e();
			} finally {
				qe(!1);
			}
		}
		return n.memoizedState = [r, t], r;
	}
	function Bs(e, t, n) {
		return n === void 0 || Ao & 0x40000000 && !(Yu & 261930) ? e.memoizedState = t : (e.memoizedState = n, e = kd(), $.lanes |= e, rd |= e, n);
	}
	function Vs(e, t, n, r) {
		return kr(n, t) ? n : mo.current === null ? !(Ao & 106) || Ao & 0x40000000 && !(Yu & 261930) ? (Cc = !0, e.memoizedState = n) : (e = kd(), $.lanes |= e, rd |= e, t) : (e = Bs(e, n, r), kr(e, t) || (Cc = !0), e);
	}
	function Hs(e, t, n, r, i) {
		var a = R.p;
		R.p = a !== 0 && 8 > a ? a : 8;
		var o = L.T, s = {};
		s.types = o === null ? null : o.types, L.T = s, ec(e, !1, t, n);
		try {
			var c = i(), l = L.S;
			l !== null && l(s, c), typeof c == "object" && c && typeof c.then == "function" ? $s(e, t, ja(c, r), Od(e)) : $s(e, t, r, Od(e));
		} catch (n) {
			$s(e, t, {
				then: function() {},
				status: "rejected",
				reason: n
			}, Od());
		} finally {
			R.p = a, o !== null && s.types !== null && (o.types = s.types), L.T = o;
		}
	}
	function Us() {}
	function Ws(e, t, n, r) {
		if (e.tag !== 5) throw Error(s(476));
		Hs(e, Gs(e).queue, t, me, n === null ? Us : function() {
			return Ks(e), n(r);
		});
	}
	function Gs(e) {
		var t = e.memoizedState;
		if (t !== null) return t;
		t = {
			memoizedState: me,
			baseState: me,
			baseQueue: null,
			queue: {
				pending: null,
				lanes: 0,
				dispatch: null,
				lastRenderedReducer: ts,
				lastRenderedState: me
			},
			next: null
		};
		var n = {};
		return t.next = {
			memoizedState: n,
			baseState: n,
			baseQueue: null,
			queue: {
				pending: null,
				lanes: 0,
				dispatch: null,
				lastRenderedReducer: ts,
				lastRenderedState: n
			},
			next: null
		}, e.memoizedState = t, e = e.alternate, e !== null && (e.memoizedState = t), t;
	}
	function Ks(e) {
		var t = Gs(e);
		t.next === null && (t = e.alternate.memoizedState), $s(e, t.next.queue, {}, Od());
	}
	function qs() {
		return pa(sh);
	}
	function Js() {
		return Xo().memoizedState;
	}
	function Ys() {
		return Xo().memoizedState;
	}
	function Xs(e) {
		for (var t = e.return; t !== null;) {
			switch (t.tag) {
				case 24:
				case 3:
					var n = Od();
					e = io(n);
					var r = ao(t, e, n);
					r !== null && (jd(r, t, n), oo(r, t, n)), t = { cache: ba() }, e.payload = t;
					return;
			}
			t = t.return;
		}
	}
	function Zs(e, t, n) {
		var r = Od();
		n = {
			lane: r,
			revertLane: 0,
			gesture: null,
			action: n,
			hasEagerState: !1,
			eagerState: null,
			next: null
		}, tc(e) ? nc(t, n) : (n = mi(e, t, n, r), n !== null && (jd(n, e, r), rc(n, t, r)));
	}
	function Qs(e, t, n) {
		$s(e, t, n, Od());
	}
	function $s(e, t, n, r) {
		var i = {
			lane: r,
			revertLane: 0,
			gesture: null,
			action: n,
			hasEagerState: !1,
			eagerState: null,
			next: null
		};
		if (tc(e)) nc(t, i);
		else {
			var a = e.alternate;
			if (e.lanes === 0 && (a === null || a.lanes === 0) && (a = t.lastRenderedReducer, a !== null)) try {
				var o = t.lastRenderedState, s = a(o, n);
				if (i.hasEagerState = !0, i.eagerState = s, kr(s, o)) return pi(e, t, i, 0), qu === null && fi(), !1;
			} catch {}
			if (n = mi(e, t, i, r), n !== null) return jd(n, e, r), rc(n, t, r), !0;
		}
		return !1;
	}
	function ec(e, t, n, r) {
		if (r = {
			lane: 2,
			revertLane: Mf(),
			gesture: null,
			action: r,
			hasEagerState: !1,
			eagerState: null,
			next: null
		}, tc(e)) {
			if (t) throw Error(s(479));
		} else t = mi(e, n, r, 2), t !== null && jd(t, e, 2);
	}
	function tc(e) {
		var t = e.alternate;
		return e === $ || t !== null && t === $;
	}
	function nc(e, t) {
		Po = No = !0;
		var n = e.pending;
		n === null ? t.next = t : (t.next = n.next, n.next = t), e.pending = t;
	}
	function rc(e, t, n) {
		if (n & 4194048) {
			var r = t.lanes;
			r &= e.pendingLanes, n |= r, t.lanes = n, st(e, n);
		}
	}
	var ic = {
		readContext: pa,
		use: $o,
		useCallback: Bo,
		useContext: Bo,
		useEffect: Bo,
		useImperativeHandle: Bo,
		useLayoutEffect: Bo,
		useInsertionEffect: Bo,
		useMemo: Bo,
		useReducer: Bo,
		useRef: Bo,
		useState: Bo,
		useDebugValue: Bo,
		useDeferredValue: Bo,
		useTransition: Bo,
		useSyncExternalStore: Bo,
		useId: Bo,
		useHostTransitionStatus: Bo,
		useFormState: Bo,
		useActionState: Bo,
		useOptimistic: Bo,
		useMemoCache: Bo,
		useCacheRefresh: Bo,
		useEffectEvent: Bo
	}, ac = {
		readContext: pa,
		use: $o,
		useCallback: function(e, t) {
			return Yo().memoizedState = [e, t === void 0 ? null : t], e;
		},
		useContext: pa,
		useEffect: ks,
		useImperativeHandle: function(e, t, n) {
			n = n == null ? null : n.concat([e]), Ds(4194308, 4, Fs.bind(null, t, e), n);
		},
		useLayoutEffect: function(e, t) {
			return Ds(4194308, 4, e, t);
		},
		useInsertionEffect: function(e, t) {
			Ds(4, 2, e, t);
		},
		useMemo: function(e, t) {
			var n = Yo();
			t = t === void 0 ? null : t;
			var r = e();
			if (Fo) {
				qe(!0);
				try {
					e();
				} finally {
					qe(!1);
				}
			}
			return n.memoizedState = [r, t], r;
		},
		useReducer: function(e, t, n) {
			var r = Yo();
			if (n !== void 0) {
				var i = n(t);
				if (Fo) {
					qe(!0);
					try {
						n(t);
					} finally {
						qe(!1);
					}
				}
			} else i = t;
			return r.memoizedState = r.baseState = i, e = {
				pending: null,
				lanes: 0,
				dispatch: null,
				lastRenderedReducer: e,
				lastRenderedState: i
			}, r.queue = e, e = e.dispatch = Zs.bind(null, $, e), [r.memoizedState, e];
		},
		useRef: function(e) {
			var t = Yo();
			return e = { current: e }, t.memoizedState = e;
		},
		useState: function(e) {
			e = ds(e);
			var t = e.queue, n = Qs.bind(null, $, t);
			return t.dispatch = n, [e.memoizedState, n];
		},
		useDebugValue: Ls,
		useDeferredValue: function(e, t) {
			return Bs(Yo(), e, t);
		},
		useTransition: function() {
			var e = ds(!1);
			return e = Hs.bind(null, $, e.queue, !0, !1), Yo().memoizedState = e, [!1, e];
		},
		useSyncExternalStore: function(e, t, n) {
			var r = $, i = Yo();
			if (Q) {
				if (n === void 0) throw Error(s(407));
				n = n();
			} else {
				if (n = t(), qu === null) throw Error(s(349));
				Yu & 127 || os(r, t, n);
			}
			i.memoizedState = n;
			var a = {
				value: n,
				getSnapshot: t
			};
			return i.queue = a, ks(cs.bind(null, r, a, e), [e]), r.flags |= 2048, Ts(9, { destroy: void 0 }, ss.bind(null, r, a, n, t), null), n;
		},
		useId: function() {
			var e = Yo(), t = qu.identifierPrefix;
			if (Q) {
				var n = zi, r = Ri;
				n = (r & ~(1 << 32 - U(r) - 1)).toString(32) + n, t = "_" + t + "R_" + n, n = Io++, 0 < n && (t += "H" + n.toString(32)), t += "_";
			} else n = zo++, t = "_" + t + "r_" + n.toString(32) + "_";
			return e.memoizedState = t;
		},
		useHostTransitionStatus: qs,
		useFormState: bs,
		useActionState: bs,
		useOptimistic: function(e) {
			var t = Yo();
			t.memoizedState = t.baseState = e;
			var n = {
				pending: null,
				lanes: 0,
				dispatch: null,
				lastRenderedReducer: null,
				lastRenderedState: null
			};
			return t.queue = n, t = ec.bind(null, $, !0, n), n.dispatch = t, [e, t];
		},
		useMemoCache: es,
		useCacheRefresh: function() {
			return Yo().memoizedState = Xs.bind(null, $);
		},
		useEffectEvent: function(e) {
			var t = Yo(), n = { impl: e };
			return t.memoizedState = n, function() {
				if (Ku & 2) throw Error(s(440));
				return n.impl.apply(void 0, arguments);
			};
		}
	}, oc = {
		readContext: pa,
		use: $o,
		useCallback: Rs,
		useContext: pa,
		useEffect: As,
		useImperativeHandle: Is,
		useInsertionEffect: Ns,
		useLayoutEffect: Ps,
		useMemo: zs,
		useReducer: ns,
		useRef: Es,
		useState: function() {
			return ns(ts);
		},
		useDebugValue: Ls,
		useDeferredValue: function(e, t) {
			return Vs(Xo(), jo.memoizedState, e, t);
		},
		useTransition: function() {
			var e = ns(ts)[0], t = Xo().memoizedState;
			return [typeof e == "boolean" ? e : Qo(e), t];
		},
		useSyncExternalStore: as,
		useId: Js,
		useHostTransitionStatus: qs,
		useFormState: xs,
		useActionState: xs,
		useOptimistic: function(e, t) {
			return fs(Xo(), jo, e, t);
		},
		useMemoCache: es,
		useCacheRefresh: Ys,
		useEffectEvent: Ms
	}, sc = {
		readContext: pa,
		use: $o,
		useCallback: Rs,
		useContext: pa,
		useEffect: As,
		useImperativeHandle: Is,
		useInsertionEffect: Ns,
		useLayoutEffect: Ps,
		useMemo: zs,
		useReducer: is,
		useRef: Es,
		useState: function() {
			return is(ts);
		},
		useDebugValue: Ls,
		useDeferredValue: function(e, t) {
			var n = Xo();
			return jo === null ? Bs(n, e, t) : Vs(n, jo.memoizedState, e, t);
		},
		useTransition: function() {
			var e = is(ts)[0], t = Xo().memoizedState;
			return [typeof e == "boolean" ? e : Qo(e), t];
		},
		useSyncExternalStore: as,
		useId: Js,
		useHostTransitionStatus: qs,
		useFormState: ws,
		useActionState: ws,
		useOptimistic: function(e, t) {
			var n = Xo();
			return jo === null ? (n.baseState = e, [e, n.queue.dispatch]) : fs(n, jo, e, t);
		},
		useMemoCache: es,
		useCacheRefresh: Ys,
		useEffectEvent: Ms
	};
	function cc(e, t, n, r) {
		t = e.memoizedState, n = n(r, t), n = n == null ? t : T({}, t, n), e.memoizedState = n, e.lanes === 0 && (e.updateQueue.baseState = n);
	}
	var lc = {
		enqueueSetState: function(e, t, n) {
			e = e._reactInternals;
			var r = Od(), i = io(r);
			i.payload = t, n != null && (i.callback = n), t = ao(e, i, r), t !== null && (jd(t, e, r), oo(t, e, r));
		},
		enqueueReplaceState: function(e, t, n) {
			e = e._reactInternals;
			var r = Od(), i = io(r);
			i.tag = 1, i.payload = t, n != null && (i.callback = n), t = ao(e, i, r), t !== null && (jd(t, e, r), oo(t, e, r));
		},
		enqueueForceUpdate: function(e, t) {
			e = e._reactInternals;
			var n = Od(), r = io(n);
			r.tag = 2, t != null && (r.callback = t), t = ao(e, r, n), t !== null && (jd(t, e, n), oo(t, e, n));
		}
	};
	function uc(e, t, n, r, i, a, o) {
		return e = e.stateNode, typeof e.shouldComponentUpdate == "function" ? e.shouldComponentUpdate(r, a, o) : t.prototype && t.prototype.isPureReactComponent ? !Ar(n, r) || !Ar(i, a) : !0;
	}
	function dc(e, t, n, r) {
		e = t.state, typeof t.componentWillReceiveProps == "function" && t.componentWillReceiveProps(n, r), typeof t.UNSAFE_componentWillReceiveProps == "function" && t.UNSAFE_componentWillReceiveProps(n, r), t.state !== e && lc.enqueueReplaceState(t, t.state, null);
	}
	function fc(e, t) {
		var n = t;
		if ("ref" in t) for (var r in n = {}, t) r !== "ref" && (n[r] = t[r]);
		if (e = e.defaultProps) for (var i in n === t && (n = T({}, n)), e) n[i] === void 0 && (n[i] = e[i]);
		return n;
	}
	function pc(e) {
		ci(e);
	}
	function mc(e) {
		console.error(e);
	}
	function hc(e) {
		ci(e);
	}
	function gc(e, t) {
		try {
			(0, e.onUncaughtError)(t.value, { componentStack: t.stack });
		} catch (e) {
			setTimeout(function() {
				throw e;
			});
		}
	}
	function _c(e, t, n) {
		try {
			(0, e.onCaughtError)(n.value, {
				componentStack: n.stack,
				errorBoundary: t.tag === 1 ? t.stateNode : null
			});
		} catch (e) {
			setTimeout(function() {
				throw e;
			});
		}
	}
	function vc(e, t, n) {
		return n = io(n), n.tag = 3, n.payload = { element: null }, n.callback = function() {
			gc(e, t);
		}, n;
	}
	function yc(e) {
		return e = io(e), e.tag = 3, e;
	}
	function bc(e, t, n, r) {
		var i = n.type.getDerivedStateFromError;
		if (typeof i == "function") {
			var a = r.value;
			e.payload = function() {
				return i(a);
			}, e.callback = function() {
				_c(t, n, r);
			};
		}
		var o = n.stateNode;
		o !== null && typeof o.componentDidCatch == "function" && (e.callback = function() {
			_c(t, n, r), typeof i != "function" && (hd === null ? hd = /* @__PURE__ */ new Set([this]) : hd.add(this));
			var e = r.stack;
			this.componentDidCatch(r.value, { componentStack: e === null ? "" : e });
		});
	}
	function xc(e, t, n, r, i) {
		if (n.flags |= 32768, typeof r == "object" && r && typeof r.then == "function") {
			if (t = n.alternate, t !== null && ua(t, n, i, !0), n = yo.current, n !== null) {
				switch (n.tag) {
					case 31:
					case 13:
					case 19: return bo === null ? Ud() : n.alternate === null && nd === 0 && (nd = 3), n.flags &= -257, n.flags |= 65536, n.lanes = i, r === Ba ? n.flags |= 16384 : (t = n.updateQueue, t === null ? n.updateQueue = /* @__PURE__ */ new Set([r]) : t.add(r), ff(e, r, i)), !1;
					case 22: return n.flags |= 65536, r === Ba ? n.flags |= 16384 : (t = n.updateQueue, t === null ? (t = {
						transitions: null,
						markerInstances: null,
						retryQueue: /* @__PURE__ */ new Set([r])
					}, n.updateQueue = t) : (n = t.retryQueue, n === null ? t.retryQueue = /* @__PURE__ */ new Set([r]) : n.add(r)), ff(e, r, i)), !1;
				}
				throw Error(s(435, n.tag));
			}
			return ff(e, r, i), Ud(), !1;
		}
		if (Q) return t = yo.current, t === null ? (r !== Yi && (t = Error(s(423), { cause: r }), na(Ai(t, n))), e = e.current.alternate, e.flags |= 65536, i &= -i, e.lanes |= i, r = Ai(r, n), i = vc(e.stateNode, r, i), so(e, i), nd !== 4 && (nd = 2)) : (!(t.flags & 65536) && (t.flags |= 256), t.flags |= 65536, t.lanes = i, r !== Yi && (e = Error(s(422), { cause: r }), na(Ai(e, n)))), !1;
		var a = Error(s(520), { cause: r });
		if (a = Ai(a, n), cd === null ? cd = [a] : cd.push(a), nd !== 4 && (nd = 2), t === null) return !0;
		r = Ai(r, n), n = t;
		do {
			switch (n.tag) {
				case 3: return n.flags |= 65536, e = i & -i, n.lanes |= e, e = vc(n.stateNode, r, e), so(n, e), !1;
				case 1:
					if (t = n.type, a = n.stateNode, !(n.flags & 128) && (typeof t.getDerivedStateFromError == "function" || a !== null && typeof a.componentDidCatch == "function" && (hd === null || !hd.has(a)))) return n.flags |= 65536, i &= -i, n.lanes |= i, i = yc(i), bc(i, e, n, r), so(n, i), !1;
					break;
				case 22: if (n.memoizedState !== null) return n.flags |= 65536, !1;
			}
			n = n.return;
		} while (n !== null);
		return !1;
	}
	var Sc = Error(s(461)), Cc = !1;
	function wc(e, t, n, r) {
		t.child = e === null ? eo(t, null, n, r) : $a(t, e.child, n, r);
	}
	function Tc(e, t, n, r, i) {
		n = n.render;
		var a = t.ref;
		if ("ref" in r) {
			var o = {};
			for (var s in r) s !== "ref" && (o[s] = r[s]);
		} else o = r;
		return fa(t), r = Ho(e, t, n, o, a, i), s = Ko(), e !== null && !Cc ? (qo(e, t, i), $c(e, t, i)) : (Q && s && Hi(t), t.flags |= 1, wc(e, t, r, i), t.child);
	}
	function Ec(e, t, n, r, i) {
		if (e === null) {
			var a = n.type;
			return typeof a == "function" && !xi(a) && a.defaultProps === void 0 && n.compare === null ? (t.tag = 15, t.type = a, Dc(e, t, a, r, i)) : (e = wi(n.type, null, r, t, t.mode, i), e.ref = t.ref, e.return = t, t.child = e);
		}
		if (a = e.child, !el(e, i)) {
			var o = a.memoizedProps;
			if (n = n.compare, n = n === null ? Ar : n, n(o, r) && e.ref === t.ref) return $c(e, t, i);
		}
		return t.flags |= 1, e = Si(a, r), e.ref = t.ref, e.return = t, t.child = e;
	}
	function Dc(e, t, n, r, i) {
		if (e !== null) {
			var a = e.memoizedProps;
			if (Ar(a, r) && e.ref === t.ref) {
				if (Cc = !1, t.pendingProps = r = a, el(e, i)) e.flags & 131072 && (Cc = !0);
				else return t.lanes = e.lanes, $c(e, t, i);
			}
		}
		return Fc(e, t, n, r, i);
	}
	function Oc(e, t, n, r) {
		var i = r.children, a = e === null ? null : e.memoizedState;
		if (e === null && t.stateNode === null && (t.stateNode = {
			_visibility: 1,
			_pendingMarkers: null,
			_retryCache: null,
			_transitions: null
		}), r.mode === "hidden") {
			if (t.flags & 128) {
				if (a = a === null ? n : a.baseLanes | n, e !== null) {
					for (r = t.child = e.child, i = 0; r !== null;) i = i | r.lanes | r.childLanes, r = r.sibling;
					r = i & ~a;
				} else r = 0, t.child = null;
				return Ac(e, t, a, n, r);
			}
			if (n & 536870912) t.memoizedState = {
				baseLanes: 0,
				cachePool: null
			}, e !== null && Fa(t, a === null ? null : a.cachePool), a === null ? _o() : go(t, a), Co(t);
			else return r = t.lanes = 536870912, Ac(e, t, a === null ? n : a.baseLanes | n, n, r);
		} else a === null ? (e !== null && Fa(t, null), _o(), wo()) : (Fa(t, a.cachePool), go(t, a), wo(), t.memoizedState = null);
		return wc(e, t, i, n), t.child;
	}
	function kc(e, t) {
		return e !== null && e.tag === 22 || t.stateNode !== null || (t.stateNode = {
			_visibility: 1,
			_pendingMarkers: null,
			_retryCache: null,
			_transitions: null
		}), t.sibling;
	}
	function Ac(e, t, n, r, i) {
		var a = Pa();
		return a = a === null ? null : {
			parent: ya._currentValue,
			pool: a
		}, t.memoizedState = {
			baseLanes: n,
			cachePool: a
		}, e !== null && Fa(t, null), _o(), Co(t), e !== null && ua(e, t, r, !0), t.childLanes = i, null;
	}
	function jc(e, t) {
		return t = Wc({
			mode: t.mode,
			children: t.children
		}, e.mode), t.ref = e.ref, e.child = t, t.return = e, t;
	}
	function Mc(e, t, n) {
		return $a(t, e.child, null, n), e = jc(t, t.pendingProps), e.flags |= 2, To(t), t.memoizedState = null, e;
	}
	function Nc(e, t, n) {
		var r = t.pendingProps, i = !!(t.flags & 128);
		if (t.flags &= -129, e === null) {
			if (Q) {
				if (r.mode === "hidden") return e = jc(t, r), t.lanes = 536870912, e.memoizedState = {
					baseLanes: 0,
					cachePool: null
				}, kc(null, e);
				if (So(t), (e = Ki) ? (e = am(e, Ji), e = e !== null && e.data === "&" ? e : null, e !== null && (t.memoizedState = {
					dehydrated: e,
					treeContext: Li === null ? null : {
						id: Ri,
						overflow: zi
					},
					retryLane: 536870912,
					hydrationErrors: null
				}, n = Di(e), n.return = t, t.child = n, Gi = t, Ki = null)) : e = null, e === null) throw Xi(t);
				return t.lanes = 536870912, null;
			}
			return jc(t, r);
		}
		var a = e.memoizedState;
		if (a !== null) {
			var o = a.dehydrated;
			if (So(t), i) {
				if (t.flags & 256) t.flags &= -257, t = Mc(e, t, n);
				else if (t.memoizedState !== null) t.child = e.child, t.flags |= 128, t = null;
				else throw Error(s(558));
			} else if (Cc || ua(e, t, n, !1), i = (n & e.childLanes) !== 0, Cc || i) {
				if (mo.current === null) {
					if (r = qu, r !== null && (o = q(r, n), o !== 0 && o !== a.retryLane)) throw a.retryLane = o, hi(e, o), jd(r, e, o), Sc;
					Ud();
				}
				t = Mc(e, t, n);
			} else e = a.treeContext, Ki = lm(o.nextSibling), Gi = t, Q = !0, qi = null, Ji = !1, e !== null && Wi(t, e), t = jc(t, r), t.flags |= 0x8001000;
			return t;
		}
		return e = Si(e.child, {
			mode: r.mode,
			children: r.children
		}), e.ref = t.ref, t.child = e, e.return = t, e;
	}
	function Pc(e, t) {
		var n = t.ref;
		if (n === null) e !== null && e.ref !== null && (t.flags |= 4194816);
		else {
			if (typeof n != "function" && typeof n != "object") throw Error(s(284));
			(e === null || e.ref !== n) && (t.flags |= 4194816);
		}
	}
	function Fc(e, t, n, r, i) {
		return fa(t), n = Ho(e, t, n, r, void 0, i), r = Ko(), e !== null && !Cc ? (qo(e, t, i), $c(e, t, i)) : (Q && r && Hi(t), t.flags |= 1, wc(e, t, n, i), t.child);
	}
	function Ic(e, t, n, r, i, a) {
		return fa(t), t.updateQueue = null, n = Wo(t, r, n, i), Uo(e), r = Ko(), e !== null && !Cc ? (qo(e, t, a), $c(e, t, a)) : (Q && r && Hi(t), t.flags |= 1, wc(e, t, n, a), t.child);
	}
	function Lc(e, t, n, r, i) {
		if (fa(t), t.stateNode === null) {
			var a = vi, o = n.contextType;
			typeof o == "object" && o && (a = pa(o)), a = new n(r, a), t.memoizedState = a.state !== null && a.state !== void 0 ? a.state : null, a.updater = lc, t.stateNode = a, a._reactInternals = t, a = t.stateNode, a.props = r, a.state = t.memoizedState, a.refs = {}, no(t), o = n.contextType, a.context = typeof o == "object" && o ? pa(o) : vi, a.state = t.memoizedState, o = n.getDerivedStateFromProps, typeof o == "function" && (cc(t, n, o, r), a.state = t.memoizedState), typeof n.getDerivedStateFromProps == "function" || typeof a.getSnapshotBeforeUpdate == "function" || typeof a.UNSAFE_componentWillMount != "function" && typeof a.componentWillMount != "function" || (o = a.state, typeof a.componentWillMount == "function" && a.componentWillMount(), typeof a.UNSAFE_componentWillMount == "function" && a.UNSAFE_componentWillMount(), o !== a.state && lc.enqueueReplaceState(a, a.state, null), uo(t, r, a, i), lo(), a.state = t.memoizedState), typeof a.componentDidMount == "function" && (t.flags |= 4194308), r = !0;
		} else if (e === null) {
			a = t.stateNode;
			var s = t.memoizedProps, c = fc(n, s);
			a.props = c;
			var l = a.context, u = n.contextType;
			o = vi, typeof u == "object" && u && (o = pa(u));
			var d = n.getDerivedStateFromProps;
			u = typeof d == "function" || typeof a.getSnapshotBeforeUpdate == "function", s = t.pendingProps !== s, u || typeof a.UNSAFE_componentWillReceiveProps != "function" && typeof a.componentWillReceiveProps != "function" || (s || l !== o) && dc(t, a, r, o), to = !1;
			var f = t.memoizedState;
			a.state = f, uo(t, r, a, i), lo(), l = t.memoizedState, s || f !== l || to ? (typeof d == "function" && (cc(t, n, d, r), l = t.memoizedState), (c = to || uc(t, n, c, r, f, l, o)) ? (u || typeof a.UNSAFE_componentWillMount != "function" && typeof a.componentWillMount != "function" || (typeof a.componentWillMount == "function" && a.componentWillMount(), typeof a.UNSAFE_componentWillMount == "function" && a.UNSAFE_componentWillMount()), typeof a.componentDidMount == "function" && (t.flags |= 4194308)) : (typeof a.componentDidMount == "function" && (t.flags |= 4194308), t.memoizedProps = r, t.memoizedState = l), a.props = r, a.state = l, a.context = o, r = c) : (typeof a.componentDidMount == "function" && (t.flags |= 4194308), r = !1);
		} else {
			a = t.stateNode, ro(e, t), o = t.memoizedProps, u = fc(n, o), a.props = u, d = t.pendingProps, f = a.context, l = n.contextType, c = vi, typeof l == "object" && l && (c = pa(l)), s = n.getDerivedStateFromProps, (l = typeof s == "function" || typeof a.getSnapshotBeforeUpdate == "function") || typeof a.UNSAFE_componentWillReceiveProps != "function" && typeof a.componentWillReceiveProps != "function" || (o !== d || f !== c) && dc(t, a, r, c), to = !1, f = t.memoizedState, a.state = f, uo(t, r, a, i), lo();
			var p = t.memoizedState;
			o !== d || f !== p || to || e !== null && e.dependencies !== null && da(e.dependencies) ? (typeof s == "function" && (cc(t, n, s, r), p = t.memoizedState), (u = to || uc(t, n, u, r, f, p, c) || e !== null && e.dependencies !== null && da(e.dependencies)) ? (l || typeof a.UNSAFE_componentWillUpdate != "function" && typeof a.componentWillUpdate != "function" || (typeof a.componentWillUpdate == "function" && a.componentWillUpdate(r, p, c), typeof a.UNSAFE_componentWillUpdate == "function" && a.UNSAFE_componentWillUpdate(r, p, c)), typeof a.componentDidUpdate == "function" && (t.flags |= 4), typeof a.getSnapshotBeforeUpdate == "function" && (t.flags |= 1024)) : (typeof a.componentDidUpdate != "function" || o === e.memoizedProps && f === e.memoizedState || (t.flags |= 4), typeof a.getSnapshotBeforeUpdate != "function" || o === e.memoizedProps && f === e.memoizedState || (t.flags |= 1024), t.memoizedProps = r, t.memoizedState = p), a.props = r, a.state = p, a.context = c, r = u) : (typeof a.componentDidUpdate != "function" || o === e.memoizedProps && f === e.memoizedState || (t.flags |= 4), typeof a.getSnapshotBeforeUpdate != "function" || o === e.memoizedProps && f === e.memoizedState || (t.flags |= 1024), r = !1);
		}
		return a = r, Pc(e, t), r = !!(t.flags & 128), a || r ? (a = t.stateNode, n = r && typeof n.getDerivedStateFromError != "function" ? null : a.render(), t.flags |= 1, e !== null && r ? (t.child = $a(t, e.child, null, i), t.child = $a(t, null, n, i)) : wc(e, t, n, i), t.memoizedState = a.state, e = t.child) : e = $c(e, t, i), e;
	}
	function Rc(e, t, n, r) {
		return ea(), t.flags |= 256, wc(e, t, n, r), t.child;
	}
	var zc = {
		dehydrated: null,
		treeContext: null,
		retryLane: 0,
		hydrationErrors: null
	};
	function Bc(e) {
		return {
			baseLanes: e,
			cachePool: Ia()
		};
	}
	function Vc(e, t, n) {
		return e = e === null ? 0 : e.childLanes & ~n, t && (e |= od), e;
	}
	function Hc(e, t, n) {
		var r = t.pendingProps, i = !1, a = !!(t.flags & 128), o;
		if ((o = a) || (o = e !== null && e.memoizedState === null ? !1 : !!(Eo.current & 2)), o && (i = !0, t.flags &= -129), o = !!(t.flags & 32), t.flags &= -33, e === null) {
			if (Q) {
				if (i ? xo(t) : wo(), (e = Ki) ? (e = am(e, Ji), e = e !== null && e.data !== "&" ? e : null, e !== null && (t.memoizedState = {
					dehydrated: e,
					treeContext: Li === null ? null : {
						id: Ri,
						overflow: zi
					},
					retryLane: 536870912,
					hydrationErrors: null
				}, n = Di(e), n.return = t, t.child = n, Gi = t, Ki = null)) : e = null, e === null) throw Xi(t);
				return t.lanes = sm(e) ? 32 : 536870912, null;
			}
			return a = r.children, r = r.fallback, i ? (wo(), i = t.mode, a = Wc({
				mode: "hidden",
				children: a
			}, i), r = Ti(r, i, n, null), a.return = t, r.return = t, a.sibling = r, t.child = a, r = t.child, r.memoizedState = Bc(n), r.childLanes = Vc(e, o, n), t.memoizedState = zc, kc(null, r)) : (xo(t), Uc(t, a));
		}
		var s = e.memoizedState;
		if (s !== null) {
			var c = s.dehydrated;
			if (c !== null) return Kc(e, t, a, o, r, c, s, n);
		}
		return i ? (wo(), i = r.fallback, a = t.mode, s = e.child, c = s.sibling, r = Si(s, {
			mode: "hidden",
			children: r.children
		}), r.subtreeFlags = s.subtreeFlags & 0x47f00000, c === null ? (i = Ti(i, a, n, null), i.flags |= 2) : i = Si(c, i), i.return = t, r.return = t, r.sibling = i, t.child = r, kc(null, r), r = t.child, i = e.child.memoizedState, i === null ? i = Bc(n) : (a = i.cachePool, a === null ? a = Ia() : (s = ya._currentValue, a = a.parent === s ? a : {
			parent: s,
			pool: s
		}), i = {
			baseLanes: i.baseLanes | n,
			cachePool: a
		}), r.memoizedState = i, r.childLanes = Vc(e, o, n), t.memoizedState = zc, kc(e.child, r)) : (xo(t), n = e.child, e = n.sibling, n = Si(n, {
			mode: "visible",
			children: r.children
		}), n.return = t, n.sibling = null, e !== null && (o = t.deletions, o === null ? (t.deletions = [e], t.flags |= 16) : o.push(e)), t.child = n, t.memoizedState = null, n);
	}
	function Uc(e, t) {
		return t = Wc({
			mode: "visible",
			children: t
		}, e.mode), t.return = e, e.child = t;
	}
	function Wc(e, t) {
		return e = bi(22, e, null, t), e.lanes = 0, e;
	}
	function Gc(e, t, n) {
		return $a(t, e.child, null, n), e = Uc(t, t.pendingProps.children), e.flags |= 2, t.memoizedState = null, e;
	}
	function Kc(e, t, n, r, i, a, o, c) {
		if (n) return t.flags & 256 ? (xo(t), t.flags &= -257, Gc(e, t, c)) : t.memoizedState === null ? (wo(), a = i.fallback, o = t.mode, i = Wc({
			mode: "visible",
			children: i.children
		}, o), a = Ti(a, o, c, null), a.flags |= 2, i.return = t, a.return = t, i.sibling = a, t.child = i, $a(t, e.child, null, c), i = t.child, i.memoizedState = Bc(c), i.childLanes = Vc(e, r, c), t.memoizedState = zc, kc(null, i)) : (wo(), t.child = e.child, t.flags |= 128, null);
		if (xo(t), sm(a)) {
			if (r = a.nextSibling && a.nextSibling.dataset, r) var l = r.dgst;
			return r = l, r !== "" && (i = Error(s(419)), i.stack = "", i.digest = r, na({
				value: i,
				source: null,
				stack: null
			})), Gc(e, t, c);
		}
		if (Cc || ua(e, t, c, !1), r = (c & e.childLanes) !== 0, Cc || r) {
			if (mo.current !== null) return Gc(e, t, c);
			if (r = qu, r !== null && (i = q(r, c), i !== 0 && i !== o.retryLane)) throw o.retryLane = i, hi(e, i), jd(r, e, i), Sc;
			return om(a) || Ud(), Gc(e, t, c);
		}
		return om(a) ? (t.flags |= 192, t.child = e.child, null) : (e = o.treeContext, Ki = lm(a.nextSibling), Gi = t, Q = !0, qi = null, Ji = !1, e !== null && Wi(t, e), t = Uc(t, i.children), t.flags |= 0x8001000, t);
	}
	function qc(e, t, n) {
		e.lanes |= t;
		var r = e.alternate;
		r !== null && (r.lanes |= t), ca(e.return, t, n);
	}
	function Jc(e) {
		for (var t = null; e !== null;) {
			var n = e.alternate;
			n !== null && ko(n) === null && (t = e), e = e.sibling;
		}
		return t;
	}
	function Yc(e, t, n, r, i, a) {
		var o = e.memoizedState;
		o === null ? e.memoizedState = {
			isBackwards: t,
			rendering: null,
			renderingStartTime: 0,
			last: r,
			tail: n,
			tailMode: i,
			treeForkCount: a
		} : (o.isBackwards = t, o.rendering = null, o.renderingStartTime = 0, o.last = r, o.tail = n, o.tailMode = i, o.treeForkCount = a);
	}
	function Xc(e) {
		var t = e.child;
		for (e.child = null; t !== null;) {
			var n = t.sibling;
			t.sibling = e.child, e.child = t, t = n;
		}
	}
	function Zc(e, t, n) {
		var r = t.pendingProps, i = r.revealOrder, a = r.tail;
		r = r.children;
		var o = Eo.current;
		if (t.flags & 128) return Do(t, o), null;
		var s = !!(o & 2);
		if (s ? (o = o & 1 | 2, t.flags |= 128) : o &= 1, Do(t, o), i === "backwards" && e !== null ? (Xc(e), wc(e, t, r, n), Xc(e)) : wc(e, t, r, n), r = Q ? Pi : 0, !s && e !== null && e.flags & 128) e: for (e = t.child; e !== null;) {
			if (e.tag === 13) e.memoizedState !== null && qc(e, n, t);
			else if (e.tag === 19) qc(e, n, t);
			else if (e.child !== null) {
				e.child.return = e, e = e.child;
				continue;
			}
			if (e === t) break;
			for (; e.sibling === null;) {
				if (e.return === null || e.return === t) break e;
				e = e.return;
			}
			e.sibling.return = e.return, e = e.sibling;
		}
		switch (i) {
			case "backwards":
				n = Jc(t.child), n === null ? (i = t.child, t.child = null) : (i = n.sibling, n.sibling = null, Xc(t)), Yc(t, !0, i, null, a, r);
				break;
			case "unstable_legacy-backwards":
				for (n = null, i = t.child, t.child = null; i !== null;) {
					if (e = i.alternate, e !== null && ko(e) === null) {
						t.child = i;
						break;
					}
					e = i.sibling, i.sibling = n, n = i, i = e;
				}
				Yc(t, !0, n, null, a, r);
				break;
			case "together":
				Yc(t, !1, null, null, void 0, r);
				break;
			case "independent":
				t.memoizedState = null;
				break;
			default: n = Jc(t.child), n === null ? (i = t.child, t.child = null) : (i = n.sibling, n.sibling = null), Yc(t, !1, i, n, a, r);
		}
		return t.child;
	}
	function Qc(e, t, n) {
		var r = t.pendingProps;
		return oa(t, t.type, r.value), wc(e, t, r.children, n), t.child;
	}
	function $c(e, t, n) {
		if (e !== null && (t.dependencies = e.dependencies), rd |= t.lanes, (n & t.childLanes) === 0) {
			if (e !== null) {
				if (ua(e, t, n, !1), (n & t.childLanes) === 0) return null;
			} else return null;
		}
		if (e !== null && t.child !== e.child) throw Error(s(153));
		if (t.child !== null) {
			for (e = t.child, n = Si(e, e.pendingProps), t.child = n, n.return = t; e.sibling !== null;) e = e.sibling, n = n.sibling = Si(e, e.pendingProps), n.return = t;
			n.sibling = null;
		}
		return t.child;
	}
	function el(e, t) {
		return (e.lanes & t) !== 0 || (e = e.dependencies, !!(e !== null && da(e)));
	}
	function tl(e, t, n) {
		switch (t.tag) {
			case 3:
				Se(t, t.stateNode.containerInfo), oa(t, ya, e.memoizedState.cache), ea();
				break;
			case 27:
			case 5:
				we(t);
				break;
			case 4:
				Se(t, t.stateNode.containerInfo);
				break;
			case 10:
				oa(t, t.type, t.memoizedProps.value);
				break;
			case 31:
				if (t.memoizedState !== null) return t.flags |= 128, So(t), null;
				break;
			case 13:
				var r = t.memoizedState;
				if (r !== null) {
					if (r.dehydrated !== null) return xo(t), t.flags |= 128, null;
					r = ua(e, t, n, !1);
					var i = t.child.childLanes;
					return r || (n & i) !== 0 ? Hc(e, t, n) : (xo(t), e = $c(e, t, n), e === null ? null : e.sibling);
				}
				xo(t);
				break;
			case 19:
				if (t.flags & 128) return Zc(e, t, n);
				if (i = !!(e.flags & 128), r = (n & t.childLanes) !== 0, r ||= (ua(e, t, n, !1), (n & t.childLanes) !== 0), i) {
					if (r) return Zc(e, t, n);
					t.flags |= 128;
				}
				if (i = t.memoizedState, i !== null && (i.rendering = null, i.tail = null, i.lastEffect = null), Do(t, Eo.current), r) break;
				return null;
			case 22: return t.lanes = 0, Oc(e, t, n, t.pendingProps);
			case 24: oa(t, ya, e.memoizedState.cache);
		}
		return $c(e, t, n);
	}
	function nl(e, t, n) {
		if (e !== null) {
			if (e.memoizedProps !== t.pendingProps) Cc = !0;
			else {
				if (!el(e, n) && !(t.flags & 128)) return Cc = !1, tl(e, t, n);
				Cc = !!(e.flags & 131072);
			}
		} else Cc = !1, Q && t.flags & 1048576 && Vi(t, Pi, t.index);
		switch (t.lanes = 0, t.tag) {
			case 16:
				e: {
					var r = t.pendingProps;
					if (e = Ua(t.elementType), t.type = e, typeof e == "function") xi(e) ? (r = fc(e, r), t.tag = 1, t = Lc(null, t, e, r, n)) : (t.tag = 0, t = Fc(null, t, e, r, n));
					else {
						if (e != null) {
							var i = e.$$typeof;
							if (i === ae) {
								t.tag = 11, t = Tc(null, t, e, r, n);
								break e;
							}
							if (i === N) {
								t.tag = 14, t = Ec(null, t, e, r, n);
								break e;
							}
							if (i === ie) {
								t.tag = 10, t.type = e, t = Qc(null, t, n);
								break e;
							}
						}
						throw t = fe(e) || e, Error(s(306, t, ""));
					}
				}
				return t;
			case 0: return Fc(e, t, t.type, t.pendingProps, n);
			case 1: return r = t.type, i = fc(r, t.pendingProps), Lc(e, t, r, i, n);
			case 3:
				e: {
					if (Se(t, t.stateNode.containerInfo), e === null) throw Error(s(387));
					r = t.pendingProps;
					var a = t.memoizedState;
					i = a.element, ro(e, t), uo(t, r, null, n);
					var o = t.memoizedState;
					if (r = o.cache, oa(t, ya, r), r !== a.cache && la(t, [ya], n, !0), lo(), r = o.element, a.isDehydrated) {
						if (a = {
							element: r,
							isDehydrated: !1,
							cache: o.cache
						}, t.updateQueue.baseState = a, t.memoizedState = a, t.flags & 256) {
							t = Rc(e, t, r, n);
							break e;
						}
						if (r !== i) {
							i = Ai(Error(s(424)), t), na(i), t = Rc(e, t, r, n);
							break e;
						}
						for (e = t.stateNode.containerInfo, e = e.nodeType === 9 ? e.body : e.nodeName === "HTML" ? e.ownerDocument.body : e, Ki = lm(e.firstChild), Gi = t, Q = !0, qi = null, Ji = !0, n = eo(t, null, r, n), t.child = n; n;) n.flags = n.flags & -3 | 0x8001000, n = n.sibling;
					} else {
						if (ea(), r === i) {
							t = $c(e, t, n);
							break e;
						}
						wc(e, t, r, n);
					}
					t = t.child;
				}
				return t;
			case 26: return Pc(e, t), e === null ? (n = Nm(t.type, null, t.pendingProps, null)) ? t.memoizedState = n : Q || (t.stateNode = fp(t.type, t.pendingProps, be.current, t)) : t.memoizedState = Nm(t.type, e.memoizedProps, t.pendingProps, e.memoizedState), null;
			case 27: return we(t), e === null && Q && (r = t.stateNode = hm(t.type, t.pendingProps, be.current), Gi = t, Ji = !0, i = Ki, Sp(t.type) ? (um = i, Ki = lm(r.firstChild)) : Ki = i), wc(e, t, t.pendingProps.children, n), Pc(e, t), e === null && (t.flags |= 4194304), t.child;
			case 5: return e === null && Q && ((i = r = Ki) && (r = rm(r, t.type, t.pendingProps, Ji), r === null ? i = !1 : (t.stateNode = r, Gi = t, Ki = lm(r.firstChild), Ji = !1, i = !0)), i || Xi(t)), we(t), i = t.type, a = t.pendingProps, o = e === null ? null : e.memoizedProps, r = a.children, pp(i, a) ? r = null : o !== null && pp(i, o) && (t.flags |= 32), t.memoizedState !== null && (i = Ho(e, t, Go, null, null, n), sh._currentValue = i), Pc(e, t), wc(e, t, r, n), t.child;
			case 6: return e === null && Q && ((e = n = Ki) && (n = im(n, t.pendingProps, Ji), n === null ? e = !1 : (t.stateNode = n, Gi = t, Ki = null, e = !0)), e || Xi(t)), null;
			case 13: return Hc(e, t, n);
			case 4: return Se(t, t.stateNode.containerInfo), r = t.pendingProps, e === null ? t.child = $a(t, null, r, n) : wc(e, t, r, n), t.child;
			case 11: return Tc(e, t, t.type, t.pendingProps, n);
			case 7: return r = t.pendingProps, Pc(e, t), wc(e, t, r, n), t.child;
			case 8:
			case 12: return wc(e, t, t.pendingProps.children, n), t.child;
			case 10: return Qc(e, t, n);
			case 9: return i = t.type._context, r = t.pendingProps.children, fa(t), i = pa(i), r = r(i), t.flags |= 1, wc(e, t, r, n), t.child;
			case 14: return Ec(e, t, t.type, t.pendingProps, n);
			case 15: return Dc(e, t, t.type, t.pendingProps, n);
			case 19: return Zc(e, t, n);
			case 31: return Nc(e, t, n);
			case 22: return Oc(e, t, n, t.pendingProps);
			case 24: return fa(t), r = pa(ya), e === null ? (i = Pa(), i === null && (i = qu, a = ba(), i.pooledCache = a, a.refCount++, a !== null && (i.pooledCacheLanes |= n), i = a), t.memoizedState = {
				parent: r,
				cache: i
			}, no(t), oa(t, ya, i)) : ((e.lanes & n) !== 0 && (ro(e, t), uo(t, null, null, n), lo()), i = e.memoizedState, a = t.memoizedState, i.parent === r ? (r = a.cache, oa(t, ya, r), r !== i.cache && la(t, [ya], n, !0)) : (i = {
				parent: r,
				cache: r
			}, t.memoizedState = i, t.lanes === 0 && (t.memoizedState = t.updateQueue.baseState = i), oa(t, ya, r))), wc(e, t, t.pendingProps.children, n), t.child;
			case 30: return t.stateNode === null && (t.stateNode = {
				autoName: null,
				paired: null,
				clones: null,
				ref: null
			}), r = t.pendingProps, r.name != null && r.name !== "auto" ? t.flags |= e === null ? 18882560 : 18874368 : Q && Hi(t), e !== null && e.memoizedProps.name !== r.name ? t.flags |= 4194816 : Pc(e, t), wc(e, t, r.children, n), t.child;
			case 29: throw t.pendingProps;
		}
		throw Error(s(156, t.tag));
	}
	function rl(e) {
		e.flags |= 4;
	}
	function il(e, t, n, r, i) {
		var a;
		if ((a = !!(e.mode & 32)) && (a = n === null ? Jm(t, r) : Jm(t, r) && (r.src !== n.src || r.srcSet !== n.srcSet)), a) {
			if (e.flags |= 16777216, (i & 335544128) === i) {
				if (e.stateNode.complete) e.flags |= 8192;
				else if (Bd()) e.flags |= 8192;
				else throw Wa = Ba, Ra;
			}
		} else e.flags &= -16777217;
	}
	function al(e, t) {
		if (t.type !== "stylesheet" || t.state.loading & 4) e.flags &= -16777217;
		else if (e.flags |= 16777216, !Ym(t)) {
			if (Bd()) e.flags |= 8192;
			else throw Wa = Ba, Ra;
		}
	}
	function ol(e, t) {
		t !== null && (e.flags |= 4), e.flags & 16384 && (t = e.tag === 22 ? 536870912 : nt(), e.lanes |= t, sd |= t);
	}
	function sl(e, t) {
		if (!Q) switch (e.tailMode) {
			case "visible": break;
			case "collapsed":
				for (var n = e.tail, r = null; n !== null;) n.alternate !== null && (r = n), n = n.sibling;
				r === null ? t || e.tail === null ? e.tail = null : e.tail.sibling = null : r.sibling = null;
				break;
			default:
				for (t = e.tail, n = null; t !== null;) t.alternate !== null && (n = t), t = t.sibling;
				n === null ? e.tail = null : n.sibling = null;
		}
	}
	function cl(e) {
		var t = e.alternate !== null && e.alternate.child === e.child, n = 0, r = 0;
		if (t) for (var i = e.child; i !== null;) n |= i.lanes | i.childLanes, r |= i.subtreeFlags & 0x47f00000, r |= i.flags & 0x47f00000, i.return = e, i = i.sibling;
		else for (i = e.child; i !== null;) n |= i.lanes | i.childLanes, r |= i.subtreeFlags, r |= i.flags, i.return = e, i = i.sibling;
		return e.subtreeFlags |= r, e.childLanes = n, t;
	}
	function ll(e, t, n) {
		var r = t.pendingProps;
		switch (Ui(t), t.tag) {
			case 16:
			case 15:
			case 0:
			case 11:
			case 7:
			case 8:
			case 12:
			case 9:
			case 14:
			case 1: return cl(t), null;
			case 3: return n = t.stateNode, r = null, e !== null && (r = e.memoizedState.cache), t.memoizedState.cache !== r && (t.flags |= 2048), sa(ya), Ce(), n.pendingContext && (n.context = n.pendingContext, n.pendingContext = null), (e === null || e.child === null) && ($i(t) ? rl(t) : e === null || e.memoizedState.isDehydrated && !(t.flags & 256) || (t.flags |= 1024, ta())), cl(t), null;
			case 26:
				var i = t.type, a = t.memoizedState;
				return e === null ? (rl(t), a === null ? (cl(t), il(t, i, null, r, n)) : (cl(t), al(t, a))) : a ? a === e.memoizedState ? (cl(t), t.flags &= -16777217) : (rl(t), cl(t), al(t, a)) : (e = e.memoizedProps, e !== r && rl(t), cl(t), il(t, i, e, r, n)), null;
			case 27:
				if (Te(t), n = be.current, i = t.type, e !== null && t.stateNode != null) e.memoizedProps !== r && rl(t);
				else {
					if (!r) {
						if (t.stateNode === null) throw Error(s(166));
						return cl(t), t.subtreeFlags &= -33554433, null;
					}
					e = ve.current, $i(t) ? Zi(t, e) : (e = hm(i, r, n), t.stateNode = e, rl(t));
				}
				return cl(t), t.subtreeFlags &= -33554433, null;
			case 5:
				if (Te(t), i = t.type, e !== null && t.stateNode != null) e.memoizedProps !== r && rl(t);
				else {
					if (!r) {
						if (t.stateNode === null) throw Error(s(166));
						return cl(t), t.subtreeFlags &= -33554433, null;
					}
					if (a = ve.current, $i(t)) Zi(t, a);
					else {
						var o = lp(be.current);
						switch (a) {
							case 1:
								a = o.createElementNS("http://www.w3.org/2000/svg", i);
								break;
							case 2:
								a = o.createElementNS("http://www.w3.org/1998/Math/MathML", i);
								break;
							default: switch (i) {
								case "svg":
									a = o.createElementNS("http://www.w3.org/2000/svg", i);
									break;
								case "math":
									a = o.createElementNS("http://www.w3.org/1998/Math/MathML", i);
									break;
								case "script":
									a = o.createElement("div"), a.innerHTML = "<script><\/script>", a = a.removeChild(a.firstChild);
									break;
								case "select":
									a = typeof r.is == "string" ? o.createElement("select", { is: r.is }) : o.createElement("select"), r.multiple ? a.multiple = !0 : r.size && (a.size = r.size);
									break;
								default: a = typeof r.is == "string" ? o.createElement(i, { is: r.is }) : o.createElement(i);
							}
						}
						a[pt] = t, a[mt] = r;
						e: for (o = t.child; o !== null;) {
							if (o.tag === 5 || o.tag === 6) a.appendChild(o.stateNode);
							else if (o.tag !== 4 && o.tag !== 27 && o.child !== null) {
								o.child.return = o, o = o.child;
								continue;
							}
							if (o === t) break;
							for (; o.sibling === null;) {
								if (o.return === null || o.return === t) break e;
								o = o.return;
							}
							o.sibling.return = o.return, o = o.sibling;
						}
						switch (t.stateNode = a, np(a, i, r), i) {
							case "button":
							case "input":
							case "select":
							case "textarea":
								r = !!r.autoFocus;
								break;
							case "img":
								r = !0;
								break;
							default: r = !1;
						}
						r && rl(t);
					}
				}
				return cl(t), t.subtreeFlags &= -33554433, il(t, t.type, e === null ? null : e.memoizedProps, t.pendingProps, n), null;
			case 6:
				if (e && t.stateNode != null) e.memoizedProps !== r && rl(t);
				else {
					if (typeof r != "string" && t.stateNode === null) throw Error(s(166));
					if (e = be.current, $i(t)) {
						if (e = t.stateNode, n = t.memoizedProps, r = null, i = Gi, i !== null) switch (i.tag) {
							case 27:
							case 5: r = i.memoizedProps;
						}
						e[pt] = t, e = !!(e.nodeValue === n || r !== null && !0 === r.suppressHydrationWarning || $f(e.nodeValue, n)), e || Xi(t, !0);
					} else e = lp(e).createTextNode(r), e[pt] = t, t.stateNode = e;
				}
				return cl(t), null;
			case 31:
				if (n = t.memoizedState, e === null || e.memoizedState !== null) {
					if (r = $i(t), n !== null) {
						if (e === null) {
							if (!r) throw Error(s(318));
							if (e = t.memoizedState, e = e === null ? null : e.dehydrated, !e) throw Error(s(557));
							e[pt] = t;
						} else ea(), !(t.flags & 128) && (t.memoizedState = null), t.flags |= 4;
						cl(t), e = !1;
					} else n = ta(), e !== null && e.memoizedState !== null && (e.memoizedState.hydrationErrors = n), e = !0;
					if (!e) return t.flags & 256 ? (To(t), t) : (To(t), null);
					if (t.flags & 128) throw Error(s(558));
				}
				return cl(t), null;
			case 13:
				if (r = t.memoizedState, e === null || e.memoizedState !== null && e.memoizedState.dehydrated !== null) {
					if (i = $i(t), r !== null && r.dehydrated !== null) {
						if (e === null) {
							if (!i) throw Error(s(318));
							if (i = t.memoizedState, i = i === null ? null : i.dehydrated, !i) throw Error(s(317));
							i[pt] = t;
						} else ea(), !(t.flags & 128) && (t.memoizedState = null), t.flags |= 4;
						cl(t), i = !1;
					} else i = ta(), e !== null && e.memoizedState !== null && (e.memoizedState.hydrationErrors = i), i = !0;
					if (!i) return t.flags & 256 ? (To(t), t) : (To(t), null);
				}
				return To(t), t.flags & 128 ? (t.lanes = n, t) : (n = r !== null, e = e !== null && e.memoizedState !== null, n && (r = t.child, i = null, r.alternate !== null && r.alternate.memoizedState !== null && r.alternate.memoizedState.cachePool !== null && (i = r.alternate.memoizedState.cachePool.pool), a = null, r.memoizedState !== null && r.memoizedState.cachePool !== null && (a = r.memoizedState.cachePool.pool), a !== i && (r.flags |= 2048)), n !== e && n && (t.child.flags |= 8192), ol(t, t.updateQueue), cl(t), null);
			case 4: return Ce(), e === null && Uf(t.stateNode.containerInfo), t.flags |= 67108864, cl(t), null;
			case 10: return sa(t.type), cl(t), null;
			case 19:
				if (Oo(t), r = t.memoizedState, r === null) return cl(t), null;
				if (i = !!(t.flags & 128), a = r.rendering, a === null) {
					if (i) sl(r, !1);
					else {
						if (nd !== 0 || e !== null && e.flags & 128) for (e = t.child; e !== null;) {
							if (a = ko(e), a !== null) {
								for (t.flags |= 128, sl(r, !1), e = a.updateQueue, t.updateQueue = e, ol(t, e), t.subtreeFlags = 0, e = n, n = t.child; n !== null;) Ci(n, e), n = n.sibling;
								return Do(t, Eo.current & 1 | 2), Q && Bi(t, r.treeForkCount), t.child;
							}
							e = e.sibling;
						}
						r.tail !== null && Le() > pd && (t.flags |= 128, i = !0, sl(r, !1), t.lanes = 4194304);
					}
				} else {
					if (!i) {
						if (e = ko(a), e !== null) {
							if (t.flags |= 128, i = !0, e = e.updateQueue, t.updateQueue = e, ol(t, e), sl(r, !0), r.tail === null && r.tailMode !== "collapsed" && r.tailMode !== "visible" && !a.alternate && !Q) return cl(t), null;
						} else 2 * Le() - r.renderingStartTime > pd && n !== 536870912 && (t.flags |= 128, i = !0, sl(r, !1), t.lanes = 4194304);
					}
					r.isBackwards ? (a.sibling = t.child, t.child = a) : (e = r.last, e === null ? t.child = a : e.sibling = a, r.last = a);
				}
				if (r.tail !== null) {
					e = r.tail;
					e: {
						for (n = e; n !== null;) {
							if (n.alternate !== null) {
								n = !1;
								break e;
							}
							n = n.sibling;
						}
						n = !0;
					}
					return r.rendering = e, r.tail = e.sibling, r.renderingStartTime = Le(), e.sibling = null, a = Eo.current, a = i ? a & 1 | 2 : a & 1, r.tailMode === "visible" || r.tailMode === "collapsed" || !n || Q ? Do(t, a) : (n = a, B(yo, t), B(Eo, n), bo === null && (bo = t)), Q && Bi(t, r.treeForkCount), e;
				}
				return cl(t), null;
			case 22:
			case 23: return To(t), vo(), r = t.memoizedState !== null, e === null ? r && (t.flags |= 8192) : e.memoizedState !== null !== r && (t.flags |= 8192), r ? n & 536870912 && !(t.flags & 128) && (cl(t), t.subtreeFlags & 6 && (t.flags |= 8192)) : cl(t), n = t.updateQueue, n !== null && ol(t, n.retryQueue), n = null, e !== null && e.memoizedState !== null && e.memoizedState.cachePool !== null && (n = e.memoizedState.cachePool.pool), r = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (r = t.memoizedState.cachePool.pool), r !== n && (t.flags |= 2048), e !== null && _e(Na), null;
			case 24: return n = null, e !== null && (n = e.memoizedState.cache), t.memoizedState.cache !== n && (t.flags |= 2048), sa(ya), cl(t), null;
			case 25: return null;
			case 30: return t.flags |= 33554432, cl(t), null;
		}
		throw Error(s(156, t.tag));
	}
	function ul(e, t) {
		switch (Ui(t), t.tag) {
			case 1: return e = t.flags, e & 65536 ? (t.flags = e & -65537 | 128, t) : null;
			case 3: return sa(ya), Ce(), e = t.flags, e & 65536 && !(e & 128) ? (t.flags = e & -65537 | 128, t) : null;
			case 26:
			case 27:
			case 5: return Te(t), null;
			case 31:
				if (t.memoizedState !== null) {
					if (To(t), t.alternate === null) throw Error(s(340));
					ea();
				}
				return e = t.flags, e & 65536 ? (t.flags = e & -65537 | 128, t) : null;
			case 13:
				if (To(t), e = t.memoizedState, e !== null && e.dehydrated !== null) {
					if (t.alternate === null) throw Error(s(340));
					ea();
				}
				return e = t.flags, e & 65536 ? (t.flags = e & -65537 | 128, t) : null;
			case 19: return Oo(t), e = t.flags, e & 65536 ? (t.flags = e & -65537 | 128, e = t.memoizedState, e !== null && (e.rendering = null, e.tail = null), t.flags |= 4, t) : null;
			case 4: return Ce(), null;
			case 10: return sa(t.type), null;
			case 22:
			case 23: return To(t), vo(), e !== null && _e(Na), e = t.flags, e & 65536 ? (t.flags = e & -65537 | 128, t) : null;
			case 24: return sa(ya), null;
			default: return null;
		}
	}
	function dl(e, t) {
		switch (Ui(t), t.tag) {
			case 3:
				sa(ya), Ce();
				break;
			case 26:
			case 27:
			case 5:
				Te(t);
				break;
			case 4:
				Ce();
				break;
			case 31:
				t.memoizedState !== null && To(t);
				break;
			case 13:
				To(t);
				break;
			case 19:
				Oo(t);
				break;
			case 10:
				sa(t.type);
				break;
			case 22:
			case 23:
				To(t), vo(), e !== null && _e(Na);
				break;
			case 24: sa(ya);
		}
	}
	function fl(e, t) {
		try {
			var n = t.updateQueue, r = n === null ? null : n.lastEffect;
			if (r !== null) {
				var i = r.next;
				n = i;
				do {
					if ((n.tag & e) === e) {
						r = void 0;
						var a = n.create, o = n.inst;
						r = a(), o.destroy = r;
					}
					n = n.next;
				} while (n !== i);
			}
		} catch (e) {
			df(t, t.return, e);
		}
	}
	function pl(e, t, n) {
		try {
			var r = t.updateQueue, i = r === null ? null : r.lastEffect;
			if (i !== null) {
				var a = i.next;
				r = a;
				do {
					if ((r.tag & e) === e) {
						var o = r.inst, s = o.destroy;
						if (s !== void 0) {
							o.destroy = void 0, i = t;
							var c = n, l = s;
							try {
								l();
							} catch (e) {
								df(i, c, e);
							}
						}
					}
					r = r.next;
				} while (r !== a);
			}
		} catch (e) {
			df(t, t.return, e);
		}
	}
	function ml(e) {
		var t = e.updateQueue;
		if (t !== null) {
			var n = e.stateNode;
			try {
				po(t, n);
			} catch (t) {
				df(e, e.return, t);
			}
		}
	}
	function hl(e, t, n) {
		n.props = fc(e.type, e.memoizedProps), n.state = e.memoizedState;
		try {
			n.componentWillUnmount();
		} catch (n) {
			df(e, t, n);
		}
	}
	function gl(e, t) {
		try {
			var n = e.ref;
			if (n !== null) {
				switch (e.tag) {
					case 26:
					case 27:
					case 5:
						var r = e.stateNode;
						break;
					case 30:
						var i = e.stateNode, a = ai(e.memoizedProps, i);
						(i.ref === null || i.ref.name !== a) && (i.ref = Pp(a)), r = i.ref;
						break;
					case 7:
						if (e.stateNode === null) {
							var o = new Fp(e);
							h(e.child, !1, Qp, o, void 0, void 0), e.stateNode = o;
						}
						r = e.stateNode;
						break;
					default: r = e.stateNode;
				}
				typeof n == "function" ? e.refCleanup = n(r) : n.current = r;
			}
		} catch (n) {
			df(e, t, n);
		}
	}
	function _l(e, t) {
		var n = e.ref, r = e.refCleanup;
		if (n !== null) {
			if (typeof r == "function") try {
				r();
			} catch (n) {
				df(e, t, n);
			} finally {
				e.refCleanup = null, e = e.alternate, e != null && (e.refCleanup = null);
			}
			else if (typeof n == "function") try {
				n(null);
			} catch (n) {
				df(e, t, n);
			}
			else n.current = null;
		}
	}
	function vl(e, t) {
		if ((e.tag === 5 || e.tag === 27 || e.tag === 6) && e.alternate === null && t !== null) for (var n = 0; n < t.length; n++) em(e.stateNode, t[n]);
	}
	function yl(e) {
		for (var t = e.return; t !== null && (Sl(t) && em(e.stateNode, t.stateNode), !xl(t));) t = t.return;
	}
	function bl(e) {
		for (var t = e.return; t !== null && (Sl(t) && tm(e.stateNode, t.stateNode), !xl(t));) t = t.return;
	}
	function xl(e) {
		return e.tag === 5 || e.tag === 3 || e.tag === 27;
	}
	function Sl(e) {
		return e && e.tag === 7 && e.stateNode !== null;
	}
	function Cl(e) {
		var t = e.type, n = e.memoizedProps, r = e.stateNode;
		try {
			switch (t) {
				case "button":
				case "input":
				case "select":
				case "textarea":
					n.autoFocus && r.focus();
					break;
				case "img": n.src ? r.src = n.src : n.srcSet && (r.srcset = n.srcSet);
			}
		} catch (t) {
			df(e, e.return, t);
		}
	}
	function wl(e, t, n) {
		try {
			var r = e.stateNode;
			ip(r, e.type, n, t), r[mt] = t;
		} catch (t) {
			df(e, e.return, t);
		}
	}
	function Tl(e) {
		return e.tag === 5 || e.tag === 3 || e.tag === 26 || e.tag === 27 && Sp(e.type) || e.tag === 4;
	}
	function El(e) {
		e: for (;;) {
			for (; e.sibling === null;) {
				if (e.return === null || Tl(e.return)) return null;
				e = e.return;
			}
			for (e.sibling.return = e.return, e = e.sibling; e.tag !== 5 && e.tag !== 6 && e.tag !== 18;) {
				if (e.tag === 27 && Sp(e.type) || e.flags & 2 || e.child === null || e.tag === 4) continue e;
				e.child.return = e, e = e.child;
			}
			if (!(e.flags & 2)) return e.stateNode;
		}
	}
	function Dl(e, t, n, r) {
		var i = e.tag;
		if (i === 5 || i === 6) i = e.stateNode, t ? (n.nodeType === 9 ? n.body : n.nodeName === "HTML" ? n.ownerDocument.body : n).insertBefore(i, t) : (t = n.nodeType === 9 ? n.body : n.nodeName === "HTML" ? n.ownerDocument.body : n, t.appendChild(i), n = n._reactRootContainer, n != null || t.onclick !== null || (t.onclick = on)), vl(e, r), X = !0;
		else if (i !== 4 && (i === 27 && (vl(e, r), r = null, Sp(e.type) && (n = e.stateNode, t = null)), e = e.child, e !== null)) for (Dl(e, t, n, r), e = e.sibling; e !== null;) Dl(e, t, n, r), e = e.sibling;
	}
	function Ol(e, t, n, r) {
		var i = e.tag;
		if (i === 5 || i === 6) i = e.stateNode, t ? n.insertBefore(i, t) : n.appendChild(i), vl(e, r), X = !0;
		else if (i !== 4 && (i === 27 && (vl(e, r), r = null, Sp(e.type) && (n = e.stateNode)), e = e.child, e !== null)) for (Ol(e, t, n, r), e = e.sibling; e !== null;) Ol(e, t, n, r), e = e.sibling;
	}
	function kl(e) {
		var t = e.stateNode, n = e.memoizedProps;
		try {
			for (var r = e.type, i = t.attributes; i.length;) t.removeAttributeNode(i[0]);
			np(t, r, n), t[pt] = e, t[mt] = n;
		} catch (t) {
			df(e, e.return, t);
		}
	}
	var Al = !1, jl = null;
	function Ml(e) {
		(e.tag === 30 || e.subtreeFlags & 33554432) && (Al = !0);
	}
	var Nl = null;
	function Pl() {
		var e = Nl;
		return Nl = null, e;
	}
	var Fl = 0;
	function Il(e, t, n, r, i) {
		return Fl = 0, Ll(e.child, t, n, r, i);
	}
	function Ll(e, t, n, r, i) {
		for (var a = !1; e !== null;) {
			if (e.tag === 5) {
				var o = e.stateNode;
				if (r !== null) {
					var s = Op(o);
					r.push(s), s.view && (a = !0);
				} else a || Op(o).view && (a = !0);
				Al = !0, Tp(o, Fl === 0 ? t : t + "_" + Fl, n), Fl++;
			} else e.tag === 22 && e.memoizedState !== null || e.tag === 30 && i || Ll(e.child, t, n, r, i) && (a = !0);
			e = e.sibling;
		}
		return a;
	}
	function Rl(e, t) {
		for (; e !== null;) e.tag === 5 ? Ep(e.stateNode, e.memoizedProps) : e.tag === 22 && e.memoizedState !== null || e.tag === 30 && t || Rl(e.child, t), e = e.sibling;
	}
	function zl(e) {
		if (e.subtreeFlags & 18874368) for (e = e.child; e !== null;) {
			if ((e.tag !== 22 || e.memoizedState === null) && (zl(e), e.tag === 30 && e.flags & 18874368 && e.stateNode.paired)) {
				var t = e.memoizedProps;
				if (t.name == null || t.name === "auto") throw Error(s(544));
				var n = t.name;
				t = si(t.default, t.share), t !== "none" && (Il(e, n, t, null, !1) || Rl(e.child, !1));
			}
			e = e.sibling;
		}
	}
	function Bl(e, t) {
		if (e.tag === 30) {
			var n = e.stateNode, r = e.memoizedProps, i = ai(r, n), a = si(r.default, n.paired ? r.share : r.enter);
			a === "none" ? zl(e) : Il(e, i, a, null, !1) ? (zl(e), n.paired || t || Ad(e, r.onEnter)) : Rl(e.child, !1);
		} else if (e.subtreeFlags & 33554432) for (e = e.child; e !== null;) Bl(e, t), e = e.sibling;
		else zl(e);
	}
	function Vl(e) {
		if (jl !== null && jl.size !== 0) {
			var t = jl;
			if (e.subtreeFlags & 18874368) for (e = e.child; e !== null;) {
				if (e.tag !== 22 || e.memoizedState === null) {
					if (e.tag === 30 && e.flags & 18874368) {
						var n = e.memoizedProps, r = n.name;
						if (r != null && r !== "auto") {
							var i = t.get(r);
							if (i !== void 0) {
								var a = si(n.default, n.share);
								if (a !== "none" && (Il(e, r, a, null, !1) ? (a = e.stateNode, i.paired = a, a.paired = i, Ad(e, n.onShare)) : Rl(e.child, !1)), t.delete(r), t.size === 0) break;
							}
						}
					}
					Vl(e);
				}
				e = e.sibling;
			}
		}
	}
	function Hl(e) {
		if (e.tag === 30) {
			var t = e.memoizedProps, n = ai(t, e.stateNode), r = jl === null ? void 0 : jl.get(n), i = si(t.default, r === void 0 ? t.exit : t.share);
			i !== "none" && (Il(e, n, i, null, !1) ? r === void 0 ? Ad(e, t.onExit) : (i = e.stateNode, r.paired = i, i.paired = r, jl.delete(n), Ad(e, t.onShare)) : Rl(e.child, !1)), jl !== null && Vl(e);
		} else if (e.subtreeFlags & 33554432) for (e = e.child; e !== null;) Hl(e), e = e.sibling;
		else jl !== null && Vl(e);
	}
	function Ul(e) {
		for (e = e.child; e !== null;) {
			if (e.tag === 30) {
				var t = e.memoizedProps, n = ai(t, e.stateNode);
				t = si(t.default, t.update), e.flags &= -5, t !== "none" && Il(e, n, t, e.memoizedState = [], !1);
			} else e.subtreeFlags & 33554432 && Ul(e);
			e = e.sibling;
		}
	}
	function Wl(e) {
		if (e.subtreeFlags & 18874368) for (e = e.child; e !== null;) {
			if (e.tag !== 22 || e.memoizedState === null) {
				if (e.tag === 30 && e.flags & 18874368) {
					var t = e.stateNode;
					t.paired !== null && (t.paired = null, Rl(e.child, !1));
				}
				Wl(e);
			}
			e = e.sibling;
		}
	}
	function Gl(e) {
		if (e.tag === 30) e.stateNode.paired = null, Rl(e.child, !1), Wl(e);
		else if (e.subtreeFlags & 33554432) for (e = e.child; e !== null;) Gl(e), e = e.sibling;
		else Wl(e);
	}
	function Kl(e) {
		for (e = e.child; e !== null;) e.tag === 30 ? Rl(e.child, !1) : e.subtreeFlags & 33554432 && Kl(e), e = e.sibling;
	}
	function ql(e, t, n, r, i, a, o) {
		for (var s = !1; t !== null;) {
			if (t.tag === 5) {
				var c = t.stateNode;
				if (a !== null && Fl < a.length) {
					var l = a[Fl], u = Op(c);
					(l.view || u.view) && (s = !0);
					var d;
					if (d = !(e.flags & 4)) {
						if (u.clip) d = !0;
						else {
							d = l.rect;
							var f = u.rect;
							d = d.y !== f.y || d.x !== f.x || d.height !== f.height || d.width !== f.width;
						}
					}
					d && (e.flags |= 4), u.abs ? u = !l.abs : (l = l.rect, u = u.rect, u = l.height !== u.height || l.width !== u.width), u && (e.flags |= 32);
				} else e.flags |= 32;
				e.flags & 4 && Tp(c, Fl === 0 ? n : n + "_" + Fl, i), s && e.flags & 4 || (Nl === null && (Nl = []), Nl.push(c, Fl === 0 ? r : r + "_" + Fl, t.memoizedProps)), Fl++;
			} else (t.tag !== 22 || t.memoizedState === null) && (t.tag === 30 && o ? e.flags |= t.flags & 32 : ql(e, t.child, n, r, i, a, o) && (s = !0));
			t = t.sibling;
		}
		return s;
	}
	function Jl(e, t) {
		for (e = e.child; e !== null;) {
			if (e.tag === 30) {
				var n = e.memoizedProps, r = e.stateNode, i = ai(n, r), a = si(n.default, n.update);
				if (t) {
					r = r.clones;
					var o = r === null ? null : r.map(kp);
				} else o = e.memoizedState, e.memoizedState = null;
				r = e;
				var s = e.child;
				Fl = 0, i = ql(r, s, i, i, a, o, !1), e.flags & 4 && i && (t || Ad(e, n.onUpdate));
			} else e.subtreeFlags & 33554432 && Jl(e, t);
			e = e.sibling;
		}
	}
	var Yl = !1, Xl = !1, Zl = !1, Ql = !1, $l = typeof WeakSet == "function" ? WeakSet : Set, eu = null, tu = !1, nu = !1, ru = !1, iu = !1;
	function au(e, t, n) {
		if (e = e.containerInfo, sp = gh, e = Fr(e), Ir(e)) {
			if ("selectionStart" in e) var r = {
				start: e.selectionStart,
				end: e.selectionEnd
			};
			else e: {
				r = (r = e.ownerDocument) && r.defaultView || window;
				var i = r.getSelection && r.getSelection();
				if (i && i.rangeCount !== 0) {
					r = i.anchorNode;
					var a = i.anchorOffset, o = i.focusNode;
					i = i.focusOffset;
					try {
						r.nodeType, o.nodeType;
					} catch {
						r = null;
						break e;
					}
					var s = 0, c = -1, l = -1, u = 0, d = 0, f = e, p = null;
					t: for (;;) {
						for (var m; f !== r || a !== 0 && f.nodeType !== 3 || (c = s + a), f !== o || i !== 0 && f.nodeType !== 3 || (l = s + i), f.nodeType === 3 && (s += f.nodeValue.length), (m = f.firstChild) !== null;) p = f, f = m;
						for (;;) {
							if (f === e) break t;
							if (p === r && ++u === a && (c = s), p === o && ++d === i && (l = s), (m = f.nextSibling) !== null) break;
							f = p, p = f.parentNode;
						}
						f = m;
					}
					r = c === -1 || l === -1 ? null : {
						start: c,
						end: l
					};
				} else r = null;
			}
			r ||= {
				start: 0,
				end: 0
			};
		} else r = null;
		for (cp = {
			focusedElem: e,
			selectionRange: r
		}, gh = !1, n = (n & 335544064) === n, eu = t, t = n ? 9270 : 1024; eu !== null;) {
			if (e = eu, n && (r = e.deletions, r !== null)) for (a = 0; a < r.length; a++) n && Hl(r[a]);
			if (e.alternate === null && e.flags & 2) n && Ml(e), ou(n);
			else {
				if (e.tag === 22) {
					if (r = e.alternate, e.memoizedState !== null) {
						r !== null && r.memoizedState === null && n && Hl(r), ou(n);
						continue;
					}
					if (r !== null && r.memoizedState !== null) {
						n && Ml(e), ou(n);
						continue;
					}
				}
				r = e.child, (e.subtreeFlags & t) !== 0 && r !== null ? (r.return = e, eu = r) : (n && Ul(e), ou(n));
			}
		}
		jl = null;
	}
	function ou(e) {
		for (; eu !== null;) {
			var t = eu, n = e, r = t.alternate, i = t.flags;
			switch (t.tag) {
				case 0:
				case 11:
				case 15: break;
				case 1:
					if (i & 1024 && r !== null) {
						n = void 0, i = r.memoizedProps, r = r.memoizedState;
						var a = t.stateNode;
						try {
							var o = fc(t.type, i);
							n = a.getSnapshotBeforeUpdate(o, r), a.__reactInternalSnapshotBeforeUpdate = n;
						} catch (e) {
							df(t, t.return, e);
						}
					}
					break;
				case 3:
					if (i & 1024) {
						if (r = t.stateNode.containerInfo, n = r.nodeType, n === 9) nm(r);
						else if (n === 1) switch (r.nodeName) {
							case "HEAD":
							case "HTML":
							case "BODY":
								nm(r);
								break;
							default: r.textContent = "";
						}
					}
					break;
				case 5:
				case 26:
				case 27:
				case 6:
				case 4:
				case 17: break;
				case 30:
					n && r !== null && (n = ai(r.memoizedProps, r.stateNode), i = t.memoizedProps, i = si(i.default, i.update), i !== "none" && Il(r, n, i, r.memoizedState = [], !0));
					break;
				default: if (i & 1024) throw Error(s(163));
			}
			if (r = t.sibling, r !== null) {
				r.return = t.return, eu = r;
				break;
			}
			eu = t.return;
		}
	}
	function su(e, t, n) {
		var r = n.flags;
		switch (n.tag) {
			case 0:
			case 11:
			case 15:
				Du(e, n), r & 4 && fl(5, n);
				break;
			case 1:
				if (Du(e, n), r & 4) {
					if (e = n.stateNode, t === null) try {
						e.componentDidMount();
					} catch (e) {
						df(n, n.return, e);
					}
					else {
						var i = fc(n.type, t.memoizedProps);
						t = t.memoizedState;
						try {
							e.componentDidUpdate(i, t, e.__reactInternalSnapshotBeforeUpdate);
						} catch (e) {
							df(n, n.return, e);
						}
					}
				}
				r & 64 && ml(n), r & 512 && gl(n, n.return);
				break;
			case 3:
				if (Du(e, n), r & 64 && (e = n.updateQueue, e !== null)) {
					if (t = null, n.child !== null) switch (n.child.tag) {
						case 27:
						case 5:
						case 1: t = n.child.stateNode;
					}
					try {
						po(e, t);
					} catch (e) {
						df(n, n.return, e);
					}
				}
				break;
			case 27: t === null && r & 4 && kl(n);
			case 26:
			case 5:
				Du(e, n), t === null && r & 4 && Cl(n), r & 512 && gl(n, n.return);
				break;
			case 12:
				Du(e, n);
				break;
			case 31:
				Du(e, n), r & 4 && gu(e, n);
				break;
			case 13:
				Du(e, n), r & 4 && _u(e, n), r & 64 && (e = n.memoizedState, e !== null && (e = e.dehydrated, e !== null && (n = hf.bind(null, n), cm(e, n))));
				break;
			case 22:
				if (r = n.memoizedState !== null || Yl, !r) {
					var a = t !== null && t.memoizedState !== null || Xl;
					t = Yl, i = Xl, Yl = r, (Xl = a) && !i ? (r = 2, n.subtreeFlags & 8772 && (r |= 1), ku(e, n, r)) : Du(e, n), Yl = t, Xl = i;
				}
				break;
			case 30:
				Du(e, n), r & 512 && gl(n, n.return);
				break;
			case 7: r & 512 && gl(n, n.return);
			default: Du(e, n);
		}
	}
	function cu(e, t) {
		for (e = e.child; e !== null;) lu(e, t), e = e.sibling;
	}
	function lu(e, t) {
		switch (e.tag) {
			case 5:
			case 26:
				try {
					var n = e.stateNode;
					if (t) {
						var r = n.style;
						typeof r.setProperty == "function" ? r.setProperty("display", "none", "important") : r.display = "none";
					} else {
						var i = e.stateNode, a = e.memoizedProps.style, o = a != null && a.hasOwnProperty("display") ? a.display : null;
						i.style.display = o == null || typeof o == "boolean" ? "" : ("" + o).trim();
					}
				} catch (t) {
					df(e, e.return, t);
				}
				uu(e, t);
				break;
			case 6:
				try {
					e.stateNode.nodeValue = t ? "" : e.memoizedProps, X = !0;
				} catch (t) {
					df(e, e.return, t);
				}
				break;
			case 18:
				try {
					var s = e.stateNode;
					t ? wp(s, !0) : wp(e.stateNode, !1);
				} catch (t) {
					df(e, e.return, t);
				}
				break;
			case 22:
			case 23:
				e.memoizedState === null && cu(e, t);
				break;
			default: cu(e, t);
		}
	}
	function uu(e, t) {
		if (e.subtreeFlags & 67108864) for (e = e.child; e !== null;) {
			e: {
				var n = e, r = t;
				switch (n.tag) {
					case 4:
						lu(n, r);
						break e;
					case 22:
						n.memoizedState === null && uu(n, r);
						break e;
					default: uu(n, r);
				}
			}
			e = e.sibling;
		}
	}
	function du(e) {
		var t = e.alternate;
		t !== null && (e.alternate = null, du(t)), e.child = null, e.deletions = null, e.sibling = null, e.tag === 5 && (t = e.stateNode, t !== null && St(t)), e.stateNode = null, e.return = null, e.dependencies = null, e.memoizedProps = null, e.memoizedState = null, e.pendingProps = null, e.stateNode = null, e.updateQueue = null;
	}
	var fu = null, pu = !1;
	function mu(e, t, n) {
		for (n = n.child; n !== null;) hu(e, t, n), n = n.sibling;
	}
	function hu(e, t, n) {
		if (Ke && typeof Ke.onCommitFiberUnmount == "function") try {
			Ke.onCommitFiberUnmount(Ge, n);
		} catch {}
		switch (n.tag) {
			case 26:
				Xl || _l(n, t), mu(e, t, n), n.memoizedState ? n.memoizedState.count-- : n.stateNode && !Xl && (n = n.stateNode, n.parentNode.removeChild(n));
				break;
			case 27:
				Xl || _l(n, t), bl(n);
				var r = fu, i = pu;
				Sp(n.type) && (fu = n.stateNode, pu = !1), mu(e, t, n), gm(n.stateNode, n.type, n.memoizedProps), fu = r, pu = i;
				break;
			case 5: Xl || _l(n, t), bl(n);
			case 6:
				if (n.tag === 6 && bl(n), r = fu, i = pu, fu = null, mu(e, t, n), fu = r, pu = i, fu !== null) {
					if (pu) try {
						(fu.nodeType === 9 ? fu.body : fu.nodeName === "HTML" ? fu.ownerDocument.body : fu).removeChild(n.stateNode), X = !0;
					} catch (e) {
						df(n, t, e);
					}
					else try {
						fu.removeChild(n.stateNode), X = !0;
					} catch (e) {
						df(n, t, e);
					}
				}
				break;
			case 18:
				fu !== null && (pu ? (e = fu, Cp(e.nodeType === 9 ? e.body : e.nodeName === "HTML" ? e.ownerDocument.body : e, n.stateNode), Hh(e)) : Cp(fu, n.stateNode));
				break;
			case 4:
				r = fu, i = pu, fu = n.stateNode.containerInfo, pu = !0, mu(e, t, n), fu = r, pu = i;
				break;
			case 0:
			case 11:
			case 14:
			case 15:
				pl(2, n, t), Xl || pl(4, n, t), mu(e, t, n);
				break;
			case 1:
				Xl || (_l(n, t), r = n.stateNode, typeof r.componentWillUnmount == "function" && hl(n, t, r)), mu(e, t, n);
				break;
			case 21:
				mu(e, t, n);
				break;
			case 22:
				Xl = (r = Xl) || n.memoizedState !== null, mu(e, t, n), Xl = r;
				break;
			case 30:
				_l(n, t), mu(e, t, n);
				break;
			case 7:
				Xl || _l(n, t), mu(e, t, n);
				break;
			default: mu(e, t, n);
		}
	}
	function gu(e, t) {
		if (t.memoizedState === null && (e = t.alternate, e !== null && (e = e.memoizedState, e !== null))) {
			e = e.dehydrated;
			try {
				Hh(e);
			} catch (e) {
				df(t, t.return, e);
			}
		}
	}
	function _u(e, t) {
		if (t.memoizedState === null && (e = t.alternate, e !== null && (e = e.memoizedState, e !== null && (e = e.dehydrated, e !== null)))) try {
			Hh(e);
		} catch (e) {
			df(t, t.return, e);
		}
	}
	function vu(e) {
		switch (e.tag) {
			case 31:
			case 13:
			case 19:
				var t = e.stateNode;
				return t === null && (t = e.stateNode = new $l()), t;
			case 22: return e = e.stateNode, t = e._retryCache, t === null && (t = e._retryCache = new $l()), t;
			default: throw Error(s(435, e.tag));
		}
	}
	function yu(e, t) {
		var n = vu(e);
		t.forEach(function(t) {
			if (!n.has(t)) {
				n.add(t);
				var r = gf.bind(null, e, t);
				t.then(r, r);
			}
		});
	}
	function bu(e, t, n) {
		var r = t.deletions;
		if (r !== null) for (var i = 0; i < r.length; i++) {
			var a = r[i], o = e, c = t, l = c;
			e: for (; l !== null;) {
				switch (l.tag) {
					case 27:
						if (Sp(l.type)) {
							fu = l.stateNode, pu = !1;
							break e;
						}
						break;
					case 5:
						fu = l.stateNode, pu = !1;
						break e;
					case 3:
					case 4:
						fu = l.stateNode.containerInfo, pu = !0;
						break e;
				}
				l = l.return;
			}
			if (fu === null) throw Error(s(160));
			hu(o, c, a), fu = null, pu = !1, o = a.alternate, o !== null && (o.return = null), a.return = null;
		}
		if (t.subtreeFlags & 13886) for (t = t.child; t !== null;) Su(t, e, n), t = t.sibling;
	}
	var xu = null;
	function Su(e, t, n) {
		var r = e.alternate, i = e.flags;
		switch (e.tag) {
			case 0:
			case 11:
			case 14:
			case 15:
				if (i & 4 && (r = e.updateQueue, r = r === null ? null : r.events, r !== null)) for (var a = 0; a < r.length; a++) {
					var o = r[a];
					o.ref.impl = o.nextImpl;
				}
				bu(t, e, n), Cu(e), i & 4 && (pl(3, e, e.return), fl(3, e), pl(5, e, e.return));
				break;
			case 1:
				bu(t, e, n), Cu(e), i & 512 && (Xl || r === null || _l(r, r.return)), i & 64 && Yl && (e = e.updateQueue, e !== null && (t = e.callbacks, t !== null && (n = e.shared.hiddenCallbacks, e.shared.hiddenCallbacks = n === null ? t : n.concat(t))));
				break;
			case 26:
				if (a = xu, bu(t, e, n), Cu(e), i & 512 && (Xl || r === null || _l(r, r.return)), i & 4) {
					if (i = r === null ? null : r.memoizedState, n = e.memoizedState, r === null) {
						if (n === null) {
							if (e.stateNode === null) {
								if (Yl) e.stateNode = fp(e.type, e.memoizedProps, t.containerInfo, e);
								else {
									e: {
										t = e.type, n = e.memoizedProps, i = a.ownerDocument || a;
										t: switch (t) {
											case "title":
												r = i.getElementsByTagName("title")[0], (!r || r[bt] || r[pt] || r.namespaceURI === "http://www.w3.org/2000/svg" || r.hasAttribute("itemprop")) && (r = i.createElement(t), i.head.insertBefore(r, i.querySelector("head > title"))), np(r, t, n), r[pt] = e, Dt(r), t = r;
												break e;
											case "link":
												if (a = Gm("link", "href", i).get(t + (n.href || ""))) {
													for (o = 0; o < a.length; o++) if (r = a[o], r.getAttribute("href") === (n.href == null || n.href === "" ? null : n.href) && r.getAttribute("rel") === (n.rel == null ? null : n.rel) && r.getAttribute("title") === (n.title == null ? null : n.title) && r.getAttribute("crossorigin") === (n.crossOrigin == null ? null : n.crossOrigin)) {
														a.splice(o, 1);
														break t;
													}
												}
												r = i.createElement(t), np(r, t, n), i.head.appendChild(r);
												break;
											case "meta":
												if (a = Gm("meta", "content", i).get(t + (n.content || ""))) {
													for (o = 0; o < a.length; o++) if (r = a[o], r.getAttribute("content") === (n.content == null ? null : "" + n.content) && r.getAttribute("name") === (n.name == null ? null : n.name) && r.getAttribute("property") === (n.property == null ? null : n.property) && r.getAttribute("http-equiv") === (n.httpEquiv == null ? null : n.httpEquiv) && r.getAttribute("charset") === (n.charSet == null ? null : n.charSet)) {
														a.splice(o, 1);
														break t;
													}
												}
												r = i.createElement(t), np(r, t, n), i.head.appendChild(r);
												break;
											default: throw Error(s(468, t));
										}
										r[pt] = e, Dt(r), t = r;
									}
									e.stateNode = t;
								}
							} else Yl || Km(a, e.type, e.stateNode);
						} else e.stateNode = Bm(a, n, e.memoizedProps);
					} else i === n ? n === null && e.stateNode !== null && wl(e, e.memoizedProps, r.memoizedProps) : (i === null ? (t = r.stateNode, t === null || Xl || t.parentNode.removeChild(t)) : i.count--, n === null ? Yl || Km(a, e.type, e.stateNode) : Bm(a, n, e.memoizedProps));
				}
				break;
			case 27:
				bu(t, e, n), Cu(e), i & 512 && (Xl || r === null || _l(r, r.return)), r !== null && i & 4 && wl(e, e.memoizedProps, r.memoizedProps);
				break;
			case 5:
				if (a = Zl, Zl = !1, bu(t, e, n), Zl = a, Cu(e), i & 512 && (Xl || r === null || _l(r, r.return)), e.flags & 32) {
					t = e.stateNode;
					try {
						Zt(t, ""), X = !0;
					} catch (t) {
						df(e, e.return, t);
					}
				}
				i & 4 && e.stateNode != null && (t = e.memoizedProps, wl(e, t, r === null ? t : r.memoizedProps)), i & 1024 && (Ql = !0);
				break;
			case 6:
				if (bu(t, e, n), Cu(e), i & 4) {
					if (e.stateNode === null) throw Error(s(162));
					t = e.memoizedProps, n = e.stateNode;
					try {
						n.nodeValue = t, X = !0;
					} catch (t) {
						df(e, e.return, t);
					}
				}
				break;
			case 3:
				if (X = !1, Wm = null, a = xu, xu = bm(t.containerInfo), bu(t, e, n), xu = a, Cu(e), i & 4 && r !== null && r.memoizedState.isDehydrated) try {
					Hh(t.containerInfo);
				} catch (t) {
					df(e, e.return, t);
				}
				Ql && (Ql = !1, wu(e)), X = !1;
				break;
			case 4:
				i = Zl, Zl = Yl, r = Ft(), a = xu, xu = bm(e.stateNode.containerInfo), bu(t, e, n), Cu(e), xu = a, X && nu && (ru = !0), X = r, Zl = i;
				break;
			case 12:
				bu(t, e, n), Cu(e);
				break;
			case 31:
				bu(t, e, n), Cu(e), i & 4 && (t = e.updateQueue, t !== null && (e.updateQueue = null, yu(e, t)));
				break;
			case 13:
				bu(t, e, n), Cu(e), e.child.flags & 8192 && e.memoizedState !== null != (r !== null && r.memoizedState !== null) && (dd = Le()), i & 4 && (t = e.updateQueue, t !== null && (e.updateQueue = null, yu(e, t)));
				break;
			case 22:
				a = e.memoizedState !== null, o = r !== null && r.memoizedState !== null;
				var c = Yl, l = Xl, u = Zl;
				Yl = c || a, Zl = u || a, Xl = l || o, bu(t, e, n), Xl = l, Zl = u, Yl = c, Cu(e), i & 8192 && (t = e.stateNode, t._visibility = a ? t._visibility & -2 : t._visibility | 1, !a || r === null || o || Yl || Xl || (t = o || Xl, n = Yl, r = Xl, Yl = a || Yl, Xl = t, Ou(e, 2), Yl = n, Xl = r), !a && Zl || cu(e, a)), i & 4 && (t = e.updateQueue, t !== null && (n = t.retryQueue, n !== null && (t.retryQueue = null, yu(e, n))));
				break;
			case 19:
				bu(t, e, n), Cu(e), i & 4 && (t = e.updateQueue, t !== null && (e.updateQueue = null, yu(e, t)));
				break;
			case 30:
				i & 512 && (Xl || r === null || _l(r, r.return)), i = Ft(), a = nu, o = (n & 335544064) === n, c = e.memoizedProps, nu = o && si(c.default, c.update) !== "none", bu(t, e, n), Cu(e), o && r !== null && X && (e.flags |= 4), nu = a, X = i;
				break;
			case 21: break;
			case 7: i & 512 && (Xl || r === null || _l(r, r.return)), r && r.stateNode !== null && (r.stateNode._fragmentFiber = e);
			default: bu(t, e, n), Cu(e);
		}
	}
	function Cu(e) {
		var t = e.flags;
		if (t & 2) {
			try {
				for (var n, r = e.return; r !== null;) {
					if (Tl(r)) {
						n = r;
						break;
					}
					r = r.return;
				}
				r = null;
				for (var i = e.return; i !== null;) {
					if (Sl(i)) {
						var a = i.stateNode;
						r === null ? r = [a] : r.push(a);
					}
					if (xl(i)) break;
					i = i.return;
				}
				var o = r;
				if (n == null) throw Error(s(160));
				switch (n.tag) {
					case 27:
						var c = n.stateNode;
						Ol(e, El(e), c, o);
						break;
					case 5:
						var l = n.stateNode;
						n.flags & 32 && (Zt(l, ""), n.flags &= -33), Ol(e, El(e), l, o);
						break;
					case 3:
					case 4:
						var u = n.stateNode.containerInfo;
						Dl(e, El(e), u, o);
						break;
					default: throw Error(s(161));
				}
			} catch (t) {
				df(e, e.return, t);
			}
			e.flags &= -3;
		}
		t & 4096 && (e.flags &= -4097);
	}
	function wu(e) {
		if (e.subtreeFlags & 1024) for (e = e.child; e !== null;) {
			var t = e;
			wu(t), t.tag === 5 && t.flags & 1024 && (t = t.stateNode, gh = !0, t.reset(), gh = !1), e = e.sibling;
		}
	}
	function Tu(e, t) {
		if (t.subtreeFlags & 9270) for (t = t.child; t !== null;) Eu(t, e), t = t.sibling;
		else Jl(t, !1);
	}
	function Eu(e, t) {
		var n = e.alternate;
		if (n === null) Bl(e, !1);
		else switch (e.tag) {
			case 3:
				if (iu = tu = !1, Pl(), Tu(t, e), !tu && !ru) {
					if (e = Nl, e !== null) for (var r = 0; r < e.length; r += 3) {
						n = e[r];
						var i = e[r + 1];
						Ep(n, e[r + 2]), n = n.ownerDocument.documentElement, n !== null && n.animate({
							opacity: [0, 0],
							pointerEvents: ["none", "none"]
						}, {
							duration: 0,
							fill: "forwards",
							pseudoElement: "::view-transition-group(" + i + ")"
						});
					}
					e = t.containerInfo, e = e.nodeType === 9 ? e.documentElement : e.ownerDocument.documentElement, e !== null && e.style.viewTransitionName === "" && (e.style.viewTransitionName = "none", e.animate({
						opacity: [0, 0],
						pointerEvents: ["none", "none"]
					}, {
						duration: 0,
						fill: "forwards",
						pseudoElement: "::view-transition-group(root)"
					}), e.animate({
						width: [0, 0],
						height: [0, 0]
					}, {
						duration: 0,
						fill: "forwards",
						pseudoElement: "::view-transition"
					})), iu = !0;
				}
				Nl = null;
				break;
			case 5:
				Tu(t, e);
				break;
			case 4:
				r = tu, tu = !1, Tu(t, e), tu && (ru = !0), tu = r;
				break;
			case 22:
				e.memoizedState === null && (n.memoizedState === null ? Tu(t, e) : Bl(e, !1));
				break;
			case 30:
				r = tu, i = Pl(), tu = !1, Tu(t, e), tu && (e.flags |= 4);
				var a = e.memoizedProps, o = e.stateNode;
				t = ai(a, o), o = ai(n.memoizedProps, o);
				var s = si(a.default, a.update);
				s === "none" ? t = !1 : (a = n.memoizedState, n.memoizedState = null, n = e.child, Fl = 0, t = ql(e, n, t, o, s, a, !0), Fl !== (a === null ? 0 : a.length) && (e.flags |= 32)), e.flags & 4 && t ? (Ad(e, e.memoizedProps.onUpdate), Nl = i) : i !== null && (i.push.apply(i, Nl), Nl = i), tu = e.flags & 32 ? !0 : r;
				break;
			default: Tu(t, e);
		}
	}
	function Du(e, t) {
		if (t.subtreeFlags & 8772) for (t = t.child; t !== null;) su(e, t.alternate, t), t = t.sibling;
	}
	function Ou(e, t) {
		for (e = e.child; e !== null;) {
			var n = e, r = t;
			switch (n.tag) {
				case 0:
				case 11:
				case 14:
				case 15:
					pl(4, n, n.return), Ou(n, r);
					break;
				case 1:
					_l(n, n.return);
					var i = n.stateNode;
					typeof i.componentWillUnmount == "function" && hl(n, n.return, i), Ou(n, r);
					break;
				case 27: r & 2 && gm(n.stateNode, n.type, n.memoizedProps);
				case 5:
					_l(n, n.return), n.tag !== 5 && n.tag !== 27 || bl(n), Ou(n, r);
					break;
				case 6:
					bl(n);
					break;
				case 26:
					_l(n, n.return), i = n.stateNode, n.memoizedState !== null || i === null || Xl || i.parentNode.removeChild(i), Ou(n, r);
					break;
				case 22:
					n.memoizedState === null && Ou(n, r);
					break;
				case 30:
					_l(n, n.return), Ou(n, r);
					break;
				case 7: _l(n, n.return);
				default: Ou(n, r);
			}
			e = e.sibling;
		}
	}
	function ku(e, t, n) {
		for (n = t.subtreeFlags & 8772 ? n : n & -2, t = t.child; t !== null;) {
			var r = t.alternate, i = e, a = t, o = a.flags, s = !!(n & 1);
			switch (a.tag) {
				case 0:
				case 11:
				case 15:
					ku(i, a, n), fl(4, a);
					break;
				case 1:
					if (ku(i, a, n), r = a, i = r.stateNode, typeof i.componentDidMount == "function") try {
						i.componentDidMount();
					} catch (e) {
						df(r, r.return, e);
					}
					if (r = a, i = r.updateQueue, i !== null) {
						var c = r.stateNode;
						try {
							var l = i.shared.hiddenCallbacks;
							if (l !== null) for (i.shared.hiddenCallbacks = null, i = 0; i < l.length; i++) fo(l[i], c);
						} catch (e) {
							df(r, r.return, e);
						}
					}
					s && o & 64 && ml(a), gl(a, a.return);
					break;
				case 27: n & 2 && kl(a);
				case 5:
					a.tag !== 5 && a.tag !== 27 || yl(a), ku(i, a, n), s && r === null && o & 4 && Cl(a), gl(a, a.return);
					break;
				case 6:
					yl(a);
					break;
				case 26:
					c = a.stateNode, a.memoizedState !== null || c === null || Yl || Km(bm(c.ownerDocument), a.type, c), ku(i, a, n), s && r === null && o & 4 && Cl(a), gl(a, a.return);
					break;
				case 12:
					ku(i, a, n);
					break;
				case 31:
					ku(i, a, n), s && o & 4 && gu(i, a);
					break;
				case 13:
					ku(i, a, n), s && o & 4 && _u(i, a);
					break;
				case 22:
					a.memoizedState === null && ku(i, a, n), gl(a, a.return);
					break;
				case 30:
					ku(i, a, n), gl(a, a.return);
					break;
				case 7: gl(a, a.return);
				default: ku(i, a, n);
			}
			t = t.sibling;
		}
	}
	function Au(e, t) {
		var n = null;
		e !== null && e.memoizedState !== null && e.memoizedState.cachePool !== null && (n = e.memoizedState.cachePool.pool), e = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (e = t.memoizedState.cachePool.pool), e !== n && (e != null && e.refCount++, n != null && xa(n));
	}
	function ju(e, t) {
		e = null, t.alternate !== null && (e = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== e && (t.refCount++, e != null && xa(e));
	}
	function Mu(e, t, n, r) {
		var i = (n & 335544064) === n;
		if (t.subtreeFlags & (i ? 10262 : 10256)) for (t = t.child; t !== null;) Nu(e, t, n, r), t = t.sibling;
		else i && Kl(t);
	}
	function Nu(e, t, n, r) {
		var i = (n & 335544064) === n;
		i && t.alternate === null && t.return !== null && t.return.alternate !== null && Gl(t);
		var a = t.flags;
		switch (t.tag) {
			case 0:
			case 11:
			case 15:
				Mu(e, t, n, r), a & 2048 && fl(9, t);
				break;
			case 1:
				Mu(e, t, n, r);
				break;
			case 3:
				Mu(e, t, n, r), i && iu && (e = e.containerInfo, e = e.nodeType === 9 ? e.body : e.nodeName === "HTML" ? e.ownerDocument.body : e, e.style.viewTransitionName === "root" && (e.style.viewTransitionName = ""), e = e.ownerDocument.documentElement, e !== null && e.style.viewTransitionName === "none" && (e.style.viewTransitionName = "")), a & 2048 && (a = null, t.alternate !== null && (a = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== a && (t.refCount++, a != null && xa(a)));
				break;
			case 12:
				if (a & 2048) {
					Mu(e, t, n, r), a = t.stateNode;
					try {
						var o = t.memoizedProps, s = o.id, c = o.onPostCommit;
						typeof c == "function" && c(s, t.alternate === null ? "mount" : "update", a.passiveEffectDuration, -0);
					} catch (e) {
						df(t, t.return, e);
					}
				} else Mu(e, t, n, r);
				break;
			case 31:
			case 13:
				Mu(e, t, n, r);
				break;
			case 23: break;
			case 22:
				o = t.stateNode, s = t.alternate, t.memoizedState === null ? (i && s !== null && s.memoizedState !== null && Gl(t), o._visibility & 2 ? Mu(e, t, n, r) : (o._visibility |= 2, Pu(e, t, n, r, !!(t.subtreeFlags & 10256) || !1))) : (i && s !== null && s.memoizedState === null && Gl(s), o._visibility & 2 ? Mu(e, t, n, r) : Fu(e, t)), a & 2048 && Au(s, t);
				break;
			case 24:
				Mu(e, t, n, r), a & 2048 && ju(t.alternate, t);
				break;
			case 30:
				i && (a = t.alternate, a !== null && (Rl(a.child, !0), Rl(t.child, !0))), Mu(e, t, n, r);
				break;
			default: Mu(e, t, n, r);
		}
	}
	function Pu(e, t, n, r, i) {
		for (i &&= !!(t.subtreeFlags & 10256) || !1, t = t.child; t !== null;) {
			var a = e, o = t, s = n, c = r, l = o.flags;
			switch (o.tag) {
				case 0:
				case 11:
				case 15:
					Pu(a, o, s, c, i), fl(8, o);
					break;
				case 23: break;
				case 22:
					var u = o.stateNode;
					o.memoizedState === null ? (u._visibility |= 2, Pu(a, o, s, c, i)) : u._visibility & 2 ? Pu(a, o, s, c, i) : Fu(a, o), i && l & 2048 && Au(o.alternate, o);
					break;
				case 24:
					Pu(a, o, s, c, i), i && l & 2048 && ju(o.alternate, o);
					break;
				default: Pu(a, o, s, c, i);
			}
			t = t.sibling;
		}
	}
	function Fu(e, t) {
		if (t.subtreeFlags & 10256) for (t = t.child; t !== null;) {
			var n = e, r = t, i = r.flags;
			switch (r.tag) {
				case 22:
					Fu(n, r), i & 2048 && Au(r.alternate, r);
					break;
				case 24:
					Fu(n, r), i & 2048 && ju(r.alternate, r);
					break;
				default: Fu(n, r);
			}
			t = t.sibling;
		}
	}
	var Iu = 8192;
	function Lu(e, t, n) {
		if (e.subtreeFlags & Iu) for (e = e.child; e !== null;) Ru(e, t, n), e = e.sibling;
	}
	function Ru(e, t, n) {
		switch (e.tag) {
			case 26:
				Lu(e, t, n), e.flags & Iu && (e.memoizedState === null ? (e = e.stateNode, (t & 335544128) === t && Zm(n, e)) : Qm(n, xu, e.memoizedState, e.memoizedProps));
				break;
			case 5:
				Lu(e, t, n), e.flags & Iu && (e = e.stateNode, (t & 335544128) === t && Zm(n, e));
				break;
			case 3:
			case 4:
				var r = xu;
				xu = bm(e.stateNode.containerInfo), Lu(e, t, n), xu = r;
				break;
			case 22:
				e.memoizedState === null && (r = e.alternate, r !== null && r.memoizedState !== null ? (r = Iu, Iu = 16777216, Lu(e, t, n), Iu = r) : Lu(e, t, n));
				break;
			case 30:
				if ((e.flags & Iu) !== 0 && (r = e.memoizedProps.name, r != null && r !== "auto")) {
					var i = e.stateNode;
					i.paired = null, jl === null && (jl = /* @__PURE__ */ new Map()), jl.set(r, i);
				}
				Lu(e, t, n);
				break;
			default: Lu(e, t, n);
		}
	}
	function zu(e) {
		var t = e.alternate;
		if (t !== null && (e = t.child, e !== null)) {
			t.child = null;
			do
				t = e.sibling, e.sibling = null, e = t;
			while (e !== null);
		}
	}
	function Bu(e) {
		var t = e.deletions;
		if (e.flags & 16) {
			if (t !== null) for (var n = 0; n < t.length; n++) {
				var r = t[n];
				eu = r, Uu(r, e);
			}
			zu(e);
		}
		if (e.subtreeFlags & 10256) for (e = e.child; e !== null;) Vu(e), e = e.sibling;
	}
	function Vu(e) {
		switch (e.tag) {
			case 0:
			case 11:
			case 15:
				Bu(e), e.flags & 2048 && pl(9, e, e.return);
				break;
			case 3:
			case 12:
				Bu(e);
				break;
			case 22:
				var t = e.stateNode;
				e.memoizedState !== null && t._visibility & 2 && (e.return === null || e.return.tag !== 13) ? (t._visibility &= -3, Hu(e)) : Bu(e);
				break;
			default: Bu(e);
		}
	}
	function Hu(e) {
		var t = e.deletions;
		if (e.flags & 16) {
			if (t !== null) for (var n = 0; n < t.length; n++) {
				var r = t[n];
				eu = r, Uu(r, e);
			}
			zu(e);
		}
		for (e = e.child; e !== null;) {
			switch (t = e, t.tag) {
				case 0:
				case 11:
				case 15:
					pl(8, t, t.return), Hu(t);
					break;
				case 22:
					n = t.stateNode, n._visibility & 2 && (n._visibility &= -3, Hu(t));
					break;
				default: Hu(t);
			}
			e = e.sibling;
		}
	}
	function Uu(e, t) {
		for (; eu !== null;) {
			var n = eu;
			switch (n.tag) {
				case 0:
				case 11:
				case 15:
					pl(8, n, t);
					break;
				case 23:
				case 22:
					if (n.memoizedState !== null && n.memoizedState.cachePool !== null) {
						var r = n.memoizedState.cachePool.pool;
						r != null && r.refCount++;
					}
					break;
				case 24: xa(n.memoizedState.cache);
			}
			if (r = n.child, r !== null) r.return = n, eu = r;
			else for (n = e; eu !== null;) {
				r = eu;
				var i = r.sibling, a = r.return;
				if (du(r), r === n) {
					eu = null;
					break;
				}
				if (i !== null) {
					i.return = a, eu = i;
					break;
				}
				eu = a;
			}
		}
	}
	var Wu = {
		getCacheForType: function(e) {
			var t = pa(ya), n = t.data.get(e);
			return n === void 0 && (n = e(), t.data.set(e, n)), n;
		},
		cacheSignal: function() {
			return pa(ya).controller.signal;
		}
	}, Gu = typeof WeakMap == "function" ? WeakMap : Map, Ku = 0, qu = null, Ju = null, Yu = 0, Xu = 0, Zu = null, Qu = !1, $u = !1, ed = !1, td = 0, nd = 0, rd = 0, id = 0, ad = 0, od = 0, sd = 0, cd = null, ld = null, ud = !1, dd = 0, fd = 0, pd = 1e400, md = null, hd = null, gd = 0, _d = null, vd = null, yd = 0, bd = 0, xd = null, Sd = null, Cd = null, wd = null, Td = null, Ed = 0, Dd = null;
	function Od() {
		return Ku & 2 && Yu !== 0 ? Yu & -Yu : L.T === null ? ut() : Mf();
	}
	function kd() {
		if (od === 0) {
			if (!(Yu & 536870912) || Q) {
				var e = Ze;
				Ze <<= 1, !(Ze & 3932160) && (Ze = 262144), od = e;
			} else od = 536870912;
		}
		return e = yo.current, e !== null && (e.flags |= 32), od;
	}
	function Ad(e, t) {
		if (t != null) {
			var n = e.stateNode, r = n.ref;
			r === null && (r = n.ref = Pp(ai(e.memoizedProps, n))), wd === null && (wd = []), wd.push(t.bind(null, r));
		}
	}
	function jd(e, t, n) {
		(e === qu && (Xu === 2 || Xu === 9) || e.cancelPendingCommit !== null) && (Rd(e, 0), Fd(e, Yu, od, !1)), it(e, n), Ku & 2 && e === qu || (e === qu && (!(Ku & 2) && (id |= n), nd === 4 && Fd(e, Yu, od, !1)), wf(e));
	}
	function Md(e, t, n) {
		if (Ku & 6) throw Error(s(327));
		var r = !n && !(t & 127) && (t & e.expiredLanes) === 0 || et(e, t), i = r ? Kd(e, t) : Wd(e, t, !0), a = r;
		do {
			if (i === 0) {
				$u && !r && Fd(e, t, 0, !1);
				break;
			}
			if (n = e.current.alternate, a && !Pd(n)) i = Wd(e, t, !1), a = !1;
			else {
				if (i === 2) {
					if (a = t, e.errorRecoveryDisabledLanes & a) var o = 0;
					else o = e.pendingLanes & -536870913, o = o === 0 ? o & 536870912 ? 536870912 : 0 : o;
					if (o !== 0) {
						t = o;
						e: {
							var c = e;
							i = cd;
							var l = c.current.memoizedState.isDehydrated;
							if (l && (Rd(c, o).flags |= 256), o = Wd(c, o, !1), o !== 2 && o !== 6) {
								if (ed && !l) {
									c.errorRecoveryDisabledLanes |= a, id |= a, i = 4;
									break e;
								}
								a = ld, ld = i, a !== null && (ld === null ? ld = a : ld.push.apply(ld, a));
							}
							i = o;
						}
						if (a = !1, i !== 2) continue;
					}
				}
				if (i === 1) {
					Rd(e, 0), Fd(e, t, 0, !0);
					break;
				}
				e: {
					switch (r = e, a = i, a) {
						case 0:
						case 1: throw Error(s(345));
						case 4: if ((t & 4194048) !== t && (t & 62914560) !== t) break;
						case 6:
							Fd(r, t, od, !Qu);
							break e;
						case 2:
							ld = null;
							break;
						case 3:
						case 5: break;
						default: throw Error(s(329));
					}
					if ((t & 62914560) === t && (i = dd + 300 - Le(), 10 < i)) {
						if (Fd(r, t, od, !Qu), G(r, 0, !0) !== 0) break e;
						yd = t, r.timeoutHandle = gp(Nd.bind(null, r, n, ld, md, ud, t, od, id, sd, Qu, a, "Throttled", -0, 0), i);
						break e;
					}
					Nd(r, n, ld, md, ud, t, od, id, sd, Qu, a, null, -0, 0);
				}
				break;
			}
		} while (1);
		wf(e);
	}
	function Nd(e, t, n, r, i, a, o, s, c, l, u, d, f, p) {
		e.timeoutHandle = -1;
		var m = t.subtreeFlags, h = (a & 335544064) === a;
		d = null, (h || m & 8192 || (m & 16785408) == 16785408) && (d = {
			stylesheets: null,
			count: 0,
			imgCount: 0,
			imgBytes: 0,
			suspenseyImages: [],
			waitingForImages: !0,
			waitingForViewTransition: !1,
			unsuspend: on
		}, jl = null, Ru(t, a, d), h && (m = d, h = e.containerInfo, h = (h.nodeType === 9 ? h : h.ownerDocument).__reactViewTransition, h != null && (m.count++, m.waitingForViewTransition = !0, m = nh.bind(m), h.finished.then(m, m))), m = (a & 62914560) === a ? dd - Le() : (a & 4194048) === a ? fd - Le() : 0, m = eh(d, m), m !== null) ? (yd = a, e.cancelPendingCommit = m($d.bind(null, e, t, a, n, r, i, o, s, c, l, u, d, null, f, p)), Fd(e, a, o, !l)) : $d(e, t, a, n, r, i, o, s, c, l, u, d);
	}
	function Pd(e) {
		for (var t = e;;) {
			var n = t.tag;
			if ((n === 0 || n === 11 || n === 15) && t.flags & 16384 && (n = t.updateQueue, n !== null && (n = n.stores, n !== null))) for (var r = 0; r < n.length; r++) {
				var i = n[r], a = i.getSnapshot;
				i = i.value;
				try {
					if (!kr(a(), i)) return !1;
				} catch {
					return !1;
				}
			}
			if (n = t.child, t.subtreeFlags & 16384 && n !== null) n.return = t, t = n;
			else {
				if (t === e) break;
				for (; t.sibling === null;) {
					if (t.return === null || t.return === e) return !0;
					t = t.return;
				}
				t.sibling.return = t.return, t = t.sibling;
			}
		}
		return !0;
	}
	function Fd(e, t, n, r) {
		t = K(e, t), t &= ~ad, t &= ~id, e.suspendedLanes |= t, e.pingedLanes &= ~t, r && (e.warmLanes |= t), r = e.expirationTimes;
		for (var i = t; 0 < i;) {
			var a = 31 - U(i), o = 1 << a;
			r[a] = -1, i &= ~o;
		}
		n !== 0 && ot(e, n, t);
	}
	function Id() {
		return Ku & 6 ? !0 : (Tf(0, !1), !1);
	}
	function Ld() {
		if (Ju !== null) {
			if (Xu === 0) var e = Ju.return;
			else e = Ju, aa = ia = null, Jo(e), qa = null, Ja = 0, e = Ju;
			for (; e !== null;) dl(e.alternate, e), e = e.return;
			Ju = null;
		}
	}
	function Rd(e, t) {
		var n = e.timeoutHandle;
		return n !== -1 && (e.timeoutHandle = -1, _p(n)), n = e.cancelPendingCommit, n !== null && (e.cancelPendingCommit = null, n()), yd = 0, Ld(), qu = e, Ju = n = Si(e.current, null), Yu = t, Xu = 0, Zu = null, Qu = !1, $u = et(e, t), ed = !1, sd = od = ad = id = rd = nd = 0, ld = cd = null, ud = !1, td = K(e, t), fi(), n;
	}
	function zd(e, t) {
		$ = null, L.H = ic, t === La || t === za ? (t = Ga(), Xu = 3) : t === Ra ? (t = Ga(), Xu = 4) : Xu = t === Sc ? 8 : typeof t == "object" && t && typeof t.then == "function" ? 6 : 1, Zu = t, Ju === null && (nd = 1, gc(e, Ai(t, e.current)));
	}
	function Bd() {
		var e = yo.current;
		return e === null ? !0 : (Yu & 4194048) === Yu ? bo === null : (Yu & 62914560) === Yu || Yu & 536870912 ? e === bo : !1;
	}
	function Vd() {
		var e = L.H;
		return L.H = ic, e === null ? ic : e;
	}
	function Hd() {
		var e = L.A;
		return L.A = Wu, e;
	}
	function Ud() {
		nd = 4, Qu || (Yu & 4194048) !== Yu && yo.current !== null || ($u = !0), !(rd & 0x7ffffff) && !(id & 0x7ffffff) || qu === null || Fd(qu, Yu, od, !1);
	}
	function Wd(e, t, n) {
		var r = Ku;
		Ku |= 2;
		var i = Vd(), a = Hd();
		(qu !== e || Yu !== t) && (md = null, Rd(e, t)), t = !1;
		var o = nd;
		e: do
			try {
				if (Xu !== 0 && Ju !== null) {
					var s = Ju, c = Zu;
					switch (Xu) {
						case 8:
							Ld(), o = 6;
							break e;
						case 3:
						case 2:
						case 9:
						case 6:
							yo.current === null && (t = !0);
							var l = Xu;
							if (Xu = 0, Zu = null, Xd(e, s, c, l), n && $u) {
								o = 0;
								break e;
							}
							break;
						default: l = Xu, Xu = 0, Zu = null, Xd(e, s, c, l);
					}
				}
				Gd(), o = nd;
				break;
			} catch (t) {
				zd(e, t);
			}
		while (1);
		return t && e.shellSuspendCounter++, aa = ia = null, Ku = r, L.H = i, L.A = a, Ju === null && (qu = null, Yu = 0, fi()), o;
	}
	function Gd() {
		for (; Ju !== null;) Jd(Ju);
	}
	function Kd(e, t) {
		var n = Ku;
		Ku |= 2;
		var r = Vd(), i = Hd();
		qu !== e || Yu !== t ? (md = null, pd = Le() + 500, Rd(e, t)) : $u = et(e, t);
		e: do
			try {
				if (Xu !== 0 && Ju !== null) {
					t = Ju;
					var a = Zu;
					t: switch (Xu) {
						case 1:
							Xu = 0, Zu = null, Xd(e, t, a, 1);
							break;
						case 2:
						case 9:
							if (Va(a)) {
								Xu = 0, Zu = null, Yd(t);
								break;
							}
							t = function() {
								Xu !== 2 && Xu !== 9 || qu !== e || (Xu = 7), wf(e);
							}, a.then(t, t);
							break e;
						case 3:
							Xu = 7;
							break e;
						case 4:
							Xu = 5;
							break e;
						case 7:
							Va(a) ? (Xu = 0, Zu = null, Yd(t)) : (Xu = 0, Zu = null, Xd(e, t, a, 7));
							break;
						case 5:
							var o = null;
							switch (Ju.tag) {
								case 26: o = Ju.memoizedState;
								case 5:
								case 27:
									var c = Ju;
									if (o ? Ym(o) : c.stateNode.complete) {
										Xu = 0, Zu = null;
										var l = c.sibling;
										if (l !== null) Ju = l;
										else {
											var u = c.return;
											u === null ? Ju = null : (Ju = u, Zd(u));
										}
										break t;
									}
							}
							Xu = 0, Zu = null, Xd(e, t, a, 5);
							break;
						case 6:
							Xu = 0, Zu = null, Xd(e, t, a, 6);
							break;
						case 8:
							Ld(), nd = 6;
							break e;
						default: throw Error(s(462));
					}
				}
				qd();
				break;
			} catch (t) {
				zd(e, t);
			}
		while (1);
		return aa = ia = null, L.H = r, L.A = i, Ku = n, Ju === null ? (qu = null, Yu = 0, fi(), nd) : 0;
	}
	function qd() {
		for (; Ju !== null && !Fe();) Jd(Ju);
	}
	function Jd(e) {
		var t = nl(e.alternate, e, td);
		e.memoizedProps = e.pendingProps, t === null ? Zd(e) : Ju = t;
	}
	function Yd(e) {
		var t = e, n = t.alternate;
		switch (t.tag) {
			case 15:
			case 0:
				t = Ic(n, t, t.pendingProps, t.type, void 0, Yu);
				break;
			case 11:
				t = Ic(n, t, t.pendingProps, t.type.render, t.ref, Yu);
				break;
			case 5:
				Jo(t);
				var r = t;
				r === Gi && (Q ? (Qi(r), r.tag === 5 && r.stateNode != null && (Ki = r.stateNode)) : (Qi(r), Q = !0));
			default: dl(n, t), t = Ju = Ci(t, td), t = nl(n, t, td);
		}
		e.memoizedProps = e.pendingProps, t === null ? Zd(e) : Ju = t;
	}
	function Xd(e, t, n, r) {
		aa = ia = null, Jo(t), qa = null, Ja = 0;
		var i = t.return;
		try {
			if (xc(e, i, t, n, Yu)) {
				nd = 1, gc(e, Ai(n, e.current)), Ju = null;
				return;
			}
		} catch (t) {
			if (i !== null) throw Ju = i, t;
			nd = 1, gc(e, Ai(n, e.current)), Ju = null;
			return;
		}
		t.flags & 32768 ? (Q || r === 1 ? e = !0 : $u || Yu & 536870912 ? e = !1 : (Qu = e = !0, (r === 2 || r === 9 || r === 3 || r === 6) && (r = yo.current, r !== null && r.tag === 13 && (r.flags |= 16384))), Qd(t, e)) : Zd(t);
	}
	function Zd(e) {
		var t = e;
		do {
			if (t.flags & 32768) {
				Qd(t, Qu);
				return;
			}
			e = t.return;
			var n = ll(t.alternate, t, td);
			if (n !== null) {
				Ju = n;
				return;
			}
			if (t = t.sibling, t !== null) {
				Ju = t;
				return;
			}
			Ju = t = e;
		} while (t !== null);
		nd === 0 && (nd = 5);
	}
	function Qd(e, t) {
		do {
			var n = ul(e.alternate, e);
			if (n !== null) {
				n.flags &= 32767, Ju = n;
				return;
			}
			if (n = e.return, n !== null && (n.flags |= 32768, n.subtreeFlags = 0, n.deletions = null), !t && (e = e.sibling, e !== null)) {
				Ju = e;
				return;
			}
			Ju = e = n;
		} while (e !== null);
		nd = 6, Ju = null;
	}
	function $d(e, t, n, r, i, a, o, c, l, u, d, f) {
		e.cancelPendingCommit = null;
		do
			cf();
		while (gd !== 0);
		if (Ku & 6) throw Error(s(327));
		if (t !== null) {
			if (t === e.current) throw Error(s(177));
			e === qu && (Ju = qu = null, Yu = 0), vd = t, _d = e, yd = n, xd = i, Sd = r, ef(e, t, n, o, c, l, f);
		}
	}
	function ef(e, t, n, r, i, a, o) {
		var s = t.lanes | t.childLanes;
		if (bd = s, s |= di, at(e, n, s, r, i, a), wd = null, (n & 335544064) === n ? (Td = wa(e), r = 10262) : (Td = null, r = 10256), (t.subtreeFlags & r) !== 0 || (t.flags & r) !== 0 ? (e.callbackNode = null, e.callbackPriority = 0, _f(Be, function() {
			return lf(), null;
		})) : (e.callbackNode = null, e.callbackPriority = 0), Al = !1, r = !!(t.flags & 13878), t.subtreeFlags & 13878 || r) {
			r = L.T, L.T = null, i = R.p, R.p = 2, a = Ku, Ku |= 4;
			try {
				au(e, t, n);
			} finally {
				Ku = a, R.p = i, L.T = r;
			}
		}
		gd = 1, Al ? Cd = Mp(o, e.containerInfo, Td, rf, af, nf, of, lf, tf, null, null) : (rf(), af(), of());
	}
	function tf(e) {
		gd !== 0 && (0, _d.onRecoverableError)(e, { componentStack: null });
	}
	function nf() {
		gd === 3 && (gd = 0, Eu(vd, _d), gd = 4);
	}
	function rf() {
		if (gd === 1) {
			gd = 0;
			var e = _d, t = vd, n = yd, r = !!(t.flags & 13878);
			if (t.subtreeFlags & 13878 || r) {
				r = L.T, L.T = null;
				var i = R.p;
				R.p = 2;
				var a = Ku;
				Ku |= 4;
				try {
					nu = ru = !1, Su(t, e, n), n = cp;
					var o = Fr(e.containerInfo), s = n.focusedElem, c = n.selectionRange;
					if (o !== s && s && s.ownerDocument && Pr(s.ownerDocument.documentElement, s)) {
						if (c !== null && Ir(s)) {
							var l = c.start, u = c.end;
							if (u === void 0 && (u = l), "selectionStart" in s) s.selectionStart = l, s.selectionEnd = Math.min(u, s.value.length);
							else {
								var d = s.ownerDocument || document, f = d && d.defaultView || window;
								if (f.getSelection) {
									var p = f.getSelection(), m = s.textContent.length, h = Math.min(c.start, m), g = c.end === void 0 ? h : Math.min(c.end, m);
									!p.extend && h > g && (o = g, g = h, h = o);
									var _ = Nr(s, h), v = Nr(s, g);
									if (_ && v && (p.rangeCount !== 1 || p.anchorNode !== _.node || p.anchorOffset !== _.offset || p.focusNode !== v.node || p.focusOffset !== v.offset)) {
										var y = d.createRange();
										y.setStart(_.node, _.offset), p.removeAllRanges(), h > g ? (p.addRange(y), p.extend(v.node, v.offset)) : (y.setEnd(v.node, v.offset), p.addRange(y));
									}
								}
							}
						}
						for (d = [], p = s; p = p.parentNode;) p.nodeType === 1 && d.push({
							element: p,
							left: p.scrollLeft,
							top: p.scrollTop
						});
						for (typeof s.focus == "function" && s.focus(), s = 0; s < d.length; s++) {
							var b = d[s];
							b.element.scrollLeft = b.left, b.element.scrollTop = b.top;
						}
					}
					gh = !!sp, cp = sp = null;
				} finally {
					Ku = a, R.p = i, L.T = r;
				}
			}
			e.current = t, gd = 2;
		}
	}
	function af() {
		if (gd === 2) {
			gd = 0;
			var e = _d, t = vd, n = !!(t.flags & 8772);
			if (t.subtreeFlags & 8772 || n) {
				n = L.T, L.T = null;
				var r = R.p;
				R.p = 2;
				var i = Ku;
				Ku |= 4;
				try {
					su(e, t.alternate, t);
				} finally {
					Ku = i, R.p = r, L.T = n;
				}
			}
			gd = 3;
		}
	}
	function of() {
		if (gd === 4 || gd === 3) {
			gd = 0;
			var e = Cd;
			Cd = null, Ie();
			var t = _d, n = vd, r = yd, i = Sd, a = (r & 335544064) === r ? 10262 : 10256;
			if ((n.subtreeFlags & a) !== 0 || (n.flags & a) !== 0 ? gd = 5 : (gd = 0, vd = _d = null, sf(t, t.pendingLanes)), a = t.pendingLanes, a === 0 && (hd = null), lt(r), n = n.stateNode, Ke && typeof Ke.onCommitFiberRoot == "function") try {
				Ke.onCommitFiberRoot(Ge, n, void 0, (n.current.flags & 128) == 128);
			} catch {}
			if (i !== null) {
				n = L.T, a = R.p, R.p = 2, L.T = null;
				try {
					for (var o = t.onRecoverableError, s = 0; s < i.length; s++) {
						var c = i[s];
						o(c.value, { componentStack: c.stack });
					}
				} finally {
					L.T = n, R.p = a;
				}
			}
			if (i = wd, o = Td, Td = null, i !== null && (wd = null, o === null && (o = []), e !== null)) for (c = 0; c < i.length; c++) n = (0, i[c])(o), n !== void 0 && e.finished.finally(n);
			yd & 3 && cf(), wf(t), a = t.pendingLanes, r & 261930 && a & 42 ? t === Dd ? Ed++ : (Ed = 0, Dd = t) : (Ed = 0, Dd = null), Tf(0, !1);
		}
	}
	function sf(e, t) {
		(e.pooledCacheLanes &= t) === 0 && (t = e.pooledCache, t != null && (e.pooledCache = null, xa(t)));
	}
	function cf() {
		return Cd !== null && (Cd.skipTransition(), Cd = null), rf(), af(), of(), lf();
	}
	function lf() {
		if (gd !== 5) return !1;
		var e = _d, t = bd;
		bd = 0;
		var n = lt(yd), r = L.T, i = R.p;
		try {
			R.p = 32 > n ? 32 : n, L.T = null, n = xd, xd = null;
			var a = _d, o = yd;
			if (gd = 0, vd = _d = null, yd = 0, Ku & 6) throw Error(s(331));
			var c = Ku;
			if (Ku |= 4, Vu(a.current), Nu(a, a.current, o, n), Ku = c, Tf(0, !1), Ke && typeof Ke.onPostCommitFiberRoot == "function") try {
				Ke.onPostCommitFiberRoot(Ge, a);
			} catch {}
			return !0;
		} finally {
			R.p = i, L.T = r, sf(e, t);
		}
	}
	function uf(e, t, n) {
		t = Ai(n, t), t = vc(e.stateNode, t, 2), e = ao(e, t, 2), e !== null && (it(e, 2), wf(e));
	}
	function df(e, t, n) {
		if (e.tag === 3) uf(e, e, n);
		else for (; t !== null;) {
			if (t.tag === 3) {
				uf(t, e, n);
				break;
			}
			if (t.tag === 1) {
				var r = t.stateNode;
				if (typeof t.type.getDerivedStateFromError == "function" || typeof r.componentDidCatch == "function" && (hd === null || !hd.has(r))) {
					e = Ai(n, e), n = yc(2), r = ao(t, n, 2), r !== null && (bc(n, r, t, e), it(r, 2), wf(r));
					break;
				}
			}
			t = t.return;
		}
	}
	function ff(e, t, n) {
		var r = e.pingCache;
		if (r === null) {
			r = e.pingCache = new Gu();
			var i = /* @__PURE__ */ new Set();
			r.set(t, i);
		} else i = r.get(t), i === void 0 && (i = /* @__PURE__ */ new Set(), r.set(t, i));
		i.has(n) || (ed = !0, i.add(n), e = pf.bind(null, e, t, n), t.then(e, e));
	}
	function pf(e, t, n) {
		var r = e.pingCache;
		r !== null && r.delete(t), e.pingedLanes |= e.suspendedLanes & n, e.warmLanes &= ~n, qu === e && (Yu & n) === n && (nd === 4 || nd === 3 && (Yu & 62914560) === Yu && 300 > Le() - dd ? Ku & 2 ? ad |= n : Rd(e, 0) : ad |= n, sd === Yu && (sd = 0)), wf(e);
	}
	function mf(e, t) {
		t === 0 && (t = nt()), e = hi(e, t), e !== null && (it(e, t), wf(e));
	}
	function hf(e) {
		var t = e.memoizedState, n = 0;
		t !== null && (n = t.retryLane), mf(e, n);
	}
	function gf(e, t) {
		var n = 0;
		switch (e.tag) {
			case 31:
			case 13:
				var r = e.stateNode, i = e.memoizedState;
				i !== null && (n = i.retryLane);
				break;
			case 19:
				r = e.stateNode;
				break;
			case 22:
				r = e.stateNode._retryCache;
				break;
			default: throw Error(s(314));
		}
		r !== null && r.delete(t), mf(e, n);
	}
	function _f(e, t) {
		return Ne(e, t);
	}
	var vf = null, yf = null, bf = !1, xf = !1, Sf = !1, Cf = 0;
	function wf(e) {
		e !== yf && e.next === null && (yf === null ? vf = yf = e : yf = yf.next = e), xf = !0, bf || (bf = !0, jf());
	}
	function Tf(e, t) {
		if (!Sf && xf) {
			Sf = !0;
			do
				for (var n = !1, r = vf; r !== null;) {
					if (!t) {
						if (e !== 0) {
							var i = r.pendingLanes;
							if (i === 0) var a = 0;
							else {
								var o = r.suspendedLanes, s = r.pingedLanes;
								a = (1 << 31 - U(42 | e) + 1) - 1, a &= i & ~(o & ~s), a = a & 0xc000095 ? a & 0xc000095 | 1 : a ? a | 2 : 0;
							}
							a !== 0 && (n = !0, Af(r, a));
						} else a = Yu, a = G(r, r === qu ? a : 0, r.cancelPendingCommit !== null || r.timeoutHandle !== -1), !(a & 3) || et(r, a) || (n = !0, Af(r, a));
					}
					r = r.next;
				}
			while (n);
			Sf = !1;
		}
	}
	function Ef() {
		Df();
	}
	function Df() {
		xf = bf = !1;
		var e = 0;
		Cf !== 0 && hp() && (e = Cf);
		for (var t = Le(), n = null, r = vf; r !== null;) {
			var i = r.next, a = Of(r, t);
			a === 0 ? (r.next = null, n === null ? vf = i : n.next = i, i === null && (yf = n)) : (n = r, (e !== 0 || a & 3) && (xf = !0)), r = i;
		}
		gd !== 0 && gd !== 5 || Tf(e, !1), Cf !== 0 && (Cf = 0);
	}
	function Of(e, t) {
		for (var n = e.suspendedLanes, r = e.pingedLanes, i = e.expirationTimes, a = e.pendingLanes & -62914561; 0 < a;) {
			var o = 31 - U(a), s = 1 << o, c = i[o];
			c === -1 ? ((s & n) === 0 || (s & r) !== 0) && (i[o] = tt(s, t)) : c <= t && (e.expiredLanes |= s), a &= ~s;
		}
		if (t = qu, n = Yu, n = G(e, e === t ? n : 0, e.cancelPendingCommit !== null || e.timeoutHandle !== -1), r = e.callbackNode, n === 0 || e === t && (Xu === 2 || Xu === 9) || e.cancelPendingCommit !== null) return r !== null && r !== null && Pe(r), e.callbackNode = null, e.callbackPriority = 0;
		if (!(n & 3) || et(e, n)) {
			if (t = n & -n, t === e.callbackPriority) return t;
			switch (r !== null && Pe(r), lt(n)) {
				case 2:
				case 8:
					n = H;
					break;
				case 32:
					n = Be;
					break;
				case 268435456:
					n = He;
					break;
				default: n = Be;
			}
			return r = kf.bind(null, e), n = Ne(n, r), e.callbackPriority = t, e.callbackNode = n, t;
		}
		return r !== null && r !== null && Pe(r), e.callbackPriority = 2, e.callbackNode = null, 2;
	}
	function kf(e, t) {
		if (gd !== 0 && gd !== 5) return e.callbackNode = null, e.callbackPriority = 0, null;
		var n = e.callbackNode;
		if (cf() && e.callbackNode !== n) return null;
		var r = Yu;
		return r = G(e, e === qu ? r : 0, e.cancelPendingCommit !== null || e.timeoutHandle !== -1), r === 0 ? null : (Md(e, r, t), Of(e, Le()), e.callbackNode != null && e.callbackNode === n ? kf.bind(null, e) : null);
	}
	function Af(e, t) {
		if (cf()) return null;
		Md(e, t, !0);
	}
	function jf() {
		bp(function() {
			Ku & 6 ? Ne(ze, Ef) : Df();
		});
	}
	function Mf() {
		if (Cf === 0) {
			var e = Da;
			e === 0 && (e = W, W <<= 1, !(W & 261888) && (W = 256)), Cf = e;
		}
		return Cf;
	}
	function Nf(e) {
		return e == null || typeof e == "symbol" || typeof e == "boolean" ? null : typeof e == "function" ? e : an(e);
	}
	function Pf(e, t, n, r, i) {
		if (t === "submit" && n && n.stateNode === i) {
			var a = Nf((i[mt] || null).action), o = r.submitter;
			o && (t = (t = o[mt] || null) ? Nf(t.formAction) : o.getAttribute("formAction"), t !== null && (a = t, o = null));
			var s = new Dn("action", "action", null, r, i);
			e.push({
				event: s,
				listeners: [{
					instance: null,
					listener: function() {
						if (r.defaultPrevented) {
							if (Cf !== 0) {
								var e = new FormData(i, o);
								Ws(n, {
									pending: !0,
									data: e,
									method: i.method,
									action: a
								}, null, e);
							}
						} else typeof a == "function" && (s.preventDefault(), e = new FormData(i, o), Ws(n, {
							pending: !0,
							data: e,
							method: i.method,
							action: a
						}, a, e));
					},
					currentTarget: i
				}]
			});
		}
	}
	for (var Ff = 0; Ff < ni.length; Ff++) {
		var If = ni[Ff];
		ri(If.toLowerCase(), "on" + (If[0].toUpperCase() + If.slice(1)));
	}
	ri(Jr, "onAnimationEnd"), ri(Yr, "onAnimationIteration"), ri(Xr, "onAnimationStart"), ri("dblclick", "onDoubleClick"), ri("focusin", "onFocus"), ri("focusout", "onBlur"), ri(Zr, "onTransitionRun"), ri(Qr, "onTransitionStart"), ri($r, "onTransitionCancel"), ri(ei, "onTransitionEnd"), jt("onMouseEnter", ["mouseout", "mouseover"]), jt("onMouseLeave", ["mouseout", "mouseover"]), jt("onPointerEnter", ["pointerout", "pointerover"]), jt("onPointerLeave", ["pointerout", "pointerover"]), J("onChange", "change click focusin focusout input keydown keyup selectionchange".split(" ")), J("onSelect", "focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" ")), J("onBeforeInput", [
		"compositionend",
		"keypress",
		"textInput",
		"paste"
	]), J("onCompositionEnd", "compositionend focusout keydown keypress keyup mousedown".split(" ")), J("onCompositionStart", "compositionstart focusout keydown keypress keyup mousedown".split(" ")), J("onCompositionUpdate", "compositionupdate focusout keydown keypress keyup mousedown".split(" "));
	var Lf = "abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "), Rf = new Set("beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(Lf));
	function zf(e, t) {
		t = !!(t & 4);
		for (var n = 0; n < e.length; n++) {
			var r = e[n], i = r.event;
			r = r.listeners;
			e: {
				var a = void 0;
				if (t) for (var o = r.length - 1; 0 <= o; o--) {
					var s = r[o], c = s.instance, l = s.currentTarget;
					if (s = s.listener, c !== a && i.isPropagationStopped()) break e;
					a = s, i.currentTarget = l;
					try {
						a(i);
					} catch (e) {
						ci(e);
					}
					i.currentTarget = null, a = c;
				}
				else for (o = 0; o < r.length; o++) {
					if (s = r[o], c = s.instance, l = s.currentTarget, s = s.listener, c !== a && i.isPropagationStopped()) break e;
					a = s, i.currentTarget = l;
					try {
						a(i);
					} catch (e) {
						ci(e);
					}
					i.currentTarget = null, a = c;
				}
			}
		}
	}
	function Bf(e, t) {
		var n = t[gt];
		n === void 0 && (n = t[gt] = /* @__PURE__ */ new Set());
		var r = e + "__bubble";
		n.has(r) || (Wf(t, e, 2, !1), n.add(r));
	}
	function Vf(e, t, n) {
		var r = 0;
		t && (r |= 4), Wf(n, e, r, t);
	}
	var Hf = "_reactListening" + Math.random().toString(36).slice(2);
	function Uf(e) {
		if (!e[Hf]) {
			e[Hf] = !0, kt.forEach(function(t) {
				t !== "selectionchange" && (Rf.has(t) || Vf(t, !1, e), Vf(t, !0, e));
			});
			var t = e.nodeType === 9 ? e : e.ownerDocument;
			t === null || t[Hf] || (t[Hf] = !0, Vf("selectionchange", !1, t));
		}
	}
	function Wf(e, t, n, r) {
		switch (Ch(t)) {
			case 2:
				var i = _h;
				break;
			case 8:
				i = vh;
				break;
			default: i = yh;
		}
		n = i.bind(null, t, n, e), i = void 0, !gn || t !== "touchstart" && t !== "touchmove" && t !== "wheel" || (i = !0), r ? i === void 0 ? e.addEventListener(t, n, !0) : e.addEventListener(t, n, {
			capture: !0,
			passive: i
		}) : i === void 0 ? e.addEventListener(t, n, !1) : e.addEventListener(t, n, { passive: i });
	}
	function Gf(e, t, n, r, i) {
		var a = r;
		if (!(t & 1) && !(t & 2) && r !== null) e: for (;;) {
			if (r === null) return;
			var o = r.tag;
			if (o === 3 || o === 4) {
				var s = r.stateNode.containerInfo;
				if (s === i) break;
				if (o === 4) for (o = r.return; o !== null;) {
					var c = o.tag;
					if ((c === 3 || c === 4) && o.stateNode.containerInfo === i) return;
					o = o.return;
				}
				for (; s !== null;) {
					if (o = Ct(s), o === null) return;
					if (c = o.tag, c === 5 || c === 6 || c === 26 || c === 27) {
						r = a = o;
						continue e;
					}
					s = s.parentNode;
				}
			}
			r = r.return;
		}
		pn(function() {
			var r = a, i = cn(n), o = [];
			e: {
				var s = ti.get(e);
				if (s !== void 0) {
					var c = Dn, u = e;
					switch (e) {
						case "keypress": if (Sn(n) === 0) break e;
						case "keydown":
						case "keyup":
							c = Gn;
							break;
						case "focusin":
							u = "focus", c = In;
							break;
						case "focusout":
							u = "blur", c = In;
							break;
						case "beforeblur":
						case "afterblur":
							c = In;
							break;
						case "click": if (n.button === 2) break e;
						case "auxclick":
						case "dblclick":
						case "mousedown":
						case "mousemove":
						case "mouseup":
						case "mouseout":
						case "mouseover":
						case "contextmenu":
							c = Pn;
							break;
						case "drag":
						case "dragend":
						case "dragenter":
						case "dragexit":
						case "dragleave":
						case "dragover":
						case "dragstart":
						case "drop":
							c = Fn;
							break;
						case "touchcancel":
						case "touchend":
						case "touchmove":
						case "touchstart":
							c = Jn;
							break;
						case Jr:
						case Yr:
						case Xr:
							c = Ln;
							break;
						case ei:
							c = Yn;
							break;
						case "scroll":
						case "scrollend":
							c = kn;
							break;
						case "wheel":
							c = Xn;
							break;
						case "copy":
						case "cut":
						case "paste":
							c = Rn;
							break;
						case "gotpointercapture":
						case "lostpointercapture":
						case "pointercancel":
						case "pointerdown":
						case "pointermove":
						case "pointerout":
						case "pointerover":
						case "pointerup":
							c = Kn;
							break;
						case "submit":
							c = qn;
							break;
						case "toggle":
						case "beforetoggle": c = Zn;
					}
					var d = !!(t & 4), f = !d && (e === "scroll" || e === "scrollend"), p = d ? s === null ? null : s + "Capture" : s;
					d = [];
					for (var m = r, h; m !== null;) {
						var g = m;
						if (h = g.stateNode, g = g.tag, g !== 5 && g !== 26 && g !== 27 || h === null || p === null || (g = mn(m, p), g != null && d.push(Kf(m, g, h))), f) break;
						m = m.return;
					}
					0 < d.length && (s = new c(s, u, null, n, i), o.push({
						event: s,
						listeners: d
					}));
				}
			}
			if (!(t & 7)) {
				e: {
					if (c = e === "mouseover" || e === "pointerover", s = e === "mouseout" || e === "pointerout", c && n !== sn && (u = n.relatedTarget || n.fromElement) && (Ct(u) || u[ht])) break e;
					(s || c) && (u = i.window === i ? i : (c = i.ownerDocument) ? c.defaultView || c.parentWindow : window, s ? (c = n.relatedTarget || n.toElement, s = r, c = c ? Ct(c) : null, c !== null && (f = l(c), d = c.tag, c !== f || d !== 5 && d !== 27 && d !== 6) && (c = null)) : (s = null, c = r), s !== c && (d = Pn, g = "onMouseLeave", p = "onMouseEnter", m = "mouse", (e === "pointerout" || e === "pointerover") && (d = Kn, g = "onPointerLeave", p = "onPointerEnter", m = "pointer"), f = s == null ? u : Tt(s), h = c == null ? u : Tt(c), u = new d(g, m + "leave", s, n, i), u.target = f, u.relatedTarget = h, g = null, Ct(i) === r && (d = new d(p, m + "enter", c, n, i), d.target = h, d.relatedTarget = f, g = d), f = g, d = s && c ? w(s, c, Jf) : null, s !== null && Yf(o, u, s, d, !1), c !== null && f !== null && Yf(o, f, c, d, !0)));
				}
				e: {
					if (s = r ? Tt(r) : window, c = s.nodeName && s.nodeName.toLowerCase(), c === "select" || c === "input" && s.type === "file") var _ = _r;
					else if (dr(s)) {
						if (vr) _ = Dr;
						else {
							_ = Tr;
							var v = wr;
						}
					} else c = s.nodeName, !c || c.toLowerCase() !== "input" || s.type !== "checkbox" && s.type !== "radio" ? r && tn(r.elementType) && (_ = _r) : _ = Er;
					if (_ &&= _(e, r)) {
						fr(o, _, n, i);
						break e;
					}
					v && v(e, s, r);
				}
				switch (v = r ? Tt(r) : window, e) {
					case "focusin":
						(dr(v) || v.contentEditable === "true") && (Rr = v, zr = r, Br = null);
						break;
					case "focusout":
						Br = zr = Rr = null;
						break;
					case "mousedown":
						Vr = !0;
						break;
					case "contextmenu":
					case "mouseup":
					case "dragend":
						Vr = !1, Hr(o, n, i);
						break;
					case "selectionchange": if (Lr) break;
					case "keydown":
					case "keyup": Hr(o, n, i);
				}
				var y;
				if ($n) e: {
					switch (e) {
						case "compositionstart":
							var b = "onCompositionStart";
							break e;
						case "compositionend":
							b = "onCompositionEnd";
							break e;
						case "compositionupdate":
							b = "onCompositionUpdate";
							break e;
					}
					b = void 0;
				}
				else sr ? ar(e, n) && (b = "onCompositionEnd") : e === "keydown" && n.keyCode === 229 && (b = "onCompositionStart");
				b && (nr && n.locale !== "ko" && (sr || b !== "onCompositionStart" ? b === "onCompositionEnd" && sr && (y = xn()) : (vn = i, yn = "value" in vn ? vn.value : vn.textContent, sr = !0)), v = qf(r, b), 0 < v.length && (b = new zn(b, e, null, n, i), o.push({
					event: b,
					listeners: v
				}), y ? b.data = y : (y = or(n), y !== null && (b.data = y)))), (y = tr ? cr(e, n) : lr(e, n)) && (b = qf(r, "onBeforeInput"), 0 < b.length && (v = new zn("onBeforeInput", "beforeinput", null, n, i), o.push({
					event: v,
					listeners: b
				}), v.data = y)), Pf(o, e, r, n, i);
			}
			zf(o, t);
		});
	}
	function Kf(e, t, n) {
		return {
			instance: e,
			listener: t,
			currentTarget: n
		};
	}
	function qf(e, t) {
		for (var n = t + "Capture", r = []; e !== null;) {
			var i = e, a = i.stateNode;
			if (i = i.tag, i !== 5 && i !== 26 && i !== 27 || a === null || (i = mn(e, n), i != null && r.unshift(Kf(e, i, a)), i = mn(e, t), i != null && r.push(Kf(e, i, a))), e.tag === 3) return r;
			e = e.return;
		}
		return [];
	}
	function Jf(e) {
		if (e === null) return null;
		do
			e = e.return;
		while (e && e.tag !== 5 && e.tag !== 27);
		return e || null;
	}
	function Yf(e, t, n, r, i) {
		for (var a = t._reactName, o = []; n !== null && n !== r;) {
			var s = n, c = s.alternate, l = s.stateNode;
			if (s = s.tag, c !== null && c === r) break;
			s !== 5 && s !== 26 && s !== 27 || l === null || (c = l, i ? (l = mn(n, a), l != null && o.unshift(Kf(n, l, c))) : i || (l = mn(n, a), l != null && o.push(Kf(n, l, c)))), n = n.return;
		}
		o.length !== 0 && e.push({
			event: t,
			listeners: o
		});
	}
	var Xf = /\r\n?/g, Zf = /\u0000|\uFFFD/g;
	function Qf(e) {
		return (typeof e == "string" ? e : "" + e).replace(Xf, "\n").replace(Zf, "");
	}
	function $f(e, t) {
		return t = Qf(t), Qf(e) === t;
	}
	function ep(e, t, n, r, i, a) {
		switch (n) {
			case "children":
				if (typeof r == "string") t === "body" || t === "textarea" && r === "" || Zt(e, r);
				else if (typeof r == "number" || typeof r == "bigint") t !== "body" && Zt(e, "" + r);
				else return;
				break;
			case "className":
				Lt(e, "class", r);
				break;
			case "tabIndex":
				Lt(e, "tabindex", r);
				break;
			case "dir":
			case "role":
			case "viewBox":
			case "width":
			case "height":
				Lt(e, n, r);
				break;
			case "style":
				en(e, r, a);
				return;
			case "data": if (t !== "object") {
				Lt(e, "data", r);
				break;
			}
			case "src":
			case "href":
				if (r === "" && (t !== "a" || n !== "href") || r == null || typeof r == "function" || typeof r == "symbol" || typeof r == "boolean") {
					e.removeAttribute(n);
					break;
				}
				r = an(r), e.setAttribute(n, r);
				break;
			case "action":
			case "formAction":
				if (typeof r == "function") {
					e.setAttribute(n, "javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')");
					break;
				}
				if (typeof a == "function" && (n === "formAction" ? (t !== "input" && ep(e, t, "name", i.name, i, null), ep(e, t, "formEncType", i.formEncType, i, null), ep(e, t, "formMethod", i.formMethod, i, null), ep(e, t, "formTarget", i.formTarget, i, null)) : (ep(e, t, "encType", i.encType, i, null), ep(e, t, "method", i.method, i, null), ep(e, t, "target", i.target, i, null))), r == null || typeof r == "symbol" || typeof r == "boolean") {
					e.removeAttribute(n);
					break;
				}
				r = an(r), e.setAttribute(n, r);
				break;
			case "onClick":
				r != null && (e.onclick = on);
				return;
			case "onScroll":
				r != null && Bf("scroll", e);
				return;
			case "onScrollEnd":
				r != null && Bf("scrollend", e);
				return;
			case "dangerouslySetInnerHTML":
				if (r != null) {
					if (typeof r != "object" || !("__html" in r)) throw Error(s(61));
					if (n = r.__html, n != null) {
						if (i.children != null) throw Error(s(60));
						a?.__html !== n && (e.innerHTML = n);
					}
				}
				break;
			case "multiple":
				e.multiple = r && typeof r != "function" && typeof r != "symbol";
				break;
			case "muted":
				e.muted = r && typeof r != "function" && typeof r != "symbol";
				break;
			case "suppressContentEditableWarning":
			case "suppressHydrationWarning":
			case "defaultValue":
			case "defaultChecked":
			case "innerHTML":
			case "ref":
			case "autoFocus": break;
			case "xlinkHref":
				if (r == null || typeof r == "function" || typeof r == "boolean" || typeof r == "symbol") {
					e.removeAttribute("xlink:href");
					break;
				}
				n = an(r), e.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", n);
				break;
			case "contentEditable":
			case "spellCheck":
			case "draggable":
			case "value":
			case "autoReverse":
			case "externalResourcesRequired":
			case "focusable":
			case "preserveAlpha":
				r != null && typeof r != "function" && typeof r != "symbol" ? e.setAttribute(n, r) : e.removeAttribute(n);
				break;
			case "inert":
			case "allowFullScreen":
			case "async":
			case "autoPlay":
			case "controls":
			case "credentialless":
			case "default":
			case "defer":
			case "disabled":
			case "disablePictureInPicture":
			case "disableRemotePlayback":
			case "formNoValidate":
			case "hidden":
			case "loop":
			case "noModule":
			case "noValidate":
			case "open":
			case "playsInline":
			case "readOnly":
			case "required":
			case "reversed":
			case "scoped":
			case "seamless":
			case "itemScope":
				r && typeof r != "function" && typeof r != "symbol" ? e.setAttribute(n, "") : e.removeAttribute(n);
				break;
			case "capture":
			case "download":
				!0 === r ? e.setAttribute(n, "") : !1 !== r && r != null && typeof r != "function" && typeof r != "symbol" ? e.setAttribute(n, r) : e.removeAttribute(n);
				break;
			case "cols":
			case "rows":
			case "size":
			case "span":
				r != null && typeof r != "function" && typeof r != "symbol" && !isNaN(r) && 1 <= r ? e.setAttribute(n, r) : e.removeAttribute(n);
				break;
			case "rowSpan":
			case "start":
				r == null || typeof r == "function" || typeof r == "symbol" || isNaN(r) ? e.removeAttribute(n) : e.setAttribute(n, r);
				break;
			case "popover":
				Bf("beforetoggle", e), Bf("toggle", e), It(e, "popover", r);
				break;
			case "xlinkActuate":
				Rt(e, "http://www.w3.org/1999/xlink", "xlink:actuate", r);
				break;
			case "xlinkArcrole":
				Rt(e, "http://www.w3.org/1999/xlink", "xlink:arcrole", r);
				break;
			case "xlinkRole":
				Rt(e, "http://www.w3.org/1999/xlink", "xlink:role", r);
				break;
			case "xlinkShow":
				Rt(e, "http://www.w3.org/1999/xlink", "xlink:show", r);
				break;
			case "xlinkTitle":
				Rt(e, "http://www.w3.org/1999/xlink", "xlink:title", r);
				break;
			case "xlinkType":
				Rt(e, "http://www.w3.org/1999/xlink", "xlink:type", r);
				break;
			case "xmlBase":
				Rt(e, "http://www.w3.org/XML/1998/namespace", "xml:base", r);
				break;
			case "xmlLang":
				Rt(e, "http://www.w3.org/XML/1998/namespace", "xml:lang", r);
				break;
			case "xmlSpace":
				Rt(e, "http://www.w3.org/XML/1998/namespace", "xml:space", r);
				break;
			case "is":
				It(e, "is", r);
				break;
			case "innerText":
			case "textContent": return;
			default: if (!(2 < n.length) || n[0] !== "o" && n[0] !== "O" || n[1] !== "n" && n[1] !== "N") n = nn.get(n) || n, It(e, n, r);
			else return;
		}
		X = !0;
	}
	function tp(e, t, n, r, i, a) {
		switch (n) {
			case "style":
				en(e, r, a);
				return;
			case "dangerouslySetInnerHTML":
				if (r != null) {
					if (typeof r != "object" || !("__html" in r)) throw Error(s(61));
					if (n = r.__html, n != null) {
						if (i.children != null) throw Error(s(60));
						a?.__html !== n && (e.innerHTML = n);
					}
				}
				break;
			case "children":
				if (typeof r == "string") Zt(e, r);
				else if (typeof r == "number" || typeof r == "bigint") Zt(e, "" + r);
				else return;
				break;
			case "onScroll":
				r != null && Bf("scroll", e);
				return;
			case "onScrollEnd":
				r != null && Bf("scrollend", e);
				return;
			case "onClick":
				r != null && (e.onclick = on);
				return;
			case "suppressContentEditableWarning":
			case "suppressHydrationWarning":
			case "innerHTML":
			case "ref":
			case "innerText":
			case "textContent": return;
			default:
				if (!At.hasOwnProperty(n)) e: {
					if (n[0] === "o" && n[1] === "n" && (i = n.endsWith("Capture"), a = n.slice(2, i ? n.length - 7 : void 0), t = e[mt] || null, t = t == null ? null : t[n], typeof t == "function" && e.removeEventListener(a, t, i), typeof r == "function")) {
						typeof t != "function" && t !== null && (n in e ? e[n] = null : e.hasAttribute(n) && e.removeAttribute(n)), e.addEventListener(a, r, i);
						break e;
					}
					X = !0, n in e ? e[n] = r : !0 === r ? e.setAttribute(n, "") : It(e, n, r);
				}
				return;
		}
		X = !0;
	}
	function np(e, t, n) {
		switch (t) {
			case "div":
			case "span":
			case "svg":
			case "path":
			case "a":
			case "g":
			case "p":
			case "li": break;
			case "img":
				Bf("error", e), Bf("load", e);
				var r = !1, i = !1, a;
				for (a in n) if (n.hasOwnProperty(a)) {
					var o = n[a];
					if (o != null) switch (a) {
						case "src":
							r = !0;
							break;
						case "srcSet":
							i = !0;
							break;
						case "children":
						case "dangerouslySetInnerHTML": throw Error(s(137, t));
						default: ep(e, t, a, o, n, null);
					}
				}
				i && ep(e, t, "srcSet", n.srcSet, n, null), r && ep(e, t, "src", n.src, n, null);
				return;
			case "input":
				Bf("invalid", e);
				var c = a = o = i = null, l = null, u = null;
				for (r in n) if (n.hasOwnProperty(r)) {
					var d = n[r];
					if (d != null) switch (r) {
						case "name":
							i = d;
							break;
						case "type":
							o = d;
							break;
						case "checked":
							l = d;
							break;
						case "defaultChecked":
							u = d;
							break;
						case "value":
							a = d;
							break;
						case "defaultValue":
							c = d;
							break;
						case "children":
						case "dangerouslySetInnerHTML":
							if (d != null) throw Error(s(137, t));
							break;
						default: ep(e, t, r, d, n, null);
					}
				}
				Kt(e, a, c, l, u, o, i, !1);
				return;
			case "select":
				for (i in Bf("invalid", e), r = o = a = null, n) if (n.hasOwnProperty(i) && (c = n[i], c != null)) switch (i) {
					case "value":
						a = c;
						break;
					case "defaultValue":
						o = c;
						break;
					case "multiple": r = c;
					default: ep(e, t, i, c, n, null);
				}
				t = a, n = o, e.multiple = !!r, t == null ? n != null && Jt(e, !!r, n, !0) : Jt(e, !!r, t, !1);
				return;
			case "textarea":
				for (o in Bf("invalid", e), a = i = r = null, n) if (n.hasOwnProperty(o) && (c = n[o], c != null)) switch (o) {
					case "value":
						r = c;
						break;
					case "defaultValue":
						i = c;
						break;
					case "children":
						a = c;
						break;
					case "dangerouslySetInnerHTML":
						if (c != null) throw Error(s(91));
						break;
					default: ep(e, t, o, c, n, null);
				}
				Xt(e, r, i, a);
				return;
			case "option":
				for (l in n) n.hasOwnProperty(l) && (r = n[l], r != null) && (l === "selected" ? e.selected = r && typeof r != "function" && typeof r != "symbol" : ep(e, t, l, r, n, null));
				return;
			case "dialog":
				Bf("beforetoggle", e), Bf("toggle", e), Bf("cancel", e), Bf("close", e);
				break;
			case "iframe":
			case "object":
				Bf("load", e);
				break;
			case "video":
			case "audio":
				for (r = 0; r < Lf.length; r++) Bf(Lf[r], e);
				break;
			case "image":
				Bf("error", e), Bf("load", e);
				break;
			case "details":
				Bf("toggle", e);
				break;
			case "embed":
			case "source":
			case "link": Bf("error", e), Bf("load", e);
			case "area":
			case "base":
			case "br":
			case "col":
			case "hr":
			case "keygen":
			case "meta":
			case "param":
			case "track":
			case "wbr":
			case "menuitem":
				for (u in n) if (n.hasOwnProperty(u) && (r = n[u], r != null)) switch (u) {
					case "children":
					case "dangerouslySetInnerHTML": throw Error(s(137, t));
					default: ep(e, t, u, r, n, null);
				}
				return;
			default: if (tn(t)) {
				for (d in n) n.hasOwnProperty(d) && (r = n[d], r !== void 0 && tp(e, t, d, r, n, void 0));
				return;
			}
		}
		for (c in n) n.hasOwnProperty(c) && (r = n[c], r != null && ep(e, t, c, r, n, null));
	}
	var rp = {};
	function ip(e, t, n, r) {
		switch (t) {
			case "div":
			case "span":
			case "svg":
			case "path":
			case "a":
			case "g":
			case "p":
			case "li": break;
			case "input":
				var i = null, a = null, o = null, c = null, l = null, u = null, d = null;
				for (m in n) {
					var f = n[m];
					if (n.hasOwnProperty(m) && f != null) switch (m) {
						case "checked":
						case "value": break;
						case "defaultValue": l = f;
						default: r.hasOwnProperty(m) || ep(e, t, m, null, r, f);
					}
				}
				for (var p in r) {
					var m = r[p];
					if (f = n[p], r.hasOwnProperty(p) && (m != null || f != null)) switch (p) {
						case "type":
							m !== f && (X = !0), a = m;
							break;
						case "name":
							m !== f && (X = !0), i = m;
							break;
						case "checked":
							m !== f && (X = !0), u = m;
							break;
						case "defaultChecked":
							m !== f && (X = !0), d = m;
							break;
						case "value":
							m !== f && (X = !0), o = m;
							break;
						case "defaultValue":
							m !== f && (X = !0), c = m;
							break;
						case "children":
						case "dangerouslySetInnerHTML":
							if (m != null) throw Error(s(137, t));
							break;
						default: m !== f && ep(e, t, p, m, r, f);
					}
				}
				Gt(e, o, c, l, u, d, a, i);
				return;
			case "select":
				for (a in m = o = c = p = null, n) if (l = n[a], n.hasOwnProperty(a) && l != null) switch (a) {
					case "value": break;
					case "multiple": m = l;
					default: r.hasOwnProperty(a) || ep(e, t, a, null, r, l);
				}
				for (i in r) if (a = r[i], l = n[i], r.hasOwnProperty(i) && (a != null || l != null)) switch (i) {
					case "value":
						a !== l && (X = !0), p = a;
						break;
					case "defaultValue":
						a !== l && (X = !0), c = a;
						break;
					case "multiple": a !== l && (X = !0), o = a;
					default: a !== l && ep(e, t, i, a, r, l);
				}
				t = c, n = o, r = m, p == null ? !!r != !!n && (t == null ? Jt(e, !!n, n ? [] : "", !1) : Jt(e, !!n, t, !0)) : Jt(e, !!n, p, !1);
				return;
			case "textarea":
				for (c in m = p = null, n) if (i = n[c], n.hasOwnProperty(c) && i != null && !r.hasOwnProperty(c)) switch (c) {
					case "value":
					case "children": break;
					default: ep(e, t, c, null, r, i);
				}
				for (o in r) if (i = r[o], a = n[o], r.hasOwnProperty(o) && (i != null || a != null)) switch (o) {
					case "value":
						i !== a && (X = !0), p = i;
						break;
					case "defaultValue":
						i !== a && (X = !0), m = i;
						break;
					case "children": break;
					case "dangerouslySetInnerHTML":
						if (i != null) throw Error(s(91));
						break;
					default: i !== a && ep(e, t, o, i, r, a);
				}
				Yt(e, p, m);
				return;
			case "option":
				for (var h in n) p = n[h], n.hasOwnProperty(h) && p != null && !r.hasOwnProperty(h) && (h === "selected" ? e.selected = !1 : ep(e, t, h, null, r, p));
				for (l in r) p = r[l], m = n[l], r.hasOwnProperty(l) && p !== m && (p != null || m != null) && (l === "selected" ? (p !== m && (X = !0), e.selected = p && typeof p != "function" && typeof p != "symbol") : ep(e, t, l, p, r, m));
				return;
			case "img":
			case "link":
			case "area":
			case "base":
			case "br":
			case "col":
			case "embed":
			case "hr":
			case "keygen":
			case "meta":
			case "param":
			case "source":
			case "track":
			case "wbr":
			case "menuitem":
				for (var g in n) p = n[g], n.hasOwnProperty(g) && p != null && !r.hasOwnProperty(g) && ep(e, t, g, null, r, p);
				for (u in r) if (p = r[u], m = n[u], r.hasOwnProperty(u) && p !== m && (p != null || m != null)) switch (u) {
					case "children":
					case "dangerouslySetInnerHTML":
						if (p != null) throw Error(s(137, t));
						break;
					default: ep(e, t, u, p, r, m);
				}
				return;
			default: if (tn(t)) {
				for (var _ in n) p = n[_], n.hasOwnProperty(_) && p !== void 0 && !r.hasOwnProperty(_) && tp(e, t, _, void 0, r, p);
				for (d in r) p = r[d], m = n[d], !r.hasOwnProperty(d) || p === m || p === void 0 && m === void 0 || tp(e, t, d, p, r, m);
				return;
			}
		}
		for (var v in n) p = n[v], n.hasOwnProperty(v) && p != null && !r.hasOwnProperty(v) && ep(e, t, v, null, r, p);
		for (f in r) p = r[f], m = n[f], !r.hasOwnProperty(f) || p === m || p == null && m == null || ep(e, t, f, p, r, m);
	}
	function ap(e) {
		switch (e) {
			case "css":
			case "script":
			case "font":
			case "img":
			case "image":
			case "input":
			case "link": return !0;
			default: return !1;
		}
	}
	function op() {
		if (typeof performance.getEntriesByType == "function") {
			for (var e = 0, t = 0, n = performance.getEntriesByType("resource"), r = 0; r < n.length; r++) {
				var i = n[r], a = i.transferSize, o = i.initiatorType, s = i.duration;
				if (a && s && ap(o)) {
					for (o = 0, s = i.responseEnd, r += 1; r < n.length; r++) {
						var c = n[r], l = c.startTime;
						if (l > s) break;
						var u = c.transferSize, d = c.initiatorType;
						u && ap(d) && (c = c.responseEnd, o += u * (c < s ? 1 : (s - l) / (c - l)));
					}
					if (--r, t += 8 * (a + o) / (i.duration / 1e3), e++, 10 < e) break;
				}
			}
			if (0 < e) return t / e / 1e6;
		}
		return navigator.connection && (e = navigator.connection.downlink, typeof e == "number") ? e : 5;
	}
	var sp = null, cp = null;
	function lp(e) {
		return e.nodeType === 9 ? e : e.ownerDocument;
	}
	function up(e) {
		switch (e) {
			case "http://www.w3.org/2000/svg": return 1;
			case "http://www.w3.org/1998/Math/MathML": return 2;
			default: return 0;
		}
	}
	function dp(e, t) {
		if (e === 0) switch (t) {
			case "svg": return 1;
			case "math": return 2;
			default: return 0;
		}
		return e === 1 && t === "foreignObject" ? 0 : e;
	}
	function fp(e, t, n, r) {
		return n = lp(n).createElement(e), n[pt] = r, n[mt] = t, np(n, e, t), Dt(n), n;
	}
	function pp(e, t) {
		return e === "textarea" || e === "noscript" || typeof t.children == "string" || typeof t.children == "number" || typeof t.children == "bigint" || typeof t.dangerouslySetInnerHTML == "object" && t.dangerouslySetInnerHTML !== null && t.dangerouslySetInnerHTML.__html != null;
	}
	var mp = null;
	function hp() {
		var e = window.event;
		return e && e.type === "popstate" ? e !== mp && (mp = e, !0) : (mp = null, !1);
	}
	var gp = typeof setTimeout == "function" ? setTimeout : void 0, _p = typeof clearTimeout == "function" ? clearTimeout : void 0, vp = typeof Promise == "function" ? Promise : void 0, yp = typeof requestAnimationFrame == "function" ? requestAnimationFrame : gp, bp = typeof queueMicrotask == "function" ? queueMicrotask : vp === void 0 ? gp : function(e) {
		return vp.resolve(null).then(e).catch(xp);
	};
	function xp(e) {
		setTimeout(function() {
			throw e;
		});
	}
	function Sp(e) {
		return e === "head";
	}
	function Cp(e, t) {
		var n = t, r = 0;
		do {
			var i = n.nextSibling;
			if (e.removeChild(n), i && i.nodeType === 8) {
				if (n = i.data, n === "/$" || n === "/&") {
					if (r === 0) {
						e.removeChild(i), Hh(t);
						return;
					}
					r--;
				} else if (n === "$" || n === "$?" || n === "$~" || n === "$!" || n === "&") r++;
				else if (n === "html") _m(e.ownerDocument.documentElement);
				else if (n === "head") {
					n = e.ownerDocument.head, _m(n);
					for (var a = n.firstChild; a;) {
						var o = a.nextSibling, s = a.nodeName;
						a[bt] || s === "SCRIPT" || s === "STYLE" || s === "LINK" && a.rel.toLowerCase() === "stylesheet" || n.removeChild(a), a = o;
					}
				} else n === "body" && _m(e.ownerDocument.body);
			}
			n = i;
		} while (n);
		Hh(t);
	}
	function wp(e, t) {
		var n = e;
		e = 0;
		do {
			var r = n.nextSibling;
			if (n.nodeType === 1 ? t ? (n._stashedDisplay = n.style.display, n.style.display = "none") : (n.style.display = n._stashedDisplay || "", n.getAttribute("style") === "" && n.removeAttribute("style")) : n.nodeType === 3 && (t ? (n._stashedText = n.nodeValue, n.nodeValue = "") : n.nodeValue = n._stashedText || ""), r && r.nodeType === 8) {
				if (n = r.data, n === "/$") {
					if (e === 0) break;
					e--;
				} else n !== "$" && n !== "$?" && n !== "$~" && n !== "$!" || e++;
			}
			n = r;
		} while (n);
	}
	function Tp(e, t, n) {
		if (t = CSS.escape(t) === t ? t : "r-" + btoa(t).replace(/=/g, ""), e.style.viewTransitionName = t, n != null && (e.style.viewTransitionClass = n), n = getComputedStyle(e), n.display === "inline") {
			if (t = e.getClientRects(), t.length === 1) var r = 1;
			else for (var i = r = 0; i < t.length; i++) {
				var a = t[i];
				0 < a.width && 0 < a.height && r++;
			}
			r === 1 && (e = e.style, e.display = t.length === 1 ? "inline-block" : "block", e.marginTop = "-" + n.paddingTop, e.marginBottom = "-" + n.paddingBottom);
		}
	}
	function Ep(e, t) {
		e = e.style, t = t.style;
		var n = t == null ? null : t.hasOwnProperty("viewTransitionName") ? t.viewTransitionName : t.hasOwnProperty("view-transition-name") ? t["view-transition-name"] : null;
		e.viewTransitionName = n == null || typeof n == "boolean" ? "" : ("" + n).trim(), n = t == null ? null : t.hasOwnProperty("viewTransitionClass") ? t.viewTransitionClass : t.hasOwnProperty("view-transition-class") ? t["view-transition-class"] : null, e.viewTransitionClass = n == null || typeof n == "boolean" ? "" : ("" + n).trim(), e.display === "inline-block" && (t == null ? e.display = e.margin = "" : (n = t.display, e.display = n == null || typeof n == "boolean" ? "" : n, n = t.margin, n == null ? (n = t.hasOwnProperty("marginTop") ? t.marginTop : t["margin-top"], e.marginTop = n == null || typeof n == "boolean" ? "" : n, t = t.hasOwnProperty("marginBottom") ? t.marginBottom : t["margin-bottom"], e.marginBottom = t == null || typeof t == "boolean" ? "" : t) : e.margin = n));
	}
	function Dp(e, t, n) {
		return n = n.ownerDocument.defaultView, {
			rect: e,
			abs: t.position === "absolute" || t.position === "fixed",
			clip: t.clipPath !== "none" || t.overflow !== "visible" || t.filter !== "none" || t.mask !== "none" || t.mask !== "none" || t.borderRadius !== "0px",
			view: 0 <= e.bottom && 0 <= e.right && e.top <= n.innerHeight && e.left <= n.innerWidth
		};
	}
	function Op(e) {
		return Dp(e.getBoundingClientRect(), getComputedStyle(e), e);
	}
	function kp(e) {
		var t = e.getBoundingClientRect();
		t = new DOMRect(t.x + 2e4, t.y + 2e4, t.width, t.height);
		var n = getComputedStyle(e);
		return Dp(t, n, e);
	}
	function Ap(e) {
		return e.documentElement.clientHeight;
	}
	function jp(e) {
		this.addEventListener("load", e), this.addEventListener("error", e);
	}
	function Mp(e, t, n, r, i, a, o, s, c) {
		var l = t.nodeType === 9 ? t : t.ownerDocument;
		try {
			var u = l.startViewTransition({
				update: function() {
					var t = l.defaultView, n = t.navigation && t.navigation.transition, o = l.fonts.status;
					r();
					var s = [];
					if (o === "loaded" && (Ap(l), l.fonts.status === "loading" && s.push(l.fonts.ready)), o = s.length, e !== null) for (var c = e.suspenseyImages, u = 0, d = 0; d < c.length; d++) {
						var f = c[d];
						if (!f.complete) {
							var p = f.getBoundingClientRect();
							if (0 < p.bottom && 0 < p.right && p.top < t.innerHeight && p.left < t.innerWidth) {
								if (u += Xm(f), u > $m) {
									s.length = o;
									break;
								}
								f = new Promise(jp.bind(f)), s.push(f);
							}
						}
					}
					if (0 < s.length) return t = Promise.race([Promise.all(s), new Promise(function(e) {
						return setTimeout(e, 500);
					})]).then(i, i), (n ? Promise.allSettled([n.finished, t]) : t).then(a, a);
					if (i(), n) return n.finished.then(a, a);
					a();
				},
				types: n
			});
			l.__reactViewTransition = u;
			var d = [];
			return u.ready.then(function() {
				for (var e = l.documentElement.getAnimations({ subtree: !0 }), t = 0; t < e.length; t++) {
					var n = e[t], r = n.effect, i = r.pseudoElement;
					if (i != null && i.startsWith("::view-transition")) {
						d.push(n), n = r.getKeyframes();
						for (var a = i = void 0, s = !0, c = 0; c < n.length; c++) {
							var u = n[c], f = u.width;
							if (i === void 0) i = f;
							else if (i !== f) {
								s = !1;
								break;
							}
							if (f = u.height, a === void 0) a = f;
							else if (a !== f) {
								s = !1;
								break;
							}
							delete u.width, delete u.height, u.transform === "none" && delete u.transform;
						}
						s && i !== void 0 && a !== void 0 && (r.setKeyframes(n), s = getComputedStyle(r.target, r.pseudoElement), s.width !== i || s.height !== a) && (s = n[0], s.width = i, s.height = a, s = n[n.length - 1], s.width = i, s.height = a, r.setKeyframes(n));
					}
				}
				o();
			}, function(e) {
				l.__reactViewTransition === u && (l.__reactViewTransition = null);
				try {
					if (typeof e == "object" && e) switch (e.name) {
						case "InvalidStateError": (e.message === "View transition was skipped because document visibility state is hidden." || e.message === "Skipping view transition because document visibility state has become hidden." || e.message === "Skipping view transition because viewport size changed." || e.message === "Transition was aborted because of invalid state") && (e = null);
					}
					e !== null && c(e);
				} finally {
					r(), i(), o();
				}
			}), u.finished.finally(function() {
				for (var e = 0; e < d.length; e++) d[e].cancel();
				l.__reactViewTransition === u && (l.__reactViewTransition = null), s();
			}), u;
		} catch {
			return r(), i(), o(), null;
		}
	}
	function Np(e, t) {
		this._scope = document.documentElement, this._selector = "::view-transition-" + e + "(" + t + ")";
	}
	Np.prototype.animate = function(e, t) {
		return t = typeof t == "number" ? { duration: t } : T({}, t), t.pseudoElement = this._selector, this._scope.animate(e, t);
	}, Np.prototype.getAnimations = function() {
		for (var e = this._scope, t = this._selector, n = e.getAnimations({ subtree: !0 }), r = [], i = 0; i < n.length; i++) {
			var a = n[i].effect;
			a !== null && a.target === e && a.pseudoElement === t && r.push(n[i]);
		}
		return r;
	}, Np.prototype.getComputedStyle = function() {
		return getComputedStyle(this._scope, this._selector);
	};
	function Pp(e) {
		return {
			name: e,
			group: new Np("group", e),
			imagePair: new Np("image-pair", e),
			old: new Np("old", e),
			new: new Np("new", e)
		};
	}
	function Fp(e) {
		this._fragmentFiber = e, this._observers = this._eventListeners = null;
	}
	Fp.prototype.addEventListener = function(e, t, n) {
		var r = null, i = null;
		if (!(n != null && typeof n != "boolean" && (r = n.signal || null, r !== null && r.aborted))) {
			this._eventListeners === null && (this._eventListeners = []);
			var a = this._eventListeners;
			if (Bp(a, e, t, n) === -1) {
				var o = this, s = t;
				n != null && typeof n != "boolean" && !0 === n.once && (s = function(r) {
					o.removeEventListener(e, t, n), typeof t == "function" ? t.call(this, r) : t.handleEvent(r);
				}), r !== null && (i = o.removeEventListener.bind(o, e, t, n), r.addEventListener("abort", i, { once: !0 }), i = r.removeEventListener.bind(r, "abort", i)), r = Rp(n), a.push({
					type: e,
					listener: t,
					optionsOrUseCapture: n,
					attachedListener: s,
					cleanup: i
				}), h(this._fragmentFiber.child, !1, Ip, e, s, r);
			}
			this._eventListeners = a;
		}
	};
	function Ip(e, t, n, r) {
		return b(e).addEventListener(t, n, r), !1;
	}
	Fp.prototype.removeEventListener = function(e, t, n) {
		var r = this._eventListeners;
		if (r !== null && (t = Bp(r, e, t, n), t !== -1)) {
			var i = r[t];
			n = i.attachedListener;
			var a = i.cleanup;
			i = Rp(i.optionsOrUseCapture), h(this._fragmentFiber.child, !1, Lp, e, n, i), r.splice(t, 1), a !== null && a();
		}
	};
	function Lp(e, t, n, r) {
		return b(e).removeEventListener(t, n, r), !1;
	}
	function Rp(e) {
		return e != null && typeof e != "boolean" && (!0 === e.once || e.signal instanceof AbortSignal) ? {
			capture: e.capture,
			passive: e.passive
		} : e;
	}
	function zp(e) {
		return e == null ? "c=0" : typeof e == "boolean" ? "c=" + (e ? "1" : "0") : "c=" + (e.capture ? "1" : "0");
	}
	function Bp(e, t, n, r) {
		if (e.length === 0) return -1;
		r = zp(r);
		for (var i = 0; i < e.length; i++) {
			var a = e[i];
			if (a.type === t && a.listener === n && zp(a.optionsOrUseCapture) === r) return i;
		}
		return -1;
	}
	Fp.prototype.dispatchEvent = function(e) {
		var t = g(this._fragmentFiber);
		if (t === null) return !0;
		t = b(t);
		var n = this._eventListeners;
		if (n !== null && 0 < n.length || !e.bubbles) {
			var r = t.nodeType === 9 ? t.createComment("") : document.createTextNode("");
			if (n) for (var i = 0; i < n.length; i++) {
				var a = n[i];
				r.addEventListener(a.type, a.attachedListener, Rp(a.optionsOrUseCapture));
			}
			if (t.appendChild(r), e = r.dispatchEvent(e), n) for (i = 0; i < n.length; i++) a = n[i], r.removeEventListener(a.type, a.attachedListener, Rp(a.optionsOrUseCapture));
			return t.removeChild(r), e;
		}
		return t.dispatchEvent(e);
	}, Fp.prototype.focus = function(e) {
		h(this._fragmentFiber.child, !0, Vp, e, void 0, void 0);
	};
	function Vp(e, t) {
		return e.tag !== 6 && (e = b(e), pm(e, t));
	}
	Fp.prototype.focusLast = function(e) {
		var t = [];
		h(this._fragmentFiber.child, !0, Hp, t, void 0, void 0);
		for (var n = t.length - 1; 0 <= n && !Vp(t[n], e); n--);
	};
	function Hp(e, t) {
		return t.push(e), !1;
	}
	Fp.prototype.blur = function() {
		var e = g(this._fragmentFiber);
		e !== null && (e = b(e), e = lp(e).activeElement, e !== null && h(this._fragmentFiber.child, !1, Up, e, void 0, void 0));
	};
	function Up(e, t) {
		return e.tag !== 6 && (e = b(e), e === t || e.contains(t) ? (t.blur(), !0) : !1);
	}
	Fp.prototype.observeUsing = function(e) {
		this._observers === null && (this._observers = /* @__PURE__ */ new Set()), this._observers.add(e), h(this._fragmentFiber.child, !1, Wp, e, void 0, void 0);
	};
	function Wp(e, t) {
		return e.tag === 6 || (e = b(e), t.observe(e)), !1;
	}
	Fp.prototype.unobserveUsing = function(e) {
		var t = this._observers;
		if (t !== null && t.has(e)) {
			t.delete(e), h(this._fragmentFiber.child, !1, Gp, e, void 0, void 0);
			for (var n = t = 0; n < Kp.length; n++) {
				var r = Kp[n];
				r.fragmentInstance === this && r.observer === e ? e.unobserve(r.instance) : Kp[t++] = r;
			}
			Kp.length = t;
		}
	};
	function Gp(e, t) {
		return e.tag === 6 || (e = b(e), t.unobserve(e)), !1;
	}
	var Kp = [], qp = !1;
	function Jp(e, t, n) {
		Kp.push({
			fragmentInstance: e,
			observer: t,
			instance: n
		}), qp || (qp = !0, mm(function() {
			qp = !1;
			var e = Kp;
			Kp = [];
			for (var t = 0; t < e.length; t++) {
				var n = e[t];
				n.observer.unobserve(n.instance);
			}
		}));
	}
	Fp.prototype.getClientRects = function() {
		var e = [];
		return h(this._fragmentFiber.child, !1, Yp, e, void 0, void 0), e;
	};
	function Yp(e, t) {
		if (e.tag === 6) {
			e = e.stateNode;
			var n = e.ownerDocument.createRange();
			n.selectNodeContents(e), t.push.apply(t, n.getClientRects());
		} else e = b(e), t.push.apply(t, e.getClientRects());
		return !1;
	}
	Fp.prototype.getRootNode = function(e) {
		var t = g(this._fragmentFiber);
		return t === null ? this : b(t).getRootNode(e);
	}, Fp.prototype.compareDocumentPosition = function(e) {
		var t = g(this._fragmentFiber);
		if (t === null) return Node.DOCUMENT_POSITION_DISCONNECTED;
		var n = [];
		h(this._fragmentFiber.child, !1, Hp, n, void 0, void 0);
		var r = b(t);
		if (n.length === 0) {
			if (n = r, _(this._fragmentFiber)) {
				e: {
					for (t = this._fragmentFiber.return; t !== null;) {
						if (t.tag === 4) {
							t = t.stateNode.containerInfo;
							break e;
						}
						if (t.tag === 3 || t.tag === 5 || t.tag === 27) break;
						t = t.return;
					}
					t = null;
				}
				t != null && (n = t);
			}
			t = this._fragmentFiber;
			var i = r = n.compareDocumentPosition(e);
			return n === e ? i = Node.DOCUMENT_POSITION_CONTAINS : r & Node.DOCUMENT_POSITION_CONTAINED_BY && (n = v(t)[1], n === null ? i = Node.DOCUMENT_POSITION_PRECEDING : (e = b(n).compareDocumentPosition(e), i = e === 0 || e & Node.DOCUMENT_POSITION_FOLLOWING ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING)), i |= Node.DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC;
		}
		t = b(n[0]), i = b(n[n.length - 1]);
		var a = _(this._fragmentFiber) ? t.parentElement : r;
		if (a == null) return Node.DOCUMENT_POSITION_DISCONNECTED;
		r = a.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_CONTAINED_BY, a = a.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_CONTAINED_BY;
		var o = t.compareDocumentPosition(e), s = i.compareDocumentPosition(e), c = o & Node.DOCUMENT_POSITION_CONTAINED_BY || s & Node.DOCUMENT_POSITION_CONTAINED_BY;
		return s = r && a && o & Node.DOCUMENT_POSITION_FOLLOWING && s & Node.DOCUMENT_POSITION_PRECEDING, t = r && t === e || a && i === e || c || s ? Node.DOCUMENT_POSITION_CONTAINED_BY : !r && t === e || !a && i === e ? Node.DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC : o, t & Node.DOCUMENT_POSITION_DISCONNECTED || t & Node.DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC || Xp(t, this._fragmentFiber, n[0], n[n.length - 1], e) ? t : Node.DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC;
	};
	function Xp(e, t, n, r, i) {
		var a = Ct(i);
		if (e & Node.DOCUMENT_POSITION_CONTAINED_BY) {
			if (n = !!a) e: {
				for (; a !== null;) {
					if (a.tag === 7 && (a === t || a.alternate === t)) {
						n = !0;
						break e;
					}
					a = a.return;
				}
				n = !1;
			}
			return n;
		}
		if (e & Node.DOCUMENT_POSITION_CONTAINS) {
			if (a === null) return a = i.ownerDocument, i === a || i === a.documentElement || i === a.body;
			e: {
				for (a = t, t = g(t); a !== null;) {
					if (!(a.tag !== 5 && a.tag !== 3 && a.tag !== 27 || a !== t && a.alternate !== t)) {
						a = !0;
						break e;
					}
					a = a.return;
				}
				a = !1;
			}
			return a;
		}
		return e & Node.DOCUMENT_POSITION_PRECEDING ? ((t = !!a) && !(t = a === n) && (t = w(n, a, C), t === null ? t = !1 : (h(t, !0, ee, a, n), a = x, x = null, t = a !== null)), t) : e & Node.DOCUMENT_POSITION_FOLLOWING ? ((t = !!a) && !(t = a === r) && (t = w(r, a, C), t === null ? t = !1 : (h(t, !0, te, a, r), a = x, S = x = null, t = a !== null)), t) : !1;
	}
	function Zp(e, t) {
		var n = e.ownerDocument.createRange();
		n.selectNodeContents(e), e = n.getBoundingClientRect(), window.scrollTo(window.scrollX + e.left, t ? window.scrollY + e.top : window.scrollY + e.bottom - window.innerHeight);
	}
	Fp.prototype.scrollIntoView = function(e) {
		if (typeof e == "object") throw Error(s(566));
		var t = [];
		h(this._fragmentFiber.child, !1, Hp, t, void 0, void 0);
		var n = !1 !== e;
		if (t.length === 0) {
			var r = v(this._fragmentFiber);
			if (r = n ? r[1] || r[0] || g(this._fragmentFiber) : r[0] || r[1], r === null) return;
			if (r.tag === 6) {
				e = b(r), Zp(e, n);
				return;
			}
			if (r = b(r), r.nodeType !== 9) {
				if (r.nodeType === 11) {
					n = "host" in r ? r.host : null, n !== null && n.scrollIntoView(e);
					return;
				}
				r.scrollIntoView(e);
			}
		}
		for (r = n ? t.length - 1 : 0; r !== (n ? -1 : t.length);) {
			var i = t[r];
			i.tag === 6 ? (i = b(i), Zp(i, n)) : b(i).scrollIntoView(e), r += n ? -1 : 1;
		}
	};
	function Qp(e, t) {
		return e = b(e), $p(e, t), !1;
	}
	function $p(e, t) {
		e.reactFragments ??= /* @__PURE__ */ new Set(), e.reactFragments.add(t);
	}
	function em(e, t) {
		var n = t._eventListeners;
		if (n !== null) for (var r = 0; r < n.length; r++) {
			var i = n[r];
			e.addEventListener(i.type, i.attachedListener, Rp(i.optionsOrUseCapture));
		}
		e.nodeType !== 3 && (n = t._observers, n !== null && n.forEach(function(n) {
			for (var r = 0, i = 0; i < Kp.length; i++) {
				var a = Kp[i];
				(a.fragmentInstance !== t || a.observer !== n || a.instance !== e) && (Kp[r++] = a);
			}
			Kp.length = r, n.observe(e);
		}), $p(e, t));
	}
	function tm(e, t) {
		var n = t._eventListeners;
		if (n !== null) for (var r = 0; r < n.length; r++) {
			var i = n[r];
			e.removeEventListener(i.type, i.attachedListener, Rp(i.optionsOrUseCapture));
		}
		e.nodeType !== 3 && (n = t._observers, n !== null && n.forEach(function(n) {
			typeof n.rootMargin == "string" ? Jp(t, n, e) : n.unobserve(e);
		}), e.reactFragments != null && e.reactFragments.delete(t));
	}
	function nm(e) {
		var t = e.firstChild;
		for (t && t.nodeType === 10 && (t = t.nextSibling); t;) {
			var n = t;
			switch (t = t.nextSibling, n.nodeName) {
				case "HTML":
				case "HEAD":
				case "BODY":
					nm(n), St(n);
					continue;
				case "SCRIPT":
				case "STYLE": continue;
				case "LINK": if (n.rel.toLowerCase() === "stylesheet") continue;
			}
			e.removeChild(n);
		}
	}
	function rm(e, t, n, r) {
		for (; e.nodeType === 1;) {
			var i = n;
			if (e.nodeName.toLowerCase() !== t.toLowerCase()) {
				if (!r && (e.nodeName !== "INPUT" || e.type !== "hidden")) break;
			} else if (!r) {
				if (t === "input" && e.type === "hidden") {
					var a = i.name == null ? null : "" + i.name;
					if (i.type === "hidden" && e.getAttribute("name") === a) return e;
				} else return e;
			} else if (!e[bt]) switch (t) {
				case "meta":
					if (!e.hasAttribute("itemprop")) break;
					return e;
				case "link":
					if (a = e.getAttribute("rel"), a === "stylesheet" && e.hasAttribute("data-precedence") || a !== i.rel || e.getAttribute("href") !== (i.href == null || i.href === "" ? null : i.href) || e.getAttribute("crossorigin") !== (i.crossOrigin == null ? null : i.crossOrigin) || e.getAttribute("title") !== (i.title == null ? null : i.title)) break;
					return e;
				case "style":
					if (e.hasAttribute("data-precedence")) break;
					return e;
				case "script":
					if (a = e.getAttribute("src"), (a !== (i.src == null ? null : i.src) || e.getAttribute("type") !== (i.type == null ? null : i.type) || e.getAttribute("crossorigin") !== (i.crossOrigin == null ? null : i.crossOrigin)) && a && e.hasAttribute("async") && !e.hasAttribute("itemprop")) break;
					return e;
				default: return e;
			}
			if (e = lm(e.nextSibling), e === null) break;
		}
		return null;
	}
	function im(e, t, n) {
		if (t === "") return null;
		for (; e.nodeType !== 3;) if ((e.nodeType !== 1 || e.nodeName !== "INPUT" || e.type !== "hidden") && !n || (e = lm(e.nextSibling), e === null)) return null;
		return e;
	}
	function am(e, t) {
		for (; e.nodeType !== 8;) if ((e.nodeType !== 1 || e.nodeName !== "INPUT" || e.type !== "hidden") && !t || (e = lm(e.nextSibling), e === null)) return null;
		return e;
	}
	function om(e) {
		return e.data === "$?" || e.data === "$~";
	}
	function sm(e) {
		return e.data === "$!" || e.data === "$?" && e.ownerDocument.readyState !== "loading";
	}
	function cm(e, t) {
		var n = e.ownerDocument;
		if (e.data === "$~") e._reactRetry = t;
		else if (e.data !== "$?" || n.readyState !== "loading") t();
		else {
			var r = function() {
				t(), n.removeEventListener("DOMContentLoaded", r);
			};
			n.addEventListener("DOMContentLoaded", r), e._reactRetry = r;
		}
	}
	function lm(e) {
		for (; e != null; e = e.nextSibling) {
			var t = e.nodeType;
			if (t === 1 || t === 3) break;
			if (t === 8) {
				if (t = e.data, t === "$" || t === "$!" || t === "$?" || t === "$~" || t === "&" || t === "F!" || t === "F") break;
				if (t === "/$" || t === "/&") return null;
			}
		}
		return e;
	}
	var um = null;
	function dm(e) {
		e = e.nextSibling;
		for (var t = 0; e;) {
			if (e.nodeType === 8) {
				var n = e.data;
				if (n === "/$" || n === "/&") {
					if (t === 0) return lm(e.nextSibling);
					t--;
				} else n !== "$" && n !== "$!" && n !== "$?" && n !== "$~" && n !== "&" || t++;
			}
			e = e.nextSibling;
		}
		return null;
	}
	function fm(e) {
		e = e.previousSibling;
		for (var t = 0; e;) {
			if (e.nodeType === 8) {
				var n = e.data;
				if (n === "$" || n === "$!" || n === "$?" || n === "$~" || n === "&") {
					if (t === 0) return e;
					t--;
				} else n !== "/$" && n !== "/&" || t++;
			}
			e = e.previousSibling;
		}
		return null;
	}
	function pm(e, t) {
		function n() {
			r = !0;
		}
		if (e.ownerDocument.activeElement === e) return !0;
		var r = !1;
		try {
			e.ownerDocument.addEventListener("focus", n, !0), (e.focus || HTMLElement.prototype.focus).call(e, t);
		} finally {
			e.ownerDocument.removeEventListener("focus", n, !0);
		}
		return r;
	}
	function mm(e) {
		yp(function() {
			yp(function(t) {
				return e(t);
			});
		});
	}
	function hm(e, t, n) {
		switch (t = lp(n), e) {
			case "html":
				if (e = t.documentElement, !e) throw Error(s(452));
				return e;
			case "head":
				if (e = t.head, !e) throw Error(s(453));
				return e;
			case "body":
				if (e = t.body, !e) throw Error(s(454));
				return e;
			default: throw Error(s(451));
		}
	}
	function gm(e, t, n) {
		for (var r in n) {
			var i = n[r];
			n.hasOwnProperty(r) && i != null && ep(e, t, r, null, rp, i);
		}
		n.dangerouslySetInnerHTML != null && (e.textContent = ""), e.onclick === on && (e.onclick = null), St(e);
	}
	function _m(e) {
		for (var t = e.attributes; t.length;) e.removeAttributeNode(t[0]);
		St(e);
	}
	var vm = /* @__PURE__ */ new Map(), ym = /* @__PURE__ */ new Set();
	function bm(e) {
		if (typeof e.getRootNode == "function") {
			var t = e.getRootNode();
			if (t.nodeType === 9 || t.nodeType === 11) return t;
		}
		return e.nodeType === 9 ? e : e.ownerDocument;
	}
	var xm = R.d;
	R.d = {
		f: Sm,
		r: Cm,
		D: Em,
		C: Dm,
		L: Om,
		m: km,
		X: jm,
		S: Am,
		M: Mm
	};
	function Sm() {
		var e = xm.f(), t = Id();
		return e || t;
	}
	function Cm(e) {
		var t = wt(e);
		t !== null && t.tag === 5 && t.type === "form" ? Ks(t) : xm.r(e);
	}
	var wm = typeof document > "u" ? null : document;
	function Tm(e, t, n) {
		var r = wm;
		if (r && typeof t == "string" && t) {
			var i = Wt(t);
			i = "link[rel=\"" + e + "\"][href=\"" + i + "\"]", typeof n == "string" && (i += "[crossorigin=\"" + n + "\"]"), ym.has(i) || (ym.add(i), e = {
				rel: e,
				crossOrigin: n,
				href: t
			}, r.querySelector(i) === null && (t = r.createElement("link"), np(t, "link", e), Dt(t), r.head.appendChild(t)));
		}
	}
	function Em(e) {
		xm.D(e), Tm("dns-prefetch", e, null);
	}
	function Dm(e, t) {
		xm.C(e, t), Tm("preconnect", e, t);
	}
	function Om(e, t, n) {
		xm.L(e, t, n);
		var r = wm;
		if (r && e && t) {
			var i = "link[rel=\"preload\"][as=\"" + Wt(t) + "\"]";
			t === "image" && n && n.imageSrcSet ? (i += "[imagesrcset=\"" + Wt(n.imageSrcSet) + "\"]", typeof n.imageSizes == "string" && (i += "[imagesizes=\"" + Wt(n.imageSizes) + "\"]")) : i += "[href=\"" + Wt(e) + "\"]";
			var a = i;
			switch (t) {
				case "style":
					a = Pm(e);
					break;
				case "script": a = Rm(e);
			}
			if (!(vm.has(a) || (e = T({
				rel: "preload",
				href: t === "image" && n && n.imageSrcSet ? void 0 : e,
				as: t
			}, n), vm.set(a, e), r.querySelector(i) !== null || t === "style" && r.querySelector(Fm(a)) || t === "script" && r.querySelector(zm(a))))) {
				var o = r.createElement("link");
				np(o, "link", e), t === "style" && (o[xt] = !0, o.onload = o.onerror = function() {
					Ot(o);
				}), Dt(o), r.head.appendChild(o);
			}
		}
	}
	function km(e, t) {
		xm.m(e, t);
		var n = wm;
		if (n && e) {
			var r = t && typeof t.as == "string" ? t.as : "script", i = "link[rel=\"modulepreload\"][as=\"" + Wt(r) + "\"][href=\"" + Wt(e) + "\"]", a = i;
			switch (r) {
				case "audioworklet":
				case "paintworklet":
				case "serviceworker":
				case "sharedworker":
				case "worker":
				case "script": a = Rm(e);
			}
			if (!vm.has(a) && (e = T({
				rel: "modulepreload",
				href: e
			}, t), vm.set(a, e), n.querySelector(i) === null)) {
				switch (r) {
					case "audioworklet":
					case "paintworklet":
					case "serviceworker":
					case "sharedworker":
					case "worker":
					case "script": if (n.querySelector(zm(a))) return;
				}
				r = n.createElement("link"), np(r, "link", e), Dt(r), n.head.appendChild(r);
			}
		}
	}
	function Am(e, t, n) {
		xm.S(e, t, n);
		var r = wm;
		if (r && e) {
			var i = Et(r).hoistableStyles, a = Pm(e);
			t ||= "default";
			var o = i.get(a);
			if (!o) {
				var s = {
					loading: 0,
					preload: null
				};
				if (o = r.querySelector(Fm(a))) s.loading = 5;
				else {
					e = T({
						rel: "stylesheet",
						href: e,
						"data-precedence": t
					}, n), (n = vm.get(a)) && Hm(e, n);
					var c = o = r.createElement("link");
					Dt(c), np(c, "link", e), c._p = new Promise(function(e, t) {
						c.onload = e, c.onerror = t;
					}), c.addEventListener("load", function() {
						s.loading |= 1;
					}), c.addEventListener("error", function() {
						s.loading |= 2;
					}), s.loading |= 4, Vm(o, t, r);
				}
				o = {
					type: "stylesheet",
					instance: o,
					count: 1,
					state: s
				}, i.set(a, o);
			}
		}
	}
	function jm(e, t) {
		xm.X(e, t);
		var n = wm;
		if (n && e) {
			var r = Et(n).hoistableScripts, i = Rm(e), a = r.get(i);
			a || (a = n.querySelector(zm(i)), a || (e = T({
				src: e,
				async: !0
			}, t), (t = vm.get(i)) && Um(e, t), a = n.createElement("script"), Dt(a), np(a, "link", e), n.head.appendChild(a)), a = {
				type: "script",
				instance: a,
				count: 1,
				state: null
			}, r.set(i, a));
		}
	}
	function Mm(e, t) {
		xm.M(e, t);
		var n = wm;
		if (n && e) {
			var r = Et(n).hoistableScripts, i = Rm(e), a = r.get(i);
			a || (a = n.querySelector(zm(i)), a || (e = T({
				src: e,
				async: !0,
				type: "module"
			}, t), (t = vm.get(i)) && Um(e, t), a = n.createElement("script"), Dt(a), np(a, "link", e), n.head.appendChild(a)), a = {
				type: "script",
				instance: a,
				count: 1,
				state: null
			}, r.set(i, a));
		}
	}
	function Nm(e, t, n, r) {
		var i = (i = be.current) ? bm(i) : null;
		if (!i) throw Error(s(446));
		switch (e) {
			case "meta":
			case "title": return null;
			case "style": return typeof n.precedence == "string" && typeof n.href == "string" ? (n = Pm(n.href), t = Et(i).hoistableStyles, r = t.get(n), r || (r = {
				type: "style",
				instance: null,
				count: 0,
				state: null
			}, t.set(n, r)), r) : {
				type: "void",
				instance: null,
				count: 0,
				state: null
			};
			case "link":
				if (n.rel === "stylesheet" && typeof n.href == "string" && typeof n.precedence == "string") {
					e = Pm(n.href);
					var a = Et(i).hoistableStyles, o = a.get(e);
					if (o || (i = i.ownerDocument || i, o = {
						type: "stylesheet",
						instance: null,
						count: 0,
						state: {
							loading: 0,
							preload: null
						}
					}, a.set(e, o), (a = i.querySelector(Fm(e))) ? a._p || (o.instance = a, o.state.loading = 5) : (a = vm.get(e), a || (a = {
						rel: "preload",
						as: "style",
						href: n.href,
						crossOrigin: n.crossOrigin,
						integrity: n.integrity,
						media: n.media,
						hrefLang: n.hrefLang,
						referrerPolicy: n.referrerPolicy
					}, vm.set(e, a)), Lm(i, e, a, o.state))), t && r === null) throw Error(s(528, ""));
					return o;
				}
				if (t && r !== null) throw Error(s(529, ""));
				return null;
			case "script": return t = n.async, n = n.src, typeof n == "string" && t && typeof t != "function" && typeof t != "symbol" ? (n = Rm(n), t = Et(i).hoistableScripts, r = t.get(n), r || (r = {
				type: "script",
				instance: null,
				count: 0,
				state: null
			}, t.set(n, r)), r) : {
				type: "void",
				instance: null,
				count: 0,
				state: null
			};
			default: throw Error(s(444, e));
		}
	}
	function Pm(e) {
		return "href=\"" + Wt(e) + "\"";
	}
	function Fm(e) {
		return "link[rel=\"stylesheet\"][" + e + "]";
	}
	function Im(e) {
		return T({}, e, {
			"data-precedence": e.precedence,
			precedence: null
		});
	}
	function Lm(e, t, n, r) {
		if (t = e.querySelector("link[rel=\"preload\"][as=\"style\"][" + t + "]")) {
			if (!0 !== t[xt]) {
				r.loading = 1;
				return;
			}
		} else t = e.createElement("link"), t[xt] = !0, t.onload = t.onerror = Ot.bind(null, t), np(t, "link", n), Dt(t), e.head.appendChild(t);
		r.preload = t, t.addEventListener("load", function() {
			return r.loading |= 1;
		}), t.addEventListener("error", function() {
			return r.loading |= 2;
		});
	}
	function Rm(e) {
		return "[src=\"" + Wt(e) + "\"]";
	}
	function zm(e) {
		return "script[async]" + e;
	}
	function Bm(e, t, n) {
		if (t.count++, t.instance === null) switch (t.type) {
			case "style":
				var r = e.querySelector("style[data-href~=\"" + Wt(n.href) + "\"]");
				if (r) return t.instance = r, Dt(r), r;
				var i = T({}, n, {
					"data-href": n.href,
					"data-precedence": n.precedence,
					href: null,
					precedence: null
				});
				return r = (e.ownerDocument || e).createElement("style"), Dt(r), np(r, "style", i), Vm(r, n.precedence, e), t.instance = r;
			case "stylesheet":
				i = Pm(n.href);
				var a = e.querySelector(Fm(i));
				if (a) return t.state.loading |= 4, t.instance = a, Dt(a), a;
				r = Im(n), (i = vm.get(i)) && Hm(r, i), a = (e.ownerDocument || e).createElement("link"), Dt(a);
				var o = a;
				return o._p = new Promise(function(e, t) {
					o.onload = e, o.onerror = t;
				}), np(a, "link", r), t.state.loading |= 4, Vm(a, n.precedence, e), t.instance = a;
			case "script": return a = Rm(n.src), (i = e.querySelector(zm(a))) ? (t.instance = i, Dt(i), i) : (r = n, (i = vm.get(a)) && (r = T({}, n), Um(r, i)), e = e.ownerDocument || e, i = e.createElement("script"), Dt(i), np(i, "link", r), e.head.appendChild(i), t.instance = i);
			case "void": return null;
			default: throw Error(s(443, t.type));
		}
		else t.type === "stylesheet" && !(t.state.loading & 4) && (r = t.instance, t.state.loading |= 4, Vm(r, n.precedence, e));
		return t.instance;
	}
	function Vm(e, t, n) {
		for (var r = n.querySelectorAll("link[rel=\"stylesheet\"][data-precedence],style[data-precedence]"), i = r.length ? r[r.length - 1] : null, a = i, o = 0; o < r.length; o++) {
			var s = r[o];
			if (s.dataset.precedence === t) a = s;
			else if (a !== i) break;
		}
		a ? a.parentNode.insertBefore(e, a.nextSibling) : (t = n.nodeType === 9 ? n.head : n, t.insertBefore(e, t.firstChild));
	}
	function Hm(e, t) {
		e.crossOrigin ??= t.crossOrigin, e.referrerPolicy ??= t.referrerPolicy, e.title ??= t.title;
	}
	function Um(e, t) {
		e.crossOrigin ??= t.crossOrigin, e.referrerPolicy ??= t.referrerPolicy, e.integrity ??= t.integrity;
	}
	var Wm = null;
	function Gm(e, t, n) {
		if (Wm === null) {
			var r = /* @__PURE__ */ new Map(), i = Wm = /* @__PURE__ */ new Map();
			i.set(n, r);
		} else i = Wm, r = i.get(n), r || (r = /* @__PURE__ */ new Map(), i.set(n, r));
		if (r.has(e)) return r;
		for (r.set(e, null), n = n.getElementsByTagName(e), i = 0; i < n.length; i++) {
			var a = n[i];
			if (!(a[bt] || a[pt] || e === "link" && a.getAttribute("rel") === "stylesheet") && a.namespaceURI !== "http://www.w3.org/2000/svg") {
				var o = a.getAttribute(t) || "";
				o = e + o;
				var s = r.get(o);
				s ? s.push(a) : r.set(o, [a]);
			}
		}
		return r;
	}
	function Km(e, t, n) {
		e = e.ownerDocument || e, e.head.insertBefore(n, t === "title" ? e.querySelector("head > title") : null);
	}
	function qm(e, t, n) {
		if (n === 1 || t.itemProp != null) return !1;
		switch (e) {
			case "meta":
			case "title": return !0;
			case "style":
				if (typeof t.precedence != "string" || typeof t.href != "string" || t.href === "") break;
				return !0;
			case "link":
				if (typeof t.rel != "string" || typeof t.href != "string" || t.href === "" || t.onLoad || t.onError) break;
				return t.rel !== "stylesheet" || (e = t.disabled, typeof t.precedence == "string" && e == null);
			case "script": if (t.async && typeof t.async != "function" && typeof t.async != "symbol" && !t.onLoad && !t.onError && t.src && typeof t.src == "string") return !0;
		}
		return !1;
	}
	function Jm(e, t) {
		return e === "img" && t.src != null && t.src !== "" && t.onLoad == null && t.loading !== "lazy";
	}
	function Ym(e) {
		return !(e.type === "stylesheet" && !(e.state.loading & 3));
	}
	function Xm(e) {
		return (e.width || 100) * (e.height || 100) * (typeof devicePixelRatio == "number" ? devicePixelRatio : 1) * .25;
	}
	function Zm(e, t) {
		typeof t.decode == "function" && (e.imgCount++, t.complete || (e.imgBytes += Xm(t), e.suspenseyImages.push(t)), e = rh.bind(e), t.decode().then(e, e));
	}
	function Qm(e, t, n, r) {
		if (n.type === "stylesheet" && (typeof r.media != "string" || !1 !== matchMedia(r.media).matches) && !(n.state.loading & 4)) {
			if (n.instance === null) {
				var i = Pm(r.href), a = t.querySelector(Fm(i));
				if (a) {
					t = a._p, typeof t == "object" && t && typeof t.then == "function" && (e.count++, e = nh.bind(e), t.then(e, e)), n.state.loading |= 4, n.instance = a, Dt(a);
					return;
				}
				a = t.ownerDocument || t, r = Im(r), (i = vm.get(i)) && Hm(r, i), a = a.createElement("link"), Dt(a);
				var o = a;
				o._p = new Promise(function(e, t) {
					o.onload = e, o.onerror = t;
				}), np(a, "link", r), n.instance = a;
			}
			e.stylesheets === null && (e.stylesheets = /* @__PURE__ */ new Map()), e.stylesheets.set(n, t), (t = n.state.preload) && !(n.state.loading & 3) && (e.count++, n = nh.bind(e), t.addEventListener("load", n), t.addEventListener("error", n));
		}
	}
	var $m = 0;
	function eh(e, t) {
		return e.stylesheets && e.count === 0 && ah(e, e.stylesheets), 0 < e.count || 0 < e.imgCount ? function(n) {
			var r = setTimeout(function() {
				if (e.stylesheets && ah(e, e.stylesheets), e.unsuspend) {
					var t = e.unsuspend;
					e.unsuspend = null, t();
				}
			}, 6e4 + t);
			0 < e.imgBytes && $m === 0 && ($m = 62500 * op());
			var i = setTimeout(function() {
				if (e.waitingForImages = !1, e.count === 0 && (e.stylesheets && ah(e, e.stylesheets), e.unsuspend)) {
					var t = e.unsuspend;
					e.unsuspend = null, t();
				}
			}, (e.imgBytes > $m ? 50 : 800) + t);
			return e.unsuspend = n, function() {
				e.unsuspend = null, clearTimeout(r), clearTimeout(i);
			};
		} : null;
	}
	function th(e) {
		if (e.count === 0 && (e.imgCount === 0 || !e.waitingForImages)) {
			if (e.stylesheets) ah(e, e.stylesheets);
			else if (e.unsuspend) {
				var t = e.unsuspend;
				e.unsuspend = null, t();
			}
		}
	}
	function nh() {
		this.count--, th(this);
	}
	function rh() {
		this.imgCount--, th(this);
	}
	var ih = null;
	function ah(e, t) {
		e.stylesheets = null, e.unsuspend !== null && (e.count++, ih = /* @__PURE__ */ new Map(), t.forEach(oh, e), ih = null, nh.call(e));
	}
	function oh(e, t) {
		if (!(t.state.loading & 4)) {
			var n = ih.get(e);
			if (n) var r = n.get(null);
			else {
				n = /* @__PURE__ */ new Map(), ih.set(e, n);
				for (var i = e.querySelectorAll("link[data-precedence],style[data-precedence]"), a = 0; a < i.length; a++) {
					var o = i[a];
					(o.nodeName === "LINK" || o.getAttribute("media") !== "not all") && (n.set(o.dataset.precedence, o), r = o);
				}
				r && n.set(null, r);
			}
			i = t.instance, o = i.getAttribute("data-precedence"), a = n.get(o) || r, a === r && n.set(null, i), n.set(o, i), this.count++, r = nh.bind(this), i.addEventListener("load", r), i.addEventListener("error", r), a ? a.parentNode.insertBefore(i, a.nextSibling) : (e = e.nodeType === 9 ? e.head : e, e.insertBefore(i, e.firstChild)), t.state.loading |= 4;
		}
	}
	var sh = {
		$$typeof: ie,
		Provider: null,
		Consumer: null,
		_currentValue: me,
		_currentValue2: me,
		_threadCount: 0
	};
	function ch(e, t, n, r, i, a, o, s, c) {
		this.tag = 1, this.containerInfo = e, this.pingCache = this.current = this.pendingChildren = null, this.timeoutHandle = -1, this.callbackNode = this.next = this.pendingContext = this.context = this.cancelPendingCommit = null, this.callbackPriority = 0, this.expirationTimes = rt(-1), this.entangledLanes = this.shellSuspendCounter = this.errorRecoveryDisabledLanes = this.expiredLanes = this.warmLanes = this.pingedLanes = this.suspendedLanes = this.pendingLanes = 0, this.entanglements = rt(0), this.hiddenUpdates = rt(null), this.identifierPrefix = r, this.onUncaughtError = i, this.onCaughtError = a, this.onRecoverableError = o, this.pooledCache = null, this.pooledCacheLanes = 0, this.formState = c, this.transitionTypes = null, this.incompleteTransitions = /* @__PURE__ */ new Map();
	}
	function lh(e, t, n, r, i, a, o, s, c, l, u, d) {
		return e = new ch(e, t, n, o, c, l, u, d, s), t = 1, !0 === a && (t |= 24), a = bi(3, null, null, t), e.current = a, a.stateNode = e, t = ba(), t.refCount++, e.pooledCache = t, t.refCount++, a.memoizedState = {
			element: r,
			isDehydrated: n,
			cache: t
		}, no(a), e;
	}
	function uh(e) {
		return e ? (e = vi, e) : vi;
	}
	function dh(e, t, n, r, i, a) {
		i = uh(i), r.context === null ? r.context = i : r.pendingContext = i, r = io(t), r.payload = { element: n }, a = a === void 0 ? null : a, a !== null && (r.callback = a), n = ao(e, r, t), n !== null && (jd(n, e, t), oo(n, e, t));
	}
	function fh(e, t) {
		if (e = e.memoizedState, e !== null && e.dehydrated !== null) {
			var n = e.retryLane;
			e.retryLane = n !== 0 && n < t ? n : t;
		}
	}
	function ph(e, t) {
		fh(e, t), (e = e.alternate) && fh(e, t);
	}
	function mh(e) {
		if (e.tag === 13 || e.tag === 31) {
			var t = hi(e, 67108864);
			t !== null && jd(t, e, 67108864), ph(e, 67108864);
		}
	}
	function hh(e) {
		if (e.tag === 13 || e.tag === 31) {
			var t = Od();
			t = ct(t);
			var n = hi(e, t);
			n !== null && jd(n, e, t), ph(e, t);
		}
	}
	var gh = !0;
	function _h(e, t, n, r) {
		var i = L.T;
		L.T = null;
		var a = R.p;
		try {
			R.p = 2, yh(e, t, n, r);
		} finally {
			R.p = a, L.T = i;
		}
	}
	function vh(e, t, n, r) {
		var i = L.T;
		L.T = null;
		var a = R.p;
		try {
			R.p = 8, yh(e, t, n, r);
		} finally {
			R.p = a, L.T = i;
		}
	}
	function yh(e, t, n, r) {
		if (gh) {
			var i = bh(r);
			if (i === null) Gf(e, t, r, xh, n), Mh(e, r);
			else if (Ph(i, e, t, n, r)) r.stopPropagation();
			else if (Mh(e, r), t & 4 && -1 < jh.indexOf(e)) {
				for (; i !== null;) {
					var a = wt(i);
					if (a !== null) switch (a.tag) {
						case 3:
							if (a = a.stateNode, a.current.memoizedState.isDehydrated) {
								var o = $e(a.pendingLanes);
								if (o !== 0) {
									var s = a;
									for (s.pendingLanes |= 2, s.entangledLanes |= 2; o;) {
										var c = 1 << 31 - U(o);
										s.entanglements[1] |= c, o &= ~c;
									}
									wf(a), !(Ku & 6) && (pd = Le() + 500, Tf(0, !1));
								}
							}
							break;
						case 31:
						case 13: s = hi(a, 2), s !== null && jd(s, a, 2), Id(), ph(a, 2);
					}
					if (a = bh(r), a === null && Gf(e, t, r, xh, n), a === i) break;
					i = a;
				}
				i !== null && r.stopPropagation();
			} else Gf(e, t, r, null, n);
		}
	}
	function bh(e) {
		return e = cn(e), Sh(e);
	}
	var xh = null;
	function Sh(e) {
		if (xh = null, e = Ct(e), e !== null) {
			var t = l(e);
			if (t === null) e = null;
			else {
				var n = t.tag;
				if (n === 13) {
					if (e = u(t), e !== null) return e;
					e = null;
				} else if (n === 31) {
					if (e = d(t), e !== null) return e;
					e = null;
				} else if (n === 3) {
					if (t.stateNode.current.memoizedState.isDehydrated) return t.tag === 3 ? t.stateNode.containerInfo : null;
					e = null;
				} else t !== e && (e = null);
			}
		}
		return xh = e, null;
	}
	function Ch(e) {
		switch (e) {
			case "beforetoggle":
			case "cancel":
			case "click":
			case "close":
			case "contextmenu":
			case "copy":
			case "cut":
			case "auxclick":
			case "dblclick":
			case "dragend":
			case "dragstart":
			case "drop":
			case "focusin":
			case "focusout":
			case "input":
			case "invalid":
			case "keydown":
			case "keypress":
			case "keyup":
			case "mousedown":
			case "mouseup":
			case "paste":
			case "pause":
			case "play":
			case "pointercancel":
			case "pointerdown":
			case "pointerup":
			case "ratechange":
			case "reset":
			case "seeked":
			case "submit":
			case "toggle":
			case "touchcancel":
			case "touchend":
			case "touchstart":
			case "volumechange":
			case "change":
			case "selectionchange":
			case "textInput":
			case "compositionstart":
			case "compositionend":
			case "compositionupdate":
			case "beforeblur":
			case "afterblur":
			case "beforeinput":
			case "blur":
			case "fullscreenchange":
			case "fullscreenerror":
			case "focus":
			case "hashchange":
			case "popstate":
			case "select":
			case "selectstart": return 2;
			case "drag":
			case "dragenter":
			case "dragexit":
			case "dragleave":
			case "dragover":
			case "mousemove":
			case "mouseout":
			case "mouseover":
			case "pointermove":
			case "pointerout":
			case "pointerover":
			case "resize":
			case "scroll":
			case "touchmove":
			case "wheel":
			case "mouseenter":
			case "mouseleave":
			case "pointerenter":
			case "pointerleave": return 8;
			case "message": switch (Re()) {
				case ze: return 2;
				case H: return 8;
				case Be:
				case Ve: return 32;
				case He: return 268435456;
				default: return 32;
			}
			default: return 32;
		}
	}
	var wh = !1, Th = null, Eh = null, Dh = null, Oh = /* @__PURE__ */ new Map(), kh = /* @__PURE__ */ new Map(), Ah = [], jh = "mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(" ");
	function Mh(e, t) {
		switch (e) {
			case "focusin":
			case "focusout":
				Th = null;
				break;
			case "dragenter":
			case "dragleave":
				Eh = null;
				break;
			case "mouseover":
			case "mouseout":
				Dh = null;
				break;
			case "pointerover":
			case "pointerout":
				Oh.delete(t.pointerId);
				break;
			case "gotpointercapture":
			case "lostpointercapture": kh.delete(t.pointerId);
		}
	}
	function Nh(e, t, n, r, i, a) {
		return e === null || e.nativeEvent !== a ? (e = {
			blockedOn: t,
			domEventName: n,
			eventSystemFlags: r,
			nativeEvent: a,
			targetContainers: [i]
		}, t !== null && (t = wt(t), t !== null && mh(t)), e) : (e.eventSystemFlags |= r, t = e.targetContainers, i !== null && t.indexOf(i) === -1 && t.push(i), e);
	}
	function Ph(e, t, n, r, i) {
		switch (t) {
			case "focusin": return Th = Nh(Th, e, t, n, r, i), !0;
			case "dragenter": return Eh = Nh(Eh, e, t, n, r, i), !0;
			case "mouseover": return Dh = Nh(Dh, e, t, n, r, i), !0;
			case "pointerover":
				var a = i.pointerId;
				return Oh.set(a, Nh(Oh.get(a) || null, e, t, n, r, i)), !0;
			case "gotpointercapture": return a = i.pointerId, kh.set(a, Nh(kh.get(a) || null, e, t, n, r, i)), !0;
		}
		return !1;
	}
	function Fh(e) {
		var t = Ct(e.target);
		if (t !== null) {
			var n = l(t);
			if (n !== null) {
				if (t = n.tag, t === 13) {
					if (t = u(n), t !== null) {
						e.blockedOn = t, dt(e.priority, function() {
							hh(n);
						});
						return;
					}
				} else if (t === 31) {
					if (t = d(n), t !== null) {
						e.blockedOn = t, dt(e.priority, function() {
							hh(n);
						});
						return;
					}
				} else if (t === 3 && n.stateNode.current.memoizedState.isDehydrated) {
					e.blockedOn = n.tag === 3 ? n.stateNode.containerInfo : null;
					return;
				}
			}
		}
		e.blockedOn = null;
	}
	function Ih(e) {
		if (e.blockedOn !== null) return !1;
		for (var t = e.targetContainers; 0 < t.length;) {
			var n = bh(e.nativeEvent);
			if (n === null) {
				n = e.nativeEvent;
				var r = new n.constructor(n.type, n);
				sn = r, n.target.dispatchEvent(r), sn = null;
			} else return t = wt(n), t !== null && mh(t), e.blockedOn = n, !1;
			t.shift();
		}
		return !0;
	}
	function Lh(e, t, n) {
		Ih(e) && n.delete(t);
	}
	function Rh() {
		wh = !1, Th !== null && Ih(Th) && (Th = null), Eh !== null && Ih(Eh) && (Eh = null), Dh !== null && Ih(Dh) && (Dh = null), Oh.forEach(Lh), kh.forEach(Lh);
	}
	function zh(e, n) {
		e.blockedOn === n && (e.blockedOn = null, wh || (wh = !0, t.unstable_scheduleCallback(t.unstable_NormalPriority, Rh)));
	}
	var Bh = null;
	function Vh(e) {
		Bh !== e && (Bh = e, t.unstable_scheduleCallback(t.unstable_NormalPriority, function() {
			Bh === e && (Bh = null);
			for (var t = 0; t < e.length; t += 3) {
				var n = e[t], r = e[t + 1], i = e[t + 2];
				if (typeof r != "function") {
					if (Sh(r || n) === null) continue;
					break;
				}
				var a = wt(n);
				a !== null && (e.splice(t, 3), t -= 3, Ws(a, {
					pending: !0,
					data: i,
					method: n.method,
					action: r
				}, r, i));
			}
		}));
	}
	function Hh(e) {
		function t(t) {
			return zh(t, e);
		}
		Th !== null && zh(Th, e), Eh !== null && zh(Eh, e), Dh !== null && zh(Dh, e), Oh.forEach(t), kh.forEach(t);
		for (var n = 0; n < Ah.length; n++) {
			var r = Ah[n];
			r.blockedOn === e && (r.blockedOn = null);
		}
		for (; 0 < Ah.length && (n = Ah[0], n.blockedOn === null);) Fh(n), n.blockedOn === null && Ah.shift();
		if (n = (e.ownerDocument || e).$$reactFormReplay, n != null) for (r = 0; r < n.length; r += 3) {
			var i = n[r], a = n[r + 1], o = i[mt] || null;
			if (typeof a == "function") o || Vh(n);
			else if (o) {
				var s = null;
				if (a && a.hasAttribute("formAction")) {
					if (i = a, o = a[mt] || null) s = o.formAction;
					else if (Sh(i) !== null) continue;
				} else s = o.action;
				typeof s == "function" ? n[r + 1] = s : (n.splice(r, 3), r -= 3), Vh(n);
			}
		}
	}
	function Uh() {
		function e(e) {
			e.canIntercept && e.info === "react-transition" && e.intercept({
				handler: function() {
					return new Promise(function(e) {
						return i = e;
					});
				},
				focusReset: "manual",
				scroll: "manual"
			});
		}
		function t() {
			i !== null && (i(), i = null), r || setTimeout(n, 20);
		}
		function n() {
			if (!r && !navigation.transition) {
				var e = navigation.currentEntry;
				e && e.url != null && navigation.navigate(e.url, {
					state: e.getState(),
					info: "react-transition",
					history: "replace"
				});
			}
		}
		if (typeof navigation == "object") {
			var r = !1, i = null;
			return navigation.addEventListener("navigate", e), navigation.addEventListener("navigatesuccess", t), navigation.addEventListener("navigateerror", t), setTimeout(n, 100), function() {
				r = !0, navigation.removeEventListener("navigate", e), navigation.removeEventListener("navigatesuccess", t), navigation.removeEventListener("navigateerror", t), i !== null && (i(), i = null);
			};
		}
	}
	function Wh(e) {
		this._internalRoot = e;
	}
	Gh.prototype.render = Wh.prototype.render = function(e) {
		var t = this._internalRoot;
		if (t === null) throw Error(s(409));
		dh(t.current, Od(), e, t, null, null);
	}, Gh.prototype.unmount = Wh.prototype.unmount = function() {
		var e = this._internalRoot;
		if (e !== null) {
			this._internalRoot = null;
			var t = e.containerInfo;
			dh(e.current, 2, null, e, null, null), Id(), t[ht] = null;
		}
	};
	function Gh(e) {
		this._internalRoot = e;
	}
	Gh.prototype.unstable_scheduleHydration = function(e) {
		if (e) {
			var t = ut();
			e = {
				blockedOn: null,
				target: e,
				priority: t
			};
			for (var n = 0; n < Ah.length && t !== 0 && t < Ah[n].priority; n++);
			Ah.splice(n, 0, e), n === 0 && Fh(e);
		}
	};
	var Kh = r.version;
	if (Kh !== "19.3.1") throw Error(s(527, Kh, "19.3.1"));
	R.findDOMNode = function(e) {
		var t = e._reactInternals;
		if (t === void 0) throw typeof e.render == "function" ? Error(s(188)) : (e = Object.keys(e).join(","), Error(s(268, e)));
		return e = p(t), e = e === null ? null : m(e), e = e === null ? null : e.stateNode, e;
	};
	var qh = {
		bundleType: 0,
		version: "19.3.1",
		rendererPackageName: "react-dom",
		currentDispatcherRef: L,
		reconcilerVersion: "19.3.1"
	};
	if (typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ < "u") {
		var Jh = __REACT_DEVTOOLS_GLOBAL_HOOK__;
		if (!Jh.isDisabled && Jh.supportsFiber) try {
			Ge = Jh.inject(qh), Ke = Jh;
		} catch {}
	}
	e.createRoot = function(e, t) {
		if (!c(e)) throw Error(s(299));
		var n = !1, r = "", i = pc, a = mc, o = hc;
		return t != null && (!0 === t.unstable_strictMode && (n = !0), t.identifierPrefix !== void 0 && (r = t.identifierPrefix), t.onUncaughtError !== void 0 && (i = t.onUncaughtError), t.onCaughtError !== void 0 && (a = t.onCaughtError), t.onRecoverableError !== void 0 && (o = t.onRecoverableError)), t = lh(e, 1, !1, null, null, n, r, null, i, a, o, Uh), e[ht] = t.current, Uf(e), new Wh(t);
	};
})), c = /* @__PURE__ */ e(((e, t) => {
	function n() {
		if (typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ < "u" && typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE == "function") try {
			__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(n);
		} catch (e) {
			console.error(e);
		}
	}
	n(), t.exports = s();
})), l = /^(https:\/\/|fm1box:)[^\s<>"']+$/i;
function u(e) {
	let t = [], n = (e) => {
		let n = t[t.length - 1];
		e.type === "text" && n?.type === "text" ? n.text += e.text : e.text !== "" && t.push(e);
	}, r = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)/g, i = 0;
	for (let t = r.exec(e); t; t = r.exec(e)) t.index > i && n({
		type: "text",
		text: e.slice(i, t.index)
	}), t[1] === void 0 ? t[2] === void 0 ? t[3] === void 0 ? t[4] !== void 0 && (l.test(t[5]) ? n({
		type: "link",
		text: t[4],
		url: t[5]
	}) : n({
		type: "text",
		text: t[4]
	})) : n({
		type: "em",
		text: t[3]
	}) : n({
		type: "strong",
		text: t[2]
	}) : n({
		type: "code",
		text: t[1]
	}), i = t.index + t[0].length;
	return i < e.length && n({
		type: "text",
		text: e.slice(i)
	}), t;
}
var d = (e) => e.map((e) => e.text).join("");
function f(e) {
	let t = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/.exec(e.trim());
	return t ? `${t[1]}.${t[2].padStart(2, "0")}.${t[3].padStart(2, "0")}` : null;
}
function p(e) {
	let t = e.replace(/\r\n?/g, "\n").split("\n"), n = {
		title: "",
		intro: "",
		releases: [],
		warnings: []
	}, r = null, i = null, a = null, o = [], s = () => {
		if (!a || !r) {
			a = null;
			return;
		}
		let e = u(a.raw.trim()), t = d(e), n = /^([a-z][a-z0-9 /+-]{0,24}):\s/i.exec(t);
		r.items.push({
			section: i,
			area: n ? n[1].toLowerCase() : null,
			text: t,
			inline: e
		}), a = null;
	};
	return t.forEach((e, t) => {
		let c = t + 1, d = /^#\s+(.+)$/.exec(e), p = /^##\s+(.+)$/.exec(e), m = /^###\s+(.+)$/.exec(e);
		if (d && !r) {
			n.title = d[1].trim();
			return;
		}
		if (p) {
			s();
			let e = p[1].trim(), t = /^\[?([^\]\s]+(?:\s[^\]—–-]+?)?)\]?\s*(?:[—–-]\s*(.+))?$/.exec(e), a = (t?.[1] ?? e).trim(), o = t?.[2] ? f(t[2]) : null;
			t?.[2] && !o && n.warnings.push({
				line: c,
				message: `release "${a}": date "${t[2]}" is not YYYY.MM.DD`
			}), r = {
				version: a,
				date: o,
				download: null,
				note: null,
				items: [],
				line: c
			}, n.releases.push(r), i = null;
			return;
		}
		if (!r) {
			e.trim() && o.push(e.trim());
			return;
		}
		if (m) {
			s(), i = m[1].trim();
			return;
		}
		let h = /^[-*+]\s+(.*)$/.exec(e);
		if (h) {
			s(), a = { raw: h[1] };
			return;
		}
		if (a && /^\s{2,}\S/.test(e)) {
			a.raw += ` ${e.trim()}`;
			return;
		}
		if (e.trim() === "") {
			s();
			return;
		}
		s();
		let g = /^\[([^\]]+)\]\(([^)\s]+)\)\s*$/.exec(e.trim());
		if (g && r.items.length === 0 && !r.download) {
			l.test(g[2]) ? r.download = {
				label: g[1],
				url: g[2]
			} : n.warnings.push({
				line: c,
				message: "download link ignored: only https: and fm1box: links are allowed"
			});
			return;
		}
		let _ = /^>\s?(.*)$/.exec(e);
		_ ? r.note = [...r.note ?? [], ...u((r.note ? " " : "") + _[1])] : n.warnings.push({
			line: c,
			message: `unrecognised line: ${e.trim().slice(0, 60)}`
		});
	}), s(), n.intro = o.join(" "), n;
}
// packages/docs/src/markdown.ts
var m = n(), h = c(), g = /* @__PURE__ */ RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028\\u2029\\ufeff]", "g");
function _(e) {
	let t = b(e).replace(g, "").trim();
	return !t || /[\s<>"'`\\]/.test(t) ? null : /^#[A-Za-z0-9_.:-]{1,120}$/.test(t) || /^https:\/\/[^/?#]+/i.test(t) || /^fm1box:[A-Za-z0-9/_.:?=&-]{1,200}$/.test(t) ? t : null;
}
function v(e) {
	let t = b(e).replace(g, "").trim();
	return t ? /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(t) ? t : /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith("/") || t.startsWith("\\") || t.startsWith("//") || /[<>"'`\s\\]/.test(t) || t.split("/").some((e) => e === "..") ? null : /^[\w./ -]{1,200}$/.test(t) ? t : null : null;
}
var y = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: "\"",
	apos: "'",
	nbsp: "\xA0",
	copy: "©",
	reg: "®",
	trade: "™",
	mdash: "—",
	ndash: "–",
	hellip: "…",
	middot: "·",
	times: "×",
	rarr: "→",
	larr: "←",
	laquo: "«",
	raquo: "»"
};
function b(e) {
	return e.includes("&") ? e.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (e, t) => {
		if (t[0] === "#") {
			let e = t[1] === "x" || t[1] === "X" ? Number.parseInt(t.slice(2), 16) : Number.parseInt(t.slice(1), 10);
			return !Number.isFinite(e) || e <= 0 || e > 1114111 || e >= 55296 && e <= 57343 ? "�" : String.fromCodePoint(e);
		}
		return y[t] ?? e;
	}) : e;
}
function x(e) {
	return e.replace(/[&<>"']/g, (e) => e === "&" ? "&amp;" : e === "<" ? "&lt;" : e === ">" ? "&gt;" : e === "\"" ? "&quot;" : "&#39;");
}
function S(e) {
	return (e.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s_-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "section").slice(0, 80);
}
var ee = /[!-/:-@[-`{-~]/;
function te(e, t) {
	let n = 0;
	for (let r = t; r < e.length; r++) {
		let t = e[r];
		if (t === "\\") r++;
		else {
			if (t === "`") {
				let t = e.indexOf("`", r + 1);
				if (t > 0) {
					r = t;
					continue;
				}
			}
			if (t === "[") n++;
			else if (t === "]" && (n--, n === 0)) return r;
		}
	}
	return -1;
}
function C(e, t) {
	if (e[t] !== "(") return null;
	let n = t + 1;
	for (; e[n] === " ";) n++;
	let r = "";
	if (e[n] === "<") {
		let t = e.indexOf(">", n);
		if (t < 0) return null;
		r = e.slice(n + 1, t), n = t + 1;
	} else {
		let t = 0, i = n;
		for (; n < e.length; n++) {
			let r = e[n];
			if (r === "\\") n++;
			else if (r === "(") t++;
			else if (r === ")") {
				if (t === 0) break;
				t--;
			} else if (r === " ") break;
		}
		r = e.slice(i, n);
	}
	for (; e[n] === " ";) n++;
	if (e[n] === "\"" || e[n] === "'") {
		let t = e[n], r = e.indexOf(t, n + 1);
		if (r < 0) return null;
		for (n = r + 1; e[n] === " ";) n++;
	}
	return e[n] === ")" ? {
		dest: r.replace(/\\([!-/:-@[-`{-~])/g, "$1"),
		end: n + 1
	} : null;
}
function w(e, t = 0) {
	let n = [], r = "", i = () => {
		if (r) {
			let e = n[n.length - 1];
			e?.t === "text" ? e.v += b(r) : n.push({
				t: "text",
				v: b(r)
			}), r = "";
		}
	}, a = (e) => {
		i(), n.push(e);
	};
	if (t > 8) return [{
		t: "text",
		v: b(e)
	}];
	let o = 0;
	for (; o < e.length;) {
		let s = e[o];
		if (s === "\\") {
			let t = e[o + 1];
			if (t === "\n") {
				a({ t: "br" }), o += 2;
				continue;
			}
			if (t !== void 0 && ee.test(t)) {
				r += t === "&" ? "&amp;" : t, o += 2;
				continue;
			}
			r += s, o++;
		} else if (s === "\n") for (/ {2,}$/.test(r) ? (r = r.replace(/ +$/, ""), a({ t: "br" })) : (r = r.replace(/ +$/, ""), r += " "), o++; e[o] === " ";) o++;
		else if (s === "`") {
			let t = 1;
			for (; e[o + t] === "`";) t++;
			let n = "`".repeat(t), i = e.indexOf(n, o + t);
			for (; i >= 0 && e[i + t] === "`";) i = e.indexOf(n, i + t + 1);
			if (i >= 0) {
				let n = e.slice(o + t, i).replace(/\n/g, " ");
				n.length > 2 && n.startsWith(" ") && n.endsWith(" ") && n.trim() && (n = n.slice(1, -1)), a({
					t: "code",
					v: n
				}), o = i + t;
				continue;
			}
			r += n, o += t;
		} else if (s === "<") {
			let t = e.indexOf(">", o);
			if (t > o) {
				let n = e.slice(o + 1, t), r = /^[a-z][a-z0-9+.-]*:[^\s<>]*$/i.test(n) ? _(n) : null;
				if (r) {
					a({
						t: "link",
						href: r,
						c: [{
							t: "text",
							v: n
						}]
					}), o = t + 1;
					continue;
				}
			}
			r += s, o++;
		} else {
			if (s === "!" && e[o + 1] === "[") {
				let n = te(e, o + 1), r = n > 0 ? C(e, n + 1) : null;
				if (r) {
					let i = T(w(e.slice(o + 2, n), t + 1)), s = v(r.dest);
					a(s ? {
						t: "image",
						src: s,
						alt: i
					} : {
						t: "text",
						v: i ? `[image: ${i}]` : "[image]"
					}), o = r.end;
					continue;
				}
			}
			if (s === "[") {
				let r = te(e, o), s = r > 0 ? C(e, r + 1) : null;
				if (s) {
					let c = w(e.slice(o + 1, r), t + 1), l = _(s.dest);
					if (l) a({
						t: "link",
						href: l,
						c
					});
					else {
						i();
						for (let e of c) n.push(e);
					}
					o = s.end;
					continue;
				}
			}
			if (s === "*" || s === "_") {
				let n = e[o + 1] === s, i = n ? s + s : s, c = o > 0 ? e[o - 1] : " ", l = e[o + i.length], u = l !== void 0 && !/\s/.test(l), d = s === "_" && /[A-Za-z0-9]/.test(c);
				if (u && !d) {
					let r = o + i.length, c = -1;
					for (; (r = e.indexOf(i, r)) >= 0;) {
						let t = e[r - 1], n = e[r + i.length];
						if (!/\s/.test(t) && r > o + i.length && (s === "*" || n === void 0 || !/[A-Za-z0-9]/.test(n)) && (i.length !== 1 || e[r + 1] !== s && e[r - 1] !== s)) {
							c = r;
							break;
						}
						r += i.length;
					}
					if (c > 0) {
						let r = w(e.slice(o + i.length, c), t + 1);
						a(n ? {
							t: "strong",
							c: r
						} : {
							t: "em",
							c: r
						}), o = c + i.length;
						continue;
					}
				}
				r += i, o += i.length;
			} else r += s, o++;
		}
	}
	return i(), n;
}
function T(e) {
	let t = "";
	for (let n of e) n.t === "text" || n.t === "code" ? t += n.v : n.t === "br" ? t += " " : n.t === "image" ? t += n.alt : t += T(n.c);
	return t;
}
var E = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/, D = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/, O = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/, k = /^ {0,3}>/, ne = /^( {0,3})([-*+])([ \t]+|$)(.*)$/, A = /^( {0,3})(\d{1,9})([.)])([ \t]+|$)(.*)$/, re = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
function ie(e) {
	let t = 0;
	for (let n of e) if (n === " ") t++;
	else if (n === "	") t += 4 - t % 4;
	else break;
	return t;
}
function ae(e, t) {
	let n = 0, r = 0;
	for (; r < e.length && n < t;) {
		if (e[r] === " ") n++;
		else if (e[r] === "	") n += 4 - n % 4;
		else break;
		r++;
	}
	return e.slice(r);
}
var j = (e) => e.trim() === "";
function M(e) {
	let t = e.trim();
	t.startsWith("|") && (t = t.slice(1)), t.endsWith("|") && !t.endsWith("\\|") && (t = t.slice(0, -1));
	let n = [], r = "", i = !1;
	for (let e = 0; e < t.length; e++) {
		let a = t[e];
		a === "\\" && t[e + 1] === "|" ? (r += "|", e++) : (a === "`" && (i = !i), a === "|" && !i ? (n.push(r.trim()), r = "") : r += a);
	}
	return n.push(r.trim()), n;
}
function N(e) {
	let t = ne.exec(e);
	if (t && !O.test(e)) {
		let e = t[3].length > 4 ? 1 : Math.max(1, t[3].length);
		return {
			ordered: !1,
			start: 1,
			contentIndent: t[1].length + 1 + e,
			rest: t[3].length > 4 ? " ".repeat(t[3].length - 1) + t[4] : t[4],
			bullet: t[2]
		};
	}
	let n = A.exec(e);
	if (n) {
		let e = n[4].length > 4 ? 1 : Math.max(1, n[4].length);
		return {
			ordered: !0,
			start: Number(n[2]),
			contentIndent: n[1].length + n[2].length + 1 + e,
			rest: n[5],
			bullet: n[3]
		};
	}
	return null;
}
function P(e, t) {
	if (E.test(e) || D.test(e) || O.test(e) || k.test(e)) return !0;
	let n = N(e);
	return !!(n && n.rest.trim() !== "" && (!n.ordered || n.start === 1) || e.includes("|") && t !== void 0 && re.test(t) && t.includes("-"));
}
function oe(e, t) {
	let n = S(t), r = e.ids.get(n) ?? 0;
	return e.ids.set(n, r + 1), r === 0 ? n : `${n}-${r + 1}`;
}
function se(e, t, n) {
	let r = [];
	if (n > 12) {
		let t = e.join("\n").trim();
		return t ? [{
			t: "paragraph",
			c: [{
				t: "text",
				v: t
			}]
		}] : [];
	}
	let i = 0;
	for (; i < e.length;) {
		let a = e[i];
		if (j(a)) {
			i++;
			continue;
		}
		let o = E.exec(a);
		if (o) {
			let t = o[1], n = ie(a), s = [];
			for (i++; i < e.length;) {
				let r = e[i];
				if (RegExp(`^ {0,3}${t[0] === "`" ? "`" : "~"}{${t.length},}\\s*$`).test(r)) {
					i++;
					break;
				}
				s.push(ae(r, n)), i++;
			}
			r.push({
				t: "code",
				lang: o[2].replace(/[^\w+#.-]/g, "").slice(0, 20),
				v: s.join("\n")
			});
			continue;
		}
		if (ie(a) >= 4) {
			let t = [];
			for (; i < e.length && (ie(e[i]) >= 4 || j(e[i]) && i + 1 < e.length && ie(e[i + 1]) >= 4);) t.push(ae(e[i], 4)), i++;
			r.push({
				t: "code",
				lang: "",
				v: t.join("\n").replace(/\n+$/, "")
			});
			continue;
		}
		let s = D.exec(a);
		if (s) {
			let e = w((s[2] ?? "").trim()), n = T(e);
			r.push({
				t: "heading",
				level: s[1].length,
				id: oe(t, n),
				text: n,
				c: e
			}), i++;
			continue;
		}
		if (O.test(a)) {
			r.push({ t: "hr" }), i++;
			continue;
		}
		if (k.test(a)) {
			let a = [];
			for (; i < e.length && !j(e[i]);) {
				let t = e[i];
				if (k.test(t)) a.push(t.replace(/^ {0,3}> ?/, ""));
				else if (a.length && !P(t, e[i + 1])) a.push(t);
				else break;
				i++;
			}
			r.push({
				t: "blockquote",
				blocks: se(a, t, n + 1)
			});
			continue;
		}
		let c = N(a);
		if (c) {
			let a = [], o = c.ordered ? "o" : "b";
			for (; i < e.length;) {
				let r = N(e[i]);
				if (!r || (r.ordered ? "o" : "b") !== o || ie(e[i]) >= c.contentIndent) break;
				let s = [r.rest], l = r.contentIndent;
				for (i++; i < e.length;) {
					let t = e[i];
					if (j(t)) {
						let t = i + 1;
						for (; t < e.length && j(e[t]);) t++;
						if (t < e.length && ie(e[t]) >= Math.min(l, 2) && !F(e[t], l)) {
							for (; i < t; i++) s.push("");
							continue;
						}
						break;
					}
					let n = ie(t);
					if (n >= l) s.push(ae(t, l)), i++;
					else {
						if (N(t) && n < l) {
							if (n >= 2) {
								s.push(ae(t, Math.min(n, l))), i++;
								continue;
							}
							break;
						}
						if (n >= 2) s.push(ae(t, n)), i++;
						else if (!j(s[s.length - 1] ?? "") && !P(t, e[i + 1])) s.push(t.trim()), i++;
						else break;
					}
				}
				let u = null, d = /^\[([ xX])\][ \t]+/.exec(s[0] ?? "");
				d && (u = d[1] !== " ", s[0] = s[0].slice(d[0].length)), a.push({
					blocks: se(s, t, n + 1),
					checked: u
				});
				let f = i;
				for (; f < e.length && j(e[f]);) f++;
				f < e.length && N(e[f]) && ie(e[f]) < c.contentIndent && (N(e[f]).ordered ? "o" : "b") === o && (i = f);
			}
			r.push({
				t: "list",
				ordered: c.ordered,
				start: c.start,
				items: a
			});
			continue;
		}
		let l = e[i + 1];
		if (a.includes("|") && l !== void 0 && re.test(l) && l.includes("-")) {
			let t = M(a), n = M(l);
			if (n.length === t.length) {
				let a = n.map((e) => e.startsWith(":") && e.endsWith(":") ? "center" : e.endsWith(":") ? "right" : e.startsWith(":") ? "left" : null), o = [];
				for (i += 2; i < e.length && !j(e[i]) && e[i].includes("|") && !P(e[i].replace(/\|/g, ""), void 0);) {
					let n = M(e[i]);
					o.push(t.map((e, t) => w(n[t] ?? ""))), i++;
				}
				r.push({
					t: "table",
					align: a,
					head: t.map((e) => w(e)),
					rows: o
				});
				continue;
			}
		}
		let u = [a.replace(/^\s+/, "")];
		i++;
		let d = 0;
		for (; i < e.length;) {
			let t = e[i];
			if (j(t)) break;
			if (/^ {0,3}=+\s*$/.test(t)) {
				d = 1, i++;
				break;
			}
			if (/^ {0,3}-+\s*$/.test(t)) {
				d = 2, i++;
				break;
			}
			if (P(t, e[i + 1])) break;
			u.push(t.replace(/^\s+/, "")), i++;
		}
		let f = u.join("\n").replace(/[ \t]+$/, "");
		if (d) {
			let e = w(f), n = T(e);
			r.push({
				t: "heading",
				level: d,
				id: oe(t, n),
				text: n,
				c: e
			});
		} else r.push({
			t: "paragraph",
			c: w(f)
		});
	}
	return r;
}
function F(e, t) {
	return !!N(e) && ie(e) < Math.min(2, t);
}
function I(e) {
	let t = e.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n"), n = {};
	if (!t.startsWith("---\n")) return {
		frontMatter: n,
		body: t,
		bodyLine: 1
	};
	let r = t.split("\n"), i = r.findIndex((e, t) => t > 0 && t < 80 && /^(---|\.\.\.)\s*$/.test(e));
	if (i < 0) return {
		frontMatter: n,
		body: t,
		bodyLine: 1
	};
	for (let e of r.slice(1, i)) {
		let t = /^([A-Za-z][\w-]{0,40}):\s*(.*)$/.exec(e);
		t && (n[t[1].toLowerCase()] = t[2].trim().replace(/^(["'])(.*)\1$/, "$2"));
	}
	return {
		frontMatter: n,
		body: r.slice(i + 1).join("\n"),
		bodyLine: i + 2
	};
}
function ce(e) {
	let { frontMatter: t, body: n } = I(String(e ?? ""));
	return {
		frontMatter: t,
		blocks: se((n.length > 2e6 ? n.slice(0, 2e6) : n).replace(/\u0000/g, "�").split("\n"), { ids: /* @__PURE__ */ new Map() }, 0)
	};
}
function le(e, t = 3) {
	let n = [];
	for (let r of e) r.t === "heading" && r.level <= t && n.push({
		id: r.id,
		level: r.level,
		text: r.text
	});
	return n;
}
function ue(e) {
	let t = [], n = (e) => {
		for (let r of e) if (r.t === "heading" || r.t === "paragraph") t.push(T(r.c));
		else if (r.t === "code") t.push(r.v);
		else if (r.t === "blockquote") n(r.blocks);
		else if (r.t === "list") for (let e of r.items) n(e.blocks);
		else if (r.t === "table") {
			t.push(r.head.map(T).join(" "));
			for (let e of r.rows) t.push(e.map(T).join(" "));
		}
	};
	return n(e), t.join("\n");
}
function de(e, t) {
	if (e.startsWith("data:image/")) return v(e);
	let n = t?.(e) ?? null;
	return n && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(n) ? n : null;
}
// packages/docs/src/model.ts
var fe = [
	"changelog",
	"manual",
	"reference",
	"hotkeys",
	"pitch",
	"firmware-page"
], pe = (e) => e.map((e) => e.type === "text" ? {
	t: "text",
	v: e.text
} : e.type === "code" ? {
	t: "code",
	v: e.text
} : e.type === "strong" ? {
	t: "strong",
	c: [{
		t: "text",
		v: e.text
	}]
} : e.type === "em" ? {
	t: "em",
	c: [{
		t: "text",
		v: e.text
	}]
} : {
	t: "link",
	href: e.url,
	c: [{
		t: "text",
		v: e.text
	}]
});
function L(e, t = 72) {
	let n = e.replace(/\s+/g, " ").trim(), r = /^(.{8,}?[.!?])(\s|$)/.exec(n), i = r && r[1].length <= t ? r[1] : n;
	if (i.length <= t) return i;
	let a = i.slice(0, t), o = a.lastIndexOf(" ");
	return `${(o > t * .5 ? a.slice(0, o) : a).replace(/[,;:\s—–-]+$/, "")}…`;
}
function R(e) {
	let t = T(e).replace(/\s+/g, " ").trim(), n = e[0];
	if (n && (n.t === "strong" || n.t === "code")) {
		let e = T([n]).trim(), r = t.slice(e.length).replace(/^\s*[—–:\-|]\s*/, "").trim();
		if (e) return {
			title: e,
			summary: r || e
		};
	}
	let r = /^(.{2,60}?)\s+[—–]\s+(.+)$/.exec(t) ?? /^([^:]{2,48}):\s+(.+)$/.exec(t);
	return r ? {
		title: r[1].trim(),
		summary: r[2].trim()
	} : {
		title: me(t),
		summary: t
	};
}
function me(e) {
	let t = e.replace(/\s+/g, " ").trim(), n = t.split(" ");
	if (n.length <= 7) return t.replace(/[.;:,]+$/, "");
	let r = /^(.+?)(?:,|;|:| — | – | \(| with | for | that | which | so | when | from | to | in | on | via | using )/.exec(t)?.[1]?.trim(), i = r ? r.split(" ").length : 0;
	return r && i >= 2 && i <= 7 ? r : `${n.slice(0, 6).join(" ").replace(/[.,;:]+$/, "")}…`;
}
function he(e) {
	let t = e.title.replace(/…$/, "").trim();
	return e.summary === e.title ? "" : t && e.summary.toLowerCase().startsWith(t.toLowerCase()) ? e.summary.slice(t.length).replace(/^[\s,;:—–-]+/, "").trim() : e.summary;
}
function z(e, t) {
	return `${(e.match(/[A-Za-z0-9]/)?.[0] ?? "X").toUpperCase()}${t + 1}`;
}
function ge(e) {
	for (let t of e) {
		let e = t.t === "paragraph" || t.t === "heading" ? t.c : null;
		if (e) {
			for (let t of e) if (t.t === "image") return {
				src: t.src,
				alt: t.alt
			};
		}
	}
	return null;
}
function _e(e, t, n) {
	let r = [], i = (n, i, a, o, s) => {
		let c = z(t, r.length);
		r.push({
			id: s ?? `${e}-${c.toLowerCase()}`,
			code: c,
			title: n,
			summary: i,
			body: a,
			inline: o,
			group: e
		});
	};
	if (n.some((e) => e.t === "heading" && e.level === 3)) {
		let e = null, t = () => {
			if (!e) return;
			let t = e.body.find((e) => e.t === "paragraph"), n = t && t.t === "paragraph" ? T(t.c) : L(ue(e.body), 140);
			i(e.h.text, n.replace(/\s+/g, " ").trim(), e.body, e.h.c, e.h.id);
		};
		for (let r of n) r.t === "heading" && r.level === 3 ? (t(), e = {
			h: r,
			body: []
		}) : e && e.body.push(r);
		return t(), r;
	}
	let a = n.filter((e) => e.t === "list");
	if (a.length) {
		for (let e of a) for (let t of e.items) {
			let e = t.blocks[0], n = e && (e.t === "paragraph" || e.t === "heading") ? e.c : [], { title: r, summary: a } = R(n);
			r && i(r, a, t.blocks.slice(e && e.t === "paragraph" ? 1 : 0).length ? t.blocks : [], n);
		}
		return r;
	}
	for (let e of n) if (e.t === "table") for (let t of e.rows) {
		let e = T(t[0] ?? []).trim();
		if (!e) continue;
		let n = t.slice(1).map((e) => T(e).trim()).filter(Boolean), r = [{
			t: "strong",
			c: t[0] ?? []
		}, ...n.length ? [{
			t: "text",
			v: ` — ${n.join(" · ")}`
		}] : []];
		i(e, n.join(" · ") || e, [], r);
	}
	return r;
}
function B(e, t = {}) {
	let n = t.kind ?? ve(e, t.id);
	if (n === "changelog") return xe(e, t);
	let r = ce(e), i = r.blocks, a = r.frontMatter.title ?? t.title ?? "", o = i.findIndex((e) => e.t === "heading" && e.level === 1);
	if (o >= 0 && o === i.findIndex((e) => e.t === "heading")) {
		let e = i[o];
		r.frontMatter.title || (a = e.text), i = [...i.slice(0, o), ...i.slice(o + 1)];
	}
	let s = i.findIndex((e) => e.t === "heading" && e.level <= 2), c = s < 0 ? i : i.slice(0, s), l = r.frontMatter.tagline ?? r.frontMatter.subtitle ?? "";
	if (!l) {
		let e = c.find((e) => e.t === "paragraph");
		e && e.t === "paragraph" && !e.c.some((e) => e.t === "image") && (l = L(T(e.c), 160));
	}
	let u = [], d = null, f = () => {
		if (!d) return;
		let e = d.body.find((e) => e.t === "paragraph" && !e.c.every((e) => e.t === "image"));
		u.push({
			id: d.h.id,
			number: u.length + 1,
			title: d.h.text,
			lead: e && e.t === "paragraph" ? e.c : null,
			blocks: d.body,
			items: _e(d.h.id, d.h.text, d.body),
			hero: ge(d.body)
		});
	};
	for (let e of s < 0 ? [] : i.slice(s)) e.t === "heading" && e.level <= 2 ? (f(), d = {
		h: e,
		body: []
	}) : d && d.body.push(e);
	if (f(), a ||= t.title ?? u[0]?.title ?? "Untitled", !u.length && c.length) {
		let e = S(a);
		u.push({
			id: e,
			number: 1,
			title: a,
			lead: null,
			blocks: c,
			items: _e(e, a, c),
			hero: ge(c)
		}), c = [];
	}
	return {
		id: t.id ?? S(a),
		kind: n,
		title: a,
		subtitle: l,
		frontMatter: r.frontMatter,
		intro: c,
		blocks: i,
		groups: u,
		releases: [],
		outline: le(i),
		markdown: e
	};
}
function ve(e, t) {
	let n = /^---\r?\n[\s\S]*?^kind:\s*([a-z-]+)\s*$/m.exec(e.slice(0, 2e3));
	return n && fe.includes(n[1]) ? n[1] : t && /changelog/i.test(t) ? "changelog" : "manual";
}
var ye = {
	app: "App and shell",
	security: "Security",
	setup: "Setup",
	assistant: "Assistant",
	tools: "Tools",
	project: "Projects",
	screens: "Screens",
	motion: "Motion",
	dsp: "Sound and DSP",
	budget: "Resource budget",
	hub: "Firmware hub",
	anatomy: "Anatomy",
	composer: "Composer",
	emulator: "Emulator",
	device: "Device",
	build: "Build",
	export: "Export",
	docs: "Documentation",
	fix: "Fixes",
	general: "General"
};
function be(e) {
	return ye[e] ?? e.charAt(0).toUpperCase() + e.slice(1);
}
function xe(e, t = {}) {
	let n = p(e), r = ce(e), i = /* @__PURE__ */ new Map(), a = n.releases.map((e) => {
		let t = `v${S(e.version)}`, n = e.items.map((n, r) => {
			let a = n.area ?? "general", o = n.area ? n.text.replace(/^[^:]+:\s*/, "") : n.text, s = pe(n.inline);
			n.area && s[0]?.t === "text" && (s = [{
				t: "text",
				v: s[0].v.replace(/^[^:]+:\s*/, "")
			}, ...s.slice(1)]);
			let { title: c } = R(w(o)), l = {
				id: `${t}-${r + 1}`,
				code: "",
				title: c,
				summary: o,
				body: [],
				inline: s,
				group: `area-${S(a)}`,
				meta: e.version
			};
			return i.has(a) || i.set(a, []), i.get(a).push(l), l;
		});
		return {
			id: t,
			version: e.version,
			date: e.date,
			download: e.download ? {
				label: e.download.label,
				href: e.download.url
			} : null,
			note: e.note ? pe(e.note) : null,
			items: n
		};
	}), o = [...i.entries()].map(([e, t], n) => {
		let r = be(e);
		t.forEach((e, t) => {
			e.code = z(r, t);
		});
		let i = [...new Set(t.map((e) => e.meta))];
		return {
			id: `area-${S(e)}`,
			number: n + 1,
			title: r,
			items: t,
			hero: null,
			blocks: [],
			lead: [{
				t: "text",
				v: `${t.length} change${t.length === 1 ? "" : "s"} to ${r.toLowerCase()} across ${i.length} release${i.length === 1 ? "" : "s"}.`
			}]
		};
	}), s = r.blocks.filter((e) => e.t !== "heading" || e.level !== 1);
	return {
		id: t.id ?? "changelog",
		kind: "changelog",
		title: n.title || t.title || "Changelog",
		subtitle: L(n.intro, 160),
		frontMatter: r.frontMatter,
		intro: n.intro ? [{
			t: "paragraph",
			c: w(n.intro)
		}] : [],
		blocks: s,
		groups: o,
		releases: a,
		outline: a.map((e) => ({
			id: e.id,
			level: 2,
			text: e.date ? `${e.version} — ${e.date}` : e.version
		})),
		markdown: e
	};
}
function Se(e, t) {
	if (!t.length) return !0;
	let n = `${e.code} ${e.title} ${e.summary} ${e.meta ?? ""} ${ue(e.body)}`.toLowerCase();
	return t.every((e) => n.includes(e));
}
var Ce = (e) => (e ?? "").toLowerCase().split(/\s+/).map((e) => e.trim()).filter(Boolean).slice(0, 12);
function we(e, t) {
	let n = Ce(t.query), r = t.version || null, i = t.group || null;
	if (!n.length && !r && !i) return e;
	let a = (e) => Se(e, n) && (!r || e.meta === r || !e.meta) && (!i || e.group === i), o = e.releases.filter((e) => !r || e.version === r).map((e) => ({
		...e,
		items: e.items.filter(a)
	})).filter((e) => e.items.length || !n.length && !i), s = e.groups.filter((e) => !i || e.id === i).map((t) => {
		let i = t.items.filter(a), o = n.length > 0 && !t.items.length && n.every((e) => `${t.title} ${ue(t.blocks)}`.toLowerCase().includes(e));
		return {
			...t,
			items: i,
			match: i.length > 0 || o || !n.length && (!r || e.kind !== "changelog")
		};
	}).filter((e) => e.match).map(({ match: e, ...t }) => t);
	return {
		...e,
		releases: o,
		groups: s
	};
}
function Te(e) {
	return {
		items: e.groups.reduce((e, t) => e + t.items.length, 0),
		groups: e.groups.length,
		releases: e.releases.length
	};
}
// node_modules/.pnpm/react@19.3.1/node_modules/react/cjs/react-jsx-runtime.production.js
var Ee = /* @__PURE__ */ e(((e) => {
	var t = Symbol.for("react.transitional.element"), n = Symbol.for("react.fragment");
	function r(e, n, r) {
		var i = null;
		if (r !== void 0 && (i = "" + r), n.key !== void 0 && (i = "" + n.key), "key" in n) for (var a in r = {}, n) a !== "key" && (r[a] = n[a]);
		else r = n;
		return n = r.ref, {
			$$typeof: t,
			type: e,
			key: i,
			ref: n === void 0 ? null : n,
			props: r
		};
	}
	e.Fragment = n, e.jsx = r, e.jsxs = r;
})), V = (/* @__PURE__ */ e(((e, t) => {
	t.exports = Ee();
})))(), De = (0, m.createContext)({ mode: "export" }), Oe = () => (0, m.useContext)(De);
function ke({ href: e, children: t, className: n, title: r }) {
	let i = Oe(), a = _(e);
	return a ? /* @__PURE__ */ (0, V.jsx)("a", {
		href: a,
		className: n,
		title: r ?? (a.startsWith("https:") ? `Open ${a} in the system browser` : void 0),
		onClick: (e) => {
			i.mode === "app" && (e.preventDefault(), a.startsWith("#") ? (e.currentTarget.closest(".fmd-root") ?? document).querySelector(`[id="${CSS.escape(a.slice(1))}"]`)?.scrollIntoView({
				block: "start",
				behavior: "smooth"
			}) : i.onLink?.(a));
		},
		rel: "noreferrer noopener",
		children: t
	}) : /* @__PURE__ */ (0, V.jsx)(V.Fragment, { children: t });
}
function Ae({ src: e, alt: t, className: n }) {
	let r = de(e, Oe().resolveImage);
	return r ? /* @__PURE__ */ (0, V.jsx)("img", {
		src: r,
		alt: t,
		className: n
	}) : /* @__PURE__ */ (0, V.jsx)("span", {
		className: "fmd-img-missing",
		title: `Image not available: ${e}`,
		children: t || "image"
	});
}
function je({ nodes: e }) {
	return /* @__PURE__ */ (0, V.jsx)(V.Fragment, { children: e.map((e, t) => {
		switch (e.t) {
			case "text": return e.v;
			case "code": return /* @__PURE__ */ (0, V.jsx)("code", { children: e.v }, t);
			case "strong": return /* @__PURE__ */ (0, V.jsx)("strong", { children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.c }) }, t);
			case "em": return /* @__PURE__ */ (0, V.jsx)("em", { children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.c }) }, t);
			case "br": return /* @__PURE__ */ (0, V.jsx)("br", {}, t);
			case "link": return /* @__PURE__ */ (0, V.jsx)(ke, {
				href: e.href,
				children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.c })
			}, t);
			case "image": return /* @__PURE__ */ (0, V.jsx)(Ae, {
				src: e.src,
				alt: e.alt
			}, t);
			default: return null;
		}
	}) });
}
function Me({ blocks: e, number: t, headingOffset: n = 0 }) {
	return /* @__PURE__ */ (0, V.jsx)(V.Fragment, { children: e.map((e, r) => {
		switch (e.t) {
			case "heading": {
				let i = `h${Math.min(6, Math.max(1, e.level + n))}`, a = t?.(e.id);
				return /* @__PURE__ */ (0, V.jsxs)(i, {
					id: e.id,
					children: [a ? /* @__PURE__ */ (0, V.jsx)("span", {
						className: "fmd-num",
						children: a
					}) : null, /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.c })]
				}, r);
			}
			case "paragraph":
				if (e.c.length === 1 && e.c[0].t === "image") {
					let t = e.c[0];
					return /* @__PURE__ */ (0, V.jsxs)("figure", {
						className: "fmd-figure",
						children: [/* @__PURE__ */ (0, V.jsx)(Ae, {
							src: t.src,
							alt: t.alt
						}), t.alt ? /* @__PURE__ */ (0, V.jsx)("figcaption", { children: t.alt }) : null]
					}, r);
				}
				return /* @__PURE__ */ (0, V.jsx)("p", { children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.c }) }, r);
			case "hr": return /* @__PURE__ */ (0, V.jsx)("hr", {}, r);
			case "code": return /* @__PURE__ */ (0, V.jsx)("pre", {
				className: "fmd-code",
				children: /* @__PURE__ */ (0, V.jsx)("code", { children: e.v })
			}, r);
			case "blockquote": return /* @__PURE__ */ (0, V.jsx)("blockquote", { children: /* @__PURE__ */ (0, V.jsx)(Me, {
				blocks: e.blocks,
				number: t,
				headingOffset: n
			}) }, r);
			case "list": {
				let i = e.items.map((e, r) => {
					let i = e.blocks.length === 1 && e.blocks[0].t === "paragraph" ? e.blocks[0] : null;
					return /* @__PURE__ */ (0, V.jsxs)("li", {
						className: e.checked === null ? void 0 : "fmd-task",
						children: [e.checked === null ? null : /* @__PURE__ */ (0, V.jsx)("input", {
							type: "checkbox",
							disabled: !0,
							checked: e.checked,
							readOnly: !0,
							"aria-label": e.checked ? "done" : "not done"
						}), i && i.t === "paragraph" ? /* @__PURE__ */ (0, V.jsx)(je, { nodes: i.c }) : /* @__PURE__ */ (0, V.jsx)(Me, {
							blocks: e.blocks,
							number: t,
							headingOffset: n
						})]
					}, r);
				});
				return e.ordered ? /* @__PURE__ */ (0, V.jsx)("ol", {
					start: e.start === 1 ? void 0 : e.start,
					children: i
				}, r) : /* @__PURE__ */ (0, V.jsx)("ul", { children: i }, r);
			}
			case "table": return /* @__PURE__ */ (0, V.jsx)("div", {
				className: "fmd-table-wrap",
				children: /* @__PURE__ */ (0, V.jsxs)("table", {
					className: "fmd-table",
					children: [/* @__PURE__ */ (0, V.jsx)("thead", { children: /* @__PURE__ */ (0, V.jsx)("tr", { children: e.head.map((t, n) => /* @__PURE__ */ (0, V.jsx)("th", {
						style: e.align[n] ? { textAlign: e.align[n] } : void 0,
						children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: t })
					}, n)) }) }), /* @__PURE__ */ (0, V.jsx)("tbody", { children: e.rows.map((t, n) => /* @__PURE__ */ (0, V.jsx)("tr", { children: t.map((t, n) => /* @__PURE__ */ (0, V.jsx)("td", {
						style: e.align[n] ? { textAlign: e.align[n] } : void 0,
						children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: t })
					}, n)) }, n)) })]
				})
			}, r);
			default: return null;
		}
	}) });
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/util.js
function Ne(e) {
	let t = Object.values(e).filter((e) => typeof e == "number");
	return Object.entries(e).filter(([e, n]) => t.indexOf(+e) === -1).map(([e, t]) => t);
}
function Pe(e, t = "|") {
	return e.map((e) => tt(e)).join(t);
}
function Fe(e, t) {
	return typeof t == "bigint" ? t.toString() : t;
}
var Ie = class {
	constructor(e) {
		this._getter = e, this._value = void 0;
	}
	get value() {
		let e = this._getter;
		return e !== void 0 && (this._value = e(), this._getter = void 0), this._value;
	}
};
function Le(e) {
	return new Ie(e);
}
function Re(e) {
	return e == null;
}
function ze(e) {
	let t = +!!e.startsWith("^"), n = e.endsWith("$") ? e.length - 1 : e.length;
	return e.slice(t, n);
}
function H(e, t) {
	let n = e / t, r = Math.round(n), i = 4 * 2 ** -52 * Math.max(Math.abs(n), 1);
	return Math.abs(n - r) < i ? 0 : n - r;
}
function Be(e, t, n) {
	Object.defineProperty(e, t, {
		value: n,
		writable: !0,
		enumerable: !0,
		configurable: !0
	});
}
function Ve(e) {
	let t = Object.getOwnPropertyDescriptor(e, "shape");
	return t?.get ? t.get.raw : t?.value;
}
function He(e) {
	return Ve(e._zod.def) ?? e._zod.def.shape;
}
function Ue(e, t, n) {
	Object.defineProperty(e, t, {
		get() {
			let e = n();
			return Be(this, t, e), e;
		},
		enumerable: !0,
		configurable: !0
	});
}
function We(e, t, n) {
	t in e ? Be(e, t, n) : e[t] = n;
}
function Ge(e, t, n, r) {
	let i = He(t);
	for (let a of n) {
		let n = Object.getOwnPropertyDescriptor(i, a);
		n.enumerable && (n.get ? Ue(e, a, () => {
			let e = t._zod.def.shape[a];
			return r ? r(e, a) : e;
		}) : We(e, a, r ? r(n.value, a) : n.value));
	}
}
function Ke(e, t) {
	for (let n of Reflect.ownKeys(t)) {
		let r = Object.getOwnPropertyDescriptor(t, n);
		r.enumerable && (r.get ? Ue(e, n, () => t[n]) : We(e, n, r.value));
	}
}
function qe(...e) {
	let t = {};
	for (let n of e) {
		let e = Object.getOwnPropertyDescriptors(n);
		Object.assign(t, e);
	}
	return Object.defineProperties({}, t);
}
function U(e) {
	return JSON.stringify(e);
}
function Je(e) {
	return e.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var Ye = "captureStackTrace" in Error ? Error.captureStackTrace : (...e) => {};
function Xe(e) {
	return typeof e == "object" && !!e && !Array.isArray(e);
}
var W = /* @__PURE__*/ Le(() => {
	if (Vt.jitless || typeof navigator < "u" && navigator?.userAgent?.includes("Cloudflare")) return !1;
	try {
		return Function(""), !0;
	} catch {
		return !1;
	}
});
function Ze(e) {
	if (Xe(e) === !1) return !1;
	let t = e.constructor;
	if (t === void 0 || typeof t != "function") return !0;
	let n = t.prototype;
	return Xe(n) !== !1 && Object.prototype.hasOwnProperty.call(n, "isPrototypeOf") !== !1;
}
function Qe(e) {
	return Ze(e) ? { ...e } : Array.isArray(e) ? [...e] : e instanceof Map ? new Map(e) : e instanceof Set ? new Set(e) : e;
}
var $e = /* @__PURE__*/ new Set([
	"string",
	"number",
	"symbol"
]);
function G(e) {
	return e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function et(e, t, n) {
	let r = new e._zod.constr(t ?? e._zod.def);
	return (!t || n?.parent) && (r._zod.parent = e), r;
}
function K(e) {
	let t = e;
	if (!t) return {};
	if (typeof t == "string") return { error: () => t };
	if (t?.message !== void 0) {
		if (t?.error !== void 0) throw Error("Cannot specify both `message` and `error` params");
		t.error = t.message;
	}
	return delete t.message, typeof t.error == "string" ? {
		...t,
		error: () => t.error
	} : t;
}
function tt(e) {
	return typeof e == "bigint" ? e.toString() + "n" : typeof e == "string" ? `"${e}"` : `${e}`;
}
function nt(e) {
	return Object.keys(e).filter((t) => e[t]._zod.optin !== void 0 && e[t]._zod.optout === "optional");
}
var rt = {
	safeint: [-(2 ** 53 - 1), 2 ** 53 - 1],
	int32: [-0x80000000, 0x7fffffff],
	uint32: [0, 0xffffffff],
	float32: [-34028234663852886e22, 34028234663852886e22],
	float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}, it = {
	int64: [/* @__PURE__*/ BigInt("-9223372036854775808"), /* @__PURE__*/ BigInt("9223372036854775807")],
	uint64: [/* @__PURE__*/ BigInt(0), /* @__PURE__*/ BigInt("18446744073709551615")]
};
function at(e, t) {
	let n = e._zod.def, r = n.checks;
	if (r && r.length > 0) throw Error(".pick() cannot be used on object schemas containing refinements");
	let i = {};
	return Ge(i, e, ot(e, t)), et(e, qe(n, {
		shape: i,
		checks: []
	}));
}
function ot(e, t) {
	let n = He(e), r = [];
	for (let e of Reflect.ownKeys(t)) {
		if (!Object.getOwnPropertyDescriptor(n, e)?.enumerable) throw Error(`Unrecognized key: "${String(e)}"`);
		t[e] && r.push(e);
	}
	return r;
}
function st(e, t) {
	let n = e._zod.def, r = n.checks;
	if (r && r.length > 0) throw Error(".omit() cannot be used on object schemas containing refinements");
	let i = new Set(ot(e, t)), a = {};
	return Ge(a, e, Reflect.ownKeys(He(e)).filter((e) => !i.has(e))), et(e, qe(n, {
		shape: a,
		checks: []
	}));
}
function q(e, t) {
	if (!Ze(t)) throw Error("Invalid input to extend: expected a plain object");
	let n = e._zod.def.checks;
	if (n && n.length > 0) {
		let n = He(e);
		for (let e of Reflect.ownKeys(t)) if (Object.getOwnPropertyDescriptor(n, e) !== void 0) throw Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
	}
	return et(e, qe(e._zod.def, { shape: ct(e, t) }));
}
function ct(e, t) {
	let n = {};
	return Ge(n, e, Reflect.ownKeys(He(e))), Ke(n, t), n;
}
function lt(e, t) {
	if (!Ze(t)) throw Error("Invalid input to safeExtend: expected a plain object");
	return et(e, qe(e._zod.def, { shape: ct(e, t) }));
}
function ut(e, t) {
	if (!t?._zod?.def) throw Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
	if (e._zod.def.checks?.length) throw Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
	let n = {};
	return Ge(n, e, Reflect.ownKeys(He(e))), Ge(n, t, Reflect.ownKeys(He(t))), et(e, qe(e._zod.def, {
		shape: n,
		get catchall() {
			return t._zod.def.catchall;
		},
		checks: t._zod.def.checks ?? []
	}));
}
function dt(e, t, n, r = "partial") {
	let i = t._zod.def.checks;
	if (i && i.length > 0) throw Error(`.${r}() cannot be used on object schemas containing refinements`);
	let a = n ? new Set(ot(t, n)) : void 0, o = {};
	return Ge(o, t, Reflect.ownKeys(He(t)), e && ((t, n) => a && !a.has(n) ? t : new e({
		type: "optional",
		innerType: t
	}))), et(t, qe(t._zod.def, {
		shape: o,
		checks: []
	}));
}
function ft(e, t, n) {
	let r = n ? new Set(ot(t, n)) : void 0, i = {};
	return Ge(i, t, Reflect.ownKeys(He(t)), (t, n) => r && !r.has(n) ? t : new e({
		type: "nonoptional",
		innerType: t
	})), et(t, qe(t._zod.def, { shape: i }));
}
function pt(e, t = 0) {
	if (e.aborted === !0) return !0;
	for (let n = t; n < e.issues.length; n++) if (e.issues[n]?.continue !== !0) return !0;
	return !1;
}
function mt(e, t = 0) {
	if (e.aborted === !0) return !0;
	for (let n = t; n < e.issues.length; n++) if (e.issues[n]?.continue === !1) return !0;
	return !1;
}
function ht(e, t) {
	return t.map((t) => {
		var n;
		return (n = t).path ?? (n.path = []), t.path.unshift(e), t;
	});
}
function gt(e) {
	return typeof e == "string" ? e : e?.message;
}
function _t(e) {
	let t = [];
	for (let n of e ?? []) {
		let e = n._zod.def;
		if (!/_(length|size)$|_equals$/.test(e.check)) break;
		let r = e.maximum ?? e.length ?? e.size;
		r >= 0 && t.push([r, n]);
	}
	return t;
}
function vt(e, t, n) {
	var r;
	for (let i = t; i < e.length; i++) (r = e[i]).schema ?? (r.schema = n);
}
function yt(e, t, n) {
	var r;
	let i = e.inst?._zod?.traits;
	i?.has("$ZodType") && (i.has("$ZodCheck") ? (r = e).schema ?? (r.schema = e.inst) : e.schema = e.inst);
	let a = e.schema === e.inst ? void 0 : e.schema?._zod.def?.error, o = e.message ? e.message : gt(e.inst?._zod.def?.error?.(e)) ?? gt(a?.(e)) ?? gt(t?.error?.(e)) ?? gt(n.customError?.(e)) ?? gt(n.localeError?.(e)) ?? "Invalid input", s = {};
	for (let t of Object.keys(e)) t !== "inst" && t !== "schema" && t !== "continue" && t !== "input" && t !== "__proto__" && (s[t] = e[t]);
	return s.path ??= [], s.message = o, t?.reportInput && (s.input = e.input), s;
}
var bt = /[\uD800-\uDBFF]/;
function xt(e) {
	let t = e.length;
	if (!bt.test(e)) return t;
	let n = t;
	for (let r = 0; r < t - 1; r++) (e.charCodeAt(r) & 64512) == 55296 && (e.charCodeAt(r + 1) & 64512) == 56320 && (n--, r++);
	return n;
}
function St(e) {
	return Array.isArray(e) ? "array" : typeof e == "string" ? "string" : "unknown";
}
function Ct(e) {
	let t = typeof e;
	switch (t) {
		case "number": return Number.isNaN(e) ? "nan" : "number";
		case "object": {
			if (e === null) return "null";
			if (Array.isArray(e)) return "array";
			let t = e;
			if (t && Object.getPrototypeOf(t) !== Object.prototype && "constructor" in t && t.constructor) return t.constructor.name;
		}
	}
	return t;
}
function wt(...e) {
	let [t, n, r] = e;
	return typeof t == "string" ? {
		message: t,
		code: "custom",
		input: n,
		inst: r
	} : { ...t };
}
function Tt(e, t) {
	for (let n in t) {
		let r = Object.getOwnPropertyDescriptor(t, n);
		r.get ? Object.defineProperty(e, n, {
			...r,
			enumerable: !1
		}) : kt(e, n, r.value);
	}
}
function Et(e, t, n, r = !0) {
	return Object.defineProperty(e, t, {
		configurable: !0,
		writable: !0,
		enumerable: r,
		value: n
	}), n;
}
function Dt(e, t, n) {
	return Et(e, t, n, !1);
}
/* @__NO_SIDE_EFFECTS__ */
function Ot(e, t) {
	for (let n in e) {
		let r = e[n];
		Object.defineProperty(t, n, {
			configurable: !0,
			enumerable: !0,
			get() {
				return Et(this, n, r(this));
			},
			set(e) {
				Et(this, n, e);
			}
		});
	}
	return t;
}
function kt(e, t, n) {
	Object.defineProperty(e, t, {
		configurable: !0,
		get() {
			return this == null ? n : Et(this, t, n.bind(this));
		},
		set(e) {
			Et(this, t, e);
		}
	});
}
function At(e, t) {
	let n = Object.getPrototypeOf(e);
	return t in n ? void 0 : n;
}
var J, jt = !1, Mt = {
	configurable: !0,
	get() {
		jt = !0;
	}
};
function Y(e, t, n) {
	let r = Object.getPrototypeOf(e._zod);
	t in r && J !== e._zod ? J = void 0 : (J = e._zod, Object.defineProperty(r, t, {
		configurable: !0,
		get() {
			Object.defineProperty(this, t, Mt);
			let e = jt;
			jt = !1;
			try {
				let r = n(this);
				return jt ? delete this[t] : Object.defineProperty(this, t, {
					configurable: !0,
					writable: !0,
					value: r
				}), jt ||= e, r;
			} catch (n) {
				throw delete this[t], jt ||= e, n;
			}
		},
		set(e) {
			Object.defineProperty(this, t, {
				configurable: !0,
				writable: !0,
				value: e
			});
		}
	}));
}
function Nt(e, t, n, r) {
	let i = At(e, t);
	i && Object.defineProperty(i, t, {
		configurable: !0,
		get() {
			let e = {
				configurable: !0,
				writable: !0,
				enumerable: r,
				value: void 0
			};
			return Object.defineProperty(this, t, e), e.value = n(this), Object.defineProperty(this, t, e), e.value;
		},
		set(e) {
			Object.defineProperty(this, t, {
				configurable: !0,
				writable: !0,
				enumerable: r,
				value: e
			});
		}
	});
}
var Pt = "~constantCatch";
function X(e) {
	let t = () => e;
	return t[Pt] = !0, t;
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/core.js
var Ft, It = {
	value: void 0,
	enumerable: !1
}, Lt = "captureStackTrace" in Error ? Error : null;
function Rt(e) {
	let t = Lt;
	if (t) {
		let n = t.stackTraceLimit;
		if (typeof n == "number") {
			try {
				t.stackTraceLimit = 0;
			} catch {
				return Lt = null, new e();
			}
			try {
				return new e();
			} finally {
				t.stackTraceLimit = n;
			}
		}
	}
	return new e();
}
/* @__NO_SIDE_EFFECTS__ */
function Z(e, t, n, r) {
	let i = {};
	function a(e) {
		this.def = e, this.constr = d, this.traits = /* @__PURE__ */ new Set();
	}
	a.prototype = i;
	let o = n, s = o && /* @__PURE__ */ new WeakSet();
	function c(n, r) {
		if (!n._zod) {
			It.value = new a(r);
			try {
				Object.defineProperty(n, "_zod", It);
			} finally {
				It.value = void 0;
			}
		} else if (n._zod.traits.has(e)) return;
		if (n._zod.traits.add(e), t(n, r), s) {
			let e = Object.getPrototypeOf(n), t = n._zod.constr.prototype, r = e;
			for (; r && r !== t;) r = Object.getPrototypeOf(r);
			let i = r ?? e;
			s.has(i) || (s.add(i), Tt(i, o));
		}
		let i = d.prototype;
		for (let e in i) Object.prototype.hasOwnProperty.call(i, e) && (e in n || (n[e] = i[e].bind(n)));
	}
	let l = r?.Parent ?? Object;
	class u extends l {}
	Object.defineProperty(u, "name", { value: e });
	function d(e) {
		let t = r?.Parent ? Rt(u) : this;
		c(t, e);
		let n = t._zod.deferred;
		if (n) {
			for (let e of n) e();
			t._zod.deferred = void 0;
		}
		let i = globalThis.__zod_globalConfig?.postProcessor;
		return i && i(t), t;
	}
	return Object.defineProperty(d, "init", { value: c }), Object.defineProperty(d, Symbol.hasInstance, { value: (t) => r?.Parent && t instanceof r.Parent ? !0 : t?._zod?.traits?.has(e) }), Object.defineProperty(d, "name", { value: e }), d;
}
var zt = class extends Error {
	constructor() {
		super("Encountered Promise during synchronous parse. Use .parseAsync() instead.");
	}
}, Bt = class extends Error {
	constructor(e) {
		super(`Encountered unidirectional transform during encode: ${e}`), this.name = "ZodEncodeError";
	}
};
(Ft = globalThis).__zod_globalConfig ?? (Ft.__zod_globalConfig = {});
var Vt = globalThis.__zod_globalConfig;
function Ht(e) {
	return e && Object.assign(Vt, e), Vt;
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/errors.js
function Ut() {
	let e = this._zod;
	return e.message ??= JSON.stringify(e.def, Fe, 2), e.message;
}
function Wt(e) {
	this._zod.message = e;
}
var Gt = {
	get: Ut,
	set: Wt,
	enumerable: !0,
	configurable: !0
}, Kt = {
	value: void 0,
	enumerable: !1
}, qt = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]), Jt = /* @__PURE__ */ Z("$ZodError", (e, t) => {
	e.name = "$ZodError", Kt.value = t, Object.defineProperty(e, "issues", Kt), Kt.value = void 0, Object.defineProperty(e, "message", Gt);
	let n = Object.getPrototypeOf(e);
	qt.has(n) || (qt.add(n), Object.defineProperty(n, "toString", {
		configurable: !0,
		enumerable: !1,
		get() {
			let e = () => this.message;
			return Object.defineProperty(this, "toString", {
				value: e,
				configurable: !0,
				writable: !0
			}), e;
		},
		set(e) {
			Object.defineProperty(this, "toString", {
				value: e,
				configurable: !0,
				writable: !0
			});
		}
	}));
});
function Yt(e, t, n) {
	return Object.prototype.hasOwnProperty.call(e, t) || (t === "__proto__" ? Object.defineProperty(e, t, {
		value: n(),
		writable: !0,
		enumerable: !0,
		configurable: !0
	}) : e[t] = n()), e[t];
}
function Xt(e, t = (e) => e.message) {
	let n = {}, r = [];
	for (let i of e.issues) i.path.length > 0 ? Yt(n, i.path[0], () => []).push(t(i)) : r.push(t(i));
	return {
		formErrors: r,
		fieldErrors: n
	};
}
function Zt(e, t = (e) => e.message) {
	let n = { _errors: [] }, r = (e, i = []) => {
		for (let a of e.issues) if (a.code === "invalid_union" && a.errors.length) a.errors.map((e) => r({ issues: e }, [...i, ...a.path]));
		else if (a.code === "invalid_key") r({ issues: a.issues }, [...i, ...a.path]);
		else if (a.code === "invalid_element") r({ issues: a.issues }, [...i, ...a.path]);
		else {
			let e = [...i, ...a.path];
			if (e.length === 0) n._errors.push(t(a));
			else {
				let r = n, i = 0;
				for (; i < e.length;) {
					let n = e[i], o = i === e.length - 1;
					if (n === "_errors") {
						o && r._errors.push(t(a)), i++;
						continue;
					}
					Object.prototype.hasOwnProperty.call(r, n) || Object.defineProperty(r, n, {
						value: { _errors: [] },
						enumerable: !0,
						writable: !0,
						configurable: !0
					});
					let s = r[n];
					o && s._errors.push(t(a)), r = s, i++;
				}
			}
		}
	};
	return r(e), n;
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/parse.js
function Qt(e, t) {
	return {
		callee: t?.callee ?? e,
		Err: t?.Err
	};
}
var $t = (e) => {
	let t = (n, r, i, a) => {
		let o = i ? {
			...i,
			async: !1
		} : { async: !1 }, s = n._zod.run({
			value: r,
			issues: []
		}, o);
		if (s instanceof Promise) throw new zt();
		if (s.issues.length) {
			let n = new ((a?.Err) ?? e)(s.issues.map((e) => yt(e, o, Ht())));
			throw Ye(n, a?.callee ?? t), n;
		}
		return s.value;
	};
	return t;
}, en = (e) => {
	let t = async (n, r, i, a) => {
		let o = i ? {
			...i,
			async: !0
		} : { async: !0 }, s = n._zod.run({
			value: r,
			issues: []
		}, o);
		if (s instanceof Promise && (s = await s), s.issues.length) {
			let n = new ((a?.Err) ?? e)(s.issues.map((e) => yt(e, o, Ht())));
			throw Ye(n, a?.callee ?? t), n;
		}
		return s.value;
	};
	return t;
}, tn = (e) => (t, n, r) => {
	let i = r ? {
		...r,
		async: !1
	} : { async: !1 }, a = t._zod.run({
		value: n,
		issues: []
	}, i);
	if (a instanceof Promise) throw new zt();
	return a.issues.length ? nn(e, a.issues, i) : {
		success: !0,
		data: a.value
	};
};
function nn(e, t, n) {
	let r;
	return {
		success: !1,
		get error() {
			return r || (r = new e(t.map((e) => yt(e, n, Ht()))), t = void 0, n = void 0), r;
		},
		set error(e) {
			r = e, t = void 0, n = void 0;
		}
	};
}
var rn = (e) => async (t, n, r) => {
	let i = r ? {
		...r,
		async: !0
	} : { async: !0 }, a = t._zod.run({
		value: n,
		issues: []
	}, i);
	return a instanceof Promise && (a = await a), a.issues.length ? nn(e, a.issues, i) : {
		success: !0,
		data: a.value
	};
}, an = /* @__PURE__ */ Symbol.for("zod.compile.invalid"), on = /* @__PURE__ */ Symbol.for("zod.compile.fallback"), sn = ((e, t, n) => {
	let r = e._zod.bag.validator;
	if (r !== void 0) {
		if (r(t) !== an) return !0;
		if (r.definite === !0 && n === void 0) return !1;
	}
	return cn(e, t, n);
});
function cn(e, t, n) {
	let r = n ? {
		...n,
		async: !1,
		abortEarly: !0
	} : {
		async: !1,
		abortEarly: !0
	}, i = e._zod.bag.fallbackRun, a;
	if (i ? (r[on] = !0, a = i({
		value: t,
		issues: []
	}, r)) : a = e._zod.run({
		value: t,
		issues: []
	}, r), a instanceof Promise) throw new zt();
	return a.issues.length === 0;
}
var ln = async (e, t, n) => {
	let r = n ? {
		...n,
		async: !0,
		abortEarly: !0
	} : {
		async: !0,
		abortEarly: !0
	}, i = e._zod.run({
		value: t,
		issues: []
	}, r);
	return i instanceof Promise && (i = await i), i.issues.length === 0;
}, un = (e) => {
	let t = $t(e), n = (e, r, i, a) => {
		let o = i ? {
			...i,
			direction: "backward"
		} : { direction: "backward" };
		return t(e, r, o, Qt(n, a));
	};
	return n;
}, dn = (e) => {
	let t = $t(e), n = (e, r, i, a) => t(e, r, i, Qt(n, a));
	return n;
}, fn = (e) => {
	let t = en(e), n = async (e, r, i, a) => {
		let o = i ? {
			...i,
			direction: "backward"
		} : { direction: "backward" };
		return await t(e, r, o, Qt(n, a));
	};
	return n;
}, pn = (e) => {
	let t = en(e), n = async (e, r, i, a) => await t(e, r, i, Qt(n, a));
	return n;
}, mn = (e) => (t, n, r) => {
	let i = r ? {
		...r,
		direction: "backward"
	} : { direction: "backward" };
	return tn(e)(t, n, i);
}, hn = (e) => (t, n, r) => tn(e)(t, n, r), gn = (e) => async (t, n, r) => {
	let i = r ? {
		...r,
		direction: "backward"
	} : { direction: "backward" };
	return rn(e)(t, n, i);
}, _n = (e) => async (t, n, r) => rn(e)(t, n, r), vn = /^[cC][0-9a-z]{6,}$/, yn = /^[0-9a-z]+$/, bn = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/, xn = /^[0-9a-vA-V]{20}$/, Sn = /^[A-Za-z0-9]{27}$/, Cn = /^[a-zA-Z0-9_-]{21}$/;
function wn(e) {
	return RegExp(`^[a-zA-Z0-9_-]{${e}}$`);
}
var Tn = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/, En = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/, Dn = (e) => e ? RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${e}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`) : /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/, On = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/, kn = "^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$";
function An() {
	return new RegExp(kn, "u");
}
var jn = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/, Mn = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/, Nn = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/, Pn = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/, Fn = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/, In = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/, Ln = /^https?$/, Rn = /^\+[1-9]\d{6,14}$/, zn = "(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))";
function Bn(e) {
	return RegExp(`^${e}$`);
}
var Vn = /*@__PURE__*/ Bn(zn);
function Hn(e) {
	let t = "(?:[01]\\d|2[0-3]):[0-5]\\d";
	return typeof e.precision == "number" ? e.precision === -1 ? `${t}` : e.precision === 0 ? `${t}:[0-5]\\d` : `${t}:[0-5]\\d\\.\\d{${e.precision}}` : e.seconds ? `${t}:[0-5]\\d(?:\\.\\d+)?` : `${t}(?::[0-5]\\d(?:\\.\\d+)?)?`;
}
function Un(e) {
	return RegExp(`^${Hn(e)}$`);
}
function Wn(e) {
	let t = ["Z"];
	e.offset && t.push("([+-](?:[01]\\d|2[0-3]):[0-5]\\d)");
	let n = `${Hn({
		precision: e.precision,
		seconds: !0
	})}(?:${t.join("|")})`, r = e.local ? `${n}|${Hn({ precision: e.precision })}` : n;
	return RegExp(`^${zn}T(?:${r})$`);
}
var Gn = /^[\s\S]{0,}$/, Kn = /^-?\d+(?:\.\d+)?$/, qn = /^[^A-Z]*$/, Jn = /^[^a-z]*$/, Yn = /*@__PURE__*/ Z("$ZodCheck", (e, t) => {
	var n;
	e._zod ??= {}, e._zod.def = t, (n = e._zod).onattach ?? (n.onattach = []);
}), Xn = (e) => {
	let t = e.value;
	return !Re(t) && t.length !== void 0;
}, Zn = {
	number: "number",
	bigint: "bigint",
	object: "date"
}, Qn = /*@__PURE__*/ Z("$ZodCheckLessThan", (e, t) => {
	Yn.init(e, t);
	let n = Zn[typeof t.value];
	e._zod.check = (r) => {
		(t.inclusive ? r.value <= t.value : r.value < t.value) || r.issues.push({
			origin: Zn[typeof r.value] ?? n,
			code: "too_big",
			maximum: typeof t.value == "object" ? t.value.getTime() : t.value,
			input: r.value,
			inclusive: t.inclusive,
			inst: e,
			continue: !t.abort
		});
	};
}), $n = /*@__PURE__*/ Z("$ZodCheckGreaterThan", (e, t) => {
	Yn.init(e, t);
	let n = Zn[typeof t.value];
	e._zod.check = (r) => {
		(t.inclusive ? r.value >= t.value : r.value > t.value) || r.issues.push({
			origin: Zn[typeof r.value] ?? n,
			code: "too_small",
			minimum: typeof t.value == "object" ? t.value.getTime() : t.value,
			input: r.value,
			inclusive: t.inclusive,
			inst: e,
			continue: !t.abort
		});
	};
}), er = /*@__PURE__*/ Z("$ZodCheckMultipleOf", (e, t) => {
	Yn.init(e, t), e._zod.check = (n) => {
		if (typeof n.value != typeof t.value) throw Error("Cannot mix number and bigint in multiple_of check.");
		(typeof n.value == "bigint" ? t.value !== BigInt(0) && n.value % t.value === BigInt(0) : H(n.value, t.value) === 0) || n.issues.push({
			origin: typeof n.value,
			code: "not_multiple_of",
			divisor: t.value,
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), tr = /*@__PURE__*/ Z("$ZodCheckNumberFormat", (e, t) => {
	Yn.init(e, t), t.format = t.format || "float64";
	let n = t.format?.includes("int"), r = n ? "int" : "number", [i, a] = rt[t.format];
	e._zod.check = (o) => {
		let s = o.value;
		if (n) {
			if (!Number.isInteger(s)) {
				o.issues.push({
					expected: r,
					format: t.format,
					code: "invalid_type",
					continue: !1,
					input: s,
					inst: e
				});
				return;
			}
			if (!Number.isSafeInteger(s)) {
				s > 0 ? o.issues.push({
					input: s,
					code: "too_big",
					maximum: 2 ** 53 - 1,
					note: "Integers must be within the safe integer range.",
					inst: e,
					origin: r,
					inclusive: !0,
					continue: !t.abort
				}) : o.issues.push({
					input: s,
					code: "too_small",
					minimum: -(2 ** 53 - 1),
					note: "Integers must be within the safe integer range.",
					inst: e,
					origin: r,
					inclusive: !0,
					continue: !t.abort
				});
				return;
			}
		}
		s < i && o.issues.push({
			origin: "number",
			input: s,
			code: "too_small",
			minimum: i,
			inclusive: !0,
			inst: e,
			continue: !t.abort
		}), s > a && o.issues.push({
			origin: "number",
			input: s,
			code: "too_big",
			maximum: a,
			inclusive: !0,
			inst: e,
			continue: !t.abort
		});
	};
}), nr = /*@__PURE__*/ Z("$ZodCheckMaxLength", (e, t) => {
	var n;
	Yn.init(e, t), (n = e._zod.def).when ?? (n.when = Xn), e._zod.check = (n) => {
		let r = n.value, i = r.length;
		if ((typeof r == "string" && i > t.maximum ? xt(r) : i) <= t.maximum) return;
		let a = St(r);
		n.issues.push({
			origin: a,
			code: "too_big",
			maximum: t.maximum,
			inclusive: !0,
			input: r,
			inst: e,
			continue: !t.abort
		});
	};
}), rr = /*@__PURE__*/ Z("$ZodCheckMinLength", (e, t) => {
	var n;
	Yn.init(e, t), (n = e._zod.def).when ?? (n.when = Xn), e._zod.check = (n) => {
		let r = n.value, i = r.length;
		if ((typeof r == "string" && i >= t.minimum && i < t.minimum * 2 ? xt(r) : i) >= t.minimum) return;
		let a = St(r);
		n.issues.push({
			origin: a,
			code: "too_small",
			minimum: t.minimum,
			inclusive: !0,
			input: r,
			inst: e,
			continue: !t.abort
		});
	};
}), ir = /*@__PURE__*/ Z("$ZodCheckLengthEquals", (e, t) => {
	var n;
	Yn.init(e, t), (n = e._zod.def).when ?? (n.when = Xn), e._zod.check = (n) => {
		let r = n.value, i = r.length, a = typeof r == "string" && i >= t.length && i <= t.length * 2 ? xt(r) : i;
		if (a === t.length) return;
		let o = St(r), s = a > t.length;
		n.issues.push({
			origin: o,
			...s ? {
				code: "too_big",
				maximum: t.length
			} : {
				code: "too_small",
				minimum: t.length
			},
			inclusive: !0,
			exact: !0,
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), ar = /*@__PURE__*/ Z("$ZodCheckStringFormat", (e, t) => {
	var n, r;
	Yn.init(e, t), t.pattern ? (n = e._zod).check ?? (n.check = (n) => {
		t.pattern.lastIndex = 0, t.pattern.test(n.value) || n.issues.push({
			origin: "string",
			code: "invalid_format",
			format: t.format,
			input: n.value,
			...t.pattern ? { pattern: t.pattern.toString() } : {},
			inst: e,
			continue: !t.abort
		});
	}) : (r = e._zod).check ?? (r.check = () => {});
}), or = /*@__PURE__*/ Z("$ZodCheckRegex", (e, t) => {
	ar.init(e, t), e._zod.check = (n) => {
		t.pattern.lastIndex = 0, t.pattern.test(n.value) || n.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "regex",
			input: n.value,
			pattern: t.pattern.toString(),
			inst: e,
			continue: !t.abort
		});
	};
}), sr = /*@__PURE__*/ Z("$ZodCheckLowerCase", (e, t) => {
	t.pattern ??= qn, ar.init(e, t);
}), cr = /*@__PURE__*/ Z("$ZodCheckUpperCase", (e, t) => {
	t.pattern ??= Jn, ar.init(e, t);
}), lr = /*@__PURE__*/ Z("$ZodCheckIncludes", (e, t) => {
	Yn.init(e, t);
	let n = G(t.includes);
	t.pattern = new RegExp(typeof t.position == "number" ? `^.{${t.position},}${n}` : n), e._zod.check = (n) => {
		n.value.includes(t.includes, t.position) || n.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "includes",
			includes: t.includes,
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), ur = /*@__PURE__*/ Z("$ZodCheckStartsWith", (e, t) => {
	Yn.init(e, t);
	let n = RegExp(`^${G(t.prefix)}.*`);
	t.pattern ??= n, e._zod.check = (n) => {
		n.value.startsWith(t.prefix) || n.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "starts_with",
			prefix: t.prefix,
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), dr = /*@__PURE__*/ Z("$ZodCheckEndsWith", (e, t) => {
	Yn.init(e, t);
	let n = RegExp(`.*${G(t.suffix)}$`);
	t.pattern ??= n, e._zod.check = (n) => {
		n.value.endsWith(t.suffix) || n.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "ends_with",
			suffix: t.suffix,
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), fr = /*@__PURE__*/ Z("$ZodCheckOverwrite", (e, t) => {
	Yn.init(e, t), e._zod.check = (e) => {
		e.value = t.tx(e.value);
	};
}), pr = class {
	constructor(e = [], t = {}) {
		this.content = [], this.indent = 0, this.args = e, this.closed = t;
	}
	indented(e) {
		this.indent += 1;
		try {
			e(this);
		} finally {
			--this.indent;
		}
	}
	write(e) {
		if (typeof e == "function") {
			e(this, { execution: "sync" }), e(this, { execution: "async" });
			return;
		}
		let t = e.split("\n").filter((e) => e), n = Math.min(...t.map((e) => e.length - e.trimStart().length)), r = t.map((e) => e.slice(n)).map((e) => " ".repeat(this.indent * 2) + e);
		for (let e of r) this.content.push(e);
	}
	compile() {
		let e = Function, t = this?.content ?? [""];
		return new e(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {\n${t.join("\n")}\n};`)(...Object.values(this.closed));
	}
}, mr = {
	major: 4,
	minor: 6,
	patch: 7
}, hr = /*@__PURE__*/ Z("$ZodType", (e, t) => {
	var n;
	e ??= {}, e._zod.def = t, e._zod.bag = e._zod.bag || {}, e._zod.version = mr;
	let r = e._zod.def.checks, i = e._zod.traits.has("$ZodCheck") ? [e, ...r ?? []] : r?.length ? [...r] : [];
	for (let t of i) for (let n of t._zod.onattach) n(e);
	if (i.length === 0) (n = e._zod).deferred ?? (n.deferred = []), e._zod.deferred?.push(() => {
		e._zod.run = e._zod.parse;
	});
	else {
		let t = (t, n, r) => {
			if (t.memo) return t;
			let i = pt(t), a;
			for (let o of n) {
				if (o._zod.def.when) {
					if (mt(t) || !o._zod.def.when(t)) continue;
				} else if (i) continue;
				let n = t.issues.length, s = o._zod.check(t);
				if (s instanceof Promise && r?.async === !1) throw new zt();
				if (a || s instanceof Promise) a = (a ?? Promise.resolve()).then(async () => {
					await s, t.issues.length !== n && (vt(t.issues, n, e), i ||= pt(t, n));
				});
				else {
					if (t.issues.length === n) continue;
					vt(t.issues, n, e), i ||= pt(t, n);
				}
			}
			return a ? a.then(() => t) : t;
		}, n = (n, r, a) => {
			if (pt(n)) return n.aborted = !0, n;
			let o = t(r, i, a);
			if (o instanceof Promise) {
				if (a.async === !1) throw new zt();
				return o.then((t) => e._zod.parse(t, a));
			}
			return e._zod.parse(o, a);
		};
		e._zod.run = (r, a) => {
			if (a.skipChecks) return e._zod.parse(r, a);
			if (a.direction === "backward") {
				let t = e._zod.parse({
					value: r.value,
					issues: []
				}, {
					...a,
					skipChecks: !0
				});
				return t instanceof Promise ? t.then((e) => n(e, r, a)) : n(t, r, a);
			}
			let o = e._zod.parse(r, a);
			if (o instanceof Promise) {
				if (a.async === !1) throw new zt();
				return o.then((e) => t(e, i, a));
			}
			return t(o, i, a);
		};
	}
}, {
	get "~standard"() {
		return Dt(this, "~standard", vr(this));
	},
	set "~standard"(e) {
		Et(this, "~standard", e);
	}
}), gr = (e, t) => e.issues.length ? { issues: e.issues.map((e) => yt(e, t, Ht())) } : { value: e.value };
async function _r(e, t) {
	let n = { async: !0 };
	return gr(await e._zod.run({
		value: t,
		issues: []
	}, n), n);
}
function vr(e) {
	return {
		validate: (t) => {
			let n = { async: !1 };
			try {
				let r = e._zod.run({
					value: t,
					issues: []
				}, n);
				if (!(r instanceof Promise)) return gr(r, n);
			} catch {}
			return _r(e, t);
		},
		vendor: "zod",
		version: 1
	};
}
var yr = /*@__PURE__*/ Z("$ZodString", (e, t) => {
	hr.init(e, t), e._zod.pattern = t.pattern ?? Gn, e._zod.parse = (n, r) => {
		if (t.coerce) try {
			n.value = String(n.value);
		} catch {}
		return typeof n.value == "string" || n.issues.push({
			expected: "string",
			code: "invalid_type",
			input: n.value,
			inst: e
		}), n;
	};
}), br = /*@__PURE__*/ Z("$ZodStringFormat", (e, t) => {
	ar.init(e, t), yr.init(e, t);
}), xr = /*@__PURE__*/ Z("$ZodGUID", (e, t) => {
	t.pattern ??= En, br.init(e, t);
}), Sr = /*@__PURE__*/ Z("$ZodUUID", (e, t) => {
	if (t.version) {
		let e = {
			v1: 1,
			v2: 2,
			v3: 3,
			v4: 4,
			v5: 5,
			v6: 6,
			v7: 7,
			v8: 8
		}[t.version];
		if (e === void 0) throw Error(`Invalid UUID version: "${t.version}"`);
		t.pattern ??= Dn(e);
	} else t.pattern ??= Dn();
	br.init(e, t);
}), Cr = /*@__PURE__*/ Z("$ZodEmail", (e, t) => {
	t.pattern ??= On, br.init(e, t);
});
function wr(e) {
	try {
		return typeof URL < "u" && typeof URL.canParse == "function" ? URL.canParse(e) : (new URL(e), !0);
	} catch {
		return !1;
	}
}
function Tr(e, t) {
	return !("normalize" in t) && !("hostname" in t) && !("protocol" in t) ? wr(e) || 2 : Er(e, t);
}
function Er(e, t) {
	if (!t.normalize && t.protocol?.source === Ln.source && !/^https?:\/\//i.test(e)) return 1;
	try {
		if (typeof URL < "u") {
			let t = URL;
			if (typeof t.parse == "function") return t.parse(e) ?? 2;
		}
		return new URL(e);
	} catch {
		return 2;
	}
}
var Dr = /[\t\n\r]/g;
function Or(e) {
	return e.replace(Dr, "");
}
function kr(e, t) {
	return t.lastIndex = 0, t.test(e.hostname);
}
function Ar(e, t) {
	return t.lastIndex = 0, t.test(e.protocol.endsWith(":") ? e.protocol.slice(0, -1) : e.protocol);
}
var jr = /*@__PURE__*/ Z("$ZodURL", (e, t) => {
	br.init(e, t), e._zod.check = (n) => {
		try {
			let r = n.value.trim(), i = Tr(r, t);
			if (i === 1) {
				n.issues.push({
					code: "invalid_format",
					format: "url",
					note: "Invalid URL format",
					input: n.value,
					inst: e,
					continue: !t.abort
				});
				return;
			}
			if (i === 2) {
				n.issues.push({
					code: "invalid_format",
					format: "url",
					input: n.value,
					inst: e,
					continue: !t.abort
				});
				return;
			}
			if (i === !0) {
				n.value = Or(r);
				return;
			}
			t.hostname && !kr(i, t.hostname) && n.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid hostname",
				pattern: t.hostname.source,
				input: n.value,
				inst: e,
				continue: !t.abort
			}), t.protocol && !Ar(i, t.protocol) && n.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid protocol",
				pattern: t.protocol.source,
				input: n.value,
				inst: e,
				continue: !t.abort
			}), n.value = t.normalize ? i.href : Or(r);
			return;
		} catch {
			n.issues.push({
				code: "invalid_format",
				format: "url",
				input: n.value,
				inst: e,
				continue: !t.abort
			});
		}
	};
}), Mr = /*@__PURE__*/ Z("$ZodEmoji", (e, t) => {
	t.pattern ??= An(), br.init(e, t);
}), Nr = /*@__PURE__*/ Z("$ZodNanoID", (e, t) => {
	if (t.length !== void 0 && (!Number.isInteger(t.length) || t.length < 1)) throw Error(`Invalid nanoid length: ${t.length}`);
	t.pattern ??= t.length === void 0 ? Cn : wn(t.length), br.init(e, t);
}), Pr = /*@__PURE__*/ Z("$ZodCUID", (e, t) => {
	t.pattern ??= vn, br.init(e, t);
}), Fr = /*@__PURE__*/ Z("$ZodCUID2", (e, t) => {
	t.pattern ??= yn, br.init(e, t);
}), Ir = /*@__PURE__*/ Z("$ZodULID", (e, t) => {
	t.pattern ??= bn, br.init(e, t);
}), Lr = /*@__PURE__*/ Z("$ZodXID", (e, t) => {
	t.pattern ??= xn, br.init(e, t);
}), Rr = /*@__PURE__*/ Z("$ZodKSUID", (e, t) => {
	t.pattern ??= Sn, br.init(e, t);
}), zr = /*@__PURE__*/ Z("$ZodISODateTime", (e, t) => {
	t.pattern ??= Wn(t), br.init(e, t);
}), Br = /*@__PURE__*/ Z("$ZodISODate", (e, t) => {
	t.pattern ??= Vn, br.init(e, t);
}), Vr = /*@__PURE__*/ Z("$ZodISOTime", (e, t) => {
	t.pattern ??= Un(t), br.init(e, t);
}), Hr = /*@__PURE__*/ Z("$ZodISODuration", (e, t) => {
	t.pattern ??= Tn, br.init(e, t);
}), Ur = /*@__PURE__*/ Z("$ZodIPv4", (e, t) => {
	t.pattern ??= jn, br.init(e, t);
}), Wr = /^[0-9a-fA-F:.]+$/;
function Gr(e) {
	return Wr.test(e) ? wr(`http://[${e}]`) : !1;
}
var Kr = /*@__PURE__*/ Z("$ZodIPv6", (e, t) => {
	t.pattern ??= Mn, br.init(e, t), e._zod.check = (n) => {
		Gr(n.value) || n.issues.push({
			code: "invalid_format",
			format: "ipv6",
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), qr = /*@__PURE__*/ Z("$ZodCIDRv4", (e, t) => {
	t.pattern ??= Nn, br.init(e, t);
});
function Jr(e) {
	let t = e.split("/");
	if (t.length !== 2) return !1;
	let [n, r] = t;
	if (!r) return !1;
	let i = Number(r);
	return `${i}` !== r || i < 0 || i > 128 ? !1 : Gr(n);
}
var Yr = /*@__PURE__*/ Z("$ZodCIDRv6", (e, t) => {
	t.pattern ??= Pn, br.init(e, t), e._zod.check = (n) => {
		Jr(n.value) || n.issues.push({
			code: "invalid_format",
			format: "cidrv6",
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
});
function Xr(e) {
	if (e === "") return !0;
	if (/\s/.test(e) || e.length % 4 != 0) return !1;
	try {
		return atob(e), !0;
	} catch {
		return !1;
	}
}
var Zr = /^[0-9a-zA-Z+/]*={0,2}$/, Qr = /*@__PURE__*/ Z("$ZodBase64", (e, t) => {
	t.pattern ??= Zr, br.init(e, t), e._zod.check = (n) => {
		Xr(n.value) || n.issues.push({
			code: "invalid_format",
			format: "base64",
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), $r = /^[A-Za-z0-9_-]*$/;
function ei(e) {
	if (!$r.test(e)) return !1;
	let t = e.replace(/[-_]/g, (e) => e === "-" ? "+" : "/");
	return Xr(t.padEnd(Math.ceil(t.length / 4) * 4, "="));
}
var ti = /*@__PURE__*/ Z("$ZodBase64URL", (e, t) => {
	t.pattern ??= $r, br.init(e, t), e._zod.check = (n) => {
		ei(n.value) || n.issues.push({
			code: "invalid_format",
			format: "base64url",
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), ni = /*@__PURE__*/ Z("$ZodE164", (e, t) => {
	t.pattern ??= Rn, br.init(e, t);
});
function ri(e, t = null) {
	try {
		let n = e.split(".");
		if (n.length !== 3) return !1;
		let [r] = n;
		if (!r) return !1;
		let i = JSON.parse(atob(r));
		return !("typ" in i && i?.typ !== "JWT" || !i.alg || t && (!("alg" in i) || i.alg !== t));
	} catch {
		return !1;
	}
}
var ii = /*@__PURE__*/ Z("$ZodJWT", (e, t) => {
	br.init(e, t), e._zod.check = (n) => {
		ri(n.value, t.alg) || n.issues.push({
			code: "invalid_format",
			format: "jwt",
			input: n.value,
			inst: e,
			continue: !t.abort
		});
	};
}), ai = /*@__PURE__*/ Z("$ZodNumber", (e, t) => {
	hr.init(e, t), e._zod.pattern = Kn, e._zod.parse = (n, r) => {
		if (t.coerce) try {
			n.value = Number(n.value);
		} catch {}
		let i = n.value;
		if (typeof i == "number" && !Number.isNaN(i) && Number.isFinite(i)) return n;
		let a = typeof i == "number" ? Number.isNaN(i) ? "NaN" : Number.isFinite(i) ? void 0 : String(i) : void 0;
		return n.issues.push({
			expected: "number",
			code: "invalid_type",
			input: i,
			inst: e,
			...a ? { received: a } : {}
		}), n;
	};
}), oi = /*@__PURE__*/ Z("$ZodNumberFormat", (e, t) => {
	tr.init(e, t), ai.init(e, t);
}), si = /*@__PURE__*/ Z("$ZodUnknown", (e, t) => {
	hr.init(e, t), e._zod.parse = (e) => e;
}), ci = /*@__PURE__*/ Z("$ZodNever", (e, t) => {
	hr.init(e, t), e._zod.parse = (t, n) => (t.issues.push({
		expected: "never",
		code: "invalid_type",
		input: t.value,
		inst: e
	}), t);
});
function li(e, t) {
	let n = _t(e._zod.def.checks);
	if (!n.length) return;
	let r = Math.min(...n.map((e) => e[0])), i = e._zod.parse;
	e._zod.parse = (n, a) => {
		let o = t(n.value);
		if (o > r && !a?.skipChecks && a?.direction !== "backward") {
			for (let [t, r] of _t(e._zod.def.checks)) if (o > t && r._zod.def.when(n)) {
				let t = n.issues.length;
				return r._zod.check(n), n.issues[t].continue = !1, vt(n.issues, t, e), n;
			}
		}
		return i(n, a);
	};
}
var ui = (e) => Array.isArray(e) ? e.length : -1;
function di(e, t, n) {
	e.issues.length && t.issues.push(...ht(n, e.issues)), t.value[n] = e.value;
}
var fi = /*@__PURE__*/ Z("$ZodArray", (e, t) => {
	hr.init(e, t);
	let n = Vt.memoizer;
	n?.attach(e), e._zod.parse = (r, i) => {
		let a = r.value;
		if (!Array.isArray(a)) return r.issues.push({
			expected: "array",
			code: "invalid_type",
			input: a,
			inst: e
		}), r;
		r.value = n ? n.alloc(e, r, Array(a.length), i) : Array(a.length);
		let o = [], s = i?.abortEarly;
		for (let e = 0; e < a.length; e++) {
			let n = a[e], c = t.element._zod.run({
				value: n,
				issues: []
			}, i);
			if (c instanceof Promise) o.push(c.then((t) => di(t, r, e)));
			else if (di(c, r, e), s && c.issues.length !== 0 && pt(c)) break;
		}
		return o.length ? Promise.all(o).then(() => r) : r;
	}, li(e, ui);
});
function pi(e, t, n, r, i, a) {
	let o = n in r, s = a === "optional";
	if (o || !s || i !== "optional") {
		if (e.issues.length) {
			if (i !== void 0 && s && !o) return;
			t.issues.push(...ht(n, e.issues));
		}
		!o && i === void 0 ? e.issues.length || t.issues.push({
			code: "invalid_type",
			expected: "nonoptional",
			input: void 0,
			path: [n]
		}) : e.value === void 0 ? (o || i === "defaulted" && !s) && (t.value[n] = void 0) : t.value[n] = e.value;
	}
}
var mi = [];
function hi(e) {
	let t = Object.keys(e.shape), n = Object.getOwnPropertySymbols(e.shape), r = n.length ? n : mi, i = r.length ? [...t, ...r] : t;
	for (let t of i) if (!e.shape?.[t]?._zod?.traits?.has("$ZodType")) throw Error(`Invalid element at key "${String(t)}": expected a Zod schema`);
	let a = nt(e.shape);
	return {
		...e,
		allKeys: i,
		symbolKeys: r,
		keySet: new Set(t),
		numKeys: t.length,
		optionalKeys: new Set(a)
	};
}
function gi(e, t, n, r, i, a, o) {
	let s = [], c = i.keySet, l = i.catchall._zod, u = l.def.type, d = l.optin, f = l.optout, p = 0;
	for (let i in t) {
		if (o && n.issues.length !== p) {
			if (pt(n, p)) break;
			p = n.issues.length;
		}
		if (c.has(i)) continue;
		if (i === "__proto__") {
			u === "never" && s.push(i);
			continue;
		}
		if (u === "never") {
			s.push(i);
			continue;
		}
		let a = l.run({
			value: t[i],
			issues: []
		}, r);
		a instanceof Promise ? e.push(a.then((e) => pi(e, n, i, t, d, f))) : pi(a, n, i, t, d, f);
	}
	return s.length && n.issues.push({
		code: "unrecognized_keys",
		keys: s,
		input: t,
		inst: a,
		continue: !0
	}), e.length ? Promise.all(e).then(() => n) : n;
}
var _i = /*@__PURE__*/ Z("$ZodObject", (e, t) => {
	hr.init(e, t);
	let n = Object.getOwnPropertyDescriptor(t, "shape"), r = n?.get ? n.get.raw : t.shape ?? {};
	if (r) {
		let e = () => {
			let n = { ...r };
			return Object.defineProperty(t, "shape", { value: n }), e.raw = n, n;
		};
		e.raw = r, Object.defineProperty(t, "shape", { get: e });
	}
	let i = Le(() => hi(t));
	Y(e, "propValues", (e) => {
		let t = e.def.shape, n = {};
		for (let e in t) {
			let r = t[e]._zod;
			if (r.values) {
				Object.prototype.hasOwnProperty.call(n, e) || Be(n, e, /* @__PURE__ */ new Set());
				for (let t of r.values) n[e].add(t);
				r.optin !== void 0 && n[e].add(void 0);
			}
		}
		return n;
	});
	let a = Xe, o = t.catchall, s, c = Vt.memoizer;
	c?.attach(e), e._zod.parse = (t, n) => {
		s ??= i.value;
		let r = t.value;
		if (!a(r)) return t.issues.push({
			expected: "object",
			code: "invalid_type",
			input: r,
			inst: e
		}), t;
		t.value = c ? c.alloc(e, t, {}, n) : {};
		let l = [], u = s.shape, d = n?.abortEarly, f = t.issues.length;
		for (let e of s.allKeys) {
			if (d && t.issues.length !== f) {
				if (pt(t, f)) break;
				f = t.issues.length;
			}
			if (e === "__proto__") continue;
			let i = u[e], a = i._zod.optin, o = i._zod.optout, s = i._zod.run({
				value: r[e],
				issues: []
			}, n);
			s instanceof Promise ? l.push(s.then((n) => pi(n, t, e, r, a, o))) : pi(s, t, e, r, a, o);
		}
		return o ? gi(l, r, t, n, i.value, e, d === !0) : l.length ? Promise.all(l).then(() => t) : t;
	};
}), vi = /*@__PURE__*/ Z("$ZodObjectJIT", (e, t) => {
	_i.init(e, t);
	let n = e._zod.parse, r = Le(() => hi(t)), i = Vt.memoizer, a = (t) => {
		let n = r.value, a = n.symbolKeys, o = new pr(["payload", "ctx"], {
			shape: t,
			inst: e,
			memo: i,
			syms: a
		}), s = (e) => `shape[${e}]._zod.run({ value: input[${e}], issues: [] }, ctx)`, c = (e, t) => `
          let ${e}_ab = false;
          for (let i = 0; i < ${e}.issues.length; i++) {
            const iss = ${e}.issues[i];
            iss.path = iss.path ? [${t}, ...iss.path] : [${t}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${e}_ab = true;
          }
          if (${e}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
		o.write("const input = payload.value;");
		let l = Object.create(null), u = 0;
		for (let e of n.allKeys) l[e] = `key_${u++}`;
		o.write(i ? "const newResult = memo.alloc(inst, payload, {}, ctx);" : "const newResult = {};");
		for (let e of n.allKeys) {
			if (e === "__proto__") continue;
			let n = l[e], r = typeof e == "symbol" ? `syms[${a.indexOf(e)}]` : U(e), i = `${r} in input`, u = t[e], d = u?._zod?.optin, f = d !== void 0, p = u?._zod?.optout === "optional";
			if (o.write(`const ${n} = ${s(r)};`), f && p) {
				let e = d === "optional" ? `${n}_present` : `${n}.value !== undefined || ${n}_present`;
				o.write(`
        const ${n}_present = ${i};
        if (!${n}.issues.length || ${n}_present) {
          if (${n}.issues.length) {${c(n, r)}
          }

          if (${e}) {
            newResult[${r}] = ${n}.value;
          }
        }

      `);
			} else f ? (o.write(`
        if (${n}.issues.length) {${c(n, r)}
        }
      `), d === "defaulted" ? o.write(`newResult[${r}] = ${n}.value;`) : o.write(`
        if (${n}.value !== undefined || ${i}) {
          newResult[${r}] = ${n}.value;
        }
      `)) : o.write(`
        const ${n}_present = ${i};
        if (${n}.issues.length) {${c(n, r)}
        }
        if (!${n}_present && !${n}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${r}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${n}_present) {
          newResult[${r}] = ${n}.value;
        }

      `);
		}
		return o.write("payload.value = newResult;"), o.write("return payload;"), o.compile();
	}, o, s = Xe, c = !Vt.jitless, l = c && W.value, u = t.catchall, d;
	e._zod.parse = (i, f) => {
		d ??= r.value;
		let p = i.value;
		return s(p) ? c && l && f?.async === !1 && f.jitless !== !0 ? (o ||= a(t.shape), i = o(i, f), u ? gi([], p, i, f, d, e, f?.abortEarly === !0) : i) : n(i, f) : (i.issues.push({
			expected: "object",
			code: "invalid_type",
			input: p,
			inst: e
		}), i);
	};
});
function yi(e, t, n, r) {
	for (let n of e) if (n.issues.length === 0) return t.value = n.value, t;
	let i = e.filter((e) => !pt(e));
	return i.length === 1 ? (t.value = i[0].value, i[0]) : (t.issues.push({
		code: "invalid_union",
		input: t.value,
		inst: n,
		errors: e.map((e) => e.issues.map((e) => yt(e, r, Ht())))
	}), t);
}
var bi = /*@__PURE__*/ Z("$ZodUnion", (e, t) => {
	hr.init(e, t), Y(e, "optin", (e) => e.def.options.some((e) => e._zod.optin === "defaulted") ? "defaulted" : e.def.options.some((e) => e._zod.optin !== void 0) ? "optional" : void 0), Y(e, "optout", (e) => e.def.options.some((e) => e._zod.optout === "optional") ? "optional" : void 0), Y(e, "values", (e) => {
		if (e.def.options.every((e) => e._zod.values)) return new Set(e.def.options.flatMap((e) => Array.from(e._zod.values)));
	}), Y(e, "pattern", (e) => {
		if (e.def.options.every((e) => e._zod.pattern)) {
			let t = e.def.options.map((e) => e._zod.pattern);
			return RegExp(`^(${t.map((e) => ze(e.source)).join("|")})$`);
		}
	});
	let n = t.options.length === 1 ? t.options[0]._zod.run : null;
	e._zod.parse = (r, i) => {
		if (n) return n(r, i);
		let a = !1, o = [];
		for (let e of t.options) {
			let t = e._zod.run({
				value: r.value,
				issues: []
			}, i);
			if (t instanceof Promise) o.push(t), a = !0;
			else {
				if (t.issues.length === 0) return t;
				o.push(t);
			}
		}
		return a ? Promise.all(o).then((t) => yi(t, r, e, i)) : yi(o, r, e, i);
	};
}), xi = /*@__PURE__*/ Z("$ZodIntersection", (e, t) => {
	hr.init(e, t), e._zod.parse = (e, n) => {
		let r = e.value, i = t.left._zod.run({
			value: r,
			issues: []
		}, n), a = t.right._zod.run({
			value: r,
			issues: []
		}, n);
		return i instanceof Promise || a instanceof Promise ? Promise.all([i, a]).then(([t, n]) => Ci(e, t, n)) : Ci(e, i, a);
	};
});
function Si(e, t) {
	if (e === t || e instanceof Date && t instanceof Date && +e == +t) return {
		valid: !0,
		data: e
	};
	if (Ze(e) && Ze(t)) {
		let n = Object.keys(t), r = Object.keys(e).filter((e) => n.indexOf(e) !== -1), i = {
			...e,
			...t
		};
		Object.prototype.hasOwnProperty.call(i, "__proto__") && delete i.__proto__;
		for (let n of r) {
			if (n === "__proto__") continue;
			let r = Si(e[n], t[n]);
			if (!r.valid) return {
				valid: !1,
				mergeErrorPath: [n, ...r.mergeErrorPath]
			};
			i[n] = r.data;
		}
		return {
			valid: !0,
			data: i
		};
	}
	if (Array.isArray(e) && Array.isArray(t)) {
		if (e.length !== t.length) return {
			valid: !1,
			mergeErrorPath: []
		};
		let n = [];
		for (let r = 0; r < e.length; r++) {
			let i = Si(e[r], t[r]);
			if (!i.valid) return {
				valid: !1,
				mergeErrorPath: [r, ...i.mergeErrorPath]
			};
			n.push(i.data);
		}
		return {
			valid: !0,
			data: n
		};
	}
	return {
		valid: !1,
		mergeErrorPath: []
	};
}
function Ci(e, t, n) {
	let r = /* @__PURE__ */ new Map(), i, a = /* @__PURE__ */ new Map(), o = (e, t) => {
		let n;
		if (e.code === "unrecognized_keys" && !e.path?.length) i ??= e, n = e.keys;
		else if (e.code === "invalid_key" && e.origin === "record" && e.path?.length === 1) {
			let t = String(e.path[0]);
			a.has(t) || a.set(t, e), n = [t];
		} else return !1;
		for (let e of n) r.has(e) || r.set(e, {}), r.get(e)[t] = !0;
		return !0;
	};
	for (let n of t.issues) o(n, "l") || e.issues.push(n);
	for (let t of n.issues) o(t, "r") || e.issues.push(t);
	let s = [...r].filter(([, e]) => e.l && e.r).map(([e]) => e);
	if (s.length) {
		let t = i ? s.filter((e) => i.keys.includes(e)) : [];
		t.length && e.issues.push({
			...i,
			keys: t
		});
		for (let n of s) !t.includes(n) && a.has(n) && e.issues.push(a.get(n));
	}
	let c = Si(t.value, n.value);
	if (!c.valid) {
		if (pt(e)) return e;
		throw Error(`Unmergable intersection. Error path: ${JSON.stringify(c.mergeErrorPath)}`);
	}
	return e.value = c.data, e;
}
var wi = /*@__PURE__*/ Z("$ZodEnum", (e, t) => {
	hr.init(e, t);
	let n = Ne(t.entries), r = new Set(n);
	e._zod.values = r, Y(e, "pattern", (e) => {
		let t = Ne(e.def.entries).filter((e) => $e.has(typeof e));
		return RegExp(t.length ? `^(${t.map((e) => G(e.toString())).join("|")})$` : "^[^\\s\\S]$");
	}), e._zod.parse = (t, i) => {
		let a = t.value;
		return r.has(a) || t.issues.push({
			code: "invalid_value",
			values: n,
			input: a,
			inst: e
		}), t;
	};
}), Ti = /*@__PURE__*/ Z("$ZodTransform", (e, t) => {
	hr.init(e, t), e._zod.optin = "optional", Vt.memoizer?.guard(e), e._zod.parse = (n, r) => {
		if (r.direction === "backward") throw new Bt(e.constructor.name);
		let i = t.transform(n.value, n);
		if (r.async) return (i instanceof Promise ? i : Promise.resolve(i)).then((e) => (n.value = e, n));
		if (i instanceof Promise) throw new zt();
		return n.value = i, n;
	};
});
function Ei(e, t) {
	return e.value = t.issues.length ? void 0 : t.value, e;
}
var Di = /*@__PURE__*/ Z("$ZodOptional", (e, t) => {
	hr.init(e, t), Y(e, "optin", (e) => e.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional"), e._zod.optout = "optional", Y(e, "values", (e) => {
		let t = e.def.innerType._zod.values;
		return t ? /* @__PURE__ */ new Set([...t, void 0]) : void 0;
	}), Y(e, "pattern", (e) => {
		let t = e.def.innerType._zod.pattern;
		return t ? RegExp(`^(${ze(t.source)})?$`) : void 0;
	}), e._zod.parse = (e, n) => {
		if (e.value === void 0) {
			if (t.innerType._zod.optin !== "defaulted") return e;
			let r = t.innerType._zod.run({
				value: e.value,
				issues: []
			}, n);
			return r instanceof Promise ? r.then((t) => Ei(e, t)) : Ei(e, r);
		}
		return t.innerType._zod.run(e, n);
	};
}), Oi = /*@__PURE__*/ Z("$ZodExactOptional", (e, t) => {
	Di.init(e, t), Y(e, "values", (e) => e.def.innerType._zod.values), Y(e, "pattern", (e) => e.def.innerType._zod.pattern), e._zod.parse = (e, n) => t.innerType._zod.run(e, n);
}), ki = /*@__PURE__*/ Z("$ZodNullable", (e, t) => {
	hr.init(e, t), Y(e, "optin", (e) => e.def.innerType._zod.optin), Y(e, "optout", (e) => e.def.innerType._zod.optout), Y(e, "pattern", (e) => {
		let t = e.def.innerType._zod.pattern;
		return t ? RegExp(`^(${ze(t.source)}|null)$`) : void 0;
	}), Y(e, "values", (e) => e.def.innerType._zod.values ? /* @__PURE__ */ new Set([...e.def.innerType._zod.values, null]) : void 0), e._zod.parse = (e, n) => e.value === null ? e : t.innerType._zod.run(e, n);
}), Ai = /*@__PURE__*/ Z("$ZodDefault", (e, t) => {
	hr.init(e, t), e._zod.optin = "defaulted", Y(e, "values", (e) => e.def.innerType._zod.values), e._zod.parse = (e, n) => {
		if (n.direction === "backward") return t.innerType._zod.run(e, n);
		if (e.value === void 0) return e.value = t.defaultValue, e;
		let r = t.innerType._zod.run(e, n);
		return r instanceof Promise ? r.then((e) => ji(e, t)) : ji(r, t);
	};
});
function ji(e, t) {
	return e.value === void 0 && (e.value = t.defaultValue), e;
}
var Mi = /*@__PURE__*/ Z("$ZodPrefault", (e, t) => {
	hr.init(e, t), e._zod.optin = "defaulted", Y(e, "values", (e) => e.def.innerType._zod.values), e._zod.parse = (e, n) => (n.direction === "backward" || e.value === void 0 && (e.value = t.defaultValue), t.innerType._zod.run(e, n));
}), Ni = /*@__PURE__*/ Z("$ZodNonOptional", (e, t) => {
	hr.init(e, t), Y(e, "values", (e) => {
		let t = e.def.innerType._zod.values;
		return t ? new Set([...t].filter((e) => e !== void 0)) : void 0;
	}), e._zod.parse = (n, r) => {
		let i = t.innerType._zod.run(n, r);
		return i instanceof Promise ? i.then((t) => Pi(t, e)) : Pi(i, e);
	};
});
function Pi(e, t) {
	return !e.issues.length && e.value === void 0 && e.issues.push({
		code: "invalid_type",
		expected: "nonoptional",
		input: e.value,
		inst: t
	}), e;
}
function Fi(e, t, n, r) {
	return t.issues.length ? (e.value = n.catchValue({
		...t,
		value: e.value,
		error: { issues: t.issues.map((e) => yt(e, r, Ht())) },
		input: e.value
	}), e) : (e.value = t.value, t.memo && (e.memo = !0), e);
}
var Ii = /*@__PURE__*/ Z("$ZodCatch", (e, t) => {
	hr.init(e, t), Y(e, "optin", (e) => e.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional"), Y(e, "optout", (e) => e.def.innerType._zod.optout), Y(e, "values", (e) => e.def.innerType._zod.values), e._zod.parse = (e, n) => {
		if (n.direction === "backward") return t.innerType._zod.run(e, n);
		let r = t.innerType._zod.run({
			value: e.value,
			issues: []
		}, n);
		return r instanceof Promise ? r.then((r) => Fi(e, r, t, n)) : Fi(e, r, t, n);
	};
}), Li = /*@__PURE__*/ Z("$ZodPipe", (e, t) => {
	hr.init(e, t), Y(e, "values", (e) => e.def.in._zod.values), Y(e, "optin", (e) => e.def.in._zod.optin), Y(e, "optout", (e) => e.def.out._zod.optout), Y(e, "propValues", (e) => e.def.in._zod.propValues), e._zod.parse = (e, n) => {
		if (n.direction === "backward") {
			let r = t.out._zod.run(e, n);
			return r instanceof Promise ? r.then((e) => Ri(e, t.in, n)) : Ri(r, t.in, n);
		}
		let r = t.in._zod.run(e, n);
		return r instanceof Promise ? r.then((e) => Ri(e, t.out, n)) : Ri(r, t.out, n);
	};
});
function Ri(e, t, n) {
	return e.issues.some((e) => e.code !== "unrecognized_keys") ? (e.aborted = !0, e) : t._zod.run({
		value: e.value,
		issues: e.issues
	}, n);
}
var zi = /*@__PURE__*/ Z("$ZodReadonly", (e, t) => {
	hr.init(e, t), Y(e, "propValues", (e) => e.def.innerType._zod.propValues), Y(e, "values", (e) => e.def.innerType._zod.values), Y(e, "optin", (e) => e.def.innerType?._zod?.optin), Y(e, "optout", (e) => e.def.innerType?._zod?.optout), e._zod.parse = (e, n) => {
		if (n.direction === "backward") return t.innerType._zod.run(e, n);
		let r = t.innerType._zod.run(e, n);
		return r instanceof Promise ? r.then(Bi) : Bi(r);
	};
});
function Bi(e) {
	return e.memo || (e.value = Object.freeze(e.value)), e;
}
var Vi = /*@__PURE__*/ Z("$ZodCustom", (e, t) => {
	Yn.init(e, t), hr.init(e, t), e._zod.parse = (e, t) => e, e._zod.check = (n) => {
		let r = n.value, i = t.fn(r);
		if (i instanceof Promise) return i.then((t) => Hi(t, n, r, e));
		Hi(i, n, r, e);
	};
});
function Hi(e, t, n, r) {
	if (!e) {
		let e = {
			code: "custom",
			input: n,
			inst: r,
			path: [...r._zod.def.path ?? []],
			continue: !r._zod.def.abort
		};
		r._zod.def.params && (e.params = r._zod.def.params), t.issues.push(wt(e));
	}
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/memoizer.js
var Ui = class extends Error {
	constructor() {
		super("Cannot parse a reference cycle that closes through a transform"), this.name = "ZodCyclicError";
	}
}, Wi = "~memo", Gi = [];
function Ki(e) {
	return typeof e == "object" && !!e;
}
function Q(e) {
	return e.map((e) => e.path ? {
		...e,
		path: e.path.slice()
	} : { ...e });
}
var qi = /*@__PURE__*/ new WeakMap(), Ji = 0, Yi = 1, Xi = 2;
function Zi(e, t, n) {
	let r = qi.get(e);
	if (r !== void 0) return r ? Xi : Ji;
	if (t.has(e)) return Xi;
	t.add(e);
	let i = Ji, a = (e) => {
		if (i !== Xi && e?._zod) {
			let r = Zi(e, t, n);
			r > i && (i = r);
		}
	}, o = (e, r) => {
		let i = Ji;
		for (let a of Reflect.ownKeys(e)) {
			let o = Object.getOwnPropertyDescriptor(e, a);
			if (r && !o.enumerable) continue;
			let s = o.get ? Yi : o.value?._zod ? Zi(o.value, t, n) : Ji;
			s > i && (i = s);
		}
		return i;
	}, s = (e) => {
		e > i && (i = e);
	}, c = e._zod.def;
	switch (c.type) {
		case "object": {
			let e = Ve(c);
			s(e ? o(e, !0) : Yi), a(c.catchall);
			break;
		}
		case "array":
			a(c.element);
			break;
		case "tuple":
			for (let e of c.items) a(e);
			a(c.rest);
			break;
		case "record":
		case "map":
			a(c.keyType), a(c.valueType);
			break;
		case "set":
			a(c.valueType);
			break;
		case "union":
			for (let e of c.options) a(e);
			break;
		case "intersection":
			a(c.left), a(c.right);
			break;
		case "optional":
		case "nullable":
		case "default":
		case "prefault":
		case "catch":
		case "readonly":
		case "nonoptional":
		case "promise":
		case "success":
			a(c.innerType);
			break;
		case "pipe":
			a(c.in), a(c.out);
			break;
		case "function":
			a(c.input), a(c.output);
			break;
		case "lazy": {
			let r = c._cachedInner ?? (n ? e._zod.innerType : void 0);
			s(r ? Zi(r, t, !1) : Yi);
			break;
		}
		case "template_literal":
		case "string":
		case "number":
		case "int":
		case "boolean":
		case "bigint":
		case "symbol":
		case "undefined":
		case "null":
		case "void":
		case "never":
		case "any":
		case "unknown":
		case "date":
		case "nan":
		case "enum":
		case "literal":
		case "file":
		case "transform":
		case "custom": break;
		default: for (let e in c) {
			let t = Object.getOwnPropertyDescriptor(c, e);
			if (!t || t.get) continue;
			let n = t.value;
			if (n && typeof n == "object") {
				if (n._zod) a(n);
				else if (Array.isArray(n)) for (let e of n) a(e);
			}
		}
	}
	return t.delete(e), Qi(e, i);
}
function Qi(e, t) {
	return t !== Yi && qi.set(e, t === Xi), t;
}
function $i(e, t) {
	let n = e.buckets.get(t);
	return n || (n = /* @__PURE__ */ new WeakMap(), e.buckets.set(t, n)), n;
}
var ea, ta = [], na = {
	alloc(e, t, n) {
		let r = ea;
		if (!r) return n;
		ea = void 0;
		let i = {
			value: n,
			issues: null
		};
		return r.set(t.value, i), ta.push(i), n;
	},
	guard(e) {
		var t;
		(t = e._zod).deferred ?? (t.deferred = []), e._zod.deferred.push(() => {
			let t = e._zod.parse, n = (e, n) => {
				if (n.direction !== "backward" && ia(n, e.value)) throw new Ui();
				return t(e, n);
			};
			e._zod.parse = n, e._zod.run === t && (e._zod.run = n);
		});
	},
	attach(e) {
		var t;
		let n, r = !1, i, a;
		(t = e._zod).deferred ?? (t.deferred = []), e._zod.deferred.push(() => {
			let t = e._zod.parse, o = (s, c) => {
				if (n === void 0) {
					let i = Zi(e, /* @__PURE__ */ new Set(), !1);
					if (i === Ji) return e._zod.parse = t, e._zod.run === o && (e._zod.run = t), t(s, c);
					i === Xi || r ? n = !0 : r = !0;
				}
				let l = s.value;
				if (!Ki(l)) return t(s, c);
				let u = c[Wi];
				u || (u = {
					buckets: /* @__PURE__ */ new WeakMap(),
					backEdges: void 0
				}, c[Wi] = u);
				let d;
				i === c ? d = a : (d = $i(u, e), i = c, a = d);
				let f = d.get(l);
				if (f) return s.value = f.value, f.issues ? f.issues.length && s.issues.push(...Q(f.issues)) : (s.memo = !0, u.backEdges ?? (u.backEdges = /* @__PURE__ */ new WeakSet()), u.backEdges.add(f.value)), s;
				ea = d;
				let p = ta.length, m = t(s, c);
				ea = void 0;
				let h = ta.length > p ? ta.pop() : void 0;
				return m instanceof Promise ? m.then((e) => (h && (h.issues = e.issues.length ? Q(e.issues) : Gi), e)) : (h && (h.issues = m.issues.length ? Q(m.issues) : Gi), m);
			};
			e._zod.parse = o, e._zod.run === t && (e._zod.run = o);
		});
	}
};
function ra() {
	return na;
}
function ia(e, t) {
	let n = e[Wi]?.backEdges;
	return n !== void 0 && Ki(t) && n.has(t);
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/locales/en.js
var aa = () => {
	let e = {
		string: {
			unit: "characters",
			verb: "to have"
		},
		file: {
			unit: "bytes",
			verb: "to have"
		},
		array: {
			unit: "items",
			verb: "to have"
		},
		set: {
			unit: "items",
			verb: "to have"
		},
		map: {
			unit: "entries",
			verb: "to have"
		}
	};
	function t(t) {
		return e[t] ?? null;
	}
	let n = {
		regex: "input",
		email: "email address",
		url: "URL",
		emoji: "emoji",
		uuid: "UUID",
		uuidv4: "UUIDv4",
		uuidv6: "UUIDv6",
		nanoid: "nanoid",
		guid: "GUID",
		cuid: "cuid",
		cuid2: "cuid2",
		ulid: "ULID",
		xid: "XID",
		ksuid: "KSUID",
		datetime: "ISO datetime",
		date: "ISO date",
		time: "ISO time",
		duration: "ISO duration",
		ipv4: "IPv4 address",
		ipv6: "IPv6 address",
		mac: "MAC address",
		cidrv4: "IPv4 range",
		cidrv6: "IPv6 range",
		base64: "base64-encoded string",
		base64url: "base64url-encoded string",
		json_string: "JSON string",
		e164: "E.164 number",
		currency_code: "currency code",
		credit_card: "credit card number",
		iban: "IBAN",
		jwt: "JWT",
		template_literal: "input"
	}, r = { nan: "NaN" };
	function i(e, t) {
		return e === "number" && typeof t == "number" && !Number.isFinite(t) ? String(t) : r[e] ?? e;
	}
	return (e) => {
		switch (e.code) {
			case "invalid_type": return `Invalid input: expected ${i(e.expected)}, received ${i(Ct(e.input), e.input)}`;
			case "invalid_value": return e.values.length === 1 ? `Invalid input: expected ${tt(e.values[0])}` : `Invalid option: expected one of ${Pe(e.values, "|")}`;
			case "too_big": {
				let n = e.exact ? "exactly " : e.inclusive ? "<=" : "<", r = t(e.origin);
				return r ? `Too big: expected ${e.origin ?? "value"} to have ${n}${e.maximum.toString()} ${r.unit ?? "elements"}` : `Too big: expected ${e.origin ?? "value"} to be ${n}${e.maximum.toString()}`;
			}
			case "too_small": {
				let n = e.exact ? "exactly " : e.inclusive ? ">=" : ">", r = t(e.origin);
				return r ? `Too small: expected ${e.origin} to have ${n}${e.minimum.toString()} ${r.unit}` : `Too small: expected ${e.origin} to be ${n}${e.minimum.toString()}`;
			}
			case "invalid_format": {
				let t = e;
				return t.format === "starts_with" ? `Invalid string: must start with "${t.prefix}"` : t.format === "ends_with" ? `Invalid string: must end with "${t.suffix}"` : t.format === "includes" ? `Invalid string: must include "${t.includes}"` : t.format === "regex" ? `Invalid string: must match pattern ${t.pattern}` : `Invalid ${n[t.format] ?? e.format}`;
			}
			case "not_multiple_of": return `Invalid number: must be a multiple of ${e.divisor}`;
			case "unrecognized_keys": return `Unrecognized key${e.keys.length > 1 ? "s" : ""}: ${Pe(e.keys, ", ")}`;
			case "invalid_key": return `Invalid key in ${e.origin}`;
			case "invalid_union": return e.options && Array.isArray(e.options) && e.options.length > 0 ? `Invalid discriminator value. Expected ${e.options.map((e) => `'${e}'`).join(" | ")}` : e.inclusive === !1 ? "Invalid input: more than one option matched" : "Invalid input";
			case "invalid_element": return `Invalid value in ${e.origin}`;
			default: return "Invalid input";
		}
	};
};
function oa() {
	return { localeError: aa() };
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/registries.js
var sa, ca = class {
	constructor() {
		this._map = /* @__PURE__ */ new WeakMap(), this._idmap = /* @__PURE__ */ new Map();
	}
	add(e, ...t) {
		let n = t[0];
		return this._map.set(e, n), n && typeof n == "object" && "id" in n && this._idmap.set(n.id, e), this;
	}
	clear() {
		return this._map = /* @__PURE__ */ new WeakMap(), this._idmap = /* @__PURE__ */ new Map(), this;
	}
	remove(e) {
		let t = this._map.get(e);
		return t && typeof t == "object" && "id" in t && this._idmap.delete(t.id), this._map.delete(e), this;
	}
	get(e) {
		let t = e._zod.parent;
		if (t) {
			let n = { ...this.get(t) ?? {} };
			delete n.id;
			let r = {
				...n,
				...this._map.get(e)
			};
			return Object.keys(r).length ? r : void 0;
		}
		return this._map.get(e);
	}
	has(e) {
		return this._map.has(e);
	}
};
function la() {
	return new ca();
}
(sa = globalThis).__zod_globalRegistry ?? (sa.__zod_globalRegistry = la());
var ua = globalThis.__zod_globalRegistry;
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/api.js
function da(e) {
	return e.checks &&= [...e.checks], e;
}
// @__NO_SIDE_EFFECTS__
function fa(e, t) {
	return new e(da({
		type: "string",
		...K(t)
	}));
}
// @__NO_SIDE_EFFECTS__
function pa(e, t) {
	return new e({
		type: "string",
		format: "email",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function ma(e, t) {
	return new e({
		type: "string",
		format: "guid",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function ha(e, t) {
	return new e({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function ga(e, t) {
	return new e({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: !1,
		version: "v4",
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function _a(e, t) {
	return new e({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: !1,
		version: "v6",
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function va(e, t) {
	return new e({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: !1,
		version: "v7",
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function ya(e, t) {
	return new e({
		type: "string",
		format: "url",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function ba(e, t) {
	return new e({
		type: "string",
		format: "emoji",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function xa(e, t) {
	return new e({
		type: "string",
		format: "nanoid",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Sa(e, t) {
	return new e({
		type: "string",
		format: "cuid",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Ca(e, t) {
	return new e({
		type: "string",
		format: "cuid2",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function wa(e, t) {
	return new e({
		type: "string",
		format: "ulid",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Ta(e, t) {
	return new e({
		type: "string",
		format: "xid",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Ea(e, t) {
	return new e({
		type: "string",
		format: "ksuid",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Da(e, t) {
	return new e({
		type: "string",
		format: "ipv4",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Oa(e, t) {
	return new e({
		type: "string",
		format: "ipv6",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function ka(e, t) {
	return new e({
		type: "string",
		format: "cidrv4",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Aa(e, t) {
	return new e({
		type: "string",
		format: "cidrv6",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function ja(e, t) {
	return new e({
		type: "string",
		format: "base64",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Ma(e, t) {
	return new e({
		type: "string",
		format: "base64url",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Na(e, t) {
	return new e({
		type: "string",
		format: "e164",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Pa(e, t) {
	return new e({
		type: "string",
		format: "jwt",
		check: "string_format",
		abort: !1,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Fa(e, t) {
	return new e({
		type: "string",
		format: "datetime",
		check: "string_format",
		offset: !1,
		local: !1,
		precision: null,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Ia(e, t) {
	return new e({
		type: "string",
		format: "date",
		check: "string_format",
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function La(e, t) {
	return new e({
		type: "string",
		format: "time",
		check: "string_format",
		precision: null,
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Ra(e, t) {
	return new e({
		type: "string",
		format: "duration",
		check: "string_format",
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function za(e, t) {
	return new e(da({
		type: "number",
		checks: [],
		...K(t)
	}));
}
// @__NO_SIDE_EFFECTS__
function Ba(e, t) {
	return new e({
		type: "number",
		check: "number_format",
		abort: !1,
		format: "safeint",
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Va(e) {
	return new e({ type: "unknown" });
}
// @__NO_SIDE_EFFECTS__
function Ha(e, t) {
	return new e({
		type: "never",
		...K(t)
	});
}
// @__NO_SIDE_EFFECTS__
function Ua(e, t) {
	return new Qn({
		check: "less_than",
		...K(t),
		value: e,
		inclusive: !1
	});
}
// @__NO_SIDE_EFFECTS__
function Wa(e, t) {
	return new Qn({
		check: "less_than",
		...K(t),
		value: e,
		inclusive: !0
	});
}
// @__NO_SIDE_EFFECTS__
function Ga(e, t) {
	return new $n({
		check: "greater_than",
		...K(t),
		value: e,
		inclusive: !1
	});
}
// @__NO_SIDE_EFFECTS__
function Ka(e, t) {
	return new $n({
		check: "greater_than",
		...K(t),
		value: e,
		inclusive: !0
	});
}
// @__NO_SIDE_EFFECTS__
function qa(e, t) {
	return new er({
		check: "multiple_of",
		...K(t),
		value: e
	});
}
// @__NO_SIDE_EFFECTS__
function Ja(e, t) {
	return new nr({
		check: "max_length",
		...K(t),
		maximum: e
	});
}
// @__NO_SIDE_EFFECTS__
function Ya(e, t) {
	return new rr({
		check: "min_length",
		...K(t),
		minimum: e
	});
}
// @__NO_SIDE_EFFECTS__
function Xa(e, t) {
	return new ir({
		check: "length_equals",
		...K(t),
		length: e
	});
}
// @__NO_SIDE_EFFECTS__
function Za(e, t) {
	return new or({
		check: "string_format",
		format: "regex",
		...K(t),
		pattern: e
	});
}
// @__NO_SIDE_EFFECTS__
function Qa(e) {
	return new sr({
		check: "string_format",
		format: "lowercase",
		...K(e)
	});
}
// @__NO_SIDE_EFFECTS__
function $a(e) {
	return new cr({
		check: "string_format",
		format: "uppercase",
		...K(e)
	});
}
// @__NO_SIDE_EFFECTS__
function eo(e, t) {
	return new lr({
		check: "string_format",
		format: "includes",
		...K(t),
		includes: e
	});
}
// @__NO_SIDE_EFFECTS__
function to(e, t) {
	return new ur({
		check: "string_format",
		format: "starts_with",
		...K(t),
		prefix: e
	});
}
// @__NO_SIDE_EFFECTS__
function no(e, t) {
	return new dr({
		check: "string_format",
		format: "ends_with",
		...K(t),
		suffix: e
	});
}
// @__NO_SIDE_EFFECTS__
function ro(e) {
	return new fr({
		check: "overwrite",
		tx: e
	});
}
// @__NO_SIDE_EFFECTS__
function io(e) {
	return /* @__PURE__ */ ro((t) => t.normalize(e));
}
// @__NO_SIDE_EFFECTS__
function ao() {
	return /* @__PURE__ */ ro((e) => e.trim());
}
// @__NO_SIDE_EFFECTS__
function oo() {
	return /* @__PURE__ */ ro((e) => e.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function so() {
	return /* @__PURE__ */ ro((e) => e.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function co() {
	return /* @__PURE__ */ ro((e) => Je(e));
}
// @__NO_SIDE_EFFECTS__
function lo(e, t, n) {
	return new e({
		type: "array",
		element: t,
		...K(n)
	});
}
// @__NO_SIDE_EFFECTS__
function uo(e, t, n) {
	return new e({
		type: "custom",
		check: "custom",
		fn: t,
		...K(n)
	});
}
// @__NO_SIDE_EFFECTS__
function fo(e, t) {
	let n = /* @__PURE__ */ po((t) => (t.addIssue = (e) => {
		if (typeof e == "string") t.issues.push(wt(e, t.value, n._zod.def));
		else {
			let r = e;
			r.fatal && (r.continue = !1), r.code ??= "custom", "input" in r || (r.input = t.value), r.inst ??= n, r.continue ??= !n._zod.def.abort, t.issues.push(wt(r));
		}
	}, e(t.value, t)), t);
	return n;
}
// @__NO_SIDE_EFFECTS__
function po(e, t) {
	let n = new Yn({
		check: "custom",
		...K(t)
	});
	return n._zod.check = e, n;
}
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/to-json-schema.js
function mo(e, ...t) {
	for (let n of t) for (let t of Reflect.ownKeys(n)) Object.prototype.propertyIsEnumerable.call(n, t) && Be(e, t, n[t]);
	return e;
}
function ho(e) {
	let t = e?.target ?? "draft-2020-12";
	return t === "draft-4" && (t = "draft-04"), t === "draft-7" && (t = "draft-07"), {
		processors: e.processors ?? {},
		metadataRegistry: e?.metadata ?? ua,
		target: t,
		unrepresentable: e?.unrepresentable ?? "throw",
		override: e?.override ?? (() => {}),
		io: e?.io ?? "output",
		counter: 0,
		seen: /* @__PURE__ */ new Map(),
		sharedDefsExtractedFor: void 0,
		sharedEmitDoneFor: void 0,
		cycles: e?.cycles ?? "ref",
		reused: e?.reused ?? "inline",
		intersections: [],
		deferred: [],
		external: e?.external ?? void 0
	};
}
function go(e, t, n, r, i) {
	let a = typeof t.unrepresentable == "function" ? t.unrepresentable({
		zodSchema: e,
		path: r.path,
		message: i
	}) : t.unrepresentable;
	if (a === "any") return !1;
	if (a === void 0 || a === "throw") throw Error(i);
	return Object.assign(n, a), !0;
}
function _o(e, t, n = {
	path: [],
	schemaPath: []
}) {
	var r;
	let i = e._zod.def, a = t.seen.get(e);
	if (a) return a.count++, n.schemaPath.includes(e) && (a.cycle = n.path), a.schema;
	let o = {
		schema: {},
		count: 1,
		cycle: void 0,
		path: n.path
	};
	t.seen.set(e, o), t.sharedDefsExtractedFor = void 0, t.sharedEmitDoneFor = void 0;
	let s = e._zod.toJSONSchema?.();
	if (s) o.schema = s;
	else {
		let r = {
			...n,
			schemaPath: [...n.schemaPath, e],
			path: n.path
		};
		if (e._zod.processJSONSchema) e._zod.processJSONSchema(t, o.schema, r);
		else {
			let n = o.schema, a = t.processors[i.type];
			if (!a) throw Error(`[toJSONSchema]: Non-representable type encountered: ${i.type}`);
			a(e, t, n, r);
		}
		let a = e._zod.parent;
		a && (o.ref ||= a, _o(a, t, r), t.seen.get(a).isParent = !0);
	}
	let c = t.metadataRegistry.get(e);
	return c && mo(o.schema, c), t.io === "input" && Do(e) && (delete o.schema.examples, delete o.schema.default), t.io === "input" && "_prefault" in o.schema && ((r = o.schema).default ?? (r.default = o.schema._prefault)), delete o.schema._prefault, t.seen.get(e).schema;
}
function vo(e) {
	return e.replace(/~/g, "~0").replace(/\//g, "~1");
}
function yo(e, t) {
	let n = e.seen.get(t);
	if (!n) throw Error("Unprocessed schema. This is a bug in Zod.");
	if (e.external && e.sharedDefsExtractedFor === e.external) return;
	let r = /* @__PURE__ */ new Map();
	for (let t of e.seen.entries()) {
		let n = e.metadataRegistry.get(t[0])?.id;
		if (n) {
			let e = r.get(n);
			if (e && e !== t[0]) throw Error(`Duplicate schema id "${n}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
			r.set(n, t[0]);
		}
	}
	let i = (t) => {
		let r = e.target === "draft-2020-12" ? "$defs" : "definitions";
		if (e.external) {
			let n = e.external.registry.get(t[0])?.id, i = e.external.uri ?? ((e) => e);
			if (n) return { ref: i(n) };
			let a = t[1].defId ?? t[1].schema.id ?? `schema${e.counter++}`;
			return t[1].defId = a, {
				defId: a,
				ref: `${i("__shared")}#/${r}/${vo(a)}`
			};
		}
		let i = `#/${r}/`;
		if (t[1] === n && !t[1].schema.id) return { ref: "#" };
		let a = t[1].schema.id ?? `__schema${e.counter++}`;
		return {
			defId: a,
			ref: i + vo(a)
		};
	}, a = (e) => {
		if (e[1].schema.$ref) return;
		let t = e[1], { ref: n, defId: r } = i(e);
		t.def = { ...t.schema }, r && (t.defId = r);
		let a = t.schema;
		for (let e in a) delete a[e];
		a.$ref = n;
	};
	if (e.cycles === "throw") for (let t of e.seen.entries()) {
		let e = t[1];
		if (e.cycle) throw Error(`Cycle detected: #/${e.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
	}
	for (let n of e.seen.entries()) {
		let r = n[1];
		if (t === n[0]) a(n);
		else {
			if (e.external) {
				let r = e.external.registry.get(n[0])?.id;
				if (t !== n[0] && r) {
					a(n);
					continue;
				}
			}
			(e.metadataRegistry.get(n[0])?.id || r.cycle || r.count > 1 && e.reused === "ref") && a(n);
		}
	}
	e.external && (e.sharedDefsExtractedFor = e.external);
}
function bo(e) {
	let t = e.anyOf;
	if (!Array.isArray(t) || t.length === 0 || e.type !== void 0) return;
	let n = [];
	for (let e of t) {
		if (!e || typeof e != "object") return;
		bo(e);
		let t = Object.keys(e);
		if (t.length !== 1 || t[0] !== "type") return;
		let r = e.type;
		for (let e of Array.isArray(r) ? r : [r]) {
			if (typeof e != "string") return;
			n.includes(e) || n.push(e);
		}
	}
	delete e.anyOf, e.type = n.length === 1 ? n[0] : n;
}
var xo = /* @__PURE__ */ new Set([
	"type",
	"properties",
	"required",
	"additionalProperties"
]), So = ["oneOf", "anyOf"];
function Co(e) {
	let t = e.additionalProperties;
	return t === void 0 || t === !1 || typeof t != "object" || !t ? null : Object.keys(t).length ? t : null;
}
function wo(e) {
	let t = [];
	for (let n of e) {
		if (typeof n != "object" || n.type !== "object") return null;
		for (let e in n) if (!xo.has(e)) return null;
		t.push(n);
	}
	let n = {}, r = /* @__PURE__ */ new Set();
	for (let e of t) {
		for (let r in e.properties) {
			if (Object.prototype.hasOwnProperty.call(n, r)) continue;
			let e = [];
			for (let n of t) {
				let t = n.properties?.[r] ?? Co(n);
				t != null && (e.some((e) => JSON.stringify(e) === JSON.stringify(t)) || e.push(t));
			}
			Be(n, r, e.length === 1 ? e[0] : wo(e) ?? { allOf: e });
		}
		for (let t of e.required ?? []) r.add(t);
	}
	let i = {
		type: "object",
		properties: n
	};
	if (r.size && (i.required = [...r]), t.every((e) => e.additionalProperties === !1)) i.additionalProperties = !1;
	else {
		let e = [];
		for (let n of t) {
			let t = Co(n);
			t && !e.some((e) => JSON.stringify(e) === JSON.stringify(t)) && e.push(t);
		}
		e.length === 1 ? i.additionalProperties = e[0] : e.length > 1 && (i.additionalProperties = { allOf: e });
	}
	return i;
}
function To(e) {
	let t = e.allOf;
	if (!Array.isArray(t) || t.length < 2) return;
	for (let t of xo) if (t in e) return;
	let n = t.filter((e) => So.some((t) => Array.isArray(e[t]))), r = null;
	if (!n.length) r = wo(t);
	else {
		let e = n[0], i = So.find((t) => Array.isArray(e[t]));
		if (Object.keys(e).length !== 1) return;
		let a = t.filter((t) => t !== e), o = e[i].map((e) => wo([...a, e]));
		if (o.some((e) => !e)) return;
		r = { [i]: o };
	}
	r && (delete e.allOf, mo(e, r));
}
function Eo(e, t) {
	let n = e.seen.get(t);
	if (!n) throw Error("Unprocessed schema. This is a bug in Zod.");
	let r = (t) => {
		let n = e.seen.get(t);
		if (n.ref === null) return;
		let i = n.def ?? n.schema, a = { ...i }, o = n.ref;
		if (n.ref = null, o) {
			r(o);
			let n = e.seen.get(o), s = n.schema;
			if (s.$ref && (e.target === "draft-07" || e.target === "draft-04" || e.target === "openapi-3.0") ? (i.allOf = i.allOf ?? [], i.allOf.push(s)) : mo(i, s), mo(i, a), t._zod.parent === o) for (let e in i) e !== "$ref" && e !== "allOf" && (e in a || delete i[e]);
			if (s.$ref && n.def) for (let e in i) e !== "$ref" && e !== "allOf" && e in n.def && JSON.stringify(i[e]) === JSON.stringify(n.def[e]) && delete i[e];
		}
		let s = t._zod.parent;
		if (s && s !== o) {
			r(s);
			let t = e.seen.get(s);
			if (t?.schema.$ref && (i.$ref = t.schema.$ref, t.def)) for (let e in i) e !== "$ref" && e !== "allOf" && e in t.def && JSON.stringify(i[e]) === JSON.stringify(t.def[e]) && delete i[e];
		}
		e.override({
			zodSchema: t,
			jsonSchema: i,
			path: n.path ?? []
		});
	};
	if (!e.external || e.sharedEmitDoneFor !== e.external) {
		for (let t of [...e.seen.entries()].reverse()) r(t[0]);
		if (e.target !== "openapi-3.0") for (let t of e.seen.entries()) bo(t[1].def ?? t[1].schema);
		for (let t of e.deferred) t();
		if (e.intersections.length) {
			let t = /* @__PURE__ */ new Map();
			for (let n of e.seen.values()) for (let e of [n.schema, n.def]) {
				let n = e?.allOf;
				if (!Array.isArray(n)) continue;
				let r = t.get(n);
				r ? r.push(e) : t.set(n, [e]);
			}
			for (let n of e.intersections) for (let e of t.get(n) ?? []) To(e);
		}
	}
	let i = {};
	if (e.target === "draft-2020-12" ? i.$schema = "https://json-schema.org/draft/2020-12/schema" : e.target === "draft-07" ? i.$schema = "http://json-schema.org/draft-07/schema#" : e.target === "draft-04" ? i.$schema = "http://json-schema.org/draft-04/schema#" : e.target, e.external?.uri) {
		let n = e.external.registry.get(t)?.id;
		if (!n) throw Error("Schema is missing an `id` property");
		i.$id = e.external.uri(n);
	}
	mo(i, n.defId ? n.schema : n.def ?? n.schema);
	let a = e.metadataRegistry.get(t)?.id;
	a !== void 0 && i.id === a && delete i.id;
	let o = e.external?.defs ?? {};
	if (!e.external || e.sharedEmitDoneFor !== e.external) for (let t of e.seen.entries()) {
		let e = t[1];
		e.def && e.defId && (e.def.id === e.defId && delete e.def.id, Be(o, e.defId, e.def));
	}
	e.external && (e.sharedEmitDoneFor = e.external), e.external || Object.keys(o).length > 0 && (e.target === "draft-2020-12" ? i.$defs = o : i.definitions = o);
	try {
		let n = JSON.parse(JSON.stringify(i));
		return Object.defineProperty(n, "~standard", {
			value: {
				...t["~standard"],
				jsonSchema: {
					input: ko(t, "input", e.processors),
					output: ko(t, "output", e.processors)
				}
			},
			enumerable: !1,
			writable: !1
		}), n;
	} catch {
		throw Error("Error converting schema to JSON.");
	}
}
function Do(e, t) {
	let n = t ?? { seen: /* @__PURE__ */ new Set() };
	if (n.seen.has(e)) return !1;
	n.seen.add(e);
	let r = e._zod.def;
	if (r.type === "transform") return !0;
	if (r.type === "array") return Do(r.element, n);
	if (r.type === "set") return Do(r.valueType, n);
	if (r.type === "lazy") return Do(r.getter(), n);
	if (r.type === "promise" || r.type === "optional" || r.type === "nonoptional" || r.type === "nullable" || r.type === "readonly" || r.type === "default" || r.type === "prefault" || r.type === "catch") return Do(r.innerType, n);
	if (r.type === "intersection") return Do(r.left, n) || Do(r.right, n);
	if (r.type === "record" || r.type === "map") return Do(r.keyType, n) || Do(r.valueType, n);
	if (r.type === "pipe") return e._zod.traits.has("$ZodCodec") ? !0 : Do(r.in, n) || Do(r.out, n);
	if (r.type === "object") {
		for (let e in r.shape) if (Do(r.shape[e], n)) return !0;
		return !1;
	}
	if (r.type === "union") {
		for (let e of r.options) if (Do(e, n)) return !0;
		return !1;
	}
	if (r.type === "tuple") {
		for (let e of r.items) if (Do(e, n)) return !0;
		return !!(r.rest && Do(r.rest, n));
	}
	return !1;
}
var Oo = (e, t = {}) => (n) => {
	let r = ho({
		...n,
		processors: t
	});
	return _o(e, r), yo(r, e), Eo(r, e);
}, ko = (e, t, n = {}) => (r) => {
	let { libraryOptions: i, target: a } = r ?? {}, o = ho({
		...i ?? {},
		target: a,
		io: t,
		processors: n
	});
	return _o(e, o), yo(o, e), Eo(o, e);
}, Ao = (e, t, n) => {
	(e[t] === void 0 || n > e[t]) && (e[t] = n);
}, $ = (e, t, n) => {
	(e[t] === void 0 || n < e[t]) && (e[t] = n);
}, jo = (e, t) => {
	Ao(e, "minimum", t), $(e, "maximum", t);
}, Mo = (e, t) => {
	e.multipleOf ??= [], e.multipleOf.includes(t) || e.multipleOf.push(t);
}, No = (e, t) => {
	e.patterns ??= /* @__PURE__ */ new Set(), e.patterns.add(t);
}, Po = (e, t) => {
	e.mime = e.mime ? e.mime.filter((e) => t.includes(e)) : [...t];
}, Fo = (e, t) => {
	e.format = t, t.includes("int") && (e.isInt = !0);
}, Io = (e, t) => Ao(e, "minimum", t.minimum), Lo = (e, t) => $(e, "maximum", t.maximum), Ro = (e) => (t, n) => {
	Fo(t, n.format);
	let [r, i] = e[n.format];
	Ao(t, "minimum", r), $(t, "maximum", i);
}, zo = {
	greater_than: (e, t) => Ao(e, t.inclusive ? "minimum" : "exclusiveMinimum", t.value),
	less_than: (e, t) => $(e, t.inclusive ? "maximum" : "exclusiveMaximum", t.value),
	multiple_of: (e, t) => Mo(e, t.value),
	number_format: Ro(rt),
	bigint_format: Ro(it),
	min_length: Io,
	max_length: Lo,
	length_equals: (e, t) => jo(e, t.length),
	min_size: Io,
	max_size: Lo,
	size_equals: (e, t) => jo(e, t.size),
	string_format: (e, t) => {
		Fo(e, t.format), t.pattern && No(e, t.pattern), (t.format === "base64" || t.format === "base64url") && (e.contentEncoding = t.format), (t.local || t.precision === -1) && (e.laxFormat = !0);
	},
	mime_type: (e, t) => Po(e, t.mime)
};
function Bo(e) {
	let t = {}, n = e._zod.def, r = e._zod.traits.has("$ZodCheck") ? [e, ...n.checks ?? []] : n.checks ?? [];
	for (let e of r) zo[e._zod.def.check]?.(t, e._zod.def);
	let i = e._zod.bag;
	i.minimum !== void 0 && Ao(t, "minimum", i.minimum), i.exclusiveMinimum !== void 0 && Ao(t, "exclusiveMinimum", i.exclusiveMinimum), i.maximum !== void 0 && $(t, "maximum", i.maximum), i.exclusiveMaximum !== void 0 && $(t, "exclusiveMaximum", i.exclusiveMaximum), i.multipleOf !== void 0 && Mo(t, i.multipleOf), i.format !== void 0 && (t.format ??= i.format, i.format.includes("int") && (t.isInt = !0)), i.mime && Po(t, i.mime);
	for (let e of i.patterns ?? []) No(t, e);
	return t;
}
var Vo = {
	guid: "uuid",
	url: "uri",
	datetime: "date-time",
	json_string: "json-string",
	regex: ""
}, Ho = /* @__PURE__ */ new Map([[Zr, Fn], [$r, In]]), Uo = (e) => Ho.get(e) ?? e, Wo = (e, t, n, r) => {
	let i = n;
	i.type = "string";
	let { minimum: a, maximum: o, format: s, patterns: c, contentEncoding: l, laxFormat: u } = Bo(e);
	if (typeof a == "number" && (i.minLength = a), typeof o == "number" && (i.maxLength = o), s && (i.format = Vo[s] ?? s, i.format === "" && delete i.format, (s === "time" || u) && delete i.format), l && (i.contentEncoding = l), c && c.size > 0) {
		let e = [...c].map(Uo);
		e.length === 1 ? i.pattern = e[0].source : e.length > 1 && (i.allOf = [...e.map((e) => ({
			...t.target === "draft-07" || t.target === "draft-04" || t.target === "openapi-3.0" ? { type: "string" } : {},
			pattern: e.source
		}))]);
	}
}, Go = (e, t, n, r) => {
	let i = n, { minimum: a, maximum: o, multipleOf: s, exclusiveMaximum: c, exclusiveMinimum: l, isInt: u } = Bo(e);
	i.type = u ? "integer" : "number";
	let d = typeof l == "number" && l >= (a ?? -1e400), f = typeof c == "number" && c <= (o ?? 1e400), p = t.target === "draft-04" || t.target === "openapi-3.0";
	if (d ? p ? (i.minimum = l, i.exclusiveMinimum = !0) : i.exclusiveMinimum = l : typeof a == "number" && (i.minimum = a), f ? p ? (i.maximum = c, i.exclusiveMaximum = !0) : i.exclusiveMaximum = c : typeof o == "number" && (i.maximum = o), s) {
		let n = /* @__PURE__ */ new Set();
		for (let a of s) Number.isFinite(a) && a !== 0 ? n.add(Math.abs(a)) : go(e, t, i, r, `A multipleOf divisor of ${a} cannot be represented in JSON Schema`);
		let [a, ...o] = n;
		a !== void 0 && (i.multipleOf = a), o.length && (i.allOf = [...i.allOf ?? [], ...o.map((e) => ({ multipleOf: e }))]);
	}
}, Ko = (e, t, n, r) => {
	n.not = {};
}, qo = (e, t, n, r) => {
	let i = Ne(e._zod.def.entries);
	i.length === 0 ? n.not = {} : (i.every((e) => typeof e == "number") && (n.type = "number"), i.every((e) => typeof e == "string") && (n.type = "string"), n.enum = i);
}, Jo = (e, t, n, r) => {
	go(e, t, n, r, "Custom types cannot be represented in JSON Schema");
}, Yo = (e, t, n, r) => {
	go(e, t, n, r, "Transforms cannot be represented in JSON Schema");
}, Xo = (e, t, n, r) => {
	let i = n, a = e._zod.def, { minimum: o, maximum: s } = Bo(e);
	typeof o == "number" && (i.minItems = o), typeof s == "number" && (i.maxItems = s), i.type = "array", i.items = _o(a.element, t, {
		...r,
		path: [...r.path, "items"]
	});
};
function Zo(e) {
	let t = e._zod.def;
	return t.type === "pipe" && t.in._zod.traits.has("$ZodTransform") ? Zo(t.out) : t.type === "catch" ? Zo(t.innerType) : e._zod.optin;
}
var Qo = (e, t, n, r) => {
	let i = n, a = e._zod.def, o = a.shape;
	if (Object.getOwnPropertySymbols(o).length && go(e, t, i, r, "Symbol keys cannot be represented in JSON Schema")) return;
	i.type = "object", i.properties = {};
	for (let e in o) Be(i.properties, e, _o(o[e], t, {
		...r,
		path: [
			...r.path,
			"properties",
			e
		]
	}));
	let s = [];
	for (let e of Object.keys(o)) {
		let n = a.shape[e];
		(t.io === "input" ? Zo(n) === void 0 : n._zod.optout === void 0) && s.push(e);
	}
	s.length > 0 && (i.required = s), a.catchall?._zod.def.type === "never" ? i.additionalProperties = !1 : a.catchall ? a.catchall && (i.additionalProperties = _o(a.catchall, t, {
		...r,
		path: [...r.path, "additionalProperties"]
	})) : t.io === "output" && (i.additionalProperties = !1);
}, $o = (e, t, n, r) => {
	let i = e._zod.def, a = i.inclusive === !1, o = i.options.map((e, n) => _o(e, t, {
		...r,
		path: [
			...r.path,
			a ? "oneOf" : "anyOf",
			n
		]
	}));
	a ? n.oneOf = o : n.anyOf = o;
}, es = (e, t, n, r) => {
	let i = e._zod.def, a = _o(i.left, t, {
		...r,
		path: [
			...r.path,
			"allOf",
			0
		]
	}), o = _o(i.right, t, {
		...r,
		path: [
			...r.path,
			"allOf",
			1
		]
	}), s = (e) => "allOf" in e && Object.keys(e).length === 1, c = [...s(a) ? a.allOf : [a], ...s(o) ? o.allOf : [o]];
	n.allOf = c, t.intersections.push(c);
}, ts = (e, t, n, r) => {
	let i = e._zod.def, a = _o(i.innerType, t, r), o = t.seen.get(e);
	t.target === "openapi-3.0" ? (o.ref = i.innerType, n.nullable = !0) : n.anyOf = [a, { type: "null" }];
}, ns = (e, t, n, r) => {
	let i = e._zod.def;
	_o(i.innerType, t, r);
	let a = t.seen.get(e);
	a.ref = i.innerType;
}, rs = Symbol();
function is(e, t, n, r, i) {
	let a = !1, o = JSON.stringify(e, (e, t) => typeof t == "bigint" ? (a = !0, null) : t);
	return a ? (go(t, n, r, i, "BigInt defaults cannot be represented in JSON Schema"), rs) : JSON.parse(o);
}
var as = (e, t, n, r) => {
	let i = e._zod.def;
	_o(i.innerType, t, r);
	let a = t.seen.get(e);
	a.ref = i.innerType;
	let o = is(i.defaultValue, e, t, n, r);
	o !== rs && (n.default = o);
}, os = (e, t, n, r) => {
	let i = e._zod.def;
	_o(i.innerType, t, r);
	let a = t.seen.get(e);
	if (a.ref = i.innerType, t.io !== "input") return;
	let o = is(i.defaultValue, e, t, n, r);
	o !== rs && (n._prefault = o);
}, ss = (e, t, n, r) => {
	let i = e._zod.def;
	_o(i.innerType, t, r);
	let a = t.seen.get(e);
	a.ref = i.innerType;
	let o;
	try {
		o = i.catchValue(void 0);
	} catch {
		go(e, t, n, r, "Dynamic catch values are not supported in JSON Schema");
		return;
	}
	n.default = o;
}, cs = (e, t, n, r) => {
	let i = e._zod.def, a = i.in._zod.traits.has("$ZodTransform"), o = t.io === "input" ? a ? i.out : i.in : i.out;
	_o(o, t, r);
	let s = t.seen.get(e);
	s.ref = o;
}, ls = (e, t, n, r) => {
	let i = e._zod.def;
	_o(i.innerType, t, r);
	let a = t.seen.get(e);
	a.ref = i.innerType, n.readOnly = !0;
}, us = (e, t, n, r) => {
	let i = e._zod.def;
	_o(i.innerType, t, r);
	let a = t.seen.get(e);
	a.ref = i.innerType;
}, ds = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function fs(e, t, n) {
	Object.defineProperty(e, t, {
		configurable: !0,
		enumerable: !1,
		get() {
			let e = n(this);
			return Object.defineProperty(this, t, {
				value: e,
				configurable: !0,
				writable: !0
			}), e;
		},
		set(e) {
			Object.defineProperty(this, t, {
				value: e,
				configurable: !0,
				writable: !0
			});
		}
	});
}
var ps = /*@__PURE__*/ Z("ZodError", (e, t) => {
	Jt.init(e, t), e.name = "ZodError";
	let n = Object.getPrototypeOf(e);
	ds.has(n) || (ds.add(n), fs(n, "format", (e) => (t) => Zt(e, t)), fs(n, "flatten", (e) => (t) => Xt(e, t)), fs(n, "addIssue", (e) => (t) => {
		e.issues.push(t), e.message = JSON.stringify(e.issues, Fe, 2);
	}), fs(n, "addIssues", (e) => (t) => {
		e.issues.push(...t), e.message = JSON.stringify(e.issues, Fe, 2);
	}), Object.defineProperty(n, "isEmpty", {
		configurable: !0,
		enumerable: !1,
		get() {
			return this.issues.length === 0;
		}
	}));
}, void 0, { Parent: Error }), ms = /* @__PURE__ */ $t(ps), hs = /* @__PURE__ */ en(ps), gs = /* @__PURE__ */ tn(ps), _s = /* @__PURE__ */ rn(ps), vs = /* @__PURE__ */ un(ps), ys = /* @__PURE__ */ dn(ps), bs = /* @__PURE__ */ fn(ps), xs = /* @__PURE__ */ pn(ps), Ss = /* @__PURE__ */ mn(ps), Cs = /* @__PURE__ */ hn(ps), ws = /* @__PURE__ */ gn(ps), Ts = /* @__PURE__ */ _n(ps);
// node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/classic/schemas.js
function Es() {
	Vt.localeError || Ht(oa());
}
function Ds() {
	Vt.memoizer || Ht({ memoizer: ra() });
}
var Os = /*@__PURE__*/ Z("ZodType", (e, t) => (Es(), hr.init(e, t), e.def = t, e.type = t.type, e), {
	check(...e) {
		let t = this.def;
		return this.clone(qe(t, { checks: [...t.checks ?? [], ...e.map((e) => typeof e == "function" ? { _zod: {
			check: e,
			def: { check: "custom" },
			onattach: []
		} } : e)] }), { parent: !0 });
	},
	with(...e) {
		return this.check(...e);
	},
	clone(e, t) {
		return et(this, e, t);
	},
	brand() {
		return this;
	},
	register(e, t) {
		return e.add(this, t), this;
	},
	refine(e, t) {
		return this.check(Vc(e, t));
	},
	superRefine(e, t) {
		return this.check(Hc(e, t));
	},
	overwrite(e) {
		return this.check(/* @__PURE__ */ ro(e));
	},
	optional() {
		return Cc(this);
	},
	exactOptional() {
		return Tc(this);
	},
	nullable() {
		return Dc(this);
	},
	nullish() {
		return Cc(Dc(this));
	},
	nonoptional(e) {
		return Nc(this, e);
	},
	array() {
		return dc(this);
	},
	or(e) {
		return hc([this, e]);
	},
	and(e) {
		return _c(this, e);
	},
	transform(e) {
		return Lc(this, xc(e));
	},
	default(e) {
		return kc(this, e);
	},
	prefault(e) {
		return jc(this, e);
	},
	catch(e) {
		return Fc(this, e);
	},
	pipe(e) {
		return Lc(this, e);
	},
	readonly() {
		return zc(this);
	},
	describe(e) {
		let t = this.clone();
		return ua.add(t, { description: e }), t;
	},
	meta(...e) {
		if (e.length === 0) return ua.get(this);
		let t = this.clone();
		return ua.add(t, e[0]), t;
	},
	isOptional() {
		return this.safeParse(void 0).success;
	},
	isNullable() {
		return this.safeParse(null).success;
	},
	apply(e, ...t) {
		return t.length === 0 ? e(this) : e(this, ...t);
	},
	get "~standard"() {
		return Dt(this, "~standard", {
			...vr(this),
			jsonSchema: {
				input: ko(this, "input"),
				output: ko(this, "output")
			}
		});
	},
	set "~standard"(e) {
		Et(this, "~standard", e);
	},
	parse: function e(t, n) {
		return ms(this, t, n, { callee: e });
	},
	parseAsync: async function e(t, n) {
		return await hs(this, t, n, { callee: e });
	},
	safeParse(e, t) {
		return gs(this, e, t);
	},
	async safeParseAsync(e, t) {
		return _s(this, e, t);
	},
	get spa() {
		return this?.safeParseAsync;
	},
	set spa(e) {
		Et(this, "spa", e);
	},
	validate(e, t) {
		return sn(this, e, t);
	},
	validateAsync(e, t) {
		return ln(this, e, t);
	},
	encode: function e(t, n) {
		return vs(this, t, n, { callee: e });
	},
	decode: function e(t, n) {
		return ys(this, t, n, { callee: e });
	},
	encodeAsync: async function e(t, n) {
		return await bs(this, t, n, { callee: e });
	},
	decodeAsync: async function e(t, n) {
		return await xs(this, t, n, { callee: e });
	},
	safeEncode(e, t) {
		return Ss(this, e, t);
	},
	safeDecode(e, t) {
		return Cs(this, e, t);
	},
	async safeEncodeAsync(e, t) {
		return ws(this, e, t);
	},
	async safeDecodeAsync(e, t) {
		return Ts(this, e, t);
	},
	toJSONSchema(e) {
		return Oo(this, {})(e);
	},
	get description() {
		return ua.get(this)?.description;
	},
	get _def() {
		return this._zod.def;
	}
}), ks = /*@__PURE__*/ Z("_ZodString", (e, t) => {
	yr.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => Wo(e, t, n, r);
}, /*@__PURE__*/ Ot({
	format: (e) => Bo(e).format ?? null,
	minLength: (e) => Bo(e).minimum ?? null,
	maxLength: (e) => Bo(e).maximum ?? null
}, {
	regex(...e) {
		return this.check(/* @__PURE__ */ Za(...e));
	},
	includes(...e) {
		return this.check(/* @__PURE__ */ eo(...e));
	},
	startsWith(...e) {
		return this.check(/* @__PURE__ */ to(...e));
	},
	endsWith(...e) {
		return this.check(/* @__PURE__ */ no(...e));
	},
	min(...e) {
		return this.check(/* @__PURE__ */ Ya(...e));
	},
	max(...e) {
		return this.check(/* @__PURE__ */ Ja(...e));
	},
	length(...e) {
		return this.check(/* @__PURE__ */ Xa(...e));
	},
	nonempty(...e) {
		return this.check(/* @__PURE__ */ Ya(1, ...e));
	},
	lowercase(e) {
		return this.check(/* @__PURE__ */ Qa(e));
	},
	uppercase(e) {
		return this.check(/* @__PURE__ */ $a(e));
	},
	trim() {
		return this.check(/* @__PURE__ */ ao());
	},
	normalize(...e) {
		return this.check(/* @__PURE__ */ io(...e));
	},
	toLowerCase() {
		return this.check(/* @__PURE__ */ oo());
	},
	toUpperCase() {
		return this.check(/* @__PURE__ */ so());
	},
	slugify() {
		return this.check(/* @__PURE__ */ co());
	}
})), As = /*@__PURE__*/ Z("ZodString", (e, t) => {
	yr.init(e, t), ks.init(e, t);
}, {
	email(e) {
		return this.check(/* @__PURE__ */ pa(Ls, e));
	},
	url(e) {
		return this.check(/* @__PURE__ */ ya(Bs, e));
	},
	jwt(e) {
		return this.check(/* @__PURE__ */ Pa(tc, e));
	},
	emoji(e) {
		return this.check(/* @__PURE__ */ ba(Vs, e));
	},
	guid(e) {
		return this.check(/* @__PURE__ */ ma(Rs, e));
	},
	uuid(e) {
		return this.check(/* @__PURE__ */ ha(zs, e));
	},
	uuidv4(e) {
		return this.check(/* @__PURE__ */ ga(zs, e));
	},
	uuidv6(e) {
		return this.check(/* @__PURE__ */ _a(zs, e));
	},
	uuidv7(e) {
		return this.check(/* @__PURE__ */ va(zs, e));
	},
	nanoid(e) {
		return this.check(/* @__PURE__ */ xa(Hs, e));
	},
	cuid(e) {
		return this.check(/* @__PURE__ */ Sa(Us, e));
	},
	cuid2(e) {
		return this.check(/* @__PURE__ */ Ca(Ws, e));
	},
	ulid(e) {
		return this.check(/* @__PURE__ */ wa(Gs, e));
	},
	base64(e) {
		return this.check(/* @__PURE__ */ ja(Qs, e));
	},
	base64url(e) {
		return this.check(/* @__PURE__ */ Ma($s, e));
	},
	xid(e) {
		return this.check(/* @__PURE__ */ Ta(Ks, e));
	},
	ksuid(e) {
		return this.check(/* @__PURE__ */ Ea(qs, e));
	},
	ipv4(e) {
		return this.check(/* @__PURE__ */ Da(Js, e));
	},
	ipv6(e) {
		return this.check(/* @__PURE__ */ Oa(Ys, e));
	},
	cidrv4(e) {
		return this.check(/* @__PURE__ */ ka(Xs, e));
	},
	cidrv6(e) {
		return this.check(/* @__PURE__ */ Aa(Zs, e));
	},
	e164(e) {
		return this.check(/* @__PURE__ */ Na(ec, e));
	},
	datetime(e) {
		return this.check(/* @__PURE__ */ Fa(Ns, e));
	},
	date(e) {
		return this.check(/* @__PURE__ */ Ia(Ps, e));
	},
	time(e) {
		return this.check(/* @__PURE__ */ La(Fs, e));
	},
	duration(e) {
		return this.check(/* @__PURE__ */ Ra(Is, e));
	}
});
function js(e) {
	return /* @__PURE__ */ fa(As, e);
}
var Ms = /*@__PURE__*/ Z("ZodStringFormat", (e, t) => {
	br.init(e, t), ks.init(e, t);
}), Ns = /*@__PURE__*/ Z("ZodISODateTime", (e, t) => {
	zr.init(e, t), Ms.init(e, t);
}), Ps = /*@__PURE__*/ Z("ZodISODate", (e, t) => {
	Br.init(e, t), Ms.init(e, t);
}), Fs = /*@__PURE__*/ Z("ZodISOTime", (e, t) => {
	Vr.init(e, t), Ms.init(e, t);
}), Is = /*@__PURE__*/ Z("ZodISODuration", (e, t) => {
	Hr.init(e, t), Ms.init(e, t);
}), Ls = /*@__PURE__*/ Z("ZodEmail", (e, t) => {
	Cr.init(e, t), Ms.init(e, t);
}), Rs = /*@__PURE__*/ Z("ZodGUID", (e, t) => {
	xr.init(e, t), Ms.init(e, t);
}), zs = /*@__PURE__*/ Z("ZodUUID", (e, t) => {
	Sr.init(e, t), Ms.init(e, t);
}), Bs = /*@__PURE__*/ Z("ZodURL", (e, t) => {
	jr.init(e, t), Ms.init(e, t);
}), Vs = /*@__PURE__*/ Z("ZodEmoji", (e, t) => {
	Mr.init(e, t), Ms.init(e, t);
}), Hs = /*@__PURE__*/ Z("ZodNanoID", (e, t) => {
	Nr.init(e, t), Ms.init(e, t);
}), Us = /*@__PURE__*/ Z("ZodCUID", (e, t) => {
	Pr.init(e, t), Ms.init(e, t);
}), Ws = /*@__PURE__*/ Z("ZodCUID2", (e, t) => {
	Fr.init(e, t), Ms.init(e, t);
}), Gs = /*@__PURE__*/ Z("ZodULID", (e, t) => {
	Ir.init(e, t), Ms.init(e, t);
}), Ks = /*@__PURE__*/ Z("ZodXID", (e, t) => {
	Lr.init(e, t), Ms.init(e, t);
}), qs = /*@__PURE__*/ Z("ZodKSUID", (e, t) => {
	Rr.init(e, t), Ms.init(e, t);
}), Js = /*@__PURE__*/ Z("ZodIPv4", (e, t) => {
	Ur.init(e, t), Ms.init(e, t);
}), Ys = /*@__PURE__*/ Z("ZodIPv6", (e, t) => {
	Kr.init(e, t), Ms.init(e, t);
}), Xs = /*@__PURE__*/ Z("ZodCIDRv4", (e, t) => {
	qr.init(e, t), Ms.init(e, t);
}), Zs = /*@__PURE__*/ Z("ZodCIDRv6", (e, t) => {
	Yr.init(e, t), Ms.init(e, t);
}), Qs = /*@__PURE__*/ Z("ZodBase64", (e, t) => {
	Qr.init(e, t), Ms.init(e, t);
}), $s = /*@__PURE__*/ Z("ZodBase64URL", (e, t) => {
	ti.init(e, t), Ms.init(e, t);
}), ec = /*@__PURE__*/ Z("ZodE164", (e, t) => {
	ni.init(e, t), Ms.init(e, t);
}), tc = /*@__PURE__*/ Z("ZodJWT", (e, t) => {
	ii.init(e, t), Ms.init(e, t);
}), nc = /*@__PURE__*/ Z("ZodNumber", (e, t) => {
	ai.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => Go(e, t, n, r), e.isFinite = !0;
}, /*@__PURE__*/ Ot({
	minValue: (e) => {
		let { minimum: t, exclusiveMinimum: n } = Bo(e);
		return Math.max(t ?? -1e400, n ?? -1e400);
	},
	maxValue: (e) => {
		let { maximum: t, exclusiveMaximum: n } = Bo(e);
		return Math.min(t ?? 1e400, n ?? 1e400);
	},
	isInt: (e) => {
		let { isInt: t, multipleOf: n } = Bo(e);
		return !!t || !!n?.some(Number.isSafeInteger);
	},
	format: (e) => Bo(e).format ?? null
}, {
	gt(e, t) {
		return this.check(/* @__PURE__ */ Ga(e, t));
	},
	gte(e, t) {
		return this.check(/* @__PURE__ */ Ka(e, t));
	},
	min(e, t) {
		return this.check(/* @__PURE__ */ Ka(e, t));
	},
	lt(e, t) {
		return this.check(/* @__PURE__ */ Ua(e, t));
	},
	lte(e, t) {
		return this.check(/* @__PURE__ */ Wa(e, t));
	},
	max(e, t) {
		return this.check(/* @__PURE__ */ Wa(e, t));
	},
	int(e) {
		return this.check(ac(e));
	},
	safe(e) {
		return this.check(ac(e));
	},
	positive(e) {
		return this.check(/* @__PURE__ */ Ga(0, e));
	},
	nonnegative(e) {
		return this.check(/* @__PURE__ */ Ka(0, e));
	},
	negative(e) {
		return this.check(/* @__PURE__ */ Ua(0, e));
	},
	nonpositive(e) {
		return this.check(/* @__PURE__ */ Wa(0, e));
	},
	multipleOf(e, t) {
		return this.check(/* @__PURE__ */ qa(e, t));
	},
	step(e, t) {
		return this.check(/* @__PURE__ */ qa(e, t));
	},
	finite() {
		return this;
	}
}));
function rc(e) {
	return /* @__PURE__ */ za(nc, e);
}
var ic = /*@__PURE__*/ Z("ZodNumberFormat", (e, t) => {
	oi.init(e, t), nc.init(e, t);
});
function ac(e) {
	return /* @__PURE__ */ Ba(ic, e);
}
var oc = /*@__PURE__*/ Z("ZodUnknown", (e, t) => {
	si.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (e, t, n) => void 0;
});
function sc() {
	return /* @__PURE__ */ Va(oc);
}
var cc = /*@__PURE__*/ Z("ZodNever", (e, t) => {
	ci.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => Ko(e, t, n, r);
});
function lc(e) {
	return /* @__PURE__ */ Ha(cc, e);
}
var uc = /*@__PURE__*/ Z("ZodArray", (e, t) => {
	Ds(), fi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => Xo(e, t, n, r), e.element = t.element;
}, {
	min(e, t) {
		return this.check(/* @__PURE__ */ Ya(e, t));
	},
	nonempty(e) {
		return this.check(/* @__PURE__ */ Ya(1, e));
	},
	max(e, t) {
		return this.check(/* @__PURE__ */ Ja(e, t));
	},
	length(e, t) {
		return this.check(/* @__PURE__ */ Xa(e, t));
	},
	unwrap() {
		return this.element;
	}
});
function dc(e, t) {
	return /* @__PURE__ */ lo(uc, e, t);
}
var fc = /*@__PURE__*/ Z("ZodObject", (e, t) => {
	Ds(), vi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => Qo(e, t, n, r), Nt(e, "shape", (e) => e._zod.def.shape, !1);
}, {
	keyof() {
		return yc(Object.keys(this._zod.def.shape));
	},
	catchall(e) {
		return this.clone(qe(this._zod.def, { catchall: e }));
	},
	passthrough() {
		return this.clone(qe(this._zod.def, { catchall: sc() }));
	},
	loose() {
		return this.clone(qe(this._zod.def, { catchall: sc() }));
	},
	strict() {
		return this.clone(qe(this._zod.def, { catchall: lc() }));
	},
	strip() {
		return this.clone(qe(this._zod.def, { catchall: void 0 }));
	},
	extend(e) {
		return q(this, e);
	},
	safeExtend(e) {
		return lt(this, e);
	},
	merge(e) {
		return ut(this, e);
	},
	pick(e) {
		return at(this, e);
	},
	omit(e) {
		return st(this, e);
	},
	partial(...e) {
		return dt(Sc, this, e[0]);
	},
	exactPartial(...e) {
		return dt(wc, this, e[0], "exactPartial");
	},
	required(...e) {
		return ft(Mc, this, e[0]);
	}
});
function pc(e, t) {
	return new fc({
		type: "object",
		shape: e ?? {},
		...K(t)
	});
}
var mc = /*@__PURE__*/ Z("ZodUnion", (e, t) => {
	bi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => $o(e, t, n, r), e.options = t.options;
});
function hc(e, t) {
	return new mc({
		type: "union",
		options: e,
		...K(t)
	});
}
var gc = /*@__PURE__*/ Z("ZodIntersection", (e, t) => {
	xi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => es(e, t, n, r);
});
function _c(e, t) {
	return new gc({
		type: "intersection",
		left: e,
		right: t
	});
}
var vc = /*@__PURE__*/ Z("ZodEnum", (e, t) => {
	wi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => qo(e, t, n, r), e.enum = t.entries, e.options = [...e._zod.values];
	let n = new Set(Object.keys(t.entries));
	e.extract = (e, r) => {
		let i = {};
		for (let r of e) if (n.has(r)) i[r] = t.entries[r];
		else throw Error(`Key ${r} not found in enum`);
		return new vc({
			...t,
			checks: [],
			...K(r),
			entries: i
		});
	}, e.exclude = (e, r) => {
		let i = { ...t.entries };
		for (let t of e) if (n.has(t)) delete i[t];
		else throw Error(`Key ${t} not found in enum`);
		return new vc({
			...t,
			checks: [],
			...K(r),
			entries: i
		});
	};
});
function yc(e, t) {
	return new vc({
		type: "enum",
		entries: Array.isArray(e) ? Object.fromEntries(e.map((e) => [e, e])) : e,
		...K(t)
	});
}
var bc = /*@__PURE__*/ Z("ZodTransform", (e, t) => {
	Ds(), Ti.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => Yo(e, t, n, r), e._zod.parse = (n, r) => {
		if (r.direction === "backward") throw new Bt(e.constructor.name);
		n.addIssue = (r) => {
			if (typeof r == "string") n.issues.push(wt(r, n.value, t));
			else {
				let t = r;
				t.fatal && (t.continue = !1), t.code ??= "custom", "input" in t || (t.input = n.value), t.inst ??= e, n.issues.push(wt(t));
			}
		};
		let i = t.transform(n.value, n);
		return i instanceof Promise ? i.then((e) => (n.value = e, n)) : (n.value = i, n);
	};
});
function xc(e) {
	return new bc({
		type: "transform",
		transform: e
	});
}
var Sc = /*@__PURE__*/ Z("ZodOptional", (e, t) => {
	Di.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => us(e, t, n, r), e.unwrap = () => e._zod.def.innerType;
});
function Cc(e) {
	return new Sc({
		type: "optional",
		innerType: e
	});
}
var wc = /*@__PURE__*/ Z("ZodExactOptional", (e, t) => {
	Oi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => us(e, t, n, r), e.unwrap = () => e._zod.def.innerType;
});
function Tc(e) {
	return new wc({
		type: "optional",
		innerType: e
	});
}
var Ec = /*@__PURE__*/ Z("ZodNullable", (e, t) => {
	ki.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => ts(e, t, n, r), e.unwrap = () => e._zod.def.innerType;
});
function Dc(e) {
	return new Ec({
		type: "nullable",
		innerType: e
	});
}
var Oc = /*@__PURE__*/ Z("ZodDefault", (e, t) => {
	Ai.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => as(e, t, n, r), e.unwrap = () => e._zod.def.innerType, e.removeDefault = e.unwrap;
});
function kc(e, t) {
	return new Oc({
		type: "default",
		innerType: e,
		get defaultValue() {
			return typeof t == "function" ? t() : Qe(t);
		}
	});
}
var Ac = /*@__PURE__*/ Z("ZodPrefault", (e, t) => {
	Mi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => os(e, t, n, r), e.unwrap = () => e._zod.def.innerType;
});
function jc(e, t) {
	return new Ac({
		type: "prefault",
		innerType: e,
		get defaultValue() {
			return typeof t == "function" ? t() : Qe(t);
		}
	});
}
var Mc = /*@__PURE__*/ Z("ZodNonOptional", (e, t) => {
	Ni.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => ns(e, t, n, r), e.unwrap = () => e._zod.def.innerType;
});
function Nc(e, t) {
	return new Mc({
		type: "nonoptional",
		innerType: e,
		...K(t)
	});
}
var Pc = /*@__PURE__*/ Z("ZodCatch", (e, t) => {
	Ii.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => ss(e, t, n, r), e.unwrap = () => e._zod.def.innerType, e.removeCatch = e.unwrap;
});
function Fc(e, t) {
	return new Pc({
		type: "catch",
		innerType: e,
		catchValue: typeof t == "function" ? t : X(t)
	});
}
var Ic = /*@__PURE__*/ Z("ZodPipe", (e, t) => {
	Li.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => cs(e, t, n, r), e.in = t.in, e.out = t.out;
});
function Lc(e, t) {
	return new Ic({
		type: "pipe",
		in: e,
		out: t
	});
}
var Rc = /*@__PURE__*/ Z("ZodReadonly", (e, t) => {
	zi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => ls(e, t, n, r), e.unwrap = () => e._zod.def.innerType;
});
function zc(e) {
	return new Rc({
		type: "readonly",
		innerType: e
	});
}
var Bc = /*@__PURE__*/ Z("ZodCustom", (e, t) => {
	Vi.init(e, t), Os.init(e, t), e._zod.processJSONSchema = (t, n, r) => Jo(e, t, n, r);
});
function Vc(e, t = {}) {
	return /* @__PURE__ */ uo(Bc, e, t);
}
function Hc(e, t) {
	return /* @__PURE__ */ fo(e, t);
}
// packages/docs/src/profiles.ts
var Uc = pc({
	id: js().regex(/^import-[a-z0-9-]{1,30}$/),
	name: js().min(1).max(100),
	base: yc([
		"readable",
		"pdf-manual",
		"feature-index",
		"hotkeys",
		"firmware-card",
		"ledger"
	]),
	accent: js().regex(/^#[0-9a-fA-F]{6}$/),
	background: js().regex(/^#[0-9a-fA-F]{6}$/),
	foreground: js().regex(/^#[0-9a-fA-F]{6}$/),
	font: yc([
		"sans",
		"serif",
		"mono"
	]),
	fontSize: rc().int().min(12).max(22),
	sections: dc(js().max(100)).max(40),
	sourceUrl: js().max(2e3),
	evidence: dc(js().max(250)).max(10),
	sourceFirmware: js().max(200).optional(),
	sourceDocument: js().max(200).optional(),
	selection: js().max(2e3).optional()
});
// packages/docs/src/styles.tsx
function Wc(e) {
	let t = Uc.parse(e), n = Jc(t.base), r = t.font === "mono" ? "monospace" : t.font === "serif" ? "Georgia,serif" : "system-ui,sans-serif", i = `${n.exportCss}\n.fmd-${t.id} .fmd-root{background:${t.background};color:${t.foreground};font-family:${r};font-size:${t.fontSize}px}.fmd-${t.id} h1,.fmd-${t.id} h2,.fmd-${t.id} h3{color:${t.foreground}}.fmd-${t.id} a{color:${t.accent}}`;
	Kc({
		id: t.id,
		name: t.name,
		description: t.evidence.join(" "),
		kinds: [
			"manual",
			"reference",
			"hotkeys",
			"pitch",
			"firmware-page"
		],
		exportCss: i,
		Component: (e) => /* @__PURE__ */ (0, V.jsxs)("div", {
			className: `fmd-${t.id}`,
			children: [/* @__PURE__ */ (0, V.jsx)("style", { children: i }), /* @__PURE__ */ (0, V.jsx)(n.Component, { ...e })]
		})
	});
}
var Gc = /* @__PURE__ */ new Map();
function Kc(e) {
	if (!/^[a-z][a-z0-9-]{1,40}$/.test(e.id)) throw Error(`Invalid doc style id "${e.id}"`);
	Gc.set(e.id, e);
}
function qc() {
	return [...Gc.values()];
}
function Jc(e) {
	return Gc.get(e);
}
function Yc(e) {
	return {
		changelog: "ledger",
		manual: "pdf-manual",
		reference: "readable",
		hotkeys: "hotkeys",
		pitch: "firmware-card",
		"firmware-page": "firmware-card"
	}[e];
}
function Xc({ id: e, env: t, children: n, className: r, onKeyDown: i, label: a }) {
	return /* @__PURE__ */ (0, V.jsx)(De.Provider, {
		value: t,
		children: /* @__PURE__ */ (0, V.jsx)("div", {
			className: `fmd-root fmd-${e}${r ? ` ${r}` : ""}`,
			"data-doc-style": e,
			tabIndex: t.mode === "app" ? -1 : void 0,
			onKeyDown: i,
			"aria-label": a,
			role: "document",
			children: n
		})
	});
}
var Zc = (e) => ({
	mode: e.mode,
	resolveImage: e.resolveImage,
	onLink: e.onLink
}), Qc = (e) => String(e).padStart(2, "0"), $c = (e) => e.frontMatter.unit ?? (e.kind === "changelog" ? "changes" : e.kind === "hotkeys" ? "controls" : "features"), el = (e) => e.frontMatter.version ?? e.releases[0]?.version ?? "", tl = (e) => e.frontMatter.date ?? e.releases.find((e) => e.date)?.date ?? "";
function nl({ item: e }) {
	return e.inline.length ? /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.inline }) : /* @__PURE__ */ (0, V.jsx)(V.Fragment, { children: e.summary });
}
var rl = "\n.fmd-root { box-sizing: border-box; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; outline: none; }\n.fmd-root *, .fmd-root *::before, .fmd-root *::after { box-sizing: border-box; }\n.fmd-root img { max-width: 100%; height: auto; image-rendering: pixelated; }\n.fmd-root a { color: inherit; }\n.fmd-root code { font-family: ui-monospace, \"SF Mono\", \"Cascadia Mono\", Consolas, \"Liberation Mono\", monospace; font-size: .92em; }\n.fmd-root pre.fmd-code { overflow: auto; padding: 12px 14px; border-radius: 4px; }\n.fmd-root .fmd-table-wrap { overflow-x: auto; }\n.fmd-root table.fmd-table { border-collapse: collapse; width: 100%; }\n.fmd-root table.fmd-table th, .fmd-root table.fmd-table td { text-align: left; padding: 6px 10px; vertical-align: top; }\n.fmd-root .fmd-figure { margin: 16px 0; }\n.fmd-root .fmd-figure figcaption { font-size: .85em; opacity: .7; margin-top: 6px; }\n.fmd-root .fmd-img-missing { display: inline-block; padding: 18px 12px; border: 1px dashed currentColor; opacity: .55; font-size: .85em; }\n.fmd-root .fmd-num { margin-right: .5em; opacity: .6; font-variant-numeric: tabular-nums; }\n.fmd-root li.fmd-task { list-style: none; }\n.fmd-root li.fmd-task input { margin: 0 6px 0 -18px; }\n.fmd-root .fmd-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }\n";
function il(e) {
	let { doc: t } = e, n = t.releases.length > 0, r = n ? t.releases.map((e) => ({
		id: e.id,
		a: e.version,
		b: e.date ?? "unreleased",
		link: e.download,
		note: e.note,
		items: e.items
	})) : t.groups.map((e) => ({
		id: e.id,
		a: Qc(e.number),
		b: e.title,
		link: null,
		note: e.lead,
		items: e.items
	}));
	return /* @__PURE__ */ (0, V.jsxs)(Xc, {
		id: "ledger",
		env: Zc(e),
		label: t.title,
		children: [
			/* @__PURE__ */ (0, V.jsxs)("header", {
				className: "fmd-ledger-title",
				children: [/* @__PURE__ */ (0, V.jsx)("h1", { children: t.title }), t.subtitle ? /* @__PURE__ */ (0, V.jsx)("p", { children: t.subtitle }) : null]
			}),
			/* @__PURE__ */ (0, V.jsxs)("div", {
				className: "fmd-ledger-head",
				"aria-hidden": "true",
				children: [
					/* @__PURE__ */ (0, V.jsx)("span", { children: n ? "OS" : "section" }),
					/* @__PURE__ */ (0, V.jsx)("span", { children: n ? "date" : "title" }),
					/* @__PURE__ */ (0, V.jsx)("span", {}),
					/* @__PURE__ */ (0, V.jsx)("span", { children: n ? "new update features:" : "contents:" })
				]
			}),
			r.length === 0 ? /* @__PURE__ */ (0, V.jsx)("p", {
				className: "fmd-ledger-empty",
				children: "Nothing matches."
			}) : null,
			r.map((e) => /* @__PURE__ */ (0, V.jsxs)("section", {
				id: e.id,
				className: "fmd-ledger-band",
				"data-release": n ? e.a : void 0,
				children: [/* @__PURE__ */ (0, V.jsxs)("div", {
					className: "fmd-ledger-row",
					children: [/* @__PURE__ */ (0, V.jsxs)("div", {
						className: "fmd-ledger-version",
						children: [/* @__PURE__ */ (0, V.jsx)("span", {
							className: "fmd-ledger-big",
							children: e.a
						}), e.link ? /* @__PURE__ */ (0, V.jsx)(ke, {
							href: e.link.href,
							className: "fmd-ledger-dl",
							children: e.link.label
						}) : null]
					}), /* @__PURE__ */ (0, V.jsxs)("div", {
						className: "fmd-ledger-date",
						children: [/* @__PURE__ */ (0, V.jsx)("span", {
							className: "fmd-ledger-big",
							children: e.b
						}), e.note ? /* @__PURE__ */ (0, V.jsx)("span", {
							className: "fmd-ledger-note",
							children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.note })
						}) : null]
					})]
				}), e.items.length ? /* @__PURE__ */ (0, V.jsx)("ul", {
					className: "fmd-ledger-features",
					children: e.items.map((e) => /* @__PURE__ */ (0, V.jsx)("li", {
						id: e.id,
						"data-item-id": e.id,
						children: /* @__PURE__ */ (0, V.jsx)(nl, { item: e })
					}, e.id))
				}) : n ? null : /* @__PURE__ */ (0, V.jsx)("div", {
					className: "fmd-ledger-blocks",
					children: /* @__PURE__ */ (0, V.jsx)(Me, { blocks: t.groups.find((t) => t.id === e.id)?.blocks.filter((n) => n !== t.groups.find((t) => t.id === e.id)?.blocks.find((e) => e.t === "paragraph")) ?? [] })
				})]
			}, e.id))
		]
	});
}
var al = "\n.fmd-ledger { background: #4a4a4a; color: #d4d4d4; font-family: \"Helvetica Neue\", \"Segoe UI\", \"Segoe UI Light\", Roboto, Arial, sans-serif; font-weight: 300; padding: 48px 56px 96px; min-height: 100%; letter-spacing: .01em; }\n.fmd-ledger a { color: #e6e6e6; }\n.fmd-ledger-title { margin-bottom: 40px; }\n.fmd-ledger-title h1 { font-weight: 200; font-size: 15px; letter-spacing: .12em; text-transform: lowercase; margin: 0; color: #bdbdbd; }\n.fmd-ledger-title p { margin: 6px 0 0; font-size: 13px; color: #a8a8a8; max-width: 60ch; }\n.fmd-ledger-head { display: grid; grid-template-columns: 18% 22% 10% 1fr; font-size: 13px; color: #bdbdbd; padding-bottom: 14px; border-bottom: 1px solid rgba(235,235,235,.45); }\n.fmd-ledger-band { border-bottom: 1px solid rgba(235,235,235,.45); padding: 26px 0 30px; }\n.fmd-ledger-row { display: grid; grid-template-columns: 18% 32% 1fr; align-items: start; }\n.fmd-ledger-big { display: block; font-size: 34px; font-weight: 200; line-height: 1.05; color: #ececec; font-variant-numeric: tabular-nums; }\n.fmd-ledger-dl { display: inline-block; margin-top: 8px; font-size: 11px; color: #cfcfcf; text-decoration: underline; text-underline-offset: 3px; }\n.fmd-ledger-note { display: block; margin-top: 10px; font-size: 12px; color: #b5b5b5; max-width: 42ch; line-height: 1.5; }\n.fmd-ledger-features { margin: 22px 0 0 50%; padding: 0; list-style: none; columns: 3 160px; column-gap: 34px; font-size: 12.5px; line-height: 1.45; color: #d9d9d9; }\n.fmd-ledger-features li { position: relative; padding-left: 14px; margin: 0 0 9px; break-inside: avoid; }\n.fmd-ledger-features li::before { content: \"\"; position: absolute; left: 0; top: .5em; width: 5px; height: 5px; border-radius: 50%; background: #9c9c9c; }\n.fmd-ledger-features code { color: #f0f0f0; }\n.fmd-ledger-blocks { margin: 18px 0 0 50%; font-size: 13px; line-height: 1.55; }\n.fmd-ledger-empty { padding: 30px 0; color: #bdbdbd; }\n@media (max-width: 760px) { .fmd-ledger-features, .fmd-ledger-blocks { margin-left: 0; } .fmd-ledger-row { grid-template-columns: 40% 1fr; } }\n", ol = {
	changelog: "Every change, by area.",
	manual: "Every feature at a glance.",
	reference: "Every function, by family.",
	hotkeys: "Every control at a glance.",
	pitch: "What it does, at a glance.",
	"firmware-page": "Everything it does, at a glance."
};
function sl(e) {
	let { doc: t, mode: n } = e, [r, i] = (0, m.useState)(""), [a, o] = (0, m.useState)(null), [s, c] = (0, m.useState)(() => /* @__PURE__ */ new Set()), [l, u] = (0, m.useState)(() => /* @__PURE__ */ new Set()), [d, f] = (0, m.useState)(!1), p = (0, m.useRef)(null), h = n === "app", g = $c(t), _ = Te(t), v = Ce(r), y = (0, m.useMemo)(() => t.groups.filter((e) => !a || e.id === a).map((e) => ({
		g: e,
		items: e.items.filter((e) => Se(e, v))
	})).filter((e) => !v.length || e.items.length), [
		t,
		a,
		v.join(" ")
	]), b = y.reduce((e, t) => e + t.items.length, 0), x = [
		t.groups[0]?.items[0]?.title,
		t.groups[1]?.title,
		t.groups[0]?.items[0]?.code
	].filter(Boolean).map((e) => String(e).split(/\s+/).slice(0, 2).join(" ")).join(", "), S = (e) => c((t) => {
		let n = new Set(t);
		return n.has(e) ? n.delete(e) : n.add(e), n;
	}), ee = (e) => {
		let t = e.target, n = t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable;
		e.key === "/" && !n && !e.ctrlKey && !e.metaKey && !e.altKey ? (e.preventDefault(), e.stopPropagation(), p.current?.focus(), p.current?.select()) : e.key === "Escape" && t === p.current && r && (e.preventDefault(), e.stopPropagation(), i(""));
	}, [te, ...C] = t.title.split(/\s*[—:]\s*/), w = t.intro.map((e) => e.t === "paragraph" ? T(e.c) : "").join(" "), E = C.join(" ") || (t.subtitle && !w.startsWith(t.subtitle.replace(/…$/, "")) ? L(t.subtitle, 64) : ol[t.kind]);
	return /* @__PURE__ */ (0, V.jsxs)(Xc, {
		id: "feature-index",
		env: Zc(e),
		label: t.title,
		onKeyDown: h ? ee : void 0,
		children: [
			/* @__PURE__ */ (0, V.jsxs)("header", {
				className: "fmd-fi-hero",
				children: [/* @__PURE__ */ (0, V.jsxs)("h1", {
					className: "fmd-fi-headline",
					children: [/* @__PURE__ */ (0, V.jsx)("span", { children: te }), /* @__PURE__ */ (0, V.jsx)("span", {
						className: "fmd-fi-headline-2",
						children: E
					})]
				}), t.intro.length ? /* @__PURE__ */ (0, V.jsx)("div", {
					className: "fmd-fi-intro",
					children: /* @__PURE__ */ (0, V.jsx)(Me, { blocks: t.intro.filter((e) => e.t === "paragraph").slice(0, 2) })
				}) : null]
			}),
			h ? /* @__PURE__ */ (0, V.jsxs)("div", {
				className: `fmd-fi-counts${d ? " is-open" : ""}`,
				children: [/* @__PURE__ */ (0, V.jsxs)("button", {
					type: "button",
					className: "fmd-fi-label fmd-fi-counts-toggle",
					"aria-expanded": d,
					title: "Show or hide the number of entries per group",
					onClick: () => f((e) => !e),
					children: [/* @__PURE__ */ (0, V.jsx)("span", { children: d ? "−" : "+" }), " Counts at a glance"]
				}), d ? /* @__PURE__ */ (0, V.jsx)("ul", {
					className: "fmd-fi-counts-list",
					children: t.groups.map((e) => /* @__PURE__ */ (0, V.jsxs)("li", { children: [/* @__PURE__ */ (0, V.jsx)("span", { children: e.title }), /* @__PURE__ */ (0, V.jsx)("b", { children: e.items.length })] }, e.id))
				}) : null]
			}) : /* @__PURE__ */ (0, V.jsxs)("details", {
				className: "fmd-fi-counts",
				children: [/* @__PURE__ */ (0, V.jsx)("summary", {
					className: "fmd-fi-label",
					children: "Counts at a glance"
				}), /* @__PURE__ */ (0, V.jsx)("ul", {
					className: "fmd-fi-counts-list",
					children: t.groups.map((e) => /* @__PURE__ */ (0, V.jsxs)("li", { children: [/* @__PURE__ */ (0, V.jsx)("span", { children: e.title }), /* @__PURE__ */ (0, V.jsx)("b", { children: e.items.length })] }, e.id))
				})]
			}),
			/* @__PURE__ */ (0, V.jsxs)("div", {
				className: "fmd-fi-controls",
				children: [/* @__PURE__ */ (0, V.jsxs)("div", {
					className: "fmd-fi-searchcol",
					children: [h ? /* @__PURE__ */ (0, V.jsxs)("label", {
						className: "fmd-fi-search",
						children: [/* @__PURE__ */ (0, V.jsx)("input", {
							ref: p,
							type: "search",
							className: "fmd-index-search",
							"data-testid": "fmd-index-search",
							value: r,
							placeholder: `Search: ${x || "name, code"}…`,
							"aria-label": `Search ${g}`,
							title: `Search ${g} by name, code or description (press / to focus)`,
							spellCheck: !1,
							onChange: (e) => i(e.target.value)
						}), /* @__PURE__ */ (0, V.jsx)("kbd", {
							className: "fmd-fi-key",
							"aria-hidden": "true",
							children: "/"
						})]
					}) : null, /* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-fi-label fmd-fi-counter",
						"data-testid": "fmd-index-counter",
						children: v.length || a ? `${b} of ${_.items} ${g} in ${y.length} groups` : `${_.items} ${g} in ${_.groups} groups`
					})]
				}), /* @__PURE__ */ (0, V.jsx)("div", {
					className: "fmd-fi-chips",
					role: h ? "toolbar" : void 0,
					"aria-label": "Groups",
					children: h ? /* @__PURE__ */ (0, V.jsxs)(V.Fragment, { children: [
						/* @__PURE__ */ (0, V.jsxs)("button", {
							type: "button",
							className: `fmd-fi-chip fmd-index-chip${a === null ? " is-active" : ""}`,
							"data-group": "all",
							"aria-pressed": a === null,
							title: "Show every group",
							onClick: () => o(null),
							children: ["All ", /* @__PURE__ */ (0, V.jsx)("span", { children: _.items })]
						}),
						t.groups.map((e) => /* @__PURE__ */ (0, V.jsxs)("button", {
							type: "button",
							className: `fmd-fi-chip fmd-index-chip${a === e.id ? " is-active" : ""}`,
							"data-group": e.id,
							"aria-pressed": a === e.id,
							title: `Show only ${e.title}`,
							onClick: () => o(a === e.id ? null : e.id),
							children: [
								e.title,
								" ",
								/* @__PURE__ */ (0, V.jsx)("span", { children: e.items.length })
							]
						}, e.id)),
						/* @__PURE__ */ (0, V.jsx)("span", { className: "fmd-fi-spacer" }),
						/* @__PURE__ */ (0, V.jsx)("button", {
							type: "button",
							className: "fmd-fi-chip fmd-fi-ghost",
							"data-action": "expand-all",
							title: "Expand every row",
							onClick: () => {
								c(new Set(t.groups.flatMap((e) => e.items.map((e) => e.id)))), u(/* @__PURE__ */ new Set());
							},
							children: "Expand all"
						}),
						/* @__PURE__ */ (0, V.jsx)("button", {
							type: "button",
							className: "fmd-fi-chip fmd-fi-ghost",
							"data-action": "collapse-all",
							title: "Collapse every row",
							onClick: () => c(/* @__PURE__ */ new Set()),
							children: "Collapse all"
						})
					] }) : t.groups.map((e) => /* @__PURE__ */ (0, V.jsxs)("a", {
						className: "fmd-fi-chip",
						href: `#${e.id}`,
						children: [
							e.title,
							" ",
							/* @__PURE__ */ (0, V.jsx)("span", { children: e.items.length })
						]
					}, e.id))
				})]
			}),
			y.length === 0 ? /* @__PURE__ */ (0, V.jsxs)("p", {
				className: "fmd-fi-empty",
				"data-testid": "fmd-index-empty",
				children: [
					"No ",
					g,
					" match “",
					r,
					"”."
				]
			}) : null,
			y.map(({ g: e, items: t }) => /* @__PURE__ */ (0, V.jsx)(cl, {
				g: e,
				items: t,
				unit: g,
				live: h,
				open: s,
				toggle: S,
				hidden: l.has(e.id),
				onHide: () => u((t) => {
					let n = new Set(t);
					return n.has(e.id) ? n.delete(e.id) : n.add(e.id), n;
				})
			}, e.id))
		]
	});
}
function cl({ g: e, items: t, unit: n, live: r, open: i, toggle: a, hidden: o, onHide: s }) {
	let c = e.lead ? T(e.lead) : "", l = c ? L(c, 110) : e.title, u = c && l.length < c.length ? c.slice(l.replace(/…$/, "").length).trim() : "", d = e.items.length === 0 ? e.blocks : [];
	return /* @__PURE__ */ (0, V.jsxs)("section", {
		className: "fmd-fi-group",
		id: e.id,
		"data-group-id": e.id,
		children: [
			/* @__PURE__ */ (0, V.jsxs)("div", {
				className: "fmd-fi-group-head",
				children: [
					/* @__PURE__ */ (0, V.jsxs)("div", {
						className: "fmd-fi-label fmd-fi-group-label",
						children: [
							Qc(e.number),
							" · ",
							e.title,
							/* @__PURE__ */ (0, V.jsx)("br", {}),
							e.items.length,
							" ",
							n
						]
					}),
					/* @__PURE__ */ (0, V.jsxs)("div", {
						className: "fmd-fi-group-text",
						children: [
							/* @__PURE__ */ (0, V.jsx)("h2", { children: l }),
							u ? /* @__PURE__ */ (0, V.jsx)("p", { children: u }) : null,
							r && e.items.length ? /* @__PURE__ */ (0, V.jsx)("button", {
								type: "button",
								className: "fmd-fi-chip fmd-fi-hide",
								title: o ? `Show the ${n} of ${e.title}` : `Hide the ${n} of ${e.title}`,
								"aria-expanded": !o,
								onClick: s,
								children: o ? `+ Show the ${n}` : `— Hide the ${n}`
							}) : null
						]
					}),
					e.hero ? /* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-fi-hero-img",
						children: /* @__PURE__ */ (0, V.jsx)(Ae, {
							src: e.hero.src,
							alt: e.hero.alt
						})
					}) : null
				]
			}),
			d.length ? /* @__PURE__ */ (0, V.jsx)("div", {
				className: "fmd-fi-blocks",
				children: /* @__PURE__ */ (0, V.jsx)(Me, { blocks: d })
			}) : null,
			o ? null : /* @__PURE__ */ (0, V.jsx)("div", {
				className: "fmd-fi-rows",
				children: t.map((e) => r ? /* @__PURE__ */ (0, V.jsxs)("div", {
					id: e.id,
					className: `fmd-fi-row fmd-index-row${i.has(e.id) ? " is-open" : ""}`,
					"data-item-id": e.id,
					children: [/* @__PURE__ */ (0, V.jsxs)("button", {
						type: "button",
						className: "fmd-fi-rowhead",
						"aria-expanded": i.has(e.id),
						title: i.has(e.id) ? "Collapse" : "Expand",
						onClick: () => a(e.id),
						children: [
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-code",
								children: e.code
							}),
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-name",
								children: e.title
							}),
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-desc",
								children: he(e)
							}),
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-plus",
								"aria-hidden": "true",
								children: i.has(e.id) ? "−" : "+"
							})
						]
					}), i.has(e.id) ? /* @__PURE__ */ (0, V.jsx)(ll, { item: e }) : null]
				}, e.id) : /* @__PURE__ */ (0, V.jsxs)("details", {
					id: e.id,
					className: "fmd-fi-row",
					"data-item-id": e.id,
					children: [/* @__PURE__ */ (0, V.jsxs)("summary", {
						className: "fmd-fi-rowhead",
						children: [
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-code",
								children: e.code
							}),
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-name",
								children: e.title
							}),
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-desc",
								children: he(e)
							}),
							/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-fi-plus",
								"aria-hidden": "true",
								children: "+"
							})
						]
					}), /* @__PURE__ */ (0, V.jsx)(ll, { item: e })]
				}, e.id))
			})
		]
	});
}
function ll({ item: e }) {
	return /* @__PURE__ */ (0, V.jsxs)("div", {
		className: "fmd-fi-rowbody",
		children: [e.body.length ? /* @__PURE__ */ (0, V.jsx)(Me, { blocks: e.body }) : /* @__PURE__ */ (0, V.jsx)("p", { children: /* @__PURE__ */ (0, V.jsx)(nl, { item: e }) }), e.meta ? /* @__PURE__ */ (0, V.jsxs)("div", {
			className: "fmd-fi-label",
			children: ["since ", e.meta]
		}) : null]
	});
}
var ul = "ui-monospace, \"SF Mono\", \"Cascadia Mono\", Consolas, \"Liberation Mono\", monospace", dl = `
.fmd-feature-index { background: #111; color: #e9e9e9; font-family: "Inter", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif; padding: 56px 56px 120px; min-height: 100%; }
.fmd-fi-label { font-family: ${ul}; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: #8d8d8d; }
.fmd-fi-headline { font-weight: 200; font-size: 54px; line-height: 1.02; letter-spacing: -.02em; margin: 0 0 22px; color: #fff; max-width: 15em; }
.fmd-fi-headline span { display: block; }
.fmd-fi-headline-2 { color: #9a9a9a; }
.fmd-fi-intro { max-width: 62ch; color: #9b9b9b; font-size: 15px; line-height: 1.6; }
.fmd-fi-counts { margin: 34px 0 0; padding: 14px 0; border-top: 1px solid #2a2a2a; border-bottom: 1px solid #2a2a2a; }
.fmd-fi-counts summary, .fmd-fi-counts-toggle { cursor: pointer; background: none; border: 0; padding: 0; color: #8d8d8d; }
.fmd-fi-counts-toggle span { display: inline-block; width: 1.2em; color: #e9e9e9; }
.fmd-fi-counts-list { list-style: none; margin: 14px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 6px 28px; font-family: ${ul}; font-size: 11px; text-transform: uppercase; letter-spacing: .1em; color: #9b9b9b; }
.fmd-fi-counts-list li { display: flex; justify-content: space-between; border-bottom: 1px solid #1f1f1f; padding: 4px 0; }
.fmd-fi-counts-list b { color: #fff; font-weight: 400; }
.fmd-fi-controls { display: grid; grid-template-columns: minmax(220px, 300px) 1fr; gap: 28px; margin: 30px 0 46px; align-items: start; }
.fmd-fi-search { position: relative; display: block; }
.fmd-fi-search input { width: 100%; background: transparent; border: 1px solid #3a3a3a; color: #fff; font: 14px/1.2 inherit; font-family: inherit; padding: 11px 36px 11px 12px; border-radius: 0; outline: none; }
.fmd-fi-search input:focus { border-color: #d9d9d9; }
.fmd-fi-search input::placeholder { color: #6f6f6f; }
.fmd-fi-key { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-family: ${ul}; font-size: 11px; color: #8d8d8d; border: 1px solid #3a3a3a; padding: 1px 6px; }
.fmd-fi-counter { margin-top: 12px; }
.fmd-fi-chips { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.fmd-fi-chip { font-family: ${ul}; font-size: 10.5px; letter-spacing: .12em; text-transform: uppercase; color: #cfcfcf; background: transparent; border: 1px solid #3a3a3a; padding: 6px 10px; cursor: pointer; text-decoration: none; border-radius: 0; line-height: 1.2; }
.fmd-fi-chip span { color: #7e7e7e; margin-left: 4px; }
.fmd-fi-chip:hover { border-color: #8d8d8d; color: #fff; }
.fmd-fi-chip.is-active { background: #f2f2f2; color: #111; border-color: #f2f2f2; }
.fmd-fi-chip.is-active span { color: #555; }
.fmd-fi-ghost { border-color: transparent; color: #9b9b9b; }
.fmd-fi-spacer { flex: 1; }
.fmd-fi-empty { color: #8d8d8d; padding: 30px 0; }
.fmd-fi-group { margin: 0 0 64px; }
.fmd-fi-group-head { display: grid; grid-template-columns: minmax(180px, 260px) 1fr auto; gap: 28px; padding-top: 18px; border-top: 1px solid #2a2a2a; margin-bottom: 22px; }
.fmd-fi-group-label { line-height: 1.7; }
.fmd-fi-group-text h2 { font-weight: 300; font-size: 28px; line-height: 1.18; margin: 0 0 12px; color: #fff; letter-spacing: -.01em; max-width: 26em; }
.fmd-fi-group-text p { color: #9b9b9b; max-width: 64ch; line-height: 1.6; margin: 0 0 16px; font-size: 14px; }
.fmd-fi-hero-img img { max-width: 260px; border: 1px solid #2a2a2a; }
.fmd-fi-blocks { margin-left: calc(min(260px, 30%) + 28px); color: #c8c8c8; line-height: 1.6; font-size: 14px; }
.fmd-fi-rows { border-top: 1px solid #2a2a2a; }
.fmd-fi-row { border-bottom: 1px solid #222; }
.fmd-fi-rowhead { display: grid; grid-template-columns: 54px minmax(140px, 28%) 1fr 28px; gap: 16px; align-items: baseline; width: 100%; background: none; border: 0; color: inherit; font: inherit; text-align: left; padding: 13px 0; cursor: pointer; list-style: none; }
.fmd-fi-rowhead::-webkit-details-marker { display: none; }
.fmd-fi-rowhead:hover .fmd-fi-name { color: #fff; }
.fmd-fi-rowhead:focus-visible { outline: 1px solid #8d8d8d; outline-offset: 2px; }
.fmd-fi-code { font-family: ${ul}; font-size: 10.5px; letter-spacing: .1em; color: #7e7e7e; }
.fmd-fi-name { font-weight: 600; font-size: 14px; color: #ececec; }
.fmd-fi-name::first-letter { text-transform: uppercase; }
.fmd-fi-desc { color: #8f8f8f; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.fmd-fi-plus { text-align: right; color: #bdbdbd; font-size: 18px; line-height: 1; }
.fmd-fi-rowbody { padding: 0 0 18px calc(54px + 16px); color: #c3c3c3; font-size: 14px; line-height: 1.6; max-width: 90ch; }
.fmd-fi-rowbody .fmd-fi-label { margin-top: 8px; }
.fmd-feature-index table.fmd-table th, .fmd-feature-index table.fmd-table td { border-bottom: 1px solid #2a2a2a; }
.fmd-feature-index pre.fmd-code { background: #1b1b1b; }
@media print { .fmd-feature-index { background: #fff; color: #111; } .fmd-fi-headline, .fmd-fi-name, .fmd-fi-group-text h2 { color: #111; } details.fmd-fi-row > .fmd-fi-rowbody { display: block; } }
`;
function fl(e) {
	let { doc: t } = e, n = t.releases.length > 0 ? t.releases.map((e, t) => ({
		id: e.id,
		n: t + 1,
		title: `Version ${e.version}`,
		sub: e.date ?? "unreleased",
		body: null,
		items: e.items,
		note: e.note
	})) : t.groups.map((e) => ({
		id: e.id,
		n: e.number,
		title: e.title,
		sub: "",
		body: e.blocks,
		items: [],
		note: null
	})), r = (0, m.useMemo)(() => {
		let e = /* @__PURE__ */ new Map();
		for (let t of n) {
			let n = 0;
			for (let r of t.body ?? []) r.t === "heading" && r.level === 3 && e.set(r.id, `${t.n}.${++n}`);
		}
		return e;
	}, [t]), i = el(t), a = tl(t), o = {
		changelog: "Release history",
		manual: "User manual",
		reference: "Reference manual",
		hotkeys: "Controls reference",
		pitch: "Product overview",
		"firmware-page": "Firmware sheet"
	}[t.kind];
	return /* @__PURE__ */ (0, V.jsxs)(Xc, {
		id: "pdf-manual",
		env: Zc(e),
		label: t.title,
		children: [
			/* @__PURE__ */ (0, V.jsxs)("section", {
				className: "fmd-page fmd-cover",
				children: [
					/* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-cover-kind",
						children: o
					}),
					/* @__PURE__ */ (0, V.jsx)("h1", {
						className: "fmd-cover-title",
						children: t.title
					}),
					t.subtitle ? /* @__PURE__ */ (0, V.jsx)("p", {
						className: "fmd-cover-sub",
						children: t.subtitle
					}) : null,
					/* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-cover-meta",
						children: [i && `Version ${i}`, a].filter(Boolean).join(" · ")
					})
				]
			}),
			/* @__PURE__ */ (0, V.jsxs)("section", {
				className: "fmd-page fmd-contents",
				id: "contents",
				children: [
					/* @__PURE__ */ (0, V.jsx)("h2", {
						className: "fmd-page-h",
						children: "Contents"
					}),
					/* @__PURE__ */ (0, V.jsx)("ol", {
						className: "fmd-toc",
						children: n.map((e) => /* @__PURE__ */ (0, V.jsx)("li", { children: /* @__PURE__ */ (0, V.jsxs)(ke, {
							href: `#${e.id}`,
							children: [
								/* @__PURE__ */ (0, V.jsx)("span", {
									className: "fmd-toc-n",
									children: e.n
								}),
								/* @__PURE__ */ (0, V.jsx)("span", {
									className: "fmd-toc-t",
									children: e.title
								}),
								/* @__PURE__ */ (0, V.jsx)("span", { className: "fmd-toc-dots" }),
								/* @__PURE__ */ (0, V.jsx)("span", {
									className: "fmd-toc-p",
									children: e.n + 2
								})
							]
						}) }, e.id))
					}),
					t.intro.length ? /* @__PURE__ */ (0, V.jsxs)("div", {
						className: "fmd-manual-intro",
						children: [/* @__PURE__ */ (0, V.jsx)("h3", { children: "About this document" }), /* @__PURE__ */ (0, V.jsx)(Me, { blocks: t.intro })]
					}) : null,
					/* @__PURE__ */ (0, V.jsxs)("footer", {
						className: "fmd-page-foot",
						children: [/* @__PURE__ */ (0, V.jsx)("span", { children: t.title }), /* @__PURE__ */ (0, V.jsx)("span", { children: "2" })]
					})
				]
			}),
			n.map((e) => /* @__PURE__ */ (0, V.jsxs)("section", {
				id: e.id,
				className: "fmd-page fmd-chapter",
				children: [
					/* @__PURE__ */ (0, V.jsxs)("header", {
						className: "fmd-page-run",
						children: [/* @__PURE__ */ (0, V.jsx)("span", { children: t.title }), /* @__PURE__ */ (0, V.jsxs)("span", { children: [
							e.n,
							" · ",
							e.title
						] })]
					}),
					/* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-chapter-n",
						children: e.n
					}),
					/* @__PURE__ */ (0, V.jsx)("h2", {
						className: "fmd-chapter-t",
						children: e.title
					}),
					e.sub ? /* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-chapter-sub",
						children: e.sub
					}) : null,
					e.note ? /* @__PURE__ */ (0, V.jsx)("p", {
						className: "fmd-chapter-note",
						children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.note })
					}) : null,
					/* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-chapter-body",
						children: e.body ? /* @__PURE__ */ (0, V.jsx)(Me, {
							blocks: e.body,
							number: (e) => r.get(e)
						}) : /* @__PURE__ */ (0, V.jsx)("ul", { children: e.items.map((e) => /* @__PURE__ */ (0, V.jsx)("li", {
							id: e.id,
							children: /* @__PURE__ */ (0, V.jsx)(nl, { item: e })
						}, e.id)) })
					}),
					/* @__PURE__ */ (0, V.jsxs)("footer", {
						className: "fmd-page-foot",
						children: [/* @__PURE__ */ (0, V.jsx)("span", { children: t.title }), /* @__PURE__ */ (0, V.jsx)("span", { children: e.n + 2 })]
					})
				]
			}, e.id))
		]
	});
}
var pl = "\n.fmd-pdf-manual { background: #8a8d93; padding: 32px 0 64px; min-height: 100%; font-family: \"Helvetica Neue\", \"Segoe UI\", Roboto, Arial, sans-serif; color: #1d1d1f; counter-reset: page; }\n.fmd-page { position: relative; width: 210mm; max-width: calc(100% - 32px); min-height: 297mm; margin: 0 auto 28px; background: #fff; padding: 26mm 22mm 28mm; box-shadow: 0 2px 14px rgba(0,0,0,.35); font-size: 10.5pt; line-height: 1.55; }\n.fmd-cover { display: flex; flex-direction: column; justify-content: center; padding-bottom: 60mm; background: #fff; border-top: 14mm solid #1d1d1f; }\n.fmd-cover-kind { font-size: 9pt; letter-spacing: .22em; text-transform: uppercase; color: #6e6e73; margin-bottom: 8mm; }\n.fmd-cover-title { font-size: 40pt; line-height: 1.04; font-weight: 700; letter-spacing: -.02em; margin: 0 0 6mm; }\n.fmd-cover-sub { font-size: 14pt; color: #424245; max-width: 32em; margin: 0 0 10mm; font-weight: 300; }\n.fmd-cover-meta { font-size: 10pt; color: #6e6e73; border-top: 1px solid #d2d2d7; padding-top: 4mm; }\n.fmd-page-h { font-size: 22pt; font-weight: 700; margin: 0 0 10mm; }\n.fmd-toc { list-style: none; padding: 0; margin: 0; }\n.fmd-toc li a { display: flex; align-items: baseline; gap: 8px; text-decoration: none; padding: 2.2mm 0; border-bottom: 1px solid #ececf0; }\n.fmd-toc-n { width: 2em; font-weight: 700; font-variant-numeric: tabular-nums; }\n.fmd-toc-dots { flex: 1; border-bottom: 1px dotted #b0b0b8; transform: translateY(-3px); }\n.fmd-toc-p { color: #6e6e73; font-variant-numeric: tabular-nums; }\n.fmd-manual-intro { margin-top: 12mm; color: #424245; }\n.fmd-manual-intro h3 { font-size: 11pt; text-transform: uppercase; letter-spacing: .12em; color: #6e6e73; }\n.fmd-page-run { position: absolute; top: 10mm; left: 22mm; right: 22mm; display: flex; justify-content: space-between; font-size: 8pt; color: #86868b; letter-spacing: .04em; }\n.fmd-page-foot { position: absolute; bottom: 10mm; left: 22mm; right: 22mm; display: flex; justify-content: space-between; font-size: 8pt; color: #86868b; border-top: 1px solid #ececf0; padding-top: 2mm; }\n.fmd-chapter-n { font-size: 56pt; font-weight: 800; line-height: 1; color: #d2d2d7; }\n.fmd-chapter-t { font-size: 24pt; margin: 2mm 0 2mm; letter-spacing: -.01em; }\n.fmd-chapter-sub { color: #6e6e73; margin-bottom: 6mm; }\n.fmd-chapter-note { font-style: italic; color: #424245; }\n.fmd-chapter-body h3 { font-size: 13pt; margin: 7mm 0 2mm; }\n.fmd-chapter-body h4 { font-size: 11pt; margin: 5mm 0 1mm; }\n.fmd-chapter-body table.fmd-table { font-size: 9.5pt; margin: 3mm 0; }\n.fmd-chapter-body table.fmd-table th { border-bottom: 1.5px solid #1d1d1f; font-weight: 600; }\n.fmd-chapter-body table.fmd-table td { border-bottom: 1px solid #e5e5ea; }\n.fmd-chapter-body pre.fmd-code { background: #f5f5f7; }\n.fmd-chapter-body blockquote { margin: 4mm 0; padding: 2mm 5mm; border-left: 3px solid #1d1d1f; background: #f5f5f7; }\n.fmd-chapter-body .fmd-figure img { border: 1px solid #d2d2d7; max-width: 60%; }\n@page { size: A4; margin: 0; }\n@media print {\n  .fmd-pdf-manual { background: #fff; padding: 0; }\n  .fmd-page { box-shadow: none; margin: 0; max-width: none; width: auto; min-height: 297mm; break-after: page; page-break-after: always; }\n  .fmd-page:last-child { break-after: auto; page-break-after: auto; }\n}\n", ml = /install|quick ?start|getting started|60 seconds|setup|flash/i, hl = /spec|technical|at a glance|hardware/i, gl = /feature|highlight|what.?s new|headline/i;
function _l(e) {
	let t = globalThis[Symbol.for("fm1box.firmwareMedia")];
	if (typeof t != "function" || !e.trim()) return null;
	try {
		return t(e) ?? null;
	} catch {
		return null;
	}
}
function vl(e) {
	let t = [], n = (e) => {
		for (let r of e) if (r.t === "table") {
			let e = r.head.map((e) => T(e).trim().toLowerCase()), n = e.indexOf("firmware"), i = e.indexOf("role");
			if (n < 0) continue;
			for (let e of r.rows) {
				let r = T(e[n] ?? []).trim();
				r && !t.some((e) => e.name === r) && t.push({
					name: r,
					role: i >= 0 ? T(e[i] ?? []).trim() : ""
				});
			}
		} else if (r.t === "blockquote") n(r.blocks);
		else if (r.t === "list") for (let e of r.items) n(e.blocks);
	};
	n(e.intro);
	for (let t of e.groups) n(t.blocks);
	return t;
}
function yl(e) {
	let { doc: t } = e, n = e.mode === "app", r = t.frontMatter.firmware ? _l(t.frontMatter.firmware) : null, i = vl(t).map((e) => ({
		...e,
		media: _l(e.name)
	})).filter((e) => !!e.media), a = r?.accent && /^#[0-9a-f]{6}$/i.test(r.accent) ? { "--fmd-fc-accent": r.accent } : void 0, o = t.groups.find((e) => ml.test(e.title)), s = t.groups.find((e) => hl.test(e.title) && e.blocks.some((e) => e.t === "table")), c = t.groups.find((e) => gl.test(e.title)), l = c?.items ?? (t.releases[0]?.items ?? t.groups.flatMap((e) => e.items)).slice(0, 12), u = t.groups.filter((e) => e !== o && e !== s && e !== c), d = [
		...(t.frontMatter.badges ?? "").split(",").map((e) => e.trim()).filter(Boolean),
		el(t) && `v${el(t).replace(/^v/, "")}`,
		t.kind.replace("-", " ")
	].filter(Boolean), f = t.groups.find((e) => e.hero)?.hero ?? null;
	return /* @__PURE__ */ (0, V.jsxs)(Xc, {
		id: "firmware-card",
		env: Zc(e),
		label: t.title,
		children: [/* @__PURE__ */ (0, V.jsxs)("header", {
			className: "fmd-fc-hero",
			style: a,
			children: [f ? /* @__PURE__ */ (0, V.jsx)("div", {
				className: "fmd-fc-shot",
				children: /* @__PURE__ */ (0, V.jsx)(Ae, {
					src: f.src,
					alt: f.alt
				})
			}) : n && r && (r.hero || r.logo) ? /* @__PURE__ */ (0, V.jsxs)("figure", {
				className: "fmd-fc-shot fmd-fc-maker-shot",
				children: [/* @__PURE__ */ (0, V.jsx)(Ae, {
					src: r.hero ?? r.logo,
					alt: `${r.name} (picture by ${r.maker})`
				}), /* @__PURE__ */ (0, V.jsx)("figcaption", { children: r.sourceUrl ? /* @__PURE__ */ (0, V.jsx)(ke, {
					href: r.sourceUrl,
					children: r.credit
				}) : r.credit })]
			}) : null, /* @__PURE__ */ (0, V.jsxs)("div", {
				className: "fmd-fc-heading",
				children: [
					n && r?.logo && r.hero ? /* @__PURE__ */ (0, V.jsx)("img", {
						className: "fmd-fc-logo",
						src: r.logo,
						alt: `${r.name} logo`,
						title: r.credit
					}) : null,
					/* @__PURE__ */ (0, V.jsx)("h1", { children: t.title }),
					t.subtitle ? /* @__PURE__ */ (0, V.jsx)("p", {
						className: "fmd-fc-sub",
						children: t.subtitle
					}) : null,
					/* @__PURE__ */ (0, V.jsx)("div", {
						className: "fmd-fc-badges",
						children: d.map((e) => /* @__PURE__ */ (0, V.jsx)("span", {
							className: "fmd-fc-badge",
							children: e
						}, e))
					}),
					/* @__PURE__ */ (0, V.jsxs)("div", {
						className: "fmd-fc-pills",
						children: [
							o ? /* @__PURE__ */ (0, V.jsx)(ke, {
								href: `#${o.id}`,
								className: "fmd-fc-pill is-primary",
								children: /install|flash/i.test(o.title) ? "Install" : "Quick start"
							}) : null,
							c || l.length ? /* @__PURE__ */ (0, V.jsx)(ke, {
								href: "#fmd-fc-features",
								className: "fmd-fc-pill",
								children: "Features"
							}) : null,
							u[0] ? /* @__PURE__ */ (0, V.jsx)(ke, {
								href: `#${u[0].id}`,
								className: "fmd-fc-pill",
								children: "Full manual"
							}) : null
						]
					})
				]
			})]
		}), /* @__PURE__ */ (0, V.jsxs)("div", {
			className: "fmd-fc-body",
			style: a,
			children: [/* @__PURE__ */ (0, V.jsxs)("main", {
				className: "fmd-fc-main",
				children: [
					l.length ? /* @__PURE__ */ (0, V.jsxs)("section", {
						id: "fmd-fc-features",
						className: "fmd-fc-section",
						children: [/* @__PURE__ */ (0, V.jsx)("h2", { children: c?.title ?? (t.releases.length ? `New in ${t.releases[0].version}` : "Features") }), /* @__PURE__ */ (0, V.jsx)("ul", {
							className: "fmd-fc-features",
							children: l.map((e) => /* @__PURE__ */ (0, V.jsxs)("li", {
								id: e.id,
								children: [/* @__PURE__ */ (0, V.jsx)("strong", { children: e.title }), e.summary && e.summary !== e.title ? /* @__PURE__ */ (0, V.jsx)("span", { children: e.summary }) : null]
							}, e.id))
						})]
					}) : null,
					t.intro.length && !t.releases.length ? /* @__PURE__ */ (0, V.jsx)("section", {
						className: "fmd-fc-section",
						children: /* @__PURE__ */ (0, V.jsx)(Me, { blocks: t.intro.filter((e) => !(e.t === "paragraph" && T(e.c).startsWith(t.subtitle.replace(/…$/, "").slice(0, 30)) && t.subtitle)) })
					}) : null,
					u.map((e) => /* @__PURE__ */ (0, V.jsxs)("section", {
						id: e.id,
						className: "fmd-fc-section",
						children: [/* @__PURE__ */ (0, V.jsx)("h2", { children: e.title }), e.items.length && e.blocks.every((e) => e.t !== "heading" || e.level !== 3) ? /* @__PURE__ */ (0, V.jsxs)(V.Fragment, { children: [e.lead ? /* @__PURE__ */ (0, V.jsx)("p", {
							className: "fmd-fc-lead",
							children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.lead })
						}) : null, /* @__PURE__ */ (0, V.jsx)("dl", {
							className: "fmd-fc-entries",
							children: e.items.map((e) => /* @__PURE__ */ (0, V.jsxs)("div", {
								id: e.id,
								children: [/* @__PURE__ */ (0, V.jsx)("dt", { children: e.title }), /* @__PURE__ */ (0, V.jsx)("dd", { children: e.summary === e.title ? "" : e.summary })]
							}, e.id))
						})] }) : /* @__PURE__ */ (0, V.jsx)(Me, { blocks: e.blocks })]
					}, e.id)),
					t.releases.slice(1).map((e) => /* @__PURE__ */ (0, V.jsxs)("section", {
						id: e.id,
						className: "fmd-fc-section",
						children: [/* @__PURE__ */ (0, V.jsxs)("h2", { children: [e.version, e.date ? /* @__PURE__ */ (0, V.jsxs)("span", {
							className: "fmd-fc-date",
							children: [" · ", e.date]
						}) : null] }), /* @__PURE__ */ (0, V.jsx)("ul", {
							className: "fmd-fc-features",
							children: e.items.map((e) => /* @__PURE__ */ (0, V.jsx)("li", { children: /* @__PURE__ */ (0, V.jsx)(nl, { item: e }) }, e.id))
						})]
					}, e.id))
				]
			}), /* @__PURE__ */ (0, V.jsxs)("aside", {
				className: "fmd-fc-aside",
				children: [
					s ? /* @__PURE__ */ (0, V.jsxs)("section", {
						id: s.id,
						className: "fmd-fc-box",
						children: [/* @__PURE__ */ (0, V.jsx)("h3", { children: s.title }), /* @__PURE__ */ (0, V.jsx)(Me, { blocks: s.blocks })]
					}) : /* @__PURE__ */ (0, V.jsxs)("section", {
						className: "fmd-fc-box",
						children: [/* @__PURE__ */ (0, V.jsx)("h3", { children: "At a glance" }), /* @__PURE__ */ (0, V.jsx)("table", {
							className: "fmd-table",
							children: /* @__PURE__ */ (0, V.jsx)("tbody", { children: [
								["Version", el(t)],
								["Date", tl(t)],
								["Sections", String(t.groups.length)],
								["Entries", String(Te(t).items)]
							].filter(([, e]) => e).map(([e, t]) => /* @__PURE__ */ (0, V.jsxs)("tr", { children: [/* @__PURE__ */ (0, V.jsx)("th", { children: e }), /* @__PURE__ */ (0, V.jsx)("td", { children: t })] }, e)) })
						})]
					}),
					o ? /* @__PURE__ */ (0, V.jsxs)("section", {
						id: o.id,
						className: "fmd-fc-box fmd-fc-install",
						children: [/* @__PURE__ */ (0, V.jsx)("h3", { children: o.title }), /* @__PURE__ */ (0, V.jsx)(Me, { blocks: o.blocks })]
					}) : null,
					i.length ? /* @__PURE__ */ (0, V.jsxs)("section", {
						className: "fmd-fc-box fmd-fc-donors",
						"data-donors": i.length,
						children: [
							/* @__PURE__ */ (0, V.jsx)("h3", { children: "Built on" }),
							/* @__PURE__ */ (0, V.jsx)("ul", { children: i.map((e) => /* @__PURE__ */ (0, V.jsxs)("li", {
								"data-firmware": e.media.id,
								children: [n && (e.media.logo ?? e.media.hero) ? /* @__PURE__ */ (0, V.jsx)(Ae, {
									src: e.media.logo ?? e.media.hero,
									alt: `${e.name} (by ${e.media.maker})`,
									className: "fmd-fc-donor-img"
								}) : null, /* @__PURE__ */ (0, V.jsxs)("span", { children: [
									/* @__PURE__ */ (0, V.jsx)("strong", { children: e.name }),
									e.role ? /* @__PURE__ */ (0, V.jsxs)("em", { children: [" · ", e.role] }) : null,
									/* @__PURE__ */ (0, V.jsx)("br", {}),
									/* @__PURE__ */ (0, V.jsx)("small", { children: e.media.sourceUrl ? /* @__PURE__ */ (0, V.jsx)(ke, {
										href: e.media.sourceUrl,
										children: e.media.credit
									}) : e.media.credit })
								] })]
							}, e.name)) }),
							/* @__PURE__ */ (0, V.jsxs)("p", {
								className: "fmd-fc-credit-note",
								children: [
									"Names, logos and pictures belong to their makers and are shown only to identify the firmware",
									n ? "" : "; exported files do not include them",
									"."
								]
							})
						]
					}) : null
				]
			})]
		})]
	});
}
var bl = "\n.fmd-firmware-card { background: #fbfbfd; color: #1f1f24; font-family: \"Inter\", \"Helvetica Neue\", \"Segoe UI\", Roboto, Arial, sans-serif; padding: 40px 48px 80px; min-height: 100%; font-size: 14.5px; line-height: 1.6; }\n.fmd-fc-hero { display: flex; gap: 32px; align-items: flex-end; padding-bottom: 26px; border-bottom: 1px solid #e3e1ea; }\n.fmd-fc-shot img { width: 180px; border-radius: 6px; border: 1px solid #e3e1ea; background: #000; }\n.fmd-fc-heading h1 { font-size: 40px; line-height: 1.1; margin: 0; padding-bottom: 8px; border-bottom: 3px solid var(--fmd-fc-accent, #7a5cc4); display: inline-block; letter-spacing: -.01em; }\n.fmd-fc-sub { font-size: 17px; color: #55525f; margin: 12px 0 14px; max-width: 46em; }\n.fmd-fc-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }\n.fmd-fc-badge { font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #5b4796; background: #efeaf9; border-radius: 999px; padding: 3px 10px; }\n.fmd-fc-pills { display: flex; gap: 8px; flex-wrap: wrap; }\n.fmd-fc-pill { display: inline-block; border: 1px solid #c9c2dd; border-radius: 999px; padding: 6px 16px; text-decoration: none; font-weight: 600; font-size: 13px; color: #3c3557; }\n.fmd-fc-pill.is-primary { background: var(--fmd-fc-accent, #7a5cc4); border-color: var(--fmd-fc-accent, #7a5cc4); color: #fff; }\n.fmd-fc-body { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 40px; margin-top: 30px; }\n.fmd-fc-section { margin-bottom: 34px; }\n.fmd-fc-section h2 { font-size: 20px; margin: 0 0 12px; padding-bottom: 6px; border-bottom: 1px solid #e3e1ea; }\n.fmd-fc-date { color: #8a8696; font-weight: 400; font-size: 15px; }\n.fmd-fc-features { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px 22px; }\n.fmd-fc-features li { padding-left: 16px; position: relative; }\n.fmd-fc-features li::before { content: \"\"; position: absolute; left: 0; top: .62em; width: 6px; height: 6px; border-radius: 50%; background: var(--fmd-fc-accent, #7a5cc4); }\n.fmd-fc-features strong { display: block; }\n.fmd-fc-features span { color: #5f5b6b; font-size: 13.5px; }\n.fmd-fc-lead { color: #55525f; }\n.fmd-fc-entries { margin: 0; }\n.fmd-fc-entries > div { display: grid; grid-template-columns: minmax(120px, 30%) 1fr; gap: 14px; padding: 6px 0; border-bottom: 1px dashed #ebe8f2; }\n.fmd-fc-entries dt { font-family: ui-monospace, \"SF Mono\", \"Cascadia Mono\", Consolas, monospace; font-size: 12.5px; font-weight: 600; }\n.fmd-fc-entries dd { margin: 0; color: #4c4957; }\n.fmd-fc-box { background: #fff; border: 1px solid #e3e1ea; border-radius: 10px; padding: 16px 18px; margin-bottom: 18px; font-size: 13.5px; }\n.fmd-fc-box h3 { margin: 0 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: .08em; color: #5b4796; }\n.fmd-fc-box table.fmd-table th, .fmd-fc-box table.fmd-table td { padding: 4px 6px; border-bottom: 1px solid #f0eef5; }\n.fmd-fc-install { border-color: var(--fmd-fc-accent, #7a5cc4); background: #f7f4fd; }\n.fmd-fc-install ol { padding-left: 20px; }\n.fmd-firmware-card pre.fmd-code { background: #f3f1f8; }\n.fmd-firmware-card table.fmd-table th, .fmd-firmware-card table.fmd-table td { border-bottom: 1px solid #ece9f3; }\n.fmd-fc-maker-shot { margin: 0; }\n.fmd-fc-maker-shot img { width: 240px; max-height: 180px; object-fit: cover; }\n.fmd-fc-maker-shot figcaption, .fmd-fc-credit-note { font-size: 11px; color: #8a8696; margin-top: 4px; }\n.fmd-fc-logo { width: 56px; height: 56px; object-fit: contain; display: block; margin-bottom: 8px; }\n.fmd-fc-donors ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }\n.fmd-fc-donors li { display: flex; gap: 10px; align-items: center; }\n.fmd-fc-donor-img { width: 40px; height: 40px; object-fit: contain; border-radius: 6px; background: #fff; border: 1px solid #ece9f3; flex: none; }\n.fmd-fc-donors small a { color: inherit; }\n@media (max-width: 900px) { .fmd-fc-body { grid-template-columns: 1fr; } }\n";
function xl(e) {
	if (e.length > 48) return null;
	let t = e.split(/\s*\+\s*|\s+then\s+|\s*,\s*|\s+or\s+/).map((e) => e.replace(/\s*\([^)]*\)\s*$/, "").trim()).filter(Boolean);
	return t.length ? t.slice(0, 5) : null;
}
function Sl(e) {
	let { doc: t } = e, n = t.groups;
	return /* @__PURE__ */ (0, V.jsxs)(Xc, {
		id: "hotkeys",
		env: Zc(e),
		label: t.title,
		children: [/* @__PURE__ */ (0, V.jsxs)("header", {
			className: "fmd-hk-head",
			children: [
				/* @__PURE__ */ (0, V.jsx)("div", {
					className: "fmd-hk-kicker",
					children: "Controls reference"
				}),
				/* @__PURE__ */ (0, V.jsx)("h1", { children: t.title }),
				t.subtitle ? /* @__PURE__ */ (0, V.jsx)("p", { children: t.subtitle }) : null,
				/* @__PURE__ */ (0, V.jsx)("nav", {
					className: "fmd-hk-nav",
					children: n.map((e) => /* @__PURE__ */ (0, V.jsx)(ke, {
						href: `#${e.id}`,
						children: e.title
					}, e.id))
				})
			]
		}), /* @__PURE__ */ (0, V.jsx)("div", {
			className: "fmd-hk-grid",
			children: n.map((e) => /* @__PURE__ */ (0, V.jsxs)("section", {
				id: e.id,
				className: "fmd-hk-card",
				children: [/* @__PURE__ */ (0, V.jsxs)("h2", { children: [/* @__PURE__ */ (0, V.jsx)("span", {
					className: "fmd-hk-n",
					children: Qc(e.number)
				}), e.title] }), e.items.length ? /* @__PURE__ */ (0, V.jsx)("ul", {
					className: "fmd-hk-list",
					children: e.items.map((e) => {
						let t = xl(e.title);
						return /* @__PURE__ */ (0, V.jsxs)("li", {
							id: e.id,
							"data-item-id": e.id,
							children: [/* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-hk-keys",
								children: t ? t.map((e, t) => /* @__PURE__ */ (0, V.jsx)("kbd", { children: e }, t)) : /* @__PURE__ */ (0, V.jsx)("b", { children: e.title })
							}), /* @__PURE__ */ (0, V.jsx)("span", {
								className: "fmd-hk-action",
								children: e.summary === e.title ? "" : e.summary
							})]
						}, e.id);
					})
				}) : /* @__PURE__ */ (0, V.jsx)("div", {
					className: "fmd-hk-blocks",
					children: /* @__PURE__ */ (0, V.jsx)(Me, { blocks: e.blocks })
				})]
			}, e.id))
		})]
	});
}
var Cl = `
.fmd-hotkeys { background: #16181d; color: #e4e6eb; font-family: "Inter", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif; padding: 44px 48px 80px; min-height: 100%; }
.fmd-hk-kicker { font-family: ${ul}; font-size: 11px; letter-spacing: .18em; text-transform: uppercase; color: #8b93a3; }
.fmd-hk-head h1 { font-size: 34px; font-weight: 700; margin: 6px 0 8px; letter-spacing: -.01em; }
.fmd-hk-head p { color: #a0a7b4; margin: 0 0 18px; max-width: 70ch; }
.fmd-hk-nav { display: flex; flex-wrap: wrap; gap: 6px 14px; padding-bottom: 22px; border-bottom: 1px solid #2a2e37; margin-bottom: 26px; }
.fmd-hk-nav a { font-size: 12.5px; color: #c9ced8; text-decoration: none; border-bottom: 1px dotted #5b6272; }
.fmd-hk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 18px; align-items: start; }
.fmd-hk-card { background: #1e2128; border: 1px solid #2a2e37; border-radius: 10px; padding: 14px 16px 10px; break-inside: avoid; }
.fmd-hk-card h2 { font-size: 14px; margin: 0 0 10px; display: flex; gap: 8px; align-items: baseline; text-transform: uppercase; letter-spacing: .08em; color: #f1f3f6; }
.fmd-hk-n { font-family: ${ul}; font-size: 11px; color: #6f7686; }
.fmd-hk-list { list-style: none; margin: 0; padding: 0; }
.fmd-hk-list li { display: grid; grid-template-columns: minmax(110px, auto) 1fr; gap: 12px; align-items: baseline; padding: 6px 0; border-top: 1px solid #262a32; font-size: 13px; }
.fmd-hk-keys { display: flex; flex-wrap: wrap; gap: 4px; }
.fmd-hk-keys kbd { font-family: ${ul}; font-size: 11px; font-weight: 600; color: #15171c; background: linear-gradient(#f4f5f7, #d9dce2); border-radius: 4px; padding: 2px 7px; box-shadow: 0 2px 0 #9aa0ab; white-space: nowrap; }
.fmd-hk-keys b { font-size: 12.5px; }
.fmd-hk-action { color: #b9bfcb; }
.fmd-hk-blocks { font-size: 13px; color: #c9ced8; line-height: 1.55; }
.fmd-hotkeys table.fmd-table th, .fmd-hotkeys table.fmd-table td { border-bottom: 1px solid #2a2e37; }
@media print { .fmd-hotkeys { background: #fff; color: #111; } .fmd-hk-card { background: #fff; border-color: #ccc; } .fmd-hk-action { color: #333; } }
`;
function wl(e) {
	let { doc: t } = e;
	return /* @__PURE__ */ (0, V.jsx)(Xc, {
		id: "readable",
		env: Zc(e),
		label: t.title,
		children: /* @__PURE__ */ (0, V.jsxs)("article", {
			className: "fmd-rd-article",
			children: [
				/* @__PURE__ */ (0, V.jsx)("h1", { children: t.title }),
				t.subtitle && t.kind !== "changelog" ? null : t.subtitle ? /* @__PURE__ */ (0, V.jsx)("p", {
					className: "fmd-rd-sub",
					children: t.subtitle
				}) : null,
				t.releases.length ? /* @__PURE__ */ (0, V.jsxs)(V.Fragment, { children: [t.intro.length ? /* @__PURE__ */ (0, V.jsx)(Me, { blocks: t.intro }) : null, t.releases.map((e) => /* @__PURE__ */ (0, V.jsxs)("section", {
					id: e.id,
					children: [
						/* @__PURE__ */ (0, V.jsxs)("h2", { children: [e.version, e.date ? /* @__PURE__ */ (0, V.jsxs)("span", {
							className: "fmd-rd-date",
							children: [" — ", e.date]
						}) : null] }),
						e.download ? /* @__PURE__ */ (0, V.jsx)("p", { children: /* @__PURE__ */ (0, V.jsx)(ke, {
							href: e.download.href,
							children: e.download.label
						}) }) : null,
						e.note ? /* @__PURE__ */ (0, V.jsx)("blockquote", { children: /* @__PURE__ */ (0, V.jsx)("p", { children: /* @__PURE__ */ (0, V.jsx)(je, { nodes: e.note }) }) }) : null,
						/* @__PURE__ */ (0, V.jsx)("ul", { children: e.items.map((e) => /* @__PURE__ */ (0, V.jsx)("li", {
							id: e.id,
							children: /* @__PURE__ */ (0, V.jsx)(nl, { item: e })
						}, e.id)) })
					]
				}, e.id))] }) : /* @__PURE__ */ (0, V.jsxs)(V.Fragment, { children: [/* @__PURE__ */ (0, V.jsx)(Me, { blocks: t.intro }), t.groups.map((e) => /* @__PURE__ */ (0, V.jsxs)("section", {
					id: e.id,
					children: [/* @__PURE__ */ (0, V.jsx)("h2", { children: e.title }), /* @__PURE__ */ (0, V.jsx)(Me, { blocks: e.blocks })]
				}, e.id))] })
			]
		})
	});
}
Kc({
	id: "ledger",
	name: "Ledger (release-sheet layout)",
	description: "Grey release sheet: version, date and a bulleted feature list flowing into columns. The default changelog style.",
	kinds: [
		"changelog",
		"manual",
		"reference"
	],
	Component: il,
	exportCss: al
}), Kc({
	id: "feature-index",
	name: "Feature index (Groove OS layout)",
	description: "Dark searchable index: “/” search, group chips with counts, numbered groups and expandable rows.",
	kinds: [
		"changelog",
		"manual",
		"reference",
		"hotkeys"
	],
	Component: sl,
	exportCss: dl
}), Kc({
	id: "pdf-manual",
	name: "Printable manual (PDF manual layout)",
	description: "Paged manual with cover, contents and numbered chapters; prints and exports to PDF.",
	kinds: [
		"manual",
		"reference",
		"changelog",
		"pitch"
	],
	Component: fl,
	exportCss: pl
}), Kc({
	id: "firmware-card",
	name: "Firmware page (Firmware Hub layout)",
	description: "Product page: hero, badges, specs, feature list and an install box.",
	kinds: [
		"firmware-page",
		"pitch",
		"changelog"
	],
	Component: yl,
	exportCss: bl
}), Kc({
	id: "hotkeys",
	name: "Controls reference (H1 hotkeys layout)",
	description: "Grid of control groups with keycaps and the action of each control.",
	kinds: ["hotkeys", "reference"],
	Component: Sl,
	exportCss: Cl
}), Kc({
	id: "readable",
	name: "Readable (plain article)",
	description: "Plain, comfortable reading layout of the markdown.",
	kinds: [
		"changelog",
		"manual",
		"reference",
		"hotkeys",
		"pitch",
		"firmware-page"
	],
	Component: wl,
	exportCss: "\n.fmd-readable { background: #fdfcfa; color: #232323; font-family: Charter, \"Bitstream Charter\", \"Sitka Text\", Cambria, Georgia, serif; padding: 48px 32px 96px; min-height: 100%; font-size: 17px; line-height: 1.65; }\n.fmd-rd-article { max-width: 72ch; margin: 0 auto; }\n.fmd-rd-article h1 { font-size: 2.1em; line-height: 1.15; margin: 0 0 .3em; }\n.fmd-rd-sub { color: #666; font-size: 1.1em; margin-top: 0; }\n.fmd-rd-article h2 { font-size: 1.45em; margin: 1.8em 0 .5em; padding-bottom: .2em; border-bottom: 1px solid #e6e2da; }\n.fmd-rd-article h3 { font-size: 1.15em; margin: 1.4em 0 .4em; }\n.fmd-rd-date { color: #8a8a8a; font-weight: 400; }\n.fmd-readable a { color: #1f5fa8; }\n.fmd-readable blockquote { margin: 1em 0; padding: .2em 1em; border-left: 3px solid #d8d2c4; color: #555; }\n.fmd-readable pre.fmd-code { background: #f3f1ec; font-size: 14px; }\n.fmd-readable table.fmd-table { font-size: 15px; }\n.fmd-readable table.fmd-table th { border-bottom: 2px solid #d8d2c4; }\n.fmd-readable table.fmd-table td { border-bottom: 1px solid #ebe7df; }\n"
});
// node_modules/.pnpm/react-dom@19.3.1_react@19.3.1/node_modules/react-dom/cjs/react-dom-server-legacy.browser.production.js
var Tl = /* @__PURE__ */ e(((e) => {
	var t = n(), r = o();
	function i(e) {
		var t = "https://react.dev/errors/" + e;
		if (1 < arguments.length) {
			t += "?args[]=" + encodeURIComponent(arguments[1]);
			for (var n = 2; n < arguments.length; n++) t += "&args[]=" + encodeURIComponent(arguments[n]);
		}
		return "Minified React error #" + e + "; visit " + t + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
	}
	var a = Symbol.for("react.transitional.element"), s = Symbol.for("react.portal"), c = Symbol.for("react.fragment"), l = Symbol.for("react.strict_mode"), u = Symbol.for("react.profiler"), d = Symbol.for("react.consumer"), f = Symbol.for("react.context"), p = Symbol.for("react.forward_ref"), m = Symbol.for("react.suspense"), h = Symbol.for("react.suspense_list"), g = Symbol.for("react.memo"), _ = Symbol.for("react.lazy"), v = Symbol.for("react.scope"), y = Symbol.for("react.activity"), b = Symbol.for("react.legacy_hidden"), x = Symbol.for("react.memo_cache_sentinel"), S = Symbol.for("react.view_transition"), ee = Symbol.for("react.recoverable"), te = Symbol.iterator;
	function C(e) {
		return typeof e != "object" || !e ? null : (e = te && e[te] || e["@@iterator"], typeof e == "function" ? e : null);
	}
	var w = Symbol.for("react.optimistic_key"), T = Array.isArray;
	function E(e, t) {
		var n = e.length & 3, r = e.length - n, i = t;
		for (t = 0; t < r;) {
			var a = e.charCodeAt(t) & 255 | (e.charCodeAt(++t) & 255) << 8 | (e.charCodeAt(++t) & 255) << 16 | (e.charCodeAt(++t) & 255) << 24;
			++t, a = 0xcc9e2d51 * (a & 65535) + ((0xcc9e2d51 * (a >>> 16) & 65535) << 16) | 0, a = a << 15 | a >>> 17, a = 461845907 * (a & 65535) + ((461845907 * (a >>> 16) & 65535) << 16) | 0, i ^= a, i = i << 13 | i >>> 19, i = 5 * (i & 65535) + ((5 * (i >>> 16) & 65535) << 16) | 0, i = (i & 65535) + 27492 + (((i >>> 16) + 58964 & 65535) << 16);
		}
		switch (a = 0, n) {
			case 3: a ^= (e.charCodeAt(t + 2) & 255) << 16;
			case 2: a ^= (e.charCodeAt(t + 1) & 255) << 8;
			case 1: a ^= e.charCodeAt(t) & 255, a = 0xcc9e2d51 * (a & 65535) + ((0xcc9e2d51 * (a >>> 16) & 65535) << 16) | 0, a = a << 15 | a >>> 17, i ^= 461845907 * (a & 65535) + ((461845907 * (a >>> 16) & 65535) << 16) | 0;
		}
		return i ^= e.length, i ^= i >>> 16, i = 0x85ebca6b * (i & 65535) + ((0x85ebca6b * (i >>> 16) & 65535) << 16) | 0, i ^= i >>> 13, i = 0xc2b2ae35 * (i & 65535) + ((0xc2b2ae35 * (i >>> 16) & 65535) << 16) | 0, (i ^ i >>> 16) >>> 0;
	}
	var D = Object.assign, O = Object.prototype.hasOwnProperty, k = RegExp("^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"), ne = {}, A = {};
	function re(e) {
		return O.call(A, e) ? !0 : O.call(ne, e) ? !1 : k.test(e) ? A[e] = !0 : (ne[e] = !0, !1);
	}
	var ie = new Set("animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(" ")), ae = /* @__PURE__ */ new Map([
		["acceptCharset", "accept-charset"],
		["htmlFor", "for"],
		["httpEquiv", "http-equiv"],
		["crossOrigin", "crossorigin"],
		["accentHeight", "accent-height"],
		["alignmentBaseline", "alignment-baseline"],
		["arabicForm", "arabic-form"],
		["baselineShift", "baseline-shift"],
		["capHeight", "cap-height"],
		["clipPath", "clip-path"],
		["clipRule", "clip-rule"],
		["colorInterpolation", "color-interpolation"],
		["colorInterpolationFilters", "color-interpolation-filters"],
		["colorProfile", "color-profile"],
		["colorRendering", "color-rendering"],
		["dominantBaseline", "dominant-baseline"],
		["enableBackground", "enable-background"],
		["fillOpacity", "fill-opacity"],
		["fillRule", "fill-rule"],
		["floodColor", "flood-color"],
		["floodOpacity", "flood-opacity"],
		["fontFamily", "font-family"],
		["fontSize", "font-size"],
		["fontSizeAdjust", "font-size-adjust"],
		["fontStretch", "font-stretch"],
		["fontStyle", "font-style"],
		["fontVariant", "font-variant"],
		["fontWeight", "font-weight"],
		["glyphName", "glyph-name"],
		["glyphOrientationHorizontal", "glyph-orientation-horizontal"],
		["glyphOrientationVertical", "glyph-orientation-vertical"],
		["horizAdvX", "horiz-adv-x"],
		["horizOriginX", "horiz-origin-x"],
		["imageRendering", "image-rendering"],
		["letterSpacing", "letter-spacing"],
		["lightingColor", "lighting-color"],
		["markerEnd", "marker-end"],
		["markerMid", "marker-mid"],
		["markerStart", "marker-start"],
		["maskType", "mask-type"],
		["overlinePosition", "overline-position"],
		["overlineThickness", "overline-thickness"],
		["paintOrder", "paint-order"],
		["panose-1", "panose-1"],
		["pointerEvents", "pointer-events"],
		["renderingIntent", "rendering-intent"],
		["shapeRendering", "shape-rendering"],
		["stopColor", "stop-color"],
		["stopOpacity", "stop-opacity"],
		["strikethroughPosition", "strikethrough-position"],
		["strikethroughThickness", "strikethrough-thickness"],
		["strokeDasharray", "stroke-dasharray"],
		["strokeDashoffset", "stroke-dashoffset"],
		["strokeLinecap", "stroke-linecap"],
		["strokeLinejoin", "stroke-linejoin"],
		["strokeMiterlimit", "stroke-miterlimit"],
		["strokeOpacity", "stroke-opacity"],
		["strokeWidth", "stroke-width"],
		["textAnchor", "text-anchor"],
		["textDecoration", "text-decoration"],
		["textRendering", "text-rendering"],
		["transformOrigin", "transform-origin"],
		["underlinePosition", "underline-position"],
		["underlineThickness", "underline-thickness"],
		["unicodeBidi", "unicode-bidi"],
		["unicodeRange", "unicode-range"],
		["unitsPerEm", "units-per-em"],
		["vAlphabetic", "v-alphabetic"],
		["vHanging", "v-hanging"],
		["vIdeographic", "v-ideographic"],
		["vMathematical", "v-mathematical"],
		["vectorEffect", "vector-effect"],
		["vertAdvY", "vert-adv-y"],
		["vertOriginX", "vert-origin-x"],
		["vertOriginY", "vert-origin-y"],
		["wordSpacing", "word-spacing"],
		["writingMode", "writing-mode"],
		["xmlnsXlink", "xmlns:xlink"],
		["xHeight", "x-height"]
	]), j = /["'&<>]/;
	function M(e) {
		if (typeof e == "boolean" || typeof e == "number" || typeof e == "bigint") return "" + e;
		e = "" + e;
		var t = j.exec(e);
		if (t) {
			var n = "", r, i = 0;
			for (r = t.index; r < e.length; r++) {
				switch (e.charCodeAt(r)) {
					case 34:
						t = "&quot;";
						break;
					case 38:
						t = "&amp;";
						break;
					case 39:
						t = "&#x27;";
						break;
					case 60:
						t = "&lt;";
						break;
					case 62:
						t = "&gt;";
						break;
					default: continue;
				}
				i !== r && (n += e.slice(i, r)), i = r + 1, n += t;
			}
			e = i === r ? n : n + e.slice(i, r);
		}
		return e;
	}
	var N = /([A-Z])/g, P = /^ms-/, oe = /^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;
	function se(e) {
		return oe.test("" + e) ? "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')" : e;
	}
	var F = t.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, I = r.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, ce = {
		pending: !1,
		data: null,
		method: null,
		action: null
	}, le = I.d;
	I.d = {
		f: le.f,
		r: le.r,
		D: ct,
		C: lt,
		L: ut,
		m: dt,
		X: pt,
		S: ft,
		M: mt
	};
	var ue = [], de = null, fe = /(<\/|<)(s)(cript)/gi;
	function pe(e, t, n, r) {
		return "" + t + (n === "s" ? "\\u0073" : "\\u0053") + r;
	}
	function L(e, t, n, r, i) {
		return {
			idPrefix: e === void 0 ? "" : e,
			nextFormID: 0,
			streamingFormat: 0,
			bootstrapScriptContent: n,
			bootstrapScripts: r,
			bootstrapModules: i,
			instructions: 0,
			hasBody: !1,
			hasHtml: !1,
			unknownResources: {},
			dnsResources: {},
			connectResources: {
				default: {},
				anonymous: {},
				credentials: {}
			},
			imageResources: {},
			styleResources: {},
			scriptResources: {},
			moduleUnknownResources: {},
			moduleScriptResources: {}
		};
	}
	function R(e, t, n, r) {
		return {
			insertionMode: e,
			selectedValue: t,
			tagScope: n,
			viewTransition: r
		};
	}
	function me(e, t, n) {
		var r = e.tagScope & -25;
		switch (t) {
			case "noscript": return R(2, null, r | 1, null);
			case "select": return R(2, n.value == null ? n.defaultValue : n.value, r, null);
			case "svg": return R(4, null, r, null);
			case "picture": return R(2, null, r | 2, null);
			case "math": return R(5, null, r, null);
			case "foreignObject": return R(2, null, r, null);
			case "table": return R(6, null, r, null);
			case "thead":
			case "tbody":
			case "tfoot": return R(7, null, r, null);
			case "colgroup": return R(9, null, r, null);
			case "tr": return R(8, null, r, null);
			case "head":
				if (2 > e.insertionMode) return R(3, null, r, null);
				break;
			case "html": if (e.insertionMode === 0) return R(1, null, r, null);
		}
		return 6 <= e.insertionMode || 2 > e.insertionMode ? R(2, null, r, null) : e.viewTransition !== null || e.tagScope !== r ? R(e.insertionMode, e.selectedValue, r, null) : e;
	}
	function he(e) {
		return e === null ? null : {
			update: e.update,
			enter: "none",
			exit: "none",
			share: e.update,
			parentEnter: "none",
			parentExit: "none",
			name: e.autoName,
			autoName: e.autoName,
			nameIdx: 0
		};
	}
	function z(e, t) {
		return t.tagScope & 32 && (e.instructions |= 128), R(t.insertionMode, t.selectedValue, t.tagScope | 12, he(t.viewTransition));
	}
	function ge(e, t) {
		e = he(t.viewTransition);
		var n = t.tagScope | 16;
		return e !== null && e.share !== "none" && (n |= 64), R(t.insertionMode, t.selectedValue, n, e);
	}
	function _e(e, t, n) {
		return e = "_" + e.idPrefix + "R_" + t, 0 < n && (e += "H" + n.toString(32)), e + "_";
	}
	function B(e, t) {
		t = t.viewTransition, t !== null && (t.name !== "auto" && (xe(e, "vt-name", t.nameIdx === 0 ? t.name : t.name + "_" + t.nameIdx), t.nameIdx++), xe(e, "vt-update", t.update), t.enter !== "none" && xe(e, "vt-enter", t.enter), t.exit !== "none" && xe(e, "vt-exit", t.exit), t.share !== "none" && xe(e, "vt-share", t.share));
	}
	var ve = /* @__PURE__ */ new Map();
	function ye(e, t) {
		if (typeof t != "object") throw Error(i(62));
		var n = !0, r;
		for (r in t) if (O.call(t, r)) {
			var a = t[r];
			if (a != null && typeof a != "boolean" && a !== "") {
				if (r.indexOf("--") === 0) {
					var o = M(r);
					a = M(("" + a).trim());
				} else o = ve.get(r), o === void 0 && (o = M(r.replace(N, "-$1").toLowerCase().replace(P, "-ms-")), ve.set(r, o)), a = typeof a == "number" ? a === 0 || ie.has(r) ? "" + a : a + "px" : M(("" + a).trim());
				n ? (n = !1, e.push(" style=\"", o, ":", a)) : e.push(";", o, ":", a);
			}
		}
		n || e.push("\"");
	}
	function be(e, t, n) {
		n && typeof n != "function" && typeof n != "symbol" && e.push(" ", t, "=\"\"");
	}
	function xe(e, t, n) {
		typeof n != "function" && typeof n != "symbol" && typeof n != "boolean" && e.push(" ", t, "=\"", M(n), "\"");
	}
	var Se = M("javascript:throw new Error('React form unexpectedly submitted.')");
	function Ce(e, t) {
		this.push("<input type=\"hidden\""), we(e), xe(this, "name", t), xe(this, "value", e), this.push("/>");
	}
	function we(e) {
		if (typeof e != "string") throw Error(i(480));
	}
	function Te(e, t) {
		if (typeof t.$$FORM_ACTION == "function") {
			var n = e.nextFormID++;
			e = e.idPrefix + n;
			try {
				var r = t.$$FORM_ACTION(e);
				return r && r.data?.forEach(we), r;
			} catch (e) {
				if (typeof e == "object" && e && typeof e.then == "function") throw e;
			}
		}
		return null;
	}
	function Ee(e, t, n, r, i, a, o, s) {
		var c = null;
		if (typeof r == "function") {
			var l = Te(t, r);
			l === null ? (e.push(" ", "formAction", "=\"", Se, "\""), o = a = i = r = s = null, ke(t, n)) : (s = l.name, r = l.action || "", i = l.encType, a = l.method, o = l.target, c = l.data);
		}
		return s != null && V(e, "name", s), r != null && V(e, "formAction", r), i != null && V(e, "formEncType", i), a != null && V(e, "formMethod", a), o != null && V(e, "formTarget", o), c;
	}
	function V(e, t, n) {
		switch (t) {
			case "className":
				xe(e, "class", n);
				break;
			case "tabIndex":
				xe(e, "tabindex", n);
				break;
			case "dir":
			case "role":
			case "viewBox":
			case "width":
			case "height":
				xe(e, t, n);
				break;
			case "style":
				ye(e, n);
				break;
			case "src":
			case "href": if (n === "") break;
			case "action":
			case "formAction":
				if (n == null || typeof n == "function" || typeof n == "symbol" || typeof n == "boolean") break;
				n = se("" + n), e.push(" ", t, "=\"", M(n), "\"");
				break;
			case "defaultValue":
			case "defaultChecked":
			case "innerHTML":
			case "suppressContentEditableWarning":
			case "suppressHydrationWarning":
			case "ref": break;
			case "autoFocus":
			case "multiple":
			case "muted":
				be(e, t.toLowerCase(), n);
				break;
			case "xlinkHref":
				if (typeof n == "function" || typeof n == "symbol" || typeof n == "boolean") break;
				n = se("" + n), e.push(" ", "xlink:href", "=\"", M(n), "\"");
				break;
			case "contentEditable":
			case "spellCheck":
			case "draggable":
			case "value":
			case "autoReverse":
			case "externalResourcesRequired":
			case "focusable":
			case "preserveAlpha":
				typeof n != "function" && typeof n != "symbol" && e.push(" ", t, "=\"", M(n), "\"");
				break;
			case "inert":
			case "allowFullScreen":
			case "async":
			case "autoPlay":
			case "controls":
			case "credentialless":
			case "default":
			case "defer":
			case "disabled":
			case "disablePictureInPicture":
			case "disableRemotePlayback":
			case "formNoValidate":
			case "hidden":
			case "loop":
			case "noModule":
			case "noValidate":
			case "open":
			case "playsInline":
			case "readOnly":
			case "required":
			case "reversed":
			case "scoped":
			case "seamless":
			case "itemScope":
				n && typeof n != "function" && typeof n != "symbol" && e.push(" ", t, "=\"\"");
				break;
			case "capture":
			case "download":
				!0 === n ? e.push(" ", t, "=\"\"") : !1 !== n && typeof n != "function" && typeof n != "symbol" && e.push(" ", t, "=\"", M(n), "\"");
				break;
			case "cols":
			case "rows":
			case "size":
			case "span":
				typeof n != "function" && typeof n != "symbol" && !isNaN(n) && 1 <= n && e.push(" ", t, "=\"", M(n), "\"");
				break;
			case "rowSpan":
			case "start":
				typeof n == "function" || typeof n == "symbol" || isNaN(n) || e.push(" ", t, "=\"", M(n), "\"");
				break;
			case "xlinkActuate":
				xe(e, "xlink:actuate", n);
				break;
			case "xlinkArcrole":
				xe(e, "xlink:arcrole", n);
				break;
			case "xlinkRole":
				xe(e, "xlink:role", n);
				break;
			case "xlinkShow":
				xe(e, "xlink:show", n);
				break;
			case "xlinkTitle":
				xe(e, "xlink:title", n);
				break;
			case "xlinkType":
				xe(e, "xlink:type", n);
				break;
			case "xmlBase":
				xe(e, "xml:base", n);
				break;
			case "xmlLang":
				xe(e, "xml:lang", n);
				break;
			case "xmlSpace":
				xe(e, "xml:space", n);
				break;
			default: if ((!(2 < t.length) || t[0] !== "o" && t[0] !== "O" || t[1] !== "n" && t[1] !== "N") && (t = ae.get(t) || t, re(t))) {
				switch (typeof n) {
					case "function":
					case "symbol": return;
					case "boolean":
						var r = t.toLowerCase().slice(0, 5);
						if (r !== "data-" && r !== "aria-") return;
				}
				e.push(" ", t, "=\"", M(n), "\"");
			}
		}
	}
	function De(e, t, n) {
		if (t != null) {
			if (n != null) throw Error(i(60));
			if (typeof t != "object" || !("__html" in t)) throw Error(i(61));
			t = t.__html, t != null && e.push("" + t);
		}
	}
	function Oe(e) {
		var n = "";
		return t.Children.forEach(e, function(e) {
			e != null && (n += e);
		}), n;
	}
	function ke(e, t) {
		if (!(e.instructions & 16)) {
			e.instructions |= 16;
			var n = t.preamble, r = t.bootstrapChunks;
			(n.htmlChunks || n.headChunks) && r.length === 0 ? (r.push(t.startInlineScript), at(r, e), r.push(">", "addEventListener(\"submit\",function(a){if(!a.defaultPrevented){var b=a.target,d=a.submitter,c=b.action,e=d;if(d){var f=d.getAttribute(\"formAction\");null!=f&&(c=f,e=null)}\"javascript:throw new Error('React form unexpectedly submitted.')\"===c&&(a.preventDefault(),a=new FormData(b,e),c=b.ownerDocument||b,(c.$$reactFormReplay=c.$$reactFormReplay||[]).push(b,d,a))}});", "<\/script>")) : r.unshift(t.startInlineScript, ">", "addEventListener(\"submit\",function(a){if(!a.defaultPrevented){var b=a.target,d=a.submitter,c=b.action,e=d;if(d){var f=d.getAttribute(\"formAction\");null!=f&&(c=f,e=null)}\"javascript:throw new Error('React form unexpectedly submitted.')\"===c&&(a.preventDefault(),a=new FormData(b,e),c=b.ownerDocument||b,(c.$$reactFormReplay=c.$$reactFormReplay||[]).push(b,d,a))}});", "<\/script>");
		}
	}
	function Ae(e, t) {
		for (var n in e.push(H("link")), t) if (O.call(t, n)) {
			var r = t[n];
			if (r != null) switch (n) {
				case "children":
				case "dangerouslySetInnerHTML": throw Error(i(399, "link"));
				default: V(e, n, r);
			}
		}
		return e.push("/>"), null;
	}
	var je = /(<\/|<)(s)(tyle)/gi;
	function Me(e, t, n, r) {
		return "" + t + (n === "s" ? "\\73 " : "\\53 ") + r;
	}
	function Ne(e, t, n, r) {
		for (var a in e.push(H(n)), t) if (O.call(t, a)) {
			var o = t[a];
			if (o != null) switch (a) {
				case "children":
				case "dangerouslySetInnerHTML": throw Error(i(399, n));
				default: V(e, a, o);
			}
		}
		return B(e, r), e.push("/>"), null;
	}
	function Pe(e, t) {
		e.push(H("title"));
		var n = null, r = null, i;
		for (i in t) if (O.call(t, i)) {
			var a = t[i];
			if (a != null) switch (i) {
				case "children":
					n = a;
					break;
				case "dangerouslySetInnerHTML":
					r = a;
					break;
				default: V(e, i, a);
			}
		}
		return e.push(">"), t = Array.isArray(n) ? 2 > n.length ? n[0] : null : n, typeof t != "function" && typeof t != "symbol" && t != null && e.push(M("" + t)), De(e, r, n), e.push(He("title")), null;
	}
	function Fe(e, t) {
		e.push(H("script"));
		var n = null, r = null, i;
		for (i in t) if (O.call(t, i)) {
			var a = t[i];
			if (a != null) switch (i) {
				case "children":
					n = a;
					break;
				case "dangerouslySetInnerHTML":
					r = a;
					break;
				default: V(e, i, a);
			}
		}
		return e.push(">"), De(e, r, n), typeof n == "string" && e.push(("" + n).replace(fe, pe)), e.push(He("script")), null;
	}
	function Ie(e, t, n, r) {
		e.push(H(n));
		var i = n = null, a;
		for (a in t) if (O.call(t, a)) {
			var o = t[a];
			if (o != null) switch (a) {
				case "children":
					n = o;
					break;
				case "dangerouslySetInnerHTML":
					i = o;
					break;
				default: V(e, a, o);
			}
		}
		return B(e, r), e.push(">"), De(e, i, n), n;
	}
	function Le(e, t, n, r) {
		e.push(H(n));
		var i = n = null, a;
		for (a in t) if (O.call(t, a)) {
			var o = t[a];
			if (o != null) switch (a) {
				case "children":
					n = o;
					break;
				case "dangerouslySetInnerHTML":
					i = o;
					break;
				default: V(e, a, o);
			}
		}
		return B(e, r), e.push(">"), De(e, i, n), typeof n == "string" ? (e.push(M(n)), null) : n;
	}
	var Re = /^[a-zA-Z][a-zA-Z:_\.\-\d]*$/, ze = /* @__PURE__ */ new Map();
	function H(e) {
		var t = ze.get(e);
		if (t === void 0) {
			if (!Re.test(e)) throw Error(i(65, e));
			t = "<" + e, ze.set(e, t);
		}
		return t;
	}
	function Be(e, t, n, r, a, o, s, c, l) {
		switch (t) {
			case "div":
			case "span":
			case "svg":
			case "path": break;
			case "a":
				e.push(H("a"));
				var u = null, d = null, f;
				for (f in n) if (O.call(n, f)) {
					var p = n[f];
					if (p != null) switch (f) {
						case "children":
							u = p;
							break;
						case "dangerouslySetInnerHTML":
							d = p;
							break;
						case "href":
							p === "" ? xe(e, "href", "") : V(e, f, p);
							break;
						default: V(e, f, p);
					}
				}
				if (B(e, c), e.push(">"), De(e, d, u), typeof u == "string") {
					e.push(M(u));
					var m = null;
				} else m = u;
				return m;
			case "g":
			case "p":
			case "li": break;
			case "select":
				e.push(H("select"));
				var h = null, g = null, _;
				for (_ in n) if (O.call(n, _)) {
					var v = n[_];
					if (v != null) switch (_) {
						case "children":
							h = v;
							break;
						case "dangerouslySetInnerHTML":
							g = v;
							break;
						case "defaultValue":
						case "value": break;
						default: V(e, _, v);
					}
				}
				return B(e, c), e.push(">"), De(e, g, h), h;
			case "option":
				var y = c.selectedValue;
				e.push(H("option"));
				var b = null, x = null, S = null, ee = null, te;
				for (te in n) if (O.call(n, te)) {
					var C = n[te];
					if (C != null) switch (te) {
						case "children":
							b = C;
							break;
						case "selected":
							S = C;
							break;
						case "dangerouslySetInnerHTML":
							ee = C;
							break;
						case "value": x = C;
						default: V(e, te, C);
					}
				}
				if (y != null) {
					var w = x === null ? Oe(b) : "" + x;
					if (T(y)) {
						for (var E = 0; E < y.length; E++) if ("" + y[E] === w) {
							e.push(" selected=\"\"");
							break;
						}
					} else "" + y === w && e.push(" selected=\"\"");
				} else S && e.push(" selected=\"\"");
				return e.push(">"), De(e, ee, b), b;
			case "textarea":
				e.push(H("textarea"));
				var k = null, ne = null, A = null, ie;
				for (ie in n) if (O.call(n, ie)) {
					var ae = n[ie];
					if (ae != null) switch (ie) {
						case "children":
							A = ae;
							break;
						case "value":
							k = ae;
							break;
						case "defaultValue":
							ne = ae;
							break;
						case "dangerouslySetInnerHTML": throw Error(i(91));
						default: V(e, ie, ae);
					}
				}
				if (k === null && ne !== null && (k = ne), B(e, c), e.push(">"), A != null) {
					if (k != null) throw Error(i(92));
					if (T(A)) {
						if (1 < A.length) throw Error(i(93));
						k = "" + A[0];
					}
					k = "" + A;
				}
				return typeof k == "string" && k[0] === "\n" && e.push("\n"), k !== null && e.push(M("" + k)), null;
			case "input":
				e.push(H("input"));
				var j = null, N = null, P = null, oe = null, F = null, I = null, ce = null, le = null, de = null, fe;
				for (fe in n) if (O.call(n, fe)) {
					var pe = n[fe];
					if (pe != null) switch (fe) {
						case "children":
						case "dangerouslySetInnerHTML": throw Error(i(399, "input"));
						case "name":
							j = pe;
							break;
						case "formAction":
							N = pe;
							break;
						case "formEncType":
							P = pe;
							break;
						case "formMethod":
							oe = pe;
							break;
						case "formTarget":
							F = pe;
							break;
						case "defaultChecked":
							de = pe;
							break;
						case "defaultValue":
							ce = pe;
							break;
						case "checked":
							le = pe;
							break;
						case "value":
							I = pe;
							break;
						default: V(e, fe, pe);
					}
				}
				var L = Ee(e, r, a, N, P, oe, F, j);
				return le === null ? de !== null && be(e, "checked", de) : be(e, "checked", le), I === null ? ce !== null && V(e, "value", ce) : V(e, "value", I), B(e, c), e.push("/>"), L?.forEach(Ce, e), null;
			case "button":
				e.push(H("button"));
				var R = null, me = null, he = null, z = null, ge = null, _e = null, ve = null, we;
				for (we in n) if (O.call(n, we)) {
					var Re = n[we];
					if (Re != null) switch (we) {
						case "children":
							R = Re;
							break;
						case "dangerouslySetInnerHTML":
							me = Re;
							break;
						case "name":
							he = Re;
							break;
						case "formAction":
							z = Re;
							break;
						case "formEncType":
							ge = Re;
							break;
						case "formMethod":
							_e = Re;
							break;
						case "formTarget":
							ve = Re;
							break;
						default: V(e, we, Re);
					}
				}
				var ze = Ee(e, r, a, z, ge, _e, ve, he);
				if (B(e, c), e.push(">"), ze?.forEach(Ce, e), De(e, me, R), typeof R == "string") {
					e.push(M(R));
					var Be = null;
				} else Be = R;
				return Be;
			case "form":
				e.push(H("form"));
				var Ve = null, Ue = null, We = null, Ge = null, Ke = null, qe = null, U;
				for (U in n) if (O.call(n, U)) {
					var Je = n[U];
					if (Je != null) switch (U) {
						case "children":
							Ve = Je;
							break;
						case "dangerouslySetInnerHTML":
							Ue = Je;
							break;
						case "action":
							We = Je;
							break;
						case "encType":
							Ge = Je;
							break;
						case "method":
							Ke = Je;
							break;
						case "target":
							qe = Je;
							break;
						default: V(e, U, Je);
					}
				}
				var Ye = null, Xe = null;
				if (typeof We == "function") {
					var W = Te(r, We);
					W === null ? (e.push(" ", "action", "=\"", Se, "\""), qe = Ke = Ge = We = null, ke(r, a)) : (We = W.action || "", Ge = W.encType, Ke = W.method, qe = W.target, Ye = W.data, Xe = W.name);
				}
				if (We != null && V(e, "action", We), Ge != null && V(e, "encType", Ge), Ke != null && V(e, "method", Ke), qe != null && V(e, "target", qe), B(e, c), e.push(">"), Xe !== null && (e.push("<input type=\"hidden\""), xe(e, "name", Xe), e.push("/>"), Ye?.forEach(Ce, e)), De(e, Ue, Ve), typeof Ve == "string") {
					e.push(M(Ve));
					var Ze = null;
				} else Ze = Ve;
				return Ze;
			case "menuitem":
				for (var Qe in e.push(H("menuitem")), n) if (O.call(n, Qe)) {
					var $e = n[Qe];
					if ($e != null) switch (Qe) {
						case "children":
						case "dangerouslySetInnerHTML": throw Error(i(400));
						default: V(e, Qe, $e);
					}
				}
				return B(e, c), e.push(">"), null;
			case "object":
				e.push(H("object"));
				var G = null, et = null, K;
				for (K in n) if (O.call(n, K)) {
					var tt = n[K];
					if (tt != null) switch (K) {
						case "children":
							G = tt;
							break;
						case "dangerouslySetInnerHTML":
							et = tt;
							break;
						case "data":
							var nt = se("" + tt);
							if (nt === "") break;
							e.push(" ", "data", "=\"", M(nt), "\"");
							break;
						default: V(e, K, tt);
					}
				}
				if (B(e, c), e.push(">"), De(e, et, G), typeof G == "string") {
					e.push(M(G));
					var rt = null;
				} else rt = G;
				return rt;
			case "title":
				var it = c.tagScope & 1, at = c.tagScope & 4;
				if (c.insertionMode === 4 || it || n.itemProp != null) var ot = Pe(e, n);
				else at ? ot = null : (Pe(a.hoistableChunks, n), ot = void 0);
				return ot;
			case "link":
				var st = c.tagScope & 1, q = c.tagScope & 4, ct = n.rel, lt = n.href, ut = n.precedence;
				if (c.insertionMode === 4 || st || n.itemProp != null || typeof ct != "string" || typeof lt != "string" || lt === "") {
					Ae(e, n);
					var dt = null;
				} else if (n.rel === "stylesheet") {
					if (typeof ut != "string" || n.disabled != null || n.onLoad || n.onError) dt = Ae(e, n);
					else {
						var ft = a.styles.get(ut), pt = r.styleResources.hasOwnProperty(lt) ? r.styleResources[lt] : void 0;
						if (pt !== null) {
							r.styleResources[lt] = null, ft || (ft = {
								precedence: M(ut),
								rules: [],
								hrefs: [],
								sheets: /* @__PURE__ */ new Map()
							}, a.styles.set(ut, ft));
							var mt = {
								state: 0,
								props: D({}, n, {
									"data-precedence": n.precedence,
									precedence: null
								})
							};
							if (pt) {
								pt.length === 2 && ht(mt.props, pt);
								var _t = a.preloads.stylesheets.get(lt);
								_t && 0 < _t.length ? _t.length = 0 : mt.state = 1;
							}
							ft.sheets.set(lt, mt), s && s.stylesheets.add(mt);
						} else if (ft) {
							var vt = ft.sheets.get(lt);
							vt && s && s.stylesheets.add(vt);
						}
						l && e.push("<!-- -->"), dt = null;
					}
				} else n.onLoad || n.onError ? dt = Ae(e, n) : (l && e.push("<!-- -->"), dt = q ? null : Ae(a.hoistableChunks, n));
				return dt;
			case "script":
				var yt = c.tagScope & 1, bt = n.async;
				if (typeof n.src != "string" || !n.src || !bt || typeof bt == "function" || typeof bt == "symbol" || n.onLoad || n.onError || c.insertionMode === 4 || yt || n.itemProp != null) var xt = Fe(e, n);
				else {
					var St = n.src;
					if (n.type === "module") var Ct = r.moduleScriptResources, wt = a.preloads.moduleScripts;
					else Ct = r.scriptResources, wt = a.preloads.scripts;
					var Tt = Ct.hasOwnProperty(St) ? Ct[St] : void 0;
					if (Tt !== null) {
						Ct[St] = null;
						var Et = n;
						if (Tt) {
							Tt.length === 2 && (Et = D({}, n), ht(Et, Tt));
							var Dt = wt.get(St);
							Dt && (Dt.length = 0);
						}
						var Ot = [];
						a.scripts.add(Ot), Fe(Ot, Et);
					}
					l && e.push("<!-- -->"), xt = null;
				}
				return xt;
			case "style":
				var kt = c.tagScope & 1, At = n.precedence, J = n.href, jt = n.nonce;
				if (c.insertionMode === 4 || kt || n.itemProp != null || typeof At != "string" || typeof J != "string" || J === "") {
					e.push(H("style"));
					var Mt = null, Y = null, Nt;
					for (Nt in n) if (O.call(n, Nt)) {
						var Pt = n[Nt];
						if (Pt != null) switch (Nt) {
							case "children":
								Mt = Pt;
								break;
							case "dangerouslySetInnerHTML":
								Y = Pt;
								break;
							default: V(e, Nt, Pt);
						}
					}
					e.push(">");
					var X = Array.isArray(Mt) ? 2 > Mt.length ? Mt[0] : null : Mt;
					typeof X != "function" && typeof X != "symbol" && X != null && e.push(("" + X).replace(je, Me)), De(e, Y, Mt), e.push(He("style"));
					var Ft = null;
				} else {
					var It = a.styles.get(At);
					if ((r.styleResources.hasOwnProperty(J) ? r.styleResources[J] : void 0) !== null) {
						r.styleResources[J] = null, It || (It = {
							precedence: M(At),
							rules: [],
							hrefs: [],
							sheets: /* @__PURE__ */ new Map()
						}, a.styles.set(At, It));
						var Lt = a.nonce.style;
						if (!Lt || Lt === jt) {
							It.hrefs.push(M(J));
							var Rt = It.rules, Z = null, zt = null, Bt;
							for (Bt in n) if (O.call(n, Bt)) {
								var Vt = n[Bt];
								if (Vt != null) switch (Bt) {
									case "children":
										Z = Vt;
										break;
									case "dangerouslySetInnerHTML": zt = Vt;
								}
							}
							var Ht = Array.isArray(Z) ? 2 > Z.length ? Z[0] : null : Z;
							typeof Ht != "function" && typeof Ht != "symbol" && Ht != null && Rt.push(("" + Ht).replace(je, Me)), De(Rt, zt, Z);
						}
					}
					It && s && s.styles.add(It), l && e.push("<!-- -->"), Ft = void 0;
				}
				return Ft;
			case "meta":
				var Ut = c.tagScope & 1, Wt = c.tagScope & 4;
				if (c.insertionMode === 4 || Ut || n.itemProp != null) var Gt = Ne(e, n, "meta", c);
				else l && e.push("<!-- -->"), Gt = Wt ? null : typeof n.charSet == "string" ? Ne(a.charsetChunks, n, "meta", c) : n.name === "viewport" ? Ne(a.viewportChunks, n, "meta", c) : Ne(a.hoistableChunks, n, "meta", c);
				return Gt;
			case "listing":
			case "pre":
				e.push(H(t));
				var Kt = null, qt = null, Jt;
				for (Jt in n) if (O.call(n, Jt)) {
					var Yt = n[Jt];
					if (Yt != null) switch (Jt) {
						case "children":
							Kt = Yt;
							break;
						case "dangerouslySetInnerHTML":
							qt = Yt;
							break;
						default: V(e, Jt, Yt);
					}
				}
				if (B(e, c), e.push(">"), qt != null) {
					if (Kt != null) throw Error(i(60));
					if (typeof qt != "object" || !("__html" in qt)) throw Error(i(61));
					var Xt = qt.__html;
					Xt != null && (typeof Xt == "string" && 0 < Xt.length && Xt[0] === "\n" ? e.push("\n", Xt) : e.push("" + Xt));
				}
				return typeof Kt == "string" && Kt[0] === "\n" && e.push("\n"), Kt;
			case "img":
				var Zt = c.tagScope & 3, Qt = n.src, $t = n.srcSet;
				if (!(n.loading === "lazy" || !Qt && !$t || typeof Qt != "string" && Qt != null || typeof $t != "string" && $t != null || n.fetchPriority === "low" || Zt) && (typeof Qt != "string" || Qt[4] !== ":" || Qt[0] !== "d" && Qt[0] !== "D" || Qt[1] !== "a" && Qt[1] !== "A" || Qt[2] !== "t" && Qt[2] !== "T" || Qt[3] !== "a" && Qt[3] !== "A") && (typeof $t != "string" || $t[4] !== ":" || $t[0] !== "d" && $t[0] !== "D" || $t[1] !== "a" && $t[1] !== "A" || $t[2] !== "t" && $t[2] !== "T" || $t[3] !== "a" && $t[3] !== "A")) {
					s !== null && c.tagScope & 64 && (s.suspenseyImages = !0);
					var en = typeof n.sizes == "string" ? n.sizes : void 0, tn = $t ? $t + "\n" + (en || "") : Qt, nn = a.preloads.images, rn = nn.get(tn);
					if (rn) (n.fetchPriority === "high" || 10 > a.highImagePreloads.size) && (nn.delete(tn), a.highImagePreloads.add(rn));
					else if (!r.imageResources.hasOwnProperty(tn)) {
						r.imageResources[tn] = ue;
						var an = n.crossOrigin, on = typeof an == "string" ? an === "use-credentials" ? an : "" : void 0, sn = a.headers, cn;
						sn && 0 < sn.remainingCapacity && typeof n.srcSet != "string" && (n.fetchPriority === "high" || 500 > sn.highImagePreloads.length) && (cn = gt(Qt, "image", {
							imageSrcSet: n.srcSet,
							imageSizes: n.sizes,
							crossOrigin: on,
							integrity: n.integrity,
							nonce: n.nonce,
							type: n.type,
							fetchPriority: n.fetchPriority,
							referrerPolicy: n.referrerPolicy
						}), 0 <= (sn.remainingCapacity -= cn.length + 2)) ? (a.resets.image[tn] = ue, sn.highImagePreloads && (sn.highImagePreloads += ", "), sn.highImagePreloads += cn) : (rn = [], Ae(rn, {
							rel: "preload",
							as: "image",
							href: $t ? void 0 : Qt,
							imageSrcSet: $t,
							imageSizes: en,
							crossOrigin: on,
							integrity: n.integrity,
							type: n.type,
							fetchPriority: n.fetchPriority,
							referrerPolicy: n.referrerPolicy
						}), n.fetchPriority === "high" || 10 > a.highImagePreloads.size ? a.highImagePreloads.add(rn) : (a.bulkPreloads.add(rn), nn.set(tn, rn)));
					}
				}
				return Ne(e, n, "img", c);
			case "base":
			case "area":
			case "br":
			case "col":
			case "embed":
			case "hr":
			case "keygen":
			case "param":
			case "source":
			case "track":
			case "wbr": return Ne(e, n, t, c);
			case "annotation-xml":
			case "color-profile":
			case "font-face":
			case "font-face-src":
			case "font-face-uri":
			case "font-face-format":
			case "font-face-name":
			case "missing-glyph": break;
			case "head":
				if (2 > c.insertionMode) {
					var ln = o || a.preamble;
					if (ln.headChunks) throw Error(i(545, "`<head>`"));
					o !== null && e.push("<!--head-->"), ln.headChunks = [];
					var un = Ie(ln.headChunks, n, "head", c);
				} else un = Le(e, n, "head", c);
				return un;
			case "body":
				if (2 > c.insertionMode) {
					var dn = o || a.preamble;
					if (dn.bodyChunks) throw Error(i(545, "`<body>`"));
					o !== null && e.push("<!--body-->"), dn.bodyChunks = [];
					var fn = Ie(dn.bodyChunks, n, "body", c);
				} else fn = Le(e, n, "body", c);
				return fn;
			case "html":
				if (c.insertionMode === 0) {
					var pn = o || a.preamble;
					if (pn.htmlChunks) throw Error(i(545, "`<html>`"));
					o !== null && e.push("<!--html-->"), pn.htmlChunks = [""];
					var mn = Ie(pn.htmlChunks, n, "html", c);
				} else mn = Le(e, n, "html", c);
				return mn;
			default: if (t.indexOf("-") !== -1) {
				e.push(H(t));
				var hn = null, gn = null, _n;
				for (_n in n) if (O.call(n, _n)) {
					var vn = n[_n];
					if (vn != null) {
						var yn = _n;
						switch (_n) {
							case "children":
								hn = vn;
								break;
							case "dangerouslySetInnerHTML":
								gn = vn;
								break;
							case "style":
								ye(e, vn);
								break;
							case "suppressContentEditableWarning":
							case "suppressHydrationWarning":
							case "ref": break;
							case "className": yn = "class";
							default: if (re(_n) && typeof vn != "function" && typeof vn != "symbol" && !1 !== vn) {
								if (!0 === vn) vn = "";
								else if (typeof vn == "object") continue;
								e.push(" ", yn, "=\"", M(vn), "\"");
							}
						}
					}
				}
				return B(e, c), e.push(">"), De(e, gn, hn), hn;
			}
		}
		return Le(e, n, t, c);
	}
	var Ve = /* @__PURE__ */ new Map();
	function He(e) {
		var t = Ve.get(e);
		return t === void 0 && (t = "</" + e + ">", Ve.set(e, t)), t;
	}
	function Ue(e, t) {
		e = e.preamble, e.htmlChunks === null && t.htmlChunks && (e.htmlChunks = t.htmlChunks), e.headChunks === null && t.headChunks && (e.headChunks = t.headChunks), e.bodyChunks === null && t.bodyChunks && (e.bodyChunks = t.bodyChunks);
	}
	function We(e, t) {
		t = t.bootstrapChunks;
		for (var n = 0; n < t.length - 1; n++) e.push(t[n]);
		return n < t.length ? (n = t[n], t.length = 0, e.push(n)) : !0;
	}
	function Ge(e, t, n) {
		if (e.push("<!--$?--><template id=\""), n === null) throw Error(i(395));
		return e.push(t.boundaryPrefix), t = n.toString(16), e.push(t), e.push("\"></template>");
	}
	function Ke(e, t, n, r) {
		switch (n.insertionMode) {
			case 0:
			case 1:
			case 3:
			case 2: return e.push("<div hidden id=\""), e.push(t.segmentPrefix), t = r.toString(16), e.push(t), e.push("\">");
			case 4: return e.push("<svg aria-hidden=\"true\" style=\"display:none\" id=\""), e.push(t.segmentPrefix), t = r.toString(16), e.push(t), e.push("\">");
			case 5: return e.push("<math aria-hidden=\"true\" style=\"display:none\" id=\""), e.push(t.segmentPrefix), t = r.toString(16), e.push(t), e.push("\">");
			case 6: return e.push("<table hidden id=\""), e.push(t.segmentPrefix), t = r.toString(16), e.push(t), e.push("\">");
			case 7: return e.push("<table hidden><tbody id=\""), e.push(t.segmentPrefix), t = r.toString(16), e.push(t), e.push("\">");
			case 8: return e.push("<table hidden><tr id=\""), e.push(t.segmentPrefix), t = r.toString(16), e.push(t), e.push("\">");
			case 9: return e.push("<table hidden><colgroup id=\""), e.push(t.segmentPrefix), t = r.toString(16), e.push(t), e.push("\">");
			default: throw Error(i(397));
		}
	}
	function qe(e, t) {
		switch (t.insertionMode) {
			case 0:
			case 1:
			case 3:
			case 2: return e.push("</div>");
			case 4: return e.push("</svg>");
			case 5: return e.push("</math>");
			case 6: return e.push("</table>");
			case 7: return e.push("</tbody></table>");
			case 8: return e.push("</tr></table>");
			case 9: return e.push("</colgroup></table>");
			default: throw Error(i(397));
		}
	}
	var U = /[<\u2028\u2029]/g;
	function Je(e) {
		return JSON.stringify(e).replace(U, function(e) {
			switch (e) {
				case "<": return "\\u003c";
				case "\u2028": return "\\u2028";
				case "\u2029": return "\\u2029";
				default: throw Error("escapeJSStringsForInstructionScripts encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
			}
		});
	}
	var Ye = /[&><\u2028\u2029]/g;
	function Xe(e) {
		return JSON.stringify(e).replace(Ye, function(e) {
			switch (e) {
				case "&": return "\\u0026";
				case ">": return "\\u003e";
				case "<": return "\\u003c";
				case "\u2028": return "\\u2028";
				case "\u2029": return "\\u2029";
				default: throw Error("escapeJSObjectForInstructionScripts encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
			}
		});
	}
	var W = !1, Ze = !0;
	function Qe(e) {
		var t = e.rules, n = e.hrefs, r = 0;
		if (n.length) {
			for (this.push(de.startInlineStyle), this.push(" media=\"not all\" data-precedence=\""), this.push(e.precedence), this.push("\" data-href=\""); r < n.length - 1; r++) this.push(n[r]), this.push(" ");
			for (this.push(n[r]), this.push("\">"), r = 0; r < t.length; r++) this.push(t[r]);
			Ze = this.push("</style>"), W = !0, t.length = 0, n.length = 0;
		}
	}
	function $e(e) {
		return e.state === 2 ? !1 : W = !0;
	}
	function G(e, t, n) {
		return W = !1, Ze = !0, de = n, t.styles.forEach(Qe, e), de = null, t.stylesheets.forEach($e), W && (n.stylesToHoist = !0), Ze;
	}
	function et(e) {
		for (var t = 0; t < e.length; t++) this.push(e[t]);
		e.length = 0;
	}
	var K = [];
	function tt(e) {
		Ae(K, e.props);
		for (var t = 0; t < K.length; t++) this.push(K[t]);
		K.length = 0, e.state = 2;
	}
	function nt(e) {
		var t = 0 < e.sheets.size;
		e.sheets.forEach(tt, this), e.sheets.clear();
		var n = e.rules, r = e.hrefs;
		if (!t || r.length) {
			if (this.push(de.startInlineStyle), this.push(" data-precedence=\""), this.push(e.precedence), e = 0, r.length) {
				for (this.push("\" data-href=\""); e < r.length - 1; e++) this.push(r[e]), this.push(" ");
				this.push(r[e]);
			}
			for (this.push("\">"), e = 0; e < n.length; e++) this.push(n[e]);
			this.push("</style>"), n.length = 0, r.length = 0;
		}
	}
	function rt(e) {
		if (e.state === 0) {
			e.state = 1;
			var t = e.props;
			for (Ae(K, {
				rel: "preload",
				as: "style",
				href: e.props.href,
				crossOrigin: t.crossOrigin,
				fetchPriority: t.fetchPriority,
				integrity: t.integrity,
				media: t.media,
				hrefLang: t.hrefLang,
				referrerPolicy: t.referrerPolicy
			}), e = 0; e < K.length; e++) this.push(K[e]);
			K.length = 0;
		}
	}
	function it(e) {
		e.sheets.forEach(rt, this), e.sheets.clear();
	}
	function at(e, t) {
		!(t.instructions & 32) && (t.instructions |= 32, e.push(" id=\"", M("_" + t.idPrefix + "R_"), "\""));
	}
	function ot(e, t) {
		e.push("[");
		var n = "[";
		t.stylesheets.forEach(function(t) {
			if (t.state !== 2) {
				if (t.state === 3) e.push(n), t = Xe("" + t.props.href), e.push(t), e.push("]"), n = ",[";
				else {
					e.push(n);
					var r = t.props["data-precedence"], a = t.props, o = se("" + t.props.href);
					for (var s in o = Xe(o), e.push(o), r = "" + r, e.push(","), r = Xe(r), e.push(r), a) if (O.call(a, s) && (r = a[s], r != null)) switch (s) {
						case "href":
						case "rel":
						case "precedence":
						case "data-precedence": break;
						case "children":
						case "dangerouslySetInnerHTML": throw Error(i(399, "link"));
						default: st(e, s, r);
					}
					e.push("]"), n = ",[", t.state = 3;
				}
			}
		}), e.push("]");
	}
	function st(e, t, n) {
		var r = t.toLowerCase();
		switch (typeof n) {
			case "function":
			case "symbol": return;
		}
		switch (t) {
			case "innerHTML":
			case "dangerouslySetInnerHTML":
			case "suppressContentEditableWarning":
			case "suppressHydrationWarning":
			case "style":
			case "ref": return;
			case "className":
				r = "class", t = "" + n;
				break;
			case "hidden":
				if (!1 === n) return;
				t = "";
				break;
			case "src":
			case "href":
				n = se(n), t = "" + n;
				break;
			default:
				if (2 < t.length && (t[0] === "o" || t[0] === "O") && (t[1] === "n" || t[1] === "N") || !re(t)) return;
				t = "" + n;
		}
		e.push(","), r = Xe(r), e.push(r), e.push(","), r = Xe(t), e.push(r);
	}
	function q() {
		return {
			styles: /* @__PURE__ */ new Set(),
			stylesheets: /* @__PURE__ */ new Set(),
			suspenseyImages: !1
		};
	}
	function ct(e) {
		var t = Hn || null;
		if (t) {
			var n = t.resumableState, r = t.renderState;
			if (typeof e == "string" && e) {
				if (!n.dnsResources.hasOwnProperty(e)) {
					n.dnsResources[e] = null, n = r.headers;
					var i, a;
					(a = n && 0 < n.remainingCapacity) && (a = (i = "<" + ("" + e).replace(_t, vt) + ">; rel=dns-prefetch", 0 <= (n.remainingCapacity -= i.length + 2))), a ? (r.resets.dns[e] = null, n.preconnects && (n.preconnects += ", "), n.preconnects += i) : (i = [], Ae(i, {
						href: e,
						rel: "dns-prefetch"
					}), r.preconnects.add(i));
				}
				Rr(t);
			}
		} else le.D(e);
	}
	function lt(e, t) {
		var n = Hn || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (typeof e == "string" && e) {
				var a = t === "use-credentials" ? "credentials" : typeof t == "string" ? "anonymous" : "default";
				if (!r.connectResources[a].hasOwnProperty(e)) {
					r.connectResources[a][e] = null, r = i.headers;
					var o, s;
					if (s = r && 0 < r.remainingCapacity) {
						if (s = "<" + ("" + e).replace(_t, vt) + ">; rel=preconnect", typeof t == "string") {
							var c = ("" + t).replace(yt, bt);
							s += "; crossorigin=\"" + c + "\"";
						}
						s = (o = s, 0 <= (r.remainingCapacity -= o.length + 2));
					}
					s ? (i.resets.connect[a][e] = null, r.preconnects && (r.preconnects += ", "), r.preconnects += o) : (a = [], Ae(a, {
						rel: "preconnect",
						href: e,
						crossOrigin: t
					}), i.preconnects.add(a));
				}
				Rr(n);
			}
		} else le.C(e, t);
	}
	function ut(e, t, n) {
		var r = Hn || null;
		if (r) {
			var i = r.resumableState, a = r.renderState;
			if (t && e) {
				switch (t) {
					case "image":
						if (n) var o = n.imageSrcSet, s = n.imageSizes, c = n.fetchPriority;
						var l = o ? o + "\n" + (s || "") : e;
						if (i.imageResources.hasOwnProperty(l)) return;
						i.imageResources[l] = ue, i = a.headers;
						var u;
						i && 0 < i.remainingCapacity && typeof o != "string" && c === "high" && (u = gt(e, t, n), 0 <= (i.remainingCapacity -= u.length + 2)) ? (a.resets.image[l] = ue, i.highImagePreloads && (i.highImagePreloads += ", "), i.highImagePreloads += u) : (i = [], Ae(i, D({
							rel: "preload",
							href: o ? void 0 : e,
							as: t
						}, n)), c === "high" ? a.highImagePreloads.add(i) : (a.bulkPreloads.add(i), a.preloads.images.set(l, i)));
						break;
					case "style":
						if (i.styleResources.hasOwnProperty(e)) return;
						o = [], Ae(o, D({
							rel: "preload",
							href: e,
							as: t
						}, n)), i.styleResources[e] = !n || typeof n.crossOrigin != "string" && typeof n.integrity != "string" ? ue : [n.crossOrigin, n.integrity], a.preloads.stylesheets.set(e, o), a.bulkPreloads.add(o);
						break;
					case "script":
						if (i.scriptResources.hasOwnProperty(e)) return;
						o = [], a.preloads.scripts.set(e, o), a.bulkPreloads.add(o), Ae(o, D({
							rel: "preload",
							href: e,
							as: t
						}, n)), i.scriptResources[e] = !n || typeof n.crossOrigin != "string" && typeof n.integrity != "string" ? ue : [n.crossOrigin, n.integrity];
						break;
					default:
						if (i.unknownResources.hasOwnProperty(t)) {
							if (o = i.unknownResources[t], o.hasOwnProperty(e)) return;
						} else o = {}, i.unknownResources[t] = o;
						o[e] = ue, (i = a.headers) && 0 < i.remainingCapacity && t === "font" && (l = gt(e, t, n), 0 <= (i.remainingCapacity -= l.length + 2)) ? (a.resets.font[e] = ue, i.fontPreloads && (i.fontPreloads += ", "), i.fontPreloads += l) : (i = [], e = D({
							rel: "preload",
							href: e,
							as: t
						}, n), Ae(i, e), t === "font" ? a.fontPreloads.add(i) : a.bulkPreloads.add(i));
				}
				Rr(r);
			}
		} else le.L(e, t, n);
	}
	function dt(e, t) {
		var n = Hn || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (e) {
				var a = t && typeof t.as == "string" ? t.as : "script";
				if (a === "script") {
					if (r.moduleScriptResources.hasOwnProperty(e)) return;
					a = [], r.moduleScriptResources[e] = !t || typeof t.crossOrigin != "string" && typeof t.integrity != "string" ? ue : [t.crossOrigin, t.integrity], i.preloads.moduleScripts.set(e, a);
				} else {
					if (r.moduleUnknownResources.hasOwnProperty(a)) {
						var o = r.moduleUnknownResources[a];
						if (o.hasOwnProperty(e)) return;
					} else o = {}, r.moduleUnknownResources[a] = o;
					a = [], o[e] = ue;
				}
				Ae(a, D({
					rel: "modulepreload",
					href: e
				}, t)), i.bulkPreloads.add(a), Rr(n);
			}
		} else le.m(e, t);
	}
	function ft(e, t, n) {
		var r = Hn || null;
		if (r) {
			var i = r.resumableState, a = r.renderState;
			if (e) {
				t ||= "default";
				var o = a.styles.get(t), s = i.styleResources.hasOwnProperty(e) ? i.styleResources[e] : void 0;
				s !== null && (i.styleResources[e] = null, o || (o = {
					precedence: M(t),
					rules: [],
					hrefs: [],
					sheets: /* @__PURE__ */ new Map()
				}, a.styles.set(t, o)), t = {
					state: 0,
					props: D({
						rel: "stylesheet",
						href: e,
						"data-precedence": t
					}, n)
				}, s && (s.length === 2 && ht(t.props, s), (a = a.preloads.stylesheets.get(e)) && 0 < a.length ? a.length = 0 : t.state = 1), o.sheets.set(e, t), Rr(r));
			}
		} else le.S(e, t, n);
	}
	function pt(e, t) {
		var n = Hn || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (e) {
				var a = r.scriptResources.hasOwnProperty(e) ? r.scriptResources[e] : void 0;
				a !== null && (r.scriptResources[e] = null, t = D({
					src: e,
					async: !0
				}, t), a && (a.length === 2 && ht(t, a), e = i.preloads.scripts.get(e)) && (e.length = 0), e = [], i.scripts.add(e), Fe(e, t), Rr(n));
			}
		} else le.X(e, t);
	}
	function mt(e, t) {
		var n = Hn || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (e) {
				var a = r.moduleScriptResources.hasOwnProperty(e) ? r.moduleScriptResources[e] : void 0;
				a !== null && (r.moduleScriptResources[e] = null, t = D({
					src: e,
					type: "module",
					async: !0
				}, t), a && (a.length === 2 && ht(t, a), e = i.preloads.moduleScripts.get(e)) && (e.length = 0), e = [], i.scripts.add(e), Fe(e, t), Rr(n));
			}
		} else le.M(e, t);
	}
	function ht(e, t) {
		e.crossOrigin ??= t[0], e.integrity ??= t[1];
	}
	function gt(e, t, n) {
		for (var r in e = ("" + e).replace(_t, vt), t = ("" + t).replace(yt, bt), t = "<" + e + ">; rel=preload; as=\"" + t + "\"", n) O.call(n, r) && (e = n[r], typeof e == "string" && (t += "; " + r.toLowerCase() + "=\"" + ("" + e).replace(yt, bt) + "\""));
		return t;
	}
	var _t = /[<>\r\n]/g;
	function vt(e) {
		switch (e) {
			case "<": return "%3C";
			case ">": return "%3E";
			case "\n": return "%0A";
			case "\r": return "%0D";
			default: throw Error("escapeLinkHrefForHeaderContextReplacer encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
		}
	}
	var yt = /["';,\r\n]/g;
	function bt(e) {
		switch (e) {
			case "\"": return "%22";
			case "'": return "%27";
			case ";": return "%3B";
			case ",": return "%2C";
			case "\n": return "%0A";
			case "\r": return "%0D";
			default: throw Error("escapeStringForLinkHeaderQuotedParamValueContextReplacer encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
		}
	}
	function xt(e) {
		this.styles.add(e);
	}
	function St(e) {
		this.stylesheets.add(e);
	}
	function Ct(e, t) {
		t.styles.forEach(xt, e), t.stylesheets.forEach(St, e), t.suspenseyImages && (e.suspenseyImages = !0);
	}
	function wt(e, t) {
		var n = e.idPrefix, r = [], i = e.bootstrapScriptContent, a = e.bootstrapScripts, o = e.bootstrapModules;
		i !== void 0 && (r.push("<script"), at(r, e), r.push(">", ("" + i).replace(fe, pe), "<\/script>")), i = n + "P:";
		var s = n + "S:";
		n += "B:";
		var c = /* @__PURE__ */ new Set(), l = /* @__PURE__ */ new Set(), u = /* @__PURE__ */ new Set(), d = /* @__PURE__ */ new Map(), f = /* @__PURE__ */ new Set(), p = /* @__PURE__ */ new Set(), m = /* @__PURE__ */ new Set(), h = {
			images: /* @__PURE__ */ new Map(),
			stylesheets: /* @__PURE__ */ new Map(),
			scripts: /* @__PURE__ */ new Map(),
			moduleScripts: /* @__PURE__ */ new Map()
		};
		if (a !== void 0) for (var g = 0; g < a.length; g++) {
			var _ = a[g], v, y = void 0, b = void 0, x = {
				rel: "preload",
				as: "script",
				fetchPriority: "low",
				nonce: void 0
			};
			typeof _ == "string" ? x.href = v = _ : (x.href = v = _.src, x.integrity = b = typeof _.integrity == "string" ? _.integrity : void 0, x.crossOrigin = y = typeof _ == "string" || _.crossOrigin == null ? void 0 : _.crossOrigin === "use-credentials" ? "use-credentials" : ""), _ = e;
			var S = v;
			_.scriptResources[S] = null, _.moduleScriptResources[S] = null, _ = [], Ae(_, x), f.add(_), r.push("<script src=\"", M(v), "\""), typeof b == "string" && r.push(" integrity=\"", M(b), "\""), typeof y == "string" && r.push(" crossorigin=\"", M(y), "\""), at(r, e), r.push(" async=\"\"><\/script>");
		}
		if (o !== void 0) for (a = 0; a < o.length; a++) x = o[a], y = v = void 0, b = {
			rel: "modulepreload",
			fetchPriority: "low",
			nonce: void 0
		}, typeof x == "string" ? b.href = g = x : (b.href = g = x.src, b.integrity = y = typeof x.integrity == "string" ? x.integrity : void 0, b.crossOrigin = v = typeof x == "string" || x.crossOrigin == null ? void 0 : x.crossOrigin === "use-credentials" ? "use-credentials" : ""), x = e, _ = g, x.scriptResources[_] = null, x.moduleScriptResources[_] = null, x = [], Ae(x, b), f.add(x), r.push("<script type=\"module\" src=\"", M(g), "\""), typeof y == "string" && r.push(" integrity=\"", M(y), "\""), typeof v == "string" && r.push(" crossorigin=\"", M(v), "\""), at(r, e), r.push(" async=\"\"><\/script>");
		return {
			placeholderPrefix: i,
			segmentPrefix: s,
			boundaryPrefix: n,
			startInlineScript: "<script",
			startInlineStyle: "<style",
			preamble: {
				htmlChunks: null,
				headChunks: null,
				bodyChunks: null
			},
			externalRuntimeScript: null,
			bootstrapChunks: r,
			importMapChunks: [],
			onHeaders: void 0,
			headers: null,
			resets: {
				font: {},
				dns: {},
				connect: {
					default: {},
					anonymous: {},
					credentials: {}
				},
				image: {},
				style: {}
			},
			charsetChunks: [],
			viewportChunks: [],
			hoistableChunks: [],
			preconnects: c,
			fontPreloads: l,
			highImagePreloads: u,
			styles: d,
			bootstrapScripts: f,
			scripts: p,
			bulkPreloads: m,
			preloads: h,
			nonce: {
				script: void 0,
				style: void 0
			},
			stylesToHoist: !1,
			generateStaticMarkup: t
		};
	}
	function Tt(e, t, n, r) {
		return n.generateStaticMarkup ? (e.push(M(t)), !1) : (t === "" ? e = r : (r && e.push("<!-- -->"), e.push(M(t)), e = !0), e);
	}
	function Et(e, t, n, r) {
		t.generateStaticMarkup || n && r && e.push("<!-- -->");
	}
	var Dt = Function.prototype.bind, Ot = Symbol.for("react.client.reference");
	function kt(e) {
		if (e == null) return null;
		if (typeof e == "function") return e.$$typeof === Ot ? null : e.displayName || e.name || null;
		if (typeof e == "string") return e;
		switch (e) {
			case c: return "Fragment";
			case u: return "Profiler";
			case l: return "StrictMode";
			case m: return "Suspense";
			case h: return "SuspenseList";
			case y: return "Activity";
			case S: return "ViewTransition";
		}
		if (typeof e == "object") switch (e.$$typeof) {
			case s: return "Portal";
			case f: return e.displayName || "Context";
			case d: return (e._context.displayName || "Context") + ".Consumer";
			case p:
				var t = e.render;
				return e = e.displayName, e ||= (e = t.displayName || t.name || "", e === "" ? "ForwardRef" : "ForwardRef(" + e + ")"), e;
			case g: return t = e.displayName || null, t === null ? kt(e.type) || "Memo" : t;
			case _:
				t = e._payload, e = e._init;
				try {
					return kt(e(t));
				} catch {}
		}
		return null;
	}
	var At = {}, J = null;
	function jt(e, t) {
		if (e !== t) {
			e.context._currentValue2 = e.parentValue, e = e.parent;
			var n = t.parent;
			if (e === null) {
				if (n !== null) throw Error(i(401));
			} else {
				if (n === null) throw Error(i(401));
				jt(e, n);
			}
			t.context._currentValue2 = t.value;
		}
	}
	function Mt(e) {
		e.context._currentValue2 = e.parentValue, e = e.parent, e !== null && Mt(e);
	}
	function Y(e) {
		var t = e.parent;
		t !== null && Y(t), e.context._currentValue2 = e.value;
	}
	function Nt(e, t) {
		if (e.context._currentValue2 = e.parentValue, e = e.parent, e === null) throw Error(i(402));
		e.depth === t.depth ? jt(e, t) : Nt(e, t);
	}
	function Pt(e, t) {
		var n = t.parent;
		if (n === null) throw Error(i(402));
		e.depth === n.depth ? jt(e, n) : Pt(e, n), t.context._currentValue2 = t.value;
	}
	function X(e) {
		var t = J;
		t !== e && (t === null ? Y(e) : e === null ? Mt(t) : t.depth === e.depth ? jt(t, e) : t.depth > e.depth ? Nt(t, e) : Pt(t, e), J = e);
	}
	var Ft = {
		enqueueSetState: function(e, t) {
			e = e._reactInternals, e.queue !== null && e.queue.push(t);
		},
		enqueueReplaceState: function(e, t) {
			e = e._reactInternals, e.replace = !0, e.queue = [t];
		},
		enqueueForceUpdate: function() {}
	}, It = {
		id: 1,
		overflow: ""
	};
	function Lt(e) {
		var t = e.overflow;
		return e = e.id, (e & ~(1 << 32 - Z(e) - 1)).toString(32) + t;
	}
	function Rt(e, t, n) {
		var r = e.id;
		e = e.overflow;
		var i = 32 - Z(r) - 1;
		r &= ~(1 << i), n += 1;
		var a = 32 - Z(t) + i;
		if (30 < a) {
			var o = i - i % 5;
			return a = (r & (1 << o) - 1).toString(32), r >>= o, i -= o, {
				id: 1 << 32 - Z(t) + i | n << i | r,
				overflow: a + e
			};
		}
		return {
			id: 1 << a | n << i | r,
			overflow: e
		};
	}
	var Z = Math.clz32 ? Math.clz32 : Vt, zt = Math.log, Bt = Math.LN2;
	function Vt(e) {
		return e >>>= 0, e === 0 ? 32 : 31 - (zt(e) / Bt | 0) | 0;
	}
	function Ht() {}
	var Ut = Error(i(460));
	function Wt(e, t, n) {
		switch (n = e[n], n === void 0 ? e.push(t) : n !== t && (t.then(Ht, Ht), t = n), t.status) {
			case "fulfilled": return t.value;
			case "rejected": throw e = t.reason, e === void 0 && !("reason" in t) ? Error(i(600)) : e;
			default:
				switch (typeof t.status == "string" ? t.then(Ht, Ht) : (e = t, e.status = "pending", e.then(function(e) {
					if (t.status === "pending") {
						var n = t;
						n.status = "fulfilled", n.value = e;
					}
				}, function(e) {
					if (t.status === "pending") {
						var n = t;
						n.status = "rejected", n.reason = e;
					}
				})), t.status) {
					case "fulfilled": return t.value;
					case "rejected": throw t.reason;
				}
				throw Gt = t, Ut;
		}
	}
	var Gt = null;
	function Kt() {
		if (Gt === null) throw Error(i(459));
		var e = Gt;
		return Gt = null, e;
	}
	function qt(e, t) {
		return e === t && (e !== 0 || 1 / e == 1 / t) || e !== e && t !== t;
	}
	var Jt = typeof Object.is == "function" ? Object.is : qt, Yt = null, Xt = null, Zt = null, Qt = null, $t = null, en = null, tn = !1, nn = !1, rn = 0, an = 0, on = -1, sn = 0, cn = null;
	function ln(e) {
		if (e = e._reason, typeof e == "function") try {
			var t = e();
		} catch {
			t = "The reason for browser-only rendering could not be determined because its initializer threw.";
		}
		else t = e;
		return t = Error(i(603), e === void 0 ? void 0 : { cause: t }), Object.defineProperty(t, ee, { value: !0 }), t;
	}
	function un(e) {
		return typeof e != "object" || !e ? !1 : !0 === e[ee];
	}
	function dn(e) {
		var t = Error(i(604), O.call(e, "cause") ? { cause: e.cause } : void 0);
		if (e = e.stack, e !== void 0) {
			var n = e.indexOf("\n");
			t.stack = t.name + ": " + t.message + (n === -1 ? "" : e.slice(n));
		} else t.stack = void 0;
		return t;
	}
	var fn = null, pn = 0;
	function mn() {
		if (Yt === null) throw Error(i(321));
		return Yt;
	}
	function hn() {
		if (0 < pn) throw Error(i(312));
		return {
			memoizedState: null,
			queue: null,
			next: null
		};
	}
	function gn() {
		return en === null ? $t === null ? (tn = !1, $t = en = hn()) : (tn = !0, en = $t) : en.next === null ? (tn = !1, en = en.next = hn()) : (tn = !0, en = en.next), en;
	}
	function _n() {
		var e = cn;
		return cn = null, e;
	}
	function vn() {
		Qt = Zt = Xt = Yt = null, nn = !1, $t = null, pn = 0, en = fn = null;
	}
	function yn(e, t) {
		return typeof t == "function" ? t(e) : t;
	}
	function bn(e, t, n) {
		if (Yt = mn(), en = gn(), tn) {
			var r = en.queue;
			if (t = r.dispatch, fn !== null && (n = fn.get(r), n !== void 0)) {
				fn.delete(r), r = en.memoizedState;
				do
					r = e(r, n.action), n = n.next;
				while (n !== null);
				return en.memoizedState = r, [r, t];
			}
			return [en.memoizedState, t];
		}
		return e = e === yn ? typeof t == "function" ? t() : t : n === void 0 ? t : n(t), en.memoizedState = e, e = en.queue = {
			last: null,
			dispatch: null
		}, e = e.dispatch = Sn.bind(null, Yt, e), [en.memoizedState, e];
	}
	function xn(e, t) {
		if (Yt = mn(), en = gn(), t = t === void 0 ? null : t, en !== null) {
			var n = en.memoizedState;
			if (n !== null && t !== null) {
				var r = n[1];
				e: if (r === null) r = !1;
				else {
					for (var i = 0; i < r.length && i < t.length; i++) if (!Jt(t[i], r[i])) {
						r = !1;
						break e;
					}
					r = !0;
				}
				if (r) return n[0];
			}
		}
		return e = e(), en.memoizedState = [e, t], e;
	}
	function Sn(e, t, n) {
		if (25 <= pn) throw Error(i(301));
		if (e === Yt) {
			if (nn = !0, e = {
				action: n,
				next: null
			}, fn === null && (fn = /* @__PURE__ */ new Map()), n = fn.get(t), n === void 0) fn.set(t, e);
			else {
				for (t = n; t.next !== null;) t = t.next;
				t.next = e;
			}
		}
	}
	function Cn() {
		throw Error(i(440));
	}
	function wn() {
		throw Error(i(394));
	}
	function Tn() {
		throw Error(i(479));
	}
	function En(e, t, n) {
		mn();
		var r = an++, i = Zt;
		if (typeof e.$$FORM_ACTION == "function") {
			var a = null, o = Qt;
			i = i.formState;
			var s = e.$$IS_SIGNATURE_EQUAL;
			if (i !== null && typeof s == "function") {
				var c = i[1];
				s.call(e, i[2], i[3]) && (a = n === void 0 ? "k" + E(JSON.stringify([
					o,
					null,
					r
				]), 0) : "p" + n, c === a && (on = r, t = i[0]));
			}
			var l = e.bind(null, t);
			return e = function(e) {
				l(e);
			}, typeof l.$$FORM_ACTION == "function" && (e.$$FORM_ACTION = function(e) {
				e = l.$$FORM_ACTION(e), n !== void 0 && (n += "", e.action = n);
				var t = e.data;
				return t && (a === null && (a = n === void 0 ? "k" + E(JSON.stringify([
					o,
					null,
					r
				]), 0) : "p" + n), t.append("$ACTION_KEY", a)), e;
			}), [
				t,
				e,
				!1
			];
		}
		var u = e.bind(null, t);
		return [
			t,
			function(e) {
				u(e);
			},
			!1
		];
	}
	function Dn(e) {
		var t = sn;
		return sn += 1, cn === null && (cn = []), Wt(cn, e, t);
	}
	function On() {
		throw Error(i(393));
	}
	var kn = {
		readContext: function(e) {
			return e._currentValue2;
		},
		use: function(e) {
			if (typeof e == "object" && e) {
				if (typeof e.then == "function") return Dn(e);
				if (e.$$typeof === ee) throw ln(e);
				if (e.$$typeof === f) return e._currentValue2;
			}
			throw Error(i(438, String(e)));
		},
		useContext: function(e) {
			return mn(), e._currentValue2;
		},
		useMemo: xn,
		useReducer: bn,
		useRef: function(e) {
			Yt = mn(), en = gn();
			var t = en.memoizedState;
			return t === null ? (e = { current: e }, en.memoizedState = e) : t;
		},
		useState: function(e) {
			return bn(yn, e);
		},
		useInsertionEffect: Ht,
		useLayoutEffect: Ht,
		useCallback: function(e, t) {
			return xn(function() {
				return e;
			}, t);
		},
		useImperativeHandle: Ht,
		useEffect: Ht,
		useDebugValue: Ht,
		useDeferredValue: function(e, t) {
			return mn(), t === void 0 ? e : t;
		},
		useTransition: function() {
			return mn(), [!1, wn];
		},
		useId: function() {
			var e = Lt(Xt.treeContext), t = An;
			if (t === null) throw Error(i(404));
			return _e(t, e, rn++);
		},
		useSyncExternalStore: function(e, t, n) {
			if (n === void 0) throw Error(i(407));
			return n();
		},
		useOptimistic: function(e) {
			return mn(), [e, Tn];
		},
		useActionState: En,
		useFormState: En,
		useHostTransitionStatus: function() {
			return mn(), ce;
		},
		useMemoCache: function(e) {
			for (var t = Array(e), n = 0; n < e; n++) t[n] = x;
			return t;
		},
		useCacheRefresh: function() {
			return On;
		},
		useEffectEvent: function() {
			return Cn;
		}
	}, An = null, jn = {
		getCacheForType: function() {
			throw Error(i(248));
		},
		cacheSignal: function() {
			throw Error(i(248));
		}
	}, Mn, Nn;
	function Pn(e) {
		if (Mn === void 0) try {
			throw Error();
		} catch (e) {
			var t = e.stack.trim().match(/\n( *(at )?)/);
			Mn = t && t[1] || "", Nn = -1 < e.stack.indexOf("\n    at") ? " (<anonymous>)" : -1 < e.stack.indexOf("@") ? "@unknown:0:0" : "";
		}
		return "\n" + Mn + e + Nn;
	}
	var Fn = !1;
	function In(e, t) {
		if (!e || Fn) return "";
		Fn = !0;
		var n = Error.prepareStackTrace;
		Error.prepareStackTrace = void 0;
		try {
			var r = { DetermineComponentFrameRoot: function() {
				try {
					if (t) {
						var n = function() {
							throw Error();
						};
						if (Object.defineProperty(n.prototype, "props", { set: function() {
							throw Error();
						} }), typeof Reflect == "object" && Reflect.construct) {
							try {
								Reflect.construct(n, []);
							} catch (e) {
								var r = e;
							}
							Reflect.construct(e, [], n);
						} else {
							try {
								n.call();
							} catch (e) {
								r = e;
							}
							n = !1;
							try {
								var i = Object.getOwnPropertyDescriptor(e.prototype, "props");
								Object.defineProperty(e.prototype, "props", {
									configurable: !0,
									set: function() {
										throw Error();
									}
								}), n = !0, new e();
							} finally {
								n && (i === void 0 ? delete e.prototype.props : Object.defineProperty(e.prototype, "props", i));
							}
						}
					} else {
						try {
							throw Error();
						} catch (e) {
							r = e;
						}
						(n = e()) && typeof n.catch == "function" && n.catch(function() {});
					}
				} catch (e) {
					if (e && r && typeof e.stack == "string") return [e.stack, r.stack];
				}
				return [null, null];
			} };
			r.DetermineComponentFrameRoot.displayName = "DetermineComponentFrameRoot";
			var i = Object.getOwnPropertyDescriptor(r.DetermineComponentFrameRoot, "name");
			i && i.configurable && Object.defineProperty(r.DetermineComponentFrameRoot, "name", { value: "DetermineComponentFrameRoot" });
			var a = r.DetermineComponentFrameRoot(), o = a[0], s = a[1];
			if (o && s) {
				var c = o.split("\n"), l = s.split("\n");
				for (i = r = 0; r < c.length && !c[r].includes("DetermineComponentFrameRoot");) r++;
				for (; i < l.length && !l[i].includes("DetermineComponentFrameRoot");) i++;
				if (r === c.length || i === l.length) for (r = c.length - 1, i = l.length - 1; 1 <= r && 0 <= i && c[r] !== l[i];) i--;
				for (; 1 <= r && 0 <= i; r--, i--) if (c[r] !== l[i]) {
					if (r !== 1 || i !== 1) do
						if (r--, i--, 0 > i || c[r] !== l[i]) {
							var u = "\n" + c[r].replace(" at new ", " at ");
							return e.displayName && u.includes("<anonymous>") && (u = u.replace("<anonymous>", e.displayName)), u;
						}
					while (1 <= r && 0 <= i);
					break;
				}
			}
		} finally {
			Fn = !1, Error.prepareStackTrace = n;
		}
		return (n = e ? e.displayName || e.name : "") ? Pn(n) : "";
	}
	function Ln(e) {
		if (typeof e == "string") return Pn(e);
		if (typeof e == "function") return e.prototype && e.prototype.isReactComponent ? In(e, !0) : In(e, !1);
		if (typeof e == "object" && e) {
			switch (e.$$typeof) {
				case p: return In(e.render, !1);
				case g: return In(e.type, !1);
				case _:
					var t = e, n = t._payload;
					t = t._init;
					try {
						e = t(n);
					} catch {
						return Pn("Lazy");
					}
					return Ln(e);
			}
			if (typeof e.name == "string") {
				e: {
					n = e.name, t = e.env;
					var r = e.debugLocation;
					if (r != null && (e = Error.prepareStackTrace, Error.prepareStackTrace = void 0, r = r.stack, Error.prepareStackTrace = e, r.startsWith("Error: react-stack-top-frame\n") && (r = r.slice(29)), e = r.indexOf("\n"), e !== -1 && (r = r.slice(e + 1)), e = r.indexOf("react_stack_bottom_frame"), e !== -1 && (e = r.lastIndexOf("\n", e)), e = e === -1 ? "" : r = r.slice(0, e), r = e.lastIndexOf("\n"), e = r === -1 ? e : e.slice(r + 1), e.indexOf(n) !== -1)) {
						n = "\n" + e;
						break e;
					}
					n = Pn(n + (t ? " [" + t + "]" : ""));
				}
				return n;
			}
		}
		switch (e) {
			case h: return Pn("SuspenseList");
			case m: return Pn("Suspense");
			case S: return Pn("ViewTransition");
		}
		return "";
	}
	function Rn(e, t) {
		return (500 < t.byteSize || t.defer) && t.preamble === null;
	}
	function zn(e) {
		if (typeof e == "object" && e && typeof e.environmentName == "string") {
			var t = e.environmentName;
			e = [e].slice(0), typeof e[0] == "string" ? e.splice(0, 1, "[%s] " + e[0], " " + t + " ") : e.splice(0, 0, "[%s]", " " + t + " "), e.unshift(console), t = Dt.apply(console.error, e), t();
		} else console.error(e);
		return null;
	}
	function Bn(e, t, n, r, i, a, o, s, c, l, u) {
		var d = /* @__PURE__ */ new Set();
		this.destination = null, this.flushScheduled = !1, this.resumableState = e, this.renderState = t, this.rootFormatContext = n, this.progressiveChunkSize = r === void 0 ? 12800 : r, this.status = 10, this.fatalError = null, this.aborted = !1, this.pendingRootTasks = this.allPendingTasks = this.nextSegmentId = 0, this.completedPreambleSegments = this.completedRootSegment = null, this.byteSize = 0, this.abortableTasks = d, this.pingedTasks = [], this.currentTask = null, this.clientRenderedBoundaries = [], this.completedBoundaries = [], this.partialBoundaries = [], this.postponedState = this.trackedPostpones = null, this.onError = i === void 0 ? zn : i, this.onBrowserBailout = a === void 0 ? Ht : a, this.onAllReady = o === void 0 ? Ht : o, this.onShellReady = s === void 0 ? Ht : s, this.onShellError = c === void 0 ? Ht : c, this.onFatalError = l === void 0 ? Ht : l, this.renderLifetimeController = null, this.formState = u === void 0 ? null : u;
	}
	function Vn(e, t, n, r, i, a, o, s, c, l, u, d) {
		return t = new Bn(t, n, r, i, a, o, s, c, l, u, d), n = qn(t, 0, null, r, !1, !1), n.parentFlushed = !0, e = Gn(t, null, e, -1, null, n, null, null, t.abortableTasks, null, r, null, It, null, null), Jn(e), t.pingedTasks.push(e), t;
	}
	var Hn = null;
	function Un(e, t) {
		e.pingedTasks.push(t), e.pingedTasks.length === 1 && (e.flushScheduled = e.destination !== null, Er(e));
	}
	function Wn(e, t, n, r, i) {
		return n = {
			status: 0,
			rootSegmentID: -1,
			parentFlushed: !1,
			pendingTasks: 0,
			row: t,
			completedSegments: [],
			byteSize: 0,
			defer: i,
			fallbackAbortableTasks: n,
			errorDigest: null,
			contentState: q(),
			fallbackState: q(),
			preamble: r,
			tracked: null
		}, t !== null && (t.pendingTasks++, r = t.boundaries, r !== null && (e.allPendingTasks++, n.pendingTasks++, r.push(n)), e = t.inheritedHoistables, e !== null && Ct(n.contentState, e)), n;
	}
	function Gn(e, t, n, r, i, a, o, s, c, l, u, d, f, p, m) {
		e.allPendingTasks++, i === null ? e.pendingRootTasks++ : i.pendingTasks++, p !== null && p.pendingTasks++;
		var h = {
			replay: null,
			node: n,
			childIndex: r,
			ping: {
				resolve: function() {
					return Un(e, h);
				},
				reject: function(t) {
					e.aborted ? h.abortSet.delete(h) && br(h, e, t) : Un(e, h);
				}
			},
			blockedBoundary: i,
			blockedSegment: a,
			blockedPreamble: o,
			hoistableState: s,
			abortSet: c,
			keyPath: l,
			formatContext: u,
			context: d,
			treeContext: f,
			row: p,
			componentStack: m,
			thenableState: t
		};
		return c.add(h), h;
	}
	function Kn(e, t, n, r, i, a, o, s, c, l, u, d, f, p) {
		e.allPendingTasks++, a === null ? e.pendingRootTasks++ : a.pendingTasks++, f !== null && f.pendingTasks++, n.pendingTasks++;
		var m = {
			replay: n,
			node: r,
			childIndex: i,
			ping: {
				resolve: function() {
					return Un(e, m);
				},
				reject: function(t) {
					e.aborted ? m.abortSet.delete(m) && br(m, e, t) : Un(e, m);
				}
			},
			blockedBoundary: a,
			blockedSegment: null,
			blockedPreamble: null,
			hoistableState: o,
			abortSet: s,
			keyPath: c,
			formatContext: l,
			context: u,
			treeContext: d,
			row: f,
			componentStack: p,
			thenableState: t
		};
		return s.add(m), m;
	}
	function qn(e, t, n, r, i, a) {
		return {
			status: 0,
			parentFlushed: !1,
			id: -1,
			index: t,
			chunks: [],
			children: [],
			preambleChildren: [],
			parentFormatContext: r,
			boundary: n,
			lastPushedText: i,
			textEmbedded: a
		};
	}
	function Jn(e) {
		var t = e.node;
		if (typeof t == "object" && t) switch (t.$$typeof) {
			case a: e.componentStack = {
				parent: e.componentStack,
				type: t.type
			};
		}
	}
	function Yn(e) {
		return e === null ? null : {
			parent: e.parent,
			type: "Suspense Fallback"
		};
	}
	function Xn(e) {
		var t = {};
		return e && Object.defineProperty(t, "componentStack", {
			configurable: !0,
			enumerable: !0,
			get: function() {
				try {
					var n = "", r = e;
					do
						n += Ln(r.type), r = r.parent;
					while (r);
					var i = n;
				} catch (e) {
					i = "\nError generating stack: " + e.message + "\n" + e.stack;
				}
				return Object.defineProperty(t, "componentStack", { value: i }), i;
			}
		}), t;
	}
	function Zn(e, t, n) {
		if (un(t)) return e = e.onBrowserBailout, e(t, n), "";
		if (e = e.onError, t = e(t, n), t == null || typeof t == "string") return t === "" ? void 0 : t;
	}
	function Qn(e, t) {
		var n = e.onShellError, r = e.onFatalError;
		e.pendingRootTasks !== 0 && n(t), r(t), Vr(e), e.destination === null ? (e.status = 12, e.aborted || (e.fatalError = t)) : (e.status = 13, e.destination.destroy(t));
	}
	function $n(e, t) {
		er(e, t.next, t.hoistables);
	}
	function er(e, t, n) {
		for (; t !== null;) {
			n !== null && (Ct(t.hoistables, n), t.inheritedHoistables = n);
			var r = t.boundaries;
			if (r !== null) {
				t.boundaries = null;
				for (var i = 0; i < r.length; i++) {
					var a = r[i];
					n !== null && Ct(a.contentState, n), Tr(e, a, null, null);
				}
			}
			if (t.pendingTasks--, 0 < t.pendingTasks) break;
			n = t.hoistables, t = t.next;
		}
	}
	function tr(e, t) {
		var n = t.boundaries;
		if (n !== null && t.pendingTasks === n.length) {
			for (var r = !0, i = 0; i < n.length; i++) {
				var a = n[i];
				if (a.pendingTasks !== 1 || a.parentFlushed || Rn(e, a)) {
					r = !1;
					break;
				}
			}
			r && er(e, t, t.hoistables);
		}
	}
	function nr(e) {
		var t = {
			pendingTasks: 1,
			boundaries: null,
			hoistables: q(),
			inheritedHoistables: null,
			together: !1,
			next: null
		};
		return e !== null && 0 < e.pendingTasks && (t.pendingTasks++, t.boundaries = [], e.next = t), t;
	}
	function rr(e, t, n, r, i) {
		var a = t.keyPath, o = t.treeContext, s = t.row;
		t.keyPath = n, n = r.length;
		var c = null;
		if (t.replay !== null) {
			var l = t.replay.slots;
			if (typeof l == "object" && l) for (var u = 0; u < n; u++) {
				var d = i !== "backwards" && i !== "unstable_legacy-backwards" ? u : n - 1 - u, f = r[d];
				t.row = c = nr(c), t.treeContext = Rt(o, n, d);
				var p = l[d];
				typeof p == "number" ? (sr(e, t, p, f, d), delete l[d]) : gr(e, t, f, d), --c.pendingTasks === 0 && $n(e, c);
			}
			else for (l = 0; l < n; l++) u = i !== "backwards" && i !== "unstable_legacy-backwards" ? l : n - 1 - l, d = r[u], t.row = c = nr(c), t.treeContext = Rt(o, n, u), gr(e, t, d, u), --c.pendingTasks === 0 && $n(e, c);
		} else if (i !== "backwards" && i !== "unstable_legacy-backwards") for (i = 0; i < n; i++) l = r[i], t.row = c = nr(c), t.treeContext = Rt(o, n, i), gr(e, t, l, i), --c.pendingTasks === 0 && $n(e, c);
		else {
			for (l = t.blockedSegment, u = l.children.length, d = l.chunks.length, f = 0; f < n; f++) {
				p = i === "unstable_legacy-backwards" ? n - 1 - f : f;
				var m = r[p];
				t.row = c = nr(c), t.treeContext = Rt(o, n, p);
				var h = qn(e, d, null, t.formatContext, p !== 0 || l.lastPushedText, !0);
				l.children.splice(u, 0, h), t.blockedSegment = h;
				try {
					gr(e, t, m, p), Et(h.chunks, e.renderState, h.lastPushedText, h.textEmbedded), h.status = 1, --c.pendingTasks === 0 && $n(e, c);
				} catch (t) {
					throw h.status = e.aborted ? 3 : 4, t;
				}
			}
			t.blockedSegment = l, l.lastPushedText = !1;
		}
		s !== null && c !== null && 0 < c.pendingTasks && (s.pendingTasks++, c.next = s), t.treeContext = o, t.row = s, t.keyPath = a;
	}
	function ir(e, t, n, r, i, a) {
		var o = t.thenableState;
		for (t.thenableState = null, Yt = {}, Xt = t, Zt = e, Qt = n, an = rn = 0, on = -1, sn = 0, cn = o, e = r(i, a); nn;) nn = !1, an = rn = 0, on = -1, sn = 0, pn += 1, en = null, e = r(i, a);
		return vn(), e;
	}
	function ar(e, t, n, r, i, a, o) {
		var s = !1;
		if (a !== 0 && e.formState !== null) {
			var c = t.blockedSegment;
			if (c !== null) {
				s = !0, c = c.chunks;
				for (var l = 0; l < a; l++) l === o ? c.push("<!--F!-->") : c.push("<!--F-->");
			}
		}
		a = t.keyPath, t.keyPath = n, i ? (n = t.treeContext, t.treeContext = Rt(n, 1, 0), gr(e, t, r, -1), t.treeContext = n) : s ? gr(e, t, r, -1) : cr(e, t, r, -1), t.keyPath = a;
	}
	function or(e, t, n, r, a, o) {
		if (typeof r == "function") {
			if (r.prototype && r.prototype.isReactComponent) {
				var s = a;
				if ("ref" in a) for (var x in s = {}, a) x !== "ref" && (s[x] = a[x]);
				var ee = r.defaultProps;
				if (ee) for (var te in s === a && (s = D({}, s, a)), ee) s[te] === void 0 && (s[te] = ee[te]);
				var w = s, E = At, O = r.contextType;
				typeof O == "object" && O && (E = O._currentValue2);
				var k = new r(w, E), ne = k.state === void 0 ? null : k.state;
				k.updater = Ft, k.props = w, k.state = ne;
				var A = {
					queue: [],
					replace: !1
				};
				k._reactInternals = A;
				var re = r.contextType;
				k.context = typeof re == "object" && re ? re._currentValue2 : At;
				var ie = r.getDerivedStateFromProps;
				if (typeof ie == "function") {
					var ae = ie(w, ne);
					k.state = ae == null ? ne : D({}, ne, ae);
				}
				if (typeof r.getDerivedStateFromProps != "function" && typeof k.getSnapshotBeforeUpdate != "function" && (typeof k.UNSAFE_componentWillMount == "function" || typeof k.componentWillMount == "function")) {
					var j = k.state;
					if (typeof k.componentWillMount == "function" && k.componentWillMount(), typeof k.UNSAFE_componentWillMount == "function" && k.UNSAFE_componentWillMount(), j !== k.state && Ft.enqueueReplaceState(k, k.state, null), A.queue !== null && 0 < A.queue.length) {
						var M = A.queue, N = A.replace;
						if (A.queue = null, A.replace = !1, N && M.length === 1) k.state = M[0];
						else {
							for (var P = N ? M[0] : k.state, oe = !0, se = +!!N; se < M.length; se++) {
								var F = M[se], I = typeof F == "function" ? F.call(k, P, w, void 0) : F;
								I != null && (oe ? (oe = !1, P = D({}, P, I)) : D(P, I));
							}
							k.state = P;
						}
					} else A.queue = null;
				}
				var ce = k.render();
				if (e.aborted) throw null;
				var le = t.keyPath;
				t.keyPath = n, cr(e, t, ce, -1), t.keyPath = le;
			} else {
				var ue = ir(e, t, n, r, a, void 0);
				if (e.aborted) throw null;
				ar(e, t, n, ue, rn !== 0, an, on);
			}
		} else if (typeof r == "string") {
			var de = t.blockedSegment;
			if (de === null) {
				var fe = a.children, pe = t.formatContext, L = t.keyPath;
				t.formatContext = me(pe, r, a), t.keyPath = n, gr(e, t, fe, -1), t.formatContext = pe, t.keyPath = L;
			} else {
				var R = Be(de.chunks, r, a, e.resumableState, e.renderState, t.blockedPreamble, t.hoistableState, t.formatContext, de.lastPushedText);
				de.lastPushedText = !1;
				var he = t.formatContext, B = t.keyPath;
				if (t.keyPath = n, (t.formatContext = me(he, r, a)).insertionMode === 3) {
					var ve = qn(e, 0, null, t.formatContext, !1, !1);
					de.preambleChildren.push(ve), t.blockedSegment = ve;
					try {
						gr(e, t, R, -1), Et(ve.chunks, e.renderState, ve.lastPushedText, ve.textEmbedded), ve.status = 1;
					} finally {
						t.blockedSegment = de;
					}
				} else gr(e, t, R, -1);
				t.formatContext = he, t.keyPath = B;
				e: {
					var ye = de.chunks, be = e.resumableState;
					switch (r) {
						case "title":
						case "style":
						case "script":
						case "area":
						case "base":
						case "br":
						case "col":
						case "embed":
						case "hr":
						case "img":
						case "input":
						case "keygen":
						case "link":
						case "meta":
						case "param":
						case "source":
						case "track":
						case "wbr": break e;
						case "body":
							if (1 >= he.insertionMode) {
								be.hasBody = !0;
								break e;
							}
							break;
						case "html":
							if (he.insertionMode === 0) {
								be.hasHtml = !0;
								break e;
							}
							break;
						case "head": if (1 >= he.insertionMode) break e;
					}
					ye.push(He(r));
				}
				de.lastPushedText = !1;
			}
		} else {
			switch (r) {
				case b:
				case l:
				case u:
				case c:
					var xe = t.keyPath;
					t.keyPath = n, cr(e, t, a.children, -1), t.keyPath = xe;
					return;
				case y:
					var Se = t.blockedSegment;
					if (Se === null) {
						if (a.mode !== "hidden") {
							var Ce = t.keyPath;
							t.keyPath = n, gr(e, t, a.children, -1), t.keyPath = Ce;
						}
					} else if (a.mode !== "hidden") {
						e.renderState.generateStaticMarkup || Se.chunks.push("<!--&-->"), Se.lastPushedText = !1;
						var we = t.keyPath;
						t.keyPath = n, gr(e, t, a.children, -1), t.keyPath = we, e.renderState.generateStaticMarkup || Se.chunks.push("<!--/&-->"), Se.lastPushedText = !1;
					}
					return;
				case h:
					e: {
						var Te = a.children, Ee = a.revealOrder;
						if (Ee !== "independent" && Ee !== "together") {
							if (T(Te)) {
								rr(e, t, n, Te, Ee);
								break e;
							}
							var V = C(Te);
							if (V) {
								var De = V.call(Te);
								if (De) {
									var Oe = De.next();
									if (!Oe.done) {
										do
											Oe = De.next();
										while (!Oe.done);
										rr(e, t, n, Te, Ee);
									}
									break e;
								}
							}
						}
						if (Ee === "together") {
							var ke = t.keyPath, Ae = t.row, je = t.row = nr(null);
							je.boundaries = [], je.together = !0, t.keyPath = n, cr(e, t, Te, -1), --je.pendingTasks === 0 && $n(e, je), t.keyPath = ke, t.row = Ae, Ae !== null && 0 < je.pendingTasks && (Ae.pendingTasks++, je.next = Ae);
						} else {
							var Me = t.keyPath;
							t.keyPath = n, cr(e, t, Te, -1), t.keyPath = Me;
						}
					}
					return;
				case S:
					var Ne = t.formatContext, Pe = t.keyPath, Fe = e.resumableState;
					if ((a.name == null || a.name === "auto") && _e(Fe, Lt(t.treeContext), 0), t.formatContext = Ne, t.keyPath = n, a.name != null && a.name !== "auto") cr(e, t, a.children, -1);
					else {
						var Ie = t.treeContext;
						t.treeContext = Rt(Ie, 1, 0), gr(e, t, a.children, -1), t.treeContext = Ie;
					}
					t.formatContext = Ne, t.keyPath = Pe;
					return;
				case v: throw Error(i(343));
				case m:
					e: if (t.replay !== null) {
						var Le = t.keyPath, Re = t.formatContext, ze = t.row;
						t.keyPath = n, t.formatContext = ge(e.resumableState, Re), t.row = null;
						var H = a.children;
						try {
							gr(e, t, H, -1);
						} finally {
							t.keyPath = Le, t.formatContext = Re, t.row = ze;
						}
					} else {
						var Ve = t.keyPath, Ue = t.formatContext, We = t.row, Ge = t.blockedBoundary, Ke = t.blockedPreamble, qe = t.hoistableState, U = t.blockedSegment, Je = a.fallback, Ye = a.children, Xe = /* @__PURE__ */ new Set(), W = Wn(e, t.row, Xe, null, !1), Ze = qn(e, U.chunks.length, W, t.formatContext, !1, !1);
						U.children.push(Ze), U.lastPushedText = !1;
						var Qe = qn(e, 0, null, t.formatContext, !1, !1);
						Qe.parentFlushed = !0;
						var $e = e.trackedPostpones;
						if ($e !== null) {
							var G = t.componentStack, et = [
								n[0],
								"Suspense Fallback",
								n[2]
							];
							if ($e !== null) {
								var K = [
									et[1],
									et[2],
									[],
									null
								];
								$e.workingMap.set(et, K), W.tracked = {
									contentKeyPath: n,
									fallbackNode: K
								};
							}
							t.blockedSegment = Ze, t.blockedPreamble = W.preamble === null ? null : W.preamble.fallback, t.keyPath = et, t.formatContext = z(e.resumableState, Ue), t.componentStack = Yn(G);
							try {
								gr(e, t, Je, -1), Et(Ze.chunks, e.renderState, Ze.lastPushedText, Ze.textEmbedded), Ze.status = 1;
							} catch (t) {
								throw Ze.status = e.aborted ? 3 : 4, t;
							} finally {
								t.blockedSegment = U, t.blockedPreamble = Ke, t.keyPath = Ve, t.formatContext = Ue;
							}
							var tt = Gn(e, null, Ye, -1, W, Qe, W.preamble === null ? null : W.preamble.content, W.contentState, t.abortSet, n, ge(e.resumableState, t.formatContext), t.context, t.treeContext, null, G);
							Jn(tt), e.pingedTasks.push(tt);
						} else {
							t.blockedBoundary = W, t.blockedPreamble = W.preamble === null ? null : W.preamble.content, t.hoistableState = W.contentState, t.blockedSegment = Qe, t.keyPath = n, t.formatContext = ge(e.resumableState, Ue), t.row = null;
							try {
								if (gr(e, t, Ye, -1), Et(Qe.chunks, e.renderState, Qe.lastPushedText, Qe.textEmbedded), Qe.status = 1, wr(W, Qe), W.pendingTasks === 0 && W.status === 0) {
									if (W.status = 1, !Rn(e, W)) {
										We !== null && --We.pendingTasks === 0 && $n(e, We), e.pendingRootTasks === 0 && t.blockedPreamble && kr(e);
										break e;
									}
								} else We !== null && We.together && tr(e, We);
							} catch (n) {
								if (W.status = 4, e.aborted) {
									Qe.status = 3;
									var nt = e.fatalError;
								} else Qe.status = 4, nt = n;
								var rt = Xn(t.componentStack);
								W.errorDigest = Zn(e, nt, rt), pr(e, W);
							} finally {
								t.blockedBoundary = Ge, t.blockedPreamble = Ke, t.hoistableState = qe, t.blockedSegment = U, t.keyPath = Ve, t.formatContext = Ue, t.row = We;
							}
							var it = Gn(e, null, Je, -1, Ge, Ze, W.preamble === null ? null : W.preamble.fallback, W.fallbackState, Xe, [
								n[0],
								"Suspense Fallback",
								n[2]
							], z(e.resumableState, t.formatContext), t.context, t.treeContext, t.row, Yn(t.componentStack));
							Jn(it), e.pingedTasks.push(it);
						}
					}
					return;
			}
			if (typeof r == "object" && r) switch (r.$$typeof) {
				case p:
					if ("ref" in a) {
						var at = {};
						for (var ot in a) ot !== "ref" && (at[ot] = a[ot]);
					} else at = a;
					ar(e, t, n, ir(e, t, n, r.render, at, o), rn !== 0, an, on);
					return;
				case g:
					or(e, t, n, r.type, a, o);
					return;
				case f:
					var st = a.children, q = t.keyPath, ct = a.value, lt = r._currentValue2;
					r._currentValue2 = ct;
					var ut = J, dt = {
						parent: ut,
						depth: ut === null ? 0 : ut.depth + 1,
						context: r,
						parentValue: lt,
						value: ct
					};
					J = dt, t.context = dt, t.keyPath = n, cr(e, t, st, -1);
					var ft = J;
					if (ft === null) throw Error(i(403));
					ft.context._currentValue2 = ft.parentValue, t.context = J = ft.parent, t.keyPath = q;
					return;
				case d:
					var pt = (0, a.children)(r._context._currentValue2), mt = t.keyPath;
					t.keyPath = n, cr(e, t, pt, -1), t.keyPath = mt;
					return;
				case _:
					var ht = (0, r._init)(r._payload);
					if (e.aborted) throw null;
					or(e, t, n, ht, a, o);
					return;
			}
			throw Error(i(130, r == null ? r : typeof r, ""));
		}
	}
	function sr(e, t, n, r, i) {
		var a = t.replay, o = t.blockedBoundary, s = qn(e, 0, null, t.formatContext, !1, !1);
		s.id = n, s.parentFlushed = !0;
		try {
			t.replay = null, t.blockedSegment = s, gr(e, t, r, i), s.status = 1, o === null ? e.completedRootSegment = s : (wr(o, s), o.parentFlushed && e.partialBoundaries.push(o));
		} finally {
			t.replay = a, t.blockedSegment = null;
		}
	}
	function cr(e, t, n, r) {
		t.replay !== null && typeof t.replay.slots == "number" ? sr(e, t, t.replay.slots, n, r) : (t.node = n, t.childIndex = r, n = t.componentStack, Jn(t), lr(e, t), t.componentStack = n);
	}
	function lr(e, t) {
		var n = t.node, r = t.childIndex;
		if (n !== null) {
			if (typeof n == "object") {
				switch (n.$$typeof) {
					case a:
						var o = n.type, c = n.key, l = n.props;
						n = l.ref;
						var u = n === void 0 ? null : n, d = kt(o), p = c == null || c === w ? r === -1 ? 0 : r : c;
						if (c = [
							t.keyPath,
							d,
							p
						], t.replay !== null) e: {
							var h = t.replay;
							for (r = h.nodes, n = 0; n < r.length; n++) {
								var g = r[n];
								if (p === g[1]) {
									if (g.length === 4) {
										if (d !== null && d !== g[0]) throw Error(i(490, g[0], d));
										var v = g[2], y = g[3], b = t.node;
										t.replay = {
											nodes: v,
											slots: y,
											pendingTasks: 1
										};
										try {
											if (or(e, t, c, o, l, u), t.replay.pendingTasks === 1 && 0 < t.replay.nodes.length) throw Error(i(488));
											t.replay.pendingTasks--;
										} catch (i) {
											if (typeof i == "object" && i && (i === Ut || typeof i.then == "function" || i.message === "Maximum call stack size exceeded")) throw t.node === b ? t.replay = h : r.splice(n, 1), i;
											t.replay.pendingTasks--, c = Xn(t.componentStack), b = e, l = t.blockedBoundary, e = e.aborted ? e.fatalError : i, c = Zn(b, e, c), vr(b, l, v, y, e, c);
										}
										t.replay = h;
									} else {
										if (o !== m) throw Error(i(490, "Suspense", kt(o) || "Unknown"));
										t: {
											h = g[5], o = g[2], u = g[3], d = g[4] === null ? [] : g[4][2], g = g[4] === null ? null : g[4][3], p = t.keyPath;
											var x = t.formatContext, S = t.row, ee = t.replay, te = t.blockedBoundary, E = t.hoistableState, D = l.children;
											l = l.fallback;
											var O = /* @__PURE__ */ new Set(), k = Wn(e, t.row, O, null, !1);
											k.parentFlushed = !0, k.rootSegmentID = h, t.blockedBoundary = k, t.hoistableState = k.contentState, t.keyPath = c, t.formatContext = ge(e.resumableState, x), t.row = null, t.replay = {
												nodes: o,
												slots: u,
												pendingTasks: 1
											};
											try {
												if (gr(e, t, D, -1), t.replay.pendingTasks === 1 && 0 < t.replay.nodes.length) throw Error(i(488));
												if (t.replay.pendingTasks--, k.pendingTasks === 0 && k.status === 0) {
													k.status = 1, e.completedBoundaries.push(k);
													break t;
												}
											} catch (n) {
												k.status = 4, v = e.aborted ? e.fatalError : n, y = Xn(t.componentStack), b = Zn(e, v, y), k.errorDigest = b, t.replay.pendingTasks--, e.clientRenderedBoundaries.push(k);
											} finally {
												t.blockedBoundary = te, t.hoistableState = E, t.replay = ee, t.keyPath = p, t.formatContext = x, t.row = S;
											}
											v = Kn(e, null, {
												nodes: d,
												slots: g,
												pendingTasks: 0
											}, l, -1, te, k.fallbackState, O, [
												c[0],
												"Suspense Fallback",
												c[2]
											], z(e.resumableState, t.formatContext), t.context, t.treeContext, t.row, Yn(t.componentStack)), Jn(v), e.pingedTasks.push(v);
										}
									}
									r.splice(n, 1);
									break e;
								}
							}
						}
						else or(e, t, c, o, l, u);
						return;
					case s: throw Error(i(257));
					case _:
						if (v = n._init, n = v(n._payload), e.aborted) throw null;
						cr(e, t, n, r);
						return;
				}
				if (T(n)) {
					ur(e, t, n, r);
					return;
				}
				if ((v = C(n)) && (v = v.call(n))) {
					if (n = v.next(), !n.done) {
						y = [];
						do
							y.push(n.value), n = v.next();
						while (!n.done);
						ur(e, t, y, r);
					}
					return;
				}
				if (typeof n.then == "function") return t.thenableState = null, cr(e, t, Dn(n), r);
				if (n.$$typeof === f) return cr(e, t, n._currentValue2, r);
				throw r = Object.prototype.toString.call(n), Error(i(31, r === "[object Object]" ? "object with keys {" + Object.keys(n).join(", ") + "}" : r));
			}
			typeof n == "string" ? (r = t.blockedSegment, r !== null && (r.lastPushedText = Tt(r.chunks, n, e.renderState, r.lastPushedText))) : (typeof n == "number" || typeof n == "bigint") && (r = t.blockedSegment, r !== null && (r.lastPushedText = Tt(r.chunks, "" + n, e.renderState, r.lastPushedText)));
		}
	}
	function ur(e, t, n, r) {
		var a = t.keyPath;
		if (r !== -1 && (t.keyPath = [
			t.keyPath,
			"Fragment",
			r
		], t.replay !== null)) {
			for (var o = t.replay, s = o.nodes, c = 0; c < s.length; c++) {
				var l = s[c];
				if (l[1] === r) {
					r = l[2], l = l[3], t.replay = {
						nodes: r,
						slots: l,
						pendingTasks: 1
					};
					try {
						if (ur(e, t, n, -1), t.replay.pendingTasks === 1 && 0 < t.replay.nodes.length) throw Error(i(488));
						t.replay.pendingTasks--;
					} catch (i) {
						if (typeof i == "object" && i && (i === Ut || typeof i.then == "function")) throw i;
						t.replay.pendingTasks--;
						var u = Xn(t.componentStack);
						n = e;
						var d = t.blockedBoundary;
						e = e.aborted ? e.fatalError : i, u = Zn(n, e, u), vr(n, d, r, l, e, u);
					}
					t.replay = o, s.splice(c, 1);
					break;
				}
			}
			t.keyPath = a;
		} else if (o = t.treeContext, s = n.length, t.replay !== null && (c = t.replay.slots, typeof c == "object" && c)) {
			for (r = 0; r < s; r++) l = n[r], t.treeContext = Rt(o, s, r), d = c[r], typeof d == "number" ? (sr(e, t, d, l, r), delete c[r]) : gr(e, t, l, r);
			t.treeContext = o, t.keyPath = a;
		} else {
			for (c = 0; c < s; c++) r = n[c], t.treeContext = Rt(o, s, c), gr(e, t, r, c);
			t.treeContext = o, t.keyPath = a;
		}
	}
	function dr(e, t, n) {
		n.status = 5, n.rootSegmentID = e.nextSegmentId++;
		var r = n.tracked;
		if (r === null || (e = r.contentKeyPath, e === null)) throw Error(i(486));
		r = r.fallbackNode;
		var a = [], o = t.workingMap.get(e);
		return o === void 0 ? (n = [
			e[1],
			e[2],
			a,
			null,
			r,
			n.rootSegmentID
		], t.workingMap.set(e, n), Ur(n, e[0], t), n) : (o[4] = r, o[5] = n.rootSegmentID, o);
	}
	function fr(e, t, n, r) {
		r.status = 5;
		var a = n.keyPath, o = n.blockedBoundary;
		if (o === null) r.id = e.nextSegmentId++, t.rootSlots = r.id, e.completedRootSegment !== null && (e.completedRootSegment.status = 5);
		else {
			if (o !== null && o.status === 0) {
				var s = dr(e, t, o);
				if (o.tracked !== null && o.tracked.contentKeyPath === a && n.childIndex === -1) {
					r.id === -1 && (r.id = r.parentFlushed ? o.rootSegmentID : e.nextSegmentId++), s[3] = r.id;
					return;
				}
			}
			if (r.id === -1 && (r.id = r.parentFlushed && o !== null ? o.rootSegmentID : e.nextSegmentId++), n.childIndex === -1) a === null ? t.rootSlots = r.id : (n = t.workingMap.get(a), n === void 0 ? (n = [
				a[1],
				a[2],
				[],
				r.id
			], Ur(n, a[0], t)) : n[3] = r.id);
			else {
				if (a === null) {
					if (e = t.rootSlots, e === null) e = t.rootSlots = {};
					else if (typeof e == "number") throw Error(i(491));
				} else if (o = t.workingMap, s = o.get(a), s === void 0) e = {}, s = [
					a[1],
					a[2],
					[],
					e
				], o.set(a, s), Ur(s, a[0], t);
				else if (e = s[3], e === null) e = s[3] = {};
				else if (typeof e == "number") throw Error(i(491));
				e[n.childIndex] = r.id;
			}
		}
	}
	function pr(e, t) {
		e = e.trackedPostpones, e !== null && (t = t.tracked, t !== null && (t = t.contentKeyPath, t !== null && (e = e.workingMap.get(t), e !== void 0 && (e.length = 4, e[2] = [], e[3] = null))));
	}
	function mr(e, t, n) {
		return Kn(e, n, t.replay, t.node, t.childIndex, t.blockedBoundary, t.hoistableState, t.abortSet, t.keyPath, t.formatContext, t.context, t.treeContext, t.row, t.componentStack);
	}
	function hr(e, t, n) {
		var r = t.blockedSegment, i = qn(e, r.chunks.length, null, t.formatContext, r.lastPushedText, !0);
		return r.children.push(i), r.lastPushedText = !1, Gn(e, n, t.node, t.childIndex, t.blockedBoundary, i, t.blockedPreamble, t.hoistableState, t.abortSet, t.keyPath, t.formatContext, t.context, t.treeContext, t.row, t.componentStack);
	}
	function gr(e, t, n, r) {
		var i = t.formatContext, a = t.context, o = t.keyPath, s = t.treeContext, c = t.componentStack, l = t.blockedSegment;
		if (l === null) {
			l = t.replay;
			try {
				return cr(e, t, n, r);
			} catch (u) {
				if (vn(), n = u === Ut ? Kt() : u, !e.aborted && typeof n == "object" && n) {
					if (typeof n.then == "function") {
						r = u === Ut ? _n() : null, e = mr(e, t, r).ping, n.then(e.resolve, e.reject), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, t.replay = l, X(a);
						return;
					}
					if (n.message === "Maximum call stack size exceeded") {
						n = u === Ut ? _n() : null, n = mr(e, t, n), e.pingedTasks.push(n), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, t.replay = l, X(a);
						return;
					}
				}
			}
		} else {
			var u = l.children.length, d = l.chunks.length;
			try {
				return cr(e, t, n, r);
			} catch (r) {
				if (vn(), l.children.length = u, l.chunks.length = d, n = r === Ut ? Kt() : r, !e.aborted && typeof n == "object" && n) {
					if (typeof n.then == "function") {
						l = n, n = r === Ut ? _n() : null, e = hr(e, t, n).ping, l.then(e.resolve, e.reject), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, X(a);
						return;
					}
					if (n.message === "Maximum call stack size exceeded") {
						l = r === Ut ? _n() : null, l = hr(e, t, l), e.pingedTasks.push(l), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, X(a);
						return;
					}
				}
			}
		}
		throw t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, X(a), n;
	}
	function _r(e) {
		var t = e.blockedBoundary, n = e.blockedSegment;
		n !== null && (n.status = 3, Tr(this, t, e.row, n));
	}
	function vr(e, t, n, r, a, o) {
		for (var s = 0; s < n.length; s++) {
			var c = n[s];
			if (c.length === 4) vr(e, t, c[2], c[3], a, o);
			else {
				c = c[5];
				var l = e, u = o, d = Wn(l, null, /* @__PURE__ */ new Set(), null, !1);
				d.parentFlushed = !0, d.rootSegmentID = c, d.status = 4, d.errorDigest = u, d.parentFlushed && l.clientRenderedBoundaries.push(d);
			}
		}
		if (n.length = 0, r !== null) {
			if (t === null) throw Error(i(487));
			if (t.status !== 4 && (t.status = 4, t.errorDigest = o, t.parentFlushed && e.clientRenderedBoundaries.push(t)), typeof r == "object") for (var f in r) delete r[f];
		}
	}
	function yr(e, t) {
		if (e !== t.currentTask) {
			var n = e.blockedBoundary;
			e = e.blockedSegment, e !== null && (e.status = 3), n !== null && n.fallbackAbortableTasks.forEach(function(e) {
				return yr(e, t);
			});
		}
	}
	function br(e, t, n) {
		if (e !== t.currentTask) {
			var r = e.blockedBoundary, i = e.blockedSegment;
			if (i === null || i.status === 3) {
				var a = Xn(e.componentStack), o = un(n);
				if (r === null) {
					if (r = e.replay, r === null) {
						o || t.trackedPostpones === null || i === null ? o ? (e = dn(n), Zn(t, e, a), t.status !== 12 && t.status !== 13 && Qn(t, e)) : (Zn(t, n, a), t.status !== 12 && t.status !== 13 && Qn(t, n)) : (r = t.trackedPostpones, Zn(t, n, a), fr(t, r, e, i), Tr(t, null, e.row, i));
						return;
					}
					t.status !== 12 && t.status !== 13 && (r.pendingTasks--, r.pendingTasks === 0 && 0 < r.nodes.length && (a = Zn(t, n, a), vr(t, null, r.nodes, r.slots, n, a)), t.pendingRootTasks--, t.pendingRootTasks === 0 && Sr(t));
				} else {
					var s = t.trackedPostpones;
					if (r.status !== 4) {
						if (!o && s !== null && i !== null) return Zn(t, n, a), fr(t, s, e, i), r.fallbackAbortableTasks.forEach(function(e) {
							return br(e, t, n);
						}), r.fallbackAbortableTasks.clear(), Tr(t, r, e.row, i);
						r.status = 4, a = Zn(t, n, a), r.errorDigest = a, pr(t, r), r.parentFlushed && t.clientRenderedBoundaries.push(r);
					}
					r.pendingTasks--, a = r.row, a !== null && --a.pendingTasks === 0 && $n(t, a), r.fallbackAbortableTasks.forEach(function(e) {
						return br(e, t, n);
					}), r.fallbackAbortableTasks.clear();
				}
				e = e.row, e !== null && --e.pendingTasks === 0 && $n(t, e), t.allPendingTasks--, t.allPendingTasks === 0 && Cr(t);
			}
		}
	}
	function xr(e, t) {
		try {
			var n = e.renderState, r = n.onHeaders;
			if (r) {
				var i = n.headers;
				if (i) {
					n.headers = null;
					var a = i.preconnects;
					if (i.fontPreloads && (a && (a += ", "), a += i.fontPreloads), i.highImagePreloads && (a && (a += ", "), a += i.highImagePreloads), !t) {
						var o = n.styles.values(), s = o.next();
						e: for (; 0 < i.remainingCapacity && !s.done; s = o.next()) for (var c = s.value.sheets.values(), l = c.next(); 0 < i.remainingCapacity && !l.done; l = c.next()) {
							var u = l.value, d = u.props, f = d.href, p = u.props, m = gt(p.href, "style", {
								crossOrigin: p.crossOrigin,
								integrity: p.integrity,
								nonce: p.nonce,
								type: p.type,
								fetchPriority: p.fetchPriority,
								referrerPolicy: p.referrerPolicy,
								media: p.media
							});
							if (0 <= (i.remainingCapacity -= m.length + 2)) n.resets.style[f] = ue, a && (a += ", "), a += m, n.resets.style[f] = typeof d.crossOrigin == "string" || typeof d.integrity == "string" ? [d.crossOrigin, d.integrity] : ue;
							else break e;
						}
					}
					r(a ? { Link: a } : {});
				}
			}
		} catch (t) {
			Zn(e, t, {});
		}
	}
	function Sr(e) {
		e.trackedPostpones === null && xr(e, !0), e.trackedPostpones === null && kr(e), e = e.onShellReady, e();
	}
	function Cr(e) {
		xr(e, e.trackedPostpones === null || e.completedRootSegment === null || e.completedRootSegment.status !== 5), kr(e), e = e.onAllReady, e();
	}
	function wr(e, t) {
		if (t.chunks.length === 0 && t.children.length === 1 && t.children[0].boundary === null && t.children[0].id === -1) {
			var n = t.children[0];
			n.id = t.id, n.parentFlushed = !0, n.status !== 1 && n.status !== 3 && n.status !== 4 || wr(e, n);
		} else e.completedSegments.push(t);
	}
	function Tr(e, t, n, r) {
		if (n !== null && (--n.pendingTasks === 0 ? $n(e, n) : n.together && tr(e, n)), e.allPendingTasks--, t === null) {
			if (r !== null && r.parentFlushed) {
				if (e.completedRootSegment !== null) throw Error(i(389));
				e.completedRootSegment = r;
			}
			e.pendingRootTasks--, e.pendingRootTasks === 0 && Sr(e);
		} else if (t.pendingTasks--, t.status !== 4) {
			if (t.pendingTasks === 0) {
				if (t.status === 0 && (t.status = 1), r !== null && r.parentFlushed && (r.status === 1 || r.status === 3) && wr(t, r), t.parentFlushed && e.completedBoundaries.push(t), t.status === 1) n = t.row, n !== null && Ct(n.hoistables, t.contentState), Rn(e, t) || (e.allPendingTasks++, t.fallbackAbortableTasks.forEach(_r, e), t.fallbackAbortableTasks.clear(), n !== null && --n.pendingTasks === 0 && $n(e, n), e.allPendingTasks--), e.pendingRootTasks === 0 && e.trackedPostpones === null && t.preamble !== null && kr(e);
				else if (t.status === 5 && (t = t.row, t !== null)) {
					if (e.trackedPostpones !== null) {
						n = e.trackedPostpones;
						var a = t.next;
						if (a !== null && (r = a.boundaries, r !== null)) for (a.boundaries = null, a = 0; a < r.length; a++) {
							var o = r[a];
							dr(e, n, o), Tr(e, o, null, null);
						}
					}
					e.allPendingTasks++, --t.pendingTasks === 0 && $n(e, t), e.allPendingTasks--;
				}
			} else r === null || !r.parentFlushed || r.status !== 1 && r.status !== 3 || (wr(t, r), t.completedSegments.length === 1 && t.parentFlushed && e.partialBoundaries.push(t)), t = t.row, t !== null && t.together && tr(e, t);
		}
		e.allPendingTasks === 0 && Cr(e);
	}
	function Er(e) {
		if (!(e.aborted || 11 < e.status)) {
			var t = J, n = F.H;
			F.H = kn;
			var r = F.A;
			F.A = jn;
			var a = Hn;
			Hn = e;
			var o = An;
			An = e.resumableState;
			try {
				for (var s = e.pingedTasks, c = 0; c < s.length; c++) {
					var l = s[c], u = e, d = l.blockedSegment;
					if (d === null) {
						e: if (l.replay.pendingTasks !== 0) {
							var f = u.currentTask;
							u.currentTask = l, X(l.context);
							var p = l.node;
							try {
								if (typeof l.replay.slots == "number" ? sr(u, l, l.replay.slots, l.node, l.childIndex) : lr(u, l), l.replay.pendingTasks === 1 && 0 < l.replay.nodes.length) throw Error(i(488));
								l.replay.pendingTasks--, l.abortSet.delete(l), Tr(u, l.blockedBoundary, l.row, null);
							} catch (e) {
								vn();
								var m = e === Ut ? Kt() : e;
								if (u.aborted) {
									e === Ut && (l.thenableState = _n()), u.currentTask = f;
									var h = u;
									yr(l, h), l.abortSet.delete(l), br(l, h, h.fatalError);
								} else {
									if (typeof m == "object" && m) {
										if (typeof m.then == "function") {
											var g = l.ping;
											m.then(g.resolve, g.reject), l.thenableState = e === Ut ? _n() : null;
											break e;
										}
										if (m.message === "Maximum call stack size exceeded" && l.node !== p) {
											l.thenableState = null, u.pingedTasks.push(l);
											break e;
										}
									}
									l.replay.pendingTasks--, l.abortSet.delete(l);
									var _ = Xn(l.componentStack);
									h = u;
									var v = l.blockedBoundary, y = u.aborted ? u.fatalError : m, b = l.replay.nodes, x = l.replay.slots, S = Zn(h, y, _);
									vr(h, v, b, x, y, S), u.pendingRootTasks--, u.pendingRootTasks === 0 && Sr(u), u.allPendingTasks--, u.allPendingTasks === 0 && Cr(u);
								}
							} finally {
								u.currentTask = f;
							}
						}
					} else e: if (h = d, h.status === 0) {
						var ee = u.currentTask;
						u.currentTask = l, X(l.context);
						var te = h.children.length, C = h.chunks.length, w = l.node;
						try {
							lr(u, l), Et(h.chunks, u.renderState, h.lastPushedText, h.textEmbedded), l.abortSet.delete(l), h.status = 1, Tr(u, l.blockedBoundary, l.row, h);
						} catch (e) {
							vn(), h.children.length = te, h.chunks.length = C;
							var T = e === Ut ? Kt() : e;
							if (u.aborted) e === Ut && (l.thenableState = _n()), u.currentTask = ee, h = u, yr(l, h), l.abortSet.delete(l), br(l, h, h.fatalError);
							else {
								if (typeof T == "object" && T) {
									if (typeof T.then == "function") {
										h.status = 0, l.thenableState = e === Ut ? _n() : null;
										var E = l.ping;
										T.then(E.resolve, E.reject);
										break e;
									}
									if (T.message === "Maximum call stack size exceeded" && l.node !== w) {
										h.status = 0, l.thenableState = null, u.pingedTasks.push(l);
										break e;
									}
								}
								var D = Xn(l.componentStack);
								l.abortSet.delete(l), h.status = 4;
								var O = l.blockedBoundary, k = l.row;
								if (k !== null && --k.pendingTasks === 0 && $n(u, k), u.allPendingTasks--, O === null) {
									if (un(T)) {
										var ne = dn(T);
										Zn(u, ne, D), Qn(u, ne);
									} else Zn(u, T, D), Qn(u, T);
								} else {
									var A = Zn(u, T, D);
									if (O.pendingTasks--, O.status !== 4) {
										O.status = 4, O.errorDigest = A, pr(u, O);
										var re = O.row;
										re !== null && (u.allPendingTasks++, --re.pendingTasks === 0 && $n(u, re), u.allPendingTasks--), O.parentFlushed && u.clientRenderedBoundaries.push(O), u.pendingRootTasks === 0 && u.trackedPostpones === null && O.preamble !== null && kr(u);
									}
									u.allPendingTasks === 0 && Cr(u);
								}
							}
						} finally {
							u.currentTask = ee;
						}
					}
				}
				s.splice(0, c), e.destination !== null && Lr(e, e.destination);
			} catch (t) {
				Zn(e, t, {}), Qn(e, t);
			} finally {
				An = o, F.H = n, F.A = r, n === kn && X(t), Hn = a;
			}
		}
	}
	function Dr(e, t, n) {
		t.preambleChildren.length && n.push(t.preambleChildren);
		for (var r = !1, i = 0; i < t.children.length; i++) r = Or(e, t.children[i], n) || r;
		return r;
	}
	function Or(e, t, n) {
		var r = t.boundary;
		if (r === null) return Dr(e, t, n);
		var a = r.preamble;
		if (a === null) return !1;
		switch (r.status) {
			case 1:
				if (Ue(e.renderState, a.content), e.byteSize += r.byteSize, t = r.completedSegments[0], !t) throw Error(i(391));
				return Dr(e, t, n);
			case 5: if (e.trackedPostpones !== null) return !0;
			case 4: if (t.status === 1) return Ue(e.renderState, a.fallback), Dr(e, t, n);
			default: return !0;
		}
	}
	function kr(e) {
		if (e.completedRootSegment && e.completedPreambleSegments === null) {
			var t = [], n = e.byteSize, r = Or(e, e.completedRootSegment, t), i = e.renderState.preamble;
			!1 === r || i.headChunks && i.bodyChunks ? e.completedPreambleSegments = t : e.byteSize = n;
		}
	}
	function Ar(e, t, n, r) {
		switch (n.parentFlushed = !0, n.status) {
			case 0: n.id = e.nextSegmentId++;
			case 5: return r = n.id, n.lastPushedText = !1, n.textEmbedded = !1, e = e.renderState, t.push("<template id=\""), t.push(e.placeholderPrefix), e = r.toString(16), t.push(e), t.push("\"></template>");
			case 1:
				n.status = 2;
				var a = !0, o = n.chunks, s = 0;
				n = n.children;
				for (var c = 0; c < n.length; c++) {
					for (a = n[c]; s < a.index; s++) t.push(o[s]);
					a = Mr(e, t, a, r);
				}
				for (; s < o.length - 1; s++) t.push(o[s]);
				return s < o.length && (a = t.push(o[s])), a;
			case 3: return !0;
			default: throw Error(i(390));
		}
	}
	var jr = 0;
	function Mr(e, t, n, r) {
		var a = n.boundary;
		if (a === null) return Ar(e, t, n, r);
		if (n.boundary = null, a.parentFlushed = !0, a.status === 4) {
			var o = a.row;
			return o !== null && --o.pendingTasks === 0 && $n(e, o), e.renderState.generateStaticMarkup || (a = a.errorDigest, t.push("<!--$!-->"), t.push("<template"), a != null && (t.push(" data-dgst=\""), a = M(a), t.push(a), t.push("\"")), t.push("></template>")), Ar(e, t, n, r), e = e.renderState.generateStaticMarkup ? !0 : t.push("<!--/$-->"), e;
		}
		if (a.status !== 1) return a.status === 0 && (a.rootSegmentID = e.nextSegmentId++), 0 < a.completedSegments.length && e.partialBoundaries.push(a), Ge(t, e.renderState, a.rootSegmentID), r && Ct(r, a.fallbackState), Ar(e, t, n, r), t.push("<!--/$-->");
		if (!Ir && Rn(e, a) && (jr + a.byteSize > e.progressiveChunkSize || a.defer)) return a.rootSegmentID = e.nextSegmentId++, e.completedBoundaries.push(a), Ge(t, e.renderState, a.rootSegmentID), Ar(e, t, n, r), t.push("<!--/$-->");
		if (jr += a.byteSize, r && Ct(r, a.contentState), n = a.row, n !== null && Rn(e, a) && --n.pendingTasks === 0 && $n(e, n), e.renderState.generateStaticMarkup || t.push("<!--$-->"), n = a.completedSegments, n.length !== 1) throw Error(i(391));
		return Mr(e, t, n[0], r), e = e.renderState.generateStaticMarkup ? !0 : t.push("<!--/$-->"), e;
	}
	function Nr(e, t, n, r) {
		return Ke(t, e.renderState, n.parentFormatContext, n.id), Mr(e, t, n, r), qe(t, n.parentFormatContext);
	}
	function Pr(e, t, n) {
		jr = n.byteSize;
		for (var r = n.completedSegments, i = 0; i < r.length; i++) Fr(e, t, n, r[i]);
		r.length = 0, r = n.row, r !== null && Rn(e, n) && --r.pendingTasks === 0 && $n(e, r), G(t, n.contentState, e.renderState), r = e.resumableState, e = e.renderState, i = n.rootSegmentID, n = n.contentState;
		var a = e.stylesToHoist, o = !!(r.instructions & 128);
		return e.stylesToHoist = !1, t.push(e.startInlineScript), t.push(">"), a ? (!(r.instructions & 4) && (r.instructions |= 4, t.push("$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data=\"$!\",a=a.dataset,null!=c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};")), !(r.instructions & 2) && (r.instructions |= 2, t.push("$RB=[];$RV=function(a){$RT=performance.now();for(var b=0;b<a.length;b+=2){var c=a[b],e=a[b+1];null!==e.parentNode&&e.parentNode.removeChild(e);var f=c.parentNode;if(f){var g=c.previousSibling,h=0;do{if(c&&8===c.nodeType){var d=c.data;if(\"/$\"===d||\"/&\"===d)if(0===h)break;else h--;else\"$\"!==d&&\"$?\"!==d&&\"$~\"!==d&&\"$!\"!==d&&\"&\"!==d||h++}d=c.nextSibling;f.removeChild(c);c=d}while(c);for(;e.firstChild;)f.insertBefore(e.firstChild,c);g.data=\"$\";g._reactRetry&&requestAnimationFrame(g._reactRetry)}}a.length=0};\n$RC=function(a,b){if(b=document.getElementById(b))(a=document.getElementById(a))?(a.previousSibling.data=\"$~\",$RB.push(a,b),2===$RB.length&&(\"number\"!==typeof $RT?requestAnimationFrame($RV.bind(null,$RB)):(a=performance.now(),setTimeout($RV.bind(null,$RB),2300>a&&2E3<a?2300-a:$RT+300-a)))):b.parentNode.removeChild(b)};")), o && !(r.instructions & 256) && (r.instructions |= 256, t.push("$RV=function(B,g){function h(a,c){var e=a.getAttribute(c);e&&(c=a.style,l.push(a,c.viewTransitionName,c.viewTransitionClass),\"auto\"!==e&&(c.viewTransitionClass=e),(a=a.getAttribute(\"vt-name\"))||(a=\"_T_\"+N++ +\"_\"),a=CSS.escape(a)!==a?\"r-\"+btoa(a).replace(/=/g,\"\"):a,c.viewTransitionName=a,C=!0)}var C=!1,N=0,l=[];try{var f=document.__reactViewTransition;if(f){f.finished.finally($RV.bind(null,g));return}var m=new Map;for(f=1;f<g.length;f+=2)for(var k=g[f].querySelectorAll(\"[vt-share]\"),d=0;d<k.length;d++){var b=k[d];m.set(b.getAttribute(\"vt-name\"),b)}var u=[];for(k=0;k<g.length;k+=2){var D=g[k],x=D.parentNode;if(x){var v=x.getBoundingClientRect();if(v.left||v.top||v.width||v.height){b=D;for(f=0;b;){if(8===b.nodeType){var t=b.data;if(\"/$\"===t)if(0===f)break;else f--;else\"$\"!==t&&\"$?\"!==t&&\"$~\"!==t&&\"$!\"!==t||f++}else if(1===b.nodeType){d=b;var E=d.getAttribute(\"vt-name\"),y=m.get(E);h(d,y?\"vt-share\":\"vt-exit\");y&&(h(y,\"vt-share\"),m.set(E,null));for(var F=d.querySelectorAll(\"[vt-share]\"),\nz=0;z<F.length;z++){var G=F[z],H=G.getAttribute(\"vt-name\"),I=m.get(H);I&&(h(G,\"vt-share\"),h(I,\"vt-share\"),m.set(H,null))}var J=d.querySelectorAll(\"[vt-parent-exit]\");for(d=0;d<J.length;d++)h(J[d],\"vt-parent-exit\")}b=b.nextSibling}for(var K=g[k+1],n=K.firstElementChild;n;){null!==m.get(n.getAttribute(\"vt-name\"))&&h(n,\"vt-enter\");var L=n.querySelectorAll(\"[vt-parent-enter]\");for(b=0;b<L.length;b++)h(L[b],\"vt-parent-enter\");n=n.nextElementSibling}b=x;do for(var p=b.firstElementChild;p;){var M=p.getAttribute(\"vt-update\");\nM&&\"none\"!==M&&!l.includes(p)&&h(p,\"vt-update\");p=p.nextElementSibling}while((b=b.parentNode)&&1===b.nodeType&&\"none\"!==b.getAttribute(\"vt-update\"));u.push.apply(u,K.querySelectorAll('img[src]:not([loading=\"lazy\"])'))}}}if(C){var A=document.__reactViewTransition=document.startViewTransition({update:function(){B(g);for(var a=[document.documentElement.clientHeight,document.fonts.ready],c={},e=0;e<u.length;c={g:c.g},e++)if(c.g=u[e],!c.g.complete){var q=c.g.getBoundingClientRect();0<q.bottom&&0<q.right&&\nq.top<window.innerHeight&&q.left<window.innerWidth&&(q=new Promise(function(w){return function(r){w.g.addEventListener(\"load\",r);w.g.addEventListener(\"error\",r)}}(c)),a.push(q))}return Promise.race([Promise.all(a),new Promise(function(w){var r=performance.now();setTimeout(w,2300>r&&2E3<r?2300-r:500)})])},types:[]});A.ready.finally(function(){for(var a=l.length-3;0<=a;a-=3){var c=l[a],e=c.style;e.viewTransitionName=l[a+1];e.viewTransitionClass=l[a+1];\"\"===c.getAttribute(\"style\")&&c.removeAttribute(\"style\")}});\nA.finished.finally(function(){document.__reactViewTransition===A&&(document.__reactViewTransition=null)});$RB=[];return}}catch(a){}B(g)}.bind(null,$RV);")), r.instructions & 8 ? t.push("$RR(\"") : (r.instructions |= 8, t.push("$RM=new Map;$RR=function(n,w,p){function u(q){this._p=null;q()}for(var r=new Map,t=document,h,b,e=t.querySelectorAll(\"link[data-precedence],style[data-precedence]\"),v=[],k=0;b=e[k++];)\"not all\"===b.getAttribute(\"media\")?v.push(b):(\"LINK\"===b.tagName&&$RM.set(b.getAttribute(\"href\"),b),r.set(b.dataset.precedence,h=b));e=0;b=[];var l,a;for(k=!0;;){if(k){var f=p[e++];if(!f){k=!1;e=0;continue}var c=!1,m=0;var d=f[m++];if(a=$RM.get(d)){var g=a._p;c=!0}else{a=t.createElement(\"link\");a.href=d;a.rel=\n\"stylesheet\";for(a.dataset.precedence=l=f[m++];g=f[m++];)a.setAttribute(g,f[m++]);g=a._p=new Promise(function(q,x){a.onload=u.bind(a,q);a.onerror=u.bind(a,x)});$RM.set(d,a)}d=a.getAttribute(\"media\");!g||d&&!matchMedia(d).matches||b.push(g);if(c)continue}else{a=v[e++];if(!a)break;l=a.getAttribute(\"data-precedence\");a.removeAttribute(\"media\")}c=r.get(l)||h;c===h&&(h=a);r.set(l,a);c?c.parentNode.insertBefore(a,c.nextSibling):(c=t.head,c.insertBefore(a,c.firstChild))}if(p=document.getElementById(n))p.previousSibling.data=\n\"$~\";Promise.all(b).then($RC.bind(null,n,w),$RX.bind(null,n,\"CSS failed to load\"))};$RR(\""))) : (!(r.instructions & 2) && (r.instructions |= 2, t.push("$RB=[];$RV=function(a){$RT=performance.now();for(var b=0;b<a.length;b+=2){var c=a[b],e=a[b+1];null!==e.parentNode&&e.parentNode.removeChild(e);var f=c.parentNode;if(f){var g=c.previousSibling,h=0;do{if(c&&8===c.nodeType){var d=c.data;if(\"/$\"===d||\"/&\"===d)if(0===h)break;else h--;else\"$\"!==d&&\"$?\"!==d&&\"$~\"!==d&&\"$!\"!==d&&\"&\"!==d||h++}d=c.nextSibling;f.removeChild(c);c=d}while(c);for(;e.firstChild;)f.insertBefore(e.firstChild,c);g.data=\"$\";g._reactRetry&&requestAnimationFrame(g._reactRetry)}}a.length=0};\n$RC=function(a,b){if(b=document.getElementById(b))(a=document.getElementById(a))?(a.previousSibling.data=\"$~\",$RB.push(a,b),2===$RB.length&&(\"number\"!==typeof $RT?requestAnimationFrame($RV.bind(null,$RB)):(a=performance.now(),setTimeout($RV.bind(null,$RB),2300>a&&2E3<a?2300-a:$RT+300-a)))):b.parentNode.removeChild(b)};")), o && !(r.instructions & 256) && (r.instructions |= 256, t.push("$RV=function(B,g){function h(a,c){var e=a.getAttribute(c);e&&(c=a.style,l.push(a,c.viewTransitionName,c.viewTransitionClass),\"auto\"!==e&&(c.viewTransitionClass=e),(a=a.getAttribute(\"vt-name\"))||(a=\"_T_\"+N++ +\"_\"),a=CSS.escape(a)!==a?\"r-\"+btoa(a).replace(/=/g,\"\"):a,c.viewTransitionName=a,C=!0)}var C=!1,N=0,l=[];try{var f=document.__reactViewTransition;if(f){f.finished.finally($RV.bind(null,g));return}var m=new Map;for(f=1;f<g.length;f+=2)for(var k=g[f].querySelectorAll(\"[vt-share]\"),d=0;d<k.length;d++){var b=k[d];m.set(b.getAttribute(\"vt-name\"),b)}var u=[];for(k=0;k<g.length;k+=2){var D=g[k],x=D.parentNode;if(x){var v=x.getBoundingClientRect();if(v.left||v.top||v.width||v.height){b=D;for(f=0;b;){if(8===b.nodeType){var t=b.data;if(\"/$\"===t)if(0===f)break;else f--;else\"$\"!==t&&\"$?\"!==t&&\"$~\"!==t&&\"$!\"!==t||f++}else if(1===b.nodeType){d=b;var E=d.getAttribute(\"vt-name\"),y=m.get(E);h(d,y?\"vt-share\":\"vt-exit\");y&&(h(y,\"vt-share\"),m.set(E,null));for(var F=d.querySelectorAll(\"[vt-share]\"),\nz=0;z<F.length;z++){var G=F[z],H=G.getAttribute(\"vt-name\"),I=m.get(H);I&&(h(G,\"vt-share\"),h(I,\"vt-share\"),m.set(H,null))}var J=d.querySelectorAll(\"[vt-parent-exit]\");for(d=0;d<J.length;d++)h(J[d],\"vt-parent-exit\")}b=b.nextSibling}for(var K=g[k+1],n=K.firstElementChild;n;){null!==m.get(n.getAttribute(\"vt-name\"))&&h(n,\"vt-enter\");var L=n.querySelectorAll(\"[vt-parent-enter]\");for(b=0;b<L.length;b++)h(L[b],\"vt-parent-enter\");n=n.nextElementSibling}b=x;do for(var p=b.firstElementChild;p;){var M=p.getAttribute(\"vt-update\");\nM&&\"none\"!==M&&!l.includes(p)&&h(p,\"vt-update\");p=p.nextElementSibling}while((b=b.parentNode)&&1===b.nodeType&&\"none\"!==b.getAttribute(\"vt-update\"));u.push.apply(u,K.querySelectorAll('img[src]:not([loading=\"lazy\"])'))}}}if(C){var A=document.__reactViewTransition=document.startViewTransition({update:function(){B(g);for(var a=[document.documentElement.clientHeight,document.fonts.ready],c={},e=0;e<u.length;c={g:c.g},e++)if(c.g=u[e],!c.g.complete){var q=c.g.getBoundingClientRect();0<q.bottom&&0<q.right&&\nq.top<window.innerHeight&&q.left<window.innerWidth&&(q=new Promise(function(w){return function(r){w.g.addEventListener(\"load\",r);w.g.addEventListener(\"error\",r)}}(c)),a.push(q))}return Promise.race([Promise.all(a),new Promise(function(w){var r=performance.now();setTimeout(w,2300>r&&2E3<r?2300-r:500)})])},types:[]});A.ready.finally(function(){for(var a=l.length-3;0<=a;a-=3){var c=l[a],e=c.style;e.viewTransitionName=l[a+1];e.viewTransitionClass=l[a+1];\"\"===c.getAttribute(\"style\")&&c.removeAttribute(\"style\")}});\nA.finished.finally(function(){document.__reactViewTransition===A&&(document.__reactViewTransition=null)});$RB=[];return}}catch(a){}B(g)}.bind(null,$RV);")), t.push("$RC(\"")), r = i.toString(16), t.push(e.boundaryPrefix), t.push(r), t.push("\",\""), t.push(e.segmentPrefix), t.push(r), a ? (t.push("\","), ot(t, n)) : t.push("\""), n = t.push(")<\/script>"), We(t, e) && n;
	}
	function Fr(e, t, n, r) {
		if (r.status === 2) return !0;
		var a = n.contentState, o = r.id;
		if (o === -1) {
			if ((r.id = n.rootSegmentID) === -1) throw Error(i(392));
			return Nr(e, t, r, a);
		}
		return o === n.rootSegmentID ? Nr(e, t, r, a) : (Nr(e, t, r, a), n = e.resumableState, e = e.renderState, t.push(e.startInlineScript), t.push(">"), n.instructions & 1 ? t.push("$RS(\"") : (n.instructions |= 1, t.push("$RS=function(a,b){a=document.getElementById(a);b=document.getElementById(b);for(a.parentNode.removeChild(a);a.firstChild;)b.parentNode.insertBefore(a.firstChild,b);b.parentNode.removeChild(b)};$RS(\"")), t.push(e.segmentPrefix), o = o.toString(16), t.push(o), t.push("\",\""), t.push(e.placeholderPrefix), t.push(o), t = t.push("\")<\/script>"), t);
	}
	var Ir = !1;
	function Lr(e, t) {
		try {
			if (!(0 < e.pendingRootTasks)) {
				var n, r = e.completedRootSegment;
				if (r !== null) {
					if (r.status === 5) return;
					var i = e.completedPreambleSegments;
					if (i === null) return;
					jr = e.byteSize;
					var a = e.resumableState, o = e.renderState, s = o.preamble, c = s.htmlChunks, l = s.headChunks, u;
					if (c) {
						for (u = 0; u < c.length; u++) t.push(c[u]);
						if (l) for (u = 0; u < l.length; u++) t.push(l[u]);
						else {
							var d = H("head");
							t.push(d), t.push(">");
						}
					} else if (l) for (u = 0; u < l.length; u++) t.push(l[u]);
					var f = o.charsetChunks;
					for (u = 0; u < f.length; u++) t.push(f[u]);
					f.length = 0, o.preconnects.forEach(et, t), o.preconnects.clear();
					var p = o.viewportChunks;
					for (u = 0; u < p.length; u++) t.push(p[u]);
					p.length = 0, o.fontPreloads.forEach(et, t), o.fontPreloads.clear(), o.highImagePreloads.forEach(et, t), o.highImagePreloads.clear(), de = o, o.styles.forEach(nt, t), de = null;
					var m = o.importMapChunks;
					for (u = 0; u < m.length; u++) t.push(m[u]);
					m.length = 0, o.bootstrapScripts.forEach(et, t), o.scripts.forEach(et, t), o.scripts.clear(), o.bulkPreloads.forEach(et, t), o.bulkPreloads.clear(), a.instructions |= 32;
					var h = o.hoistableChunks;
					for (u = 0; u < h.length; u++) t.push(h[u]);
					for (a = h.length = 0; a < i.length; a++) {
						var g = i[a];
						for (o = 0; o < g.length; o++) Mr(e, t, g[o], null);
					}
					var _ = e.renderState.preamble, v = _.headChunks;
					if (_.htmlChunks || v) {
						var y = He("head");
						t.push(y);
					}
					var b = _.bodyChunks;
					if (b) for (i = 0; i < b.length; i++) t.push(b[i]);
					Mr(e, t, r, null), e.completedRootSegment = null;
					var x = e.renderState;
					if (e.allPendingTasks !== 0 || e.clientRenderedBoundaries.length !== 0 || e.completedBoundaries.length !== 0 || e.trackedPostpones !== null && (e.trackedPostpones.rootNodes.length !== 0 || e.trackedPostpones.rootSlots !== null)) {
						var S = e.resumableState;
						if (!(S.instructions & 64)) {
							if (S.instructions |= 64, t.push(x.startInlineScript), !(S.instructions & 32)) {
								S.instructions |= 32;
								var ee = "_" + S.idPrefix + "R_";
								t.push(" id=\"");
								var te = M(ee);
								t.push(te), t.push("\"");
							}
							t.push(">"), t.push("requestAnimationFrame(function(){$RT=performance.now()});"), t.push("<\/script>");
						}
					}
					We(t, x);
				}
				var C = e.renderState;
				r = 0;
				var w = C.viewportChunks;
				for (r = 0; r < w.length; r++) t.push(w[r]);
				w.length = 0, C.preconnects.forEach(et, t), C.preconnects.clear(), C.fontPreloads.forEach(et, t), C.fontPreloads.clear(), C.highImagePreloads.forEach(et, t), C.highImagePreloads.clear(), C.styles.forEach(it, t), C.scripts.forEach(et, t), C.scripts.clear(), C.bulkPreloads.forEach(et, t), C.bulkPreloads.clear();
				var T = C.hoistableChunks;
				for (r = 0; r < T.length; r++) t.push(T[r]);
				T.length = 0;
				var E = e.clientRenderedBoundaries;
				for (n = 0; n < E.length; n++) {
					var D = E[n];
					C = t;
					var O = e.resumableState, k = e.renderState, ne = D.rootSegmentID, A = D.errorDigest;
					C.push(k.startInlineScript), C.push(">"), O.instructions & 4 ? C.push("$RX(\"") : (O.instructions |= 4, C.push("$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data=\"$!\",a=a.dataset,null!=c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};;$RX(\"")), C.push(k.boundaryPrefix);
					var re = ne.toString(16);
					if (C.push(re), C.push("\""), A != null) {
						if (C.push(","), A == null) C.push("null");
						else {
							var ie = Je(A);
							C.push(ie);
						}
					}
					var ae = C.push(")<\/script>");
					if (!ae) {
						e.destination = null, n++, E.splice(0, n);
						return;
					}
				}
				E.splice(0, n);
				var j = e.completedBoundaries;
				for (n = 0; n < j.length; n++) if (!Pr(e, t, j[n])) {
					e.destination = null, n++, j.splice(0, n);
					return;
				}
				j.splice(0, n), Ir = !0;
				var N = e.partialBoundaries;
				for (n = 0; n < N.length; n++) {
					var P = N[n];
					e: {
						E = e, D = t, jr = P.byteSize;
						var oe = P.completedSegments;
						for (ae = 0; ae < oe.length; ae++) if (!Fr(E, D, P, oe[ae])) {
							ae++, oe.splice(0, ae);
							var se = !1;
							break e;
						}
						oe.splice(0, ae);
						var F = P.row;
						F !== null && F.together && P.pendingTasks === 1 && (F.pendingTasks === 1 ? er(E, F, F.hoistables) : F.pendingTasks--), se = G(D, P.contentState, E.renderState);
					}
					if (!se) {
						e.destination = null, n++, N.splice(0, n);
						return;
					}
				}
				N.splice(0, n), Ir = !1;
				var I = e.completedBoundaries;
				for (n = 0; n < I.length; n++) if (!Pr(e, t, I[n])) {
					e.destination = null, n++, I.splice(0, n);
					return;
				}
				I.splice(0, n);
			}
		} finally {
			Ir = !1, n = e.postponedState, n !== null && (n.nextSegmentId = e.nextSegmentId), e.allPendingTasks === 0 && e.clientRenderedBoundaries.length === 0 && e.completedBoundaries.length === 0 && (e.flushScheduled = !1, n = e.resumableState, n.hasBody && (N = He("body"), t.push(N)), n.hasHtml && (n = He("html"), t.push(n)), Vr(e), e.status = 13, t.push(null), e.destination = null);
		}
	}
	function Rr(e) {
		if (!1 === e.flushScheduled && e.pingedTasks.length === 0 && e.destination !== null) {
			e.flushScheduled = !0;
			var t = e.destination;
			t ? Lr(e, t) : e.flushScheduled = !1;
		}
	}
	function zr(e, t) {
		if (e.status === 12) e.status = 13, e = e.fatalError, un(e) && (e = dn(e)), t.destroy(e);
		else if (e.status !== 13 && e.destination === null) {
			e.destination = t;
			try {
				Lr(e, t);
			} catch (t) {
				Zn(e, t, {}), Qn(e, t);
			}
		}
	}
	function Br(e, t) {
		try {
			if (0 < t.size) {
				var n = e.fatalError;
				t.forEach(function(t) {
					return br(t, e, n);
				}), t.clear();
			}
			e.destination !== null && Lr(e, e.destination);
		} catch (t) {
			Zn(e, t, {}), Qn(e, t);
		}
	}
	function Vr(e) {
		e = e.renderLifetimeController, e !== null && e.abort("The render ended.");
	}
	function Hr(e, t) {
		if (!(e.aborted || e.status !== 11 && e.status !== 10)) {
			Vr(e);
			var n = typeof t == "object" && !!t && t.$$typeof === ee;
			e.aborted = !0, t = n ? ln(t) : t === void 0 ? Error(i(432)) : typeof t == "object" && t && typeof t.then == "function" ? Error(i(530)) : t, e.fatalError = t, t = e.abortableTasks, t.forEach(function(t) {
				return yr(t, e);
			}), Br(e, t);
		}
	}
	function Ur(e, t, n) {
		if (t === null) n.rootNodes.push(e);
		else {
			var r = n.workingMap, i = r.get(t);
			i === void 0 && (i = [
				t[1],
				t[2],
				[],
				null
			], r.set(t, i), Ur(i, t[0], n)), i[2].push(e);
		}
	}
	function Wr() {}
	function Gr(e, t, n, r) {
		var a = !1, o = null, s = "", c = !1;
		if (t = L(t ? t.identifierPrefix : void 0), e = Vn(e, t, wt(t, n), R(0, null, 0, null), 1e400, Wr, void 0, void 0, function() {
			c = !0;
		}, void 0, void 0, void 0), e.flushScheduled = e.destination !== null, Er(e), e.status === 10 && (e.status = 11), e.trackedPostpones === null && xr(e, e.pendingRootTasks === 0), Hr(e, r), zr(e, {
			push: function(e) {
				return e !== null && (s += e), !0;
			},
			destroy: function(e) {
				a = !0, o = e;
			}
		}), a && o !== r) throw o;
		if (!c) throw Error(i(426));
		return s;
	}
	e.renderToStaticMarkup = function(e, t) {
		return Gr(e, t, !0, "The server used \"renderToStaticMarkup\" which does not support Suspense. If you intended to have the server wait for the suspended component please switch to \"renderToReadableStream\" which supports Suspense on the server");
	}, e.renderToString = function(e, t) {
		return Gr(e, t, !1, "The server used \"renderToString\" which does not support Suspense. If you intended for this Suspense boundary to render the fallback content on the server consider throwing an Error somewhere within the Suspense boundary. If you intended to have the server wait for the suspended component please switch to \"renderToReadableStream\" which supports Suspense on the server");
	}, e.version = "19.3.1";
})), El = /* @__PURE__ */ e(((e) => {
	var t = n(), r = o();
	function i(e) {
		var t = "https://react.dev/errors/" + e;
		if (1 < arguments.length) {
			t += "?args[]=" + encodeURIComponent(arguments[1]);
			for (var n = 2; n < arguments.length; n++) t += "&args[]=" + encodeURIComponent(arguments[n]);
		}
		return "Minified React error #" + e + "; visit " + t + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
	}
	var a = Symbol.for("react.transitional.element"), s = Symbol.for("react.portal"), c = Symbol.for("react.fragment"), l = Symbol.for("react.strict_mode"), u = Symbol.for("react.profiler"), d = Symbol.for("react.consumer"), f = Symbol.for("react.context"), p = Symbol.for("react.forward_ref"), m = Symbol.for("react.suspense"), h = Symbol.for("react.suspense_list"), g = Symbol.for("react.memo"), _ = Symbol.for("react.lazy"), v = Symbol.for("react.scope"), y = Symbol.for("react.activity"), b = Symbol.for("react.legacy_hidden"), x = Symbol.for("react.memo_cache_sentinel"), S = Symbol.for("react.view_transition"), ee = Symbol.for("react.recoverable"), te = Symbol.iterator;
	function C(e) {
		return typeof e != "object" || !e ? null : (e = te && e[te] || e["@@iterator"], typeof e == "function" ? e : null);
	}
	var w = Symbol.for("react.optimistic_key"), T = Array.isArray, E = Object.prototype.hasOwnProperty;
	function D(e, t) {
		var n = e.length & 3, r = e.length - n, i = t;
		for (t = 0; t < r;) {
			var a = e.charCodeAt(t) & 255 | (e.charCodeAt(++t) & 255) << 8 | (e.charCodeAt(++t) & 255) << 16 | (e.charCodeAt(++t) & 255) << 24;
			++t, a = 0xcc9e2d51 * (a & 65535) + ((0xcc9e2d51 * (a >>> 16) & 65535) << 16) | 0, a = a << 15 | a >>> 17, a = 461845907 * (a & 65535) + ((461845907 * (a >>> 16) & 65535) << 16) | 0, i ^= a, i = i << 13 | i >>> 19, i = 5 * (i & 65535) + ((5 * (i >>> 16) & 65535) << 16) | 0, i = (i & 65535) + 27492 + (((i >>> 16) + 58964 & 65535) << 16);
		}
		switch (a = 0, n) {
			case 3: a ^= (e.charCodeAt(t + 2) & 255) << 16;
			case 2: a ^= (e.charCodeAt(t + 1) & 255) << 8;
			case 1: a ^= e.charCodeAt(t) & 255, a = 0xcc9e2d51 * (a & 65535) + ((0xcc9e2d51 * (a >>> 16) & 65535) << 16) | 0, a = a << 15 | a >>> 17, i ^= 461845907 * (a & 65535) + ((461845907 * (a >>> 16) & 65535) << 16) | 0;
		}
		return i ^= e.length, i ^= i >>> 16, i = 0x85ebca6b * (i & 65535) + ((0x85ebca6b * (i >>> 16) & 65535) << 16) | 0, i ^= i >>> 13, i = 0xc2b2ae35 * (i & 65535) + ((0xc2b2ae35 * (i >>> 16) & 65535) << 16) | 0, (i ^ i >>> 16) >>> 0;
	}
	var O = new MessageChannel(), k = [];
	O.port1.onmessage = function() {
		var e = k.shift();
		e && e();
	};
	var ne = E.call(ArrayBuffer.prototype, "detached");
	function A(e) {
		k.push(e), O.port2.postMessage(null);
	}
	function re(e) {
		setTimeout(function() {
			throw e;
		});
	}
	var ie = Promise, ae = typeof queueMicrotask == "function" ? queueMicrotask : function(e) {
		ie.resolve(null).then(e).catch(re);
	}, j = null, M = 0;
	function N(e, t) {
		if (t.byteLength === 0) {
			if (ne && t.buffer.detached) throw Error(i(612));
		} else if (2048 < t.byteLength) 0 < M && (e.enqueue(new Uint8Array(j.buffer, 0, M)), j = /* @__PURE__ */ new Uint8Array(2048), M = 0), e.enqueue(t);
		else {
			var n = j.length - M;
			n < t.byteLength && (n === 0 ? e.enqueue(j) : (j.set(t.subarray(0, n), M), e.enqueue(j), t = t.subarray(n)), j = /* @__PURE__ */ new Uint8Array(2048), M = 0), j.set(t, M), M += t.byteLength;
		}
	}
	function P(e, t) {
		return N(e, t), !0;
	}
	function oe(e) {
		j && 0 < M && (e.enqueue(new Uint8Array(j.buffer, 0, M)), j = null, M = 0);
	}
	var se = new TextEncoder();
	function F(e) {
		return se.encode(e);
	}
	function I(e) {
		return se.encode(e);
	}
	function ce(e) {
		return e.byteLength;
	}
	function le(e, t) {
		typeof e.error == "function" ? e.error(t) : e.close();
	}
	var ue = Object.assign, de = RegExp("^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"), fe = {}, pe = {};
	function L(e) {
		return E.call(pe, e) ? !0 : E.call(fe, e) ? !1 : de.test(e) ? pe[e] = !0 : (fe[e] = !0, !1);
	}
	var R = new Set("animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(" ")), me = /* @__PURE__ */ new Map([
		["acceptCharset", "accept-charset"],
		["htmlFor", "for"],
		["httpEquiv", "http-equiv"],
		["crossOrigin", "crossorigin"],
		["accentHeight", "accent-height"],
		["alignmentBaseline", "alignment-baseline"],
		["arabicForm", "arabic-form"],
		["baselineShift", "baseline-shift"],
		["capHeight", "cap-height"],
		["clipPath", "clip-path"],
		["clipRule", "clip-rule"],
		["colorInterpolation", "color-interpolation"],
		["colorInterpolationFilters", "color-interpolation-filters"],
		["colorProfile", "color-profile"],
		["colorRendering", "color-rendering"],
		["dominantBaseline", "dominant-baseline"],
		["enableBackground", "enable-background"],
		["fillOpacity", "fill-opacity"],
		["fillRule", "fill-rule"],
		["floodColor", "flood-color"],
		["floodOpacity", "flood-opacity"],
		["fontFamily", "font-family"],
		["fontSize", "font-size"],
		["fontSizeAdjust", "font-size-adjust"],
		["fontStretch", "font-stretch"],
		["fontStyle", "font-style"],
		["fontVariant", "font-variant"],
		["fontWeight", "font-weight"],
		["glyphName", "glyph-name"],
		["glyphOrientationHorizontal", "glyph-orientation-horizontal"],
		["glyphOrientationVertical", "glyph-orientation-vertical"],
		["horizAdvX", "horiz-adv-x"],
		["horizOriginX", "horiz-origin-x"],
		["imageRendering", "image-rendering"],
		["letterSpacing", "letter-spacing"],
		["lightingColor", "lighting-color"],
		["markerEnd", "marker-end"],
		["markerMid", "marker-mid"],
		["markerStart", "marker-start"],
		["maskType", "mask-type"],
		["overlinePosition", "overline-position"],
		["overlineThickness", "overline-thickness"],
		["paintOrder", "paint-order"],
		["panose-1", "panose-1"],
		["pointerEvents", "pointer-events"],
		["renderingIntent", "rendering-intent"],
		["shapeRendering", "shape-rendering"],
		["stopColor", "stop-color"],
		["stopOpacity", "stop-opacity"],
		["strikethroughPosition", "strikethrough-position"],
		["strikethroughThickness", "strikethrough-thickness"],
		["strokeDasharray", "stroke-dasharray"],
		["strokeDashoffset", "stroke-dashoffset"],
		["strokeLinecap", "stroke-linecap"],
		["strokeLinejoin", "stroke-linejoin"],
		["strokeMiterlimit", "stroke-miterlimit"],
		["strokeOpacity", "stroke-opacity"],
		["strokeWidth", "stroke-width"],
		["textAnchor", "text-anchor"],
		["textDecoration", "text-decoration"],
		["textRendering", "text-rendering"],
		["transformOrigin", "transform-origin"],
		["underlinePosition", "underline-position"],
		["underlineThickness", "underline-thickness"],
		["unicodeBidi", "unicode-bidi"],
		["unicodeRange", "unicode-range"],
		["unitsPerEm", "units-per-em"],
		["vAlphabetic", "v-alphabetic"],
		["vHanging", "v-hanging"],
		["vIdeographic", "v-ideographic"],
		["vMathematical", "v-mathematical"],
		["vectorEffect", "vector-effect"],
		["vertAdvY", "vert-adv-y"],
		["vertOriginX", "vert-origin-x"],
		["vertOriginY", "vert-origin-y"],
		["wordSpacing", "word-spacing"],
		["writingMode", "writing-mode"],
		["xmlnsXlink", "xmlns:xlink"],
		["xHeight", "x-height"]
	]), he = /["'&<>]/;
	function z(e) {
		if (typeof e == "boolean" || typeof e == "number" || typeof e == "bigint") return "" + e;
		e = "" + e;
		var t = he.exec(e);
		if (t) {
			var n = "", r, i = 0;
			for (r = t.index; r < e.length; r++) {
				switch (e.charCodeAt(r)) {
					case 34:
						t = "&quot;";
						break;
					case 38:
						t = "&amp;";
						break;
					case 39:
						t = "&#x27;";
						break;
					case 60:
						t = "&lt;";
						break;
					case 62:
						t = "&gt;";
						break;
					default: continue;
				}
				i !== r && (n += e.slice(i, r)), i = r + 1, n += t;
			}
			e = i === r ? n : n + e.slice(i, r);
		}
		return e;
	}
	var ge = /([A-Z])/g, _e = /^ms-/, B = /^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;
	function ve(e) {
		return B.test("" + e) ? "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')" : e;
	}
	var ye = t.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, be = r.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, xe = {
		pending: !1,
		data: null,
		method: null,
		action: null
	}, Se = be.d;
	be.d = {
		f: Se.f,
		r: Se.r,
		D: vr,
		C: yr,
		L: br,
		m: xr,
		X: Cr,
		S: Sr,
		M: wr
	};
	var Ce = [], we = null;
	I("\"></template>");
	var Te = I("<script"), Ee = I("<\/script>"), V = I("<script src=\""), De = I("<script type=\"module\" src=\""), Oe = I(" nonce=\""), ke = I(" integrity=\""), Ae = I(" crossorigin=\""), je = I(" async=\"\"><\/script>"), Me = I("<style"), Ne = /(<\/|<)(s)(cript)/gi;
	function Pe(e, t, n, r) {
		return "" + t + (n === "s" ? "\\u0073" : "\\u0053") + r;
	}
	var Fe = I("<script type=\"importmap\">"), Ie = I("<\/script>");
	function Le(e, t, n, r, i, a) {
		n = typeof t == "string" ? t : t && t.script;
		var o = n === void 0 ? Te : I("<script nonce=\"" + z(n) + "\""), s = typeof t == "string" ? void 0 : t && t.style, c = s === void 0 ? Me : I("<style nonce=\"" + z(s) + "\""), l = e.idPrefix, u = [], d = e.bootstrapScriptContent, f = e.bootstrapScripts, p = e.bootstrapModules;
		if (d !== void 0 && (u.push(o), ur(u, e), u.push(ct, F(("" + d).replace(Ne, Pe)), Ee)), d = [], r !== void 0 && (d.push(n === void 0 ? Fe : I("<script type=\"importmap\" nonce=\"" + z(n) + "\">")), d.push(F(("" + JSON.stringify(r)).replace(Ne, Pe))), d.push(Ie)), r = i ? {
			preconnects: "",
			fontPreloads: "",
			highImagePreloads: "",
			remainingCapacity: 2 + (typeof a == "number" ? a : 2e3)
		} : null, i = {
			placeholderPrefix: I(l + "P:"),
			segmentPrefix: I(l + "S:"),
			boundaryPrefix: I(l + "B:"),
			startInlineScript: o,
			startInlineStyle: c,
			preamble: ze(),
			externalRuntimeScript: null,
			bootstrapChunks: u,
			importMapChunks: d,
			onHeaders: i,
			headers: r,
			resets: {
				font: {},
				dns: {},
				connect: {
					default: {},
					anonymous: {},
					credentials: {}
				},
				image: {},
				style: {}
			},
			charsetChunks: [],
			viewportChunks: [],
			hoistableChunks: [],
			preconnects: /* @__PURE__ */ new Set(),
			fontPreloads: /* @__PURE__ */ new Set(),
			highImagePreloads: /* @__PURE__ */ new Set(),
			styles: /* @__PURE__ */ new Map(),
			bootstrapScripts: /* @__PURE__ */ new Set(),
			scripts: /* @__PURE__ */ new Set(),
			bulkPreloads: /* @__PURE__ */ new Set(),
			preloads: {
				images: /* @__PURE__ */ new Map(),
				stylesheets: /* @__PURE__ */ new Map(),
				scripts: /* @__PURE__ */ new Map(),
				moduleScripts: /* @__PURE__ */ new Map()
			},
			nonce: {
				script: n,
				style: s
			},
			hoistableState: null,
			stylesToHoist: !1
		}, f !== void 0) for (r = 0; r < f.length; r++) l = f[r], s = o = void 0, c = {
			rel: "preload",
			as: "script",
			fetchPriority: "low",
			nonce: t
		}, typeof l == "string" ? c.href = a = l : (c.href = a = l.src, c.integrity = s = typeof l.integrity == "string" ? l.integrity : void 0, c.crossOrigin = o = typeof l == "string" || l.crossOrigin == null ? void 0 : l.crossOrigin === "use-credentials" ? "use-credentials" : ""), l = e, d = a, l.scriptResources[d] = null, l.moduleScriptResources[d] = null, l = [], _t(l, c), i.bootstrapScripts.add(l), u.push(V, F(z(a)), G), n && u.push(Oe, F(z(n)), G), typeof s == "string" && u.push(ke, F(z(s)), G), typeof o == "string" && u.push(Ae, F(z(o)), G), ur(u, e), u.push(je);
		if (p !== void 0) for (t = 0; t < p.length; t++) s = p[t], a = r = void 0, o = {
			rel: "modulepreload",
			fetchPriority: "low",
			nonce: n
		}, typeof s == "string" ? o.href = f = s : (o.href = f = s.src, o.integrity = a = typeof s.integrity == "string" ? s.integrity : void 0, o.crossOrigin = r = typeof s == "string" || s.crossOrigin == null ? void 0 : s.crossOrigin === "use-credentials" ? "use-credentials" : ""), s = e, c = f, s.scriptResources[c] = null, s.moduleScriptResources[c] = null, s = [], _t(s, o), i.bootstrapScripts.add(s), u.push(De, F(z(f)), G), n && u.push(Oe, F(z(n)), G), typeof a == "string" && u.push(ke, F(z(a)), G), typeof r == "string" && u.push(Ae, F(z(r)), G), ur(u, e), u.push(je);
		return i;
	}
	function Re(e, t, n, r, i) {
		return {
			idPrefix: e === void 0 ? "" : e,
			nextFormID: 0,
			streamingFormat: 0,
			bootstrapScriptContent: n,
			bootstrapScripts: r,
			bootstrapModules: i,
			instructions: 0,
			hasBody: !1,
			hasHtml: !1,
			unknownResources: {},
			dnsResources: {},
			connectResources: {
				default: {},
				anonymous: {},
				credentials: {}
			},
			imageResources: {},
			styleResources: {},
			scriptResources: {},
			moduleUnknownResources: {},
			moduleScriptResources: {}
		};
	}
	function ze() {
		return {
			htmlChunks: null,
			headChunks: null,
			bodyChunks: null
		};
	}
	function H(e, t, n, r) {
		return {
			insertionMode: e,
			selectedValue: t,
			tagScope: n,
			viewTransition: r
		};
	}
	function Be(e) {
		return H(e === "http://www.w3.org/2000/svg" ? 4 : e === "http://www.w3.org/1998/Math/MathML" ? 5 : 0, null, 0, null);
	}
	function Ve(e, t, n) {
		var r = e.tagScope & -25;
		switch (t) {
			case "noscript": return H(2, null, r | 1, null);
			case "select": return H(2, n.value == null ? n.defaultValue : n.value, r, null);
			case "svg": return H(4, null, r, null);
			case "picture": return H(2, null, r | 2, null);
			case "math": return H(5, null, r, null);
			case "foreignObject": return H(2, null, r, null);
			case "table": return H(6, null, r, null);
			case "thead":
			case "tbody":
			case "tfoot": return H(7, null, r, null);
			case "colgroup": return H(9, null, r, null);
			case "tr": return H(8, null, r, null);
			case "head":
				if (2 > e.insertionMode) return H(3, null, r, null);
				break;
			case "html": if (e.insertionMode === 0) return H(1, null, r, null);
		}
		return 6 <= e.insertionMode || 2 > e.insertionMode ? H(2, null, r, null) : e.viewTransition !== null || e.tagScope !== r ? H(e.insertionMode, e.selectedValue, r, null) : e;
	}
	function He(e) {
		return e === null ? null : {
			update: e.update,
			enter: "none",
			exit: "none",
			share: e.update,
			parentEnter: "none",
			parentExit: "none",
			name: e.autoName,
			autoName: e.autoName,
			nameIdx: 0
		};
	}
	function Ue(e, t) {
		return t.tagScope & 32 && (e.instructions |= 128), H(t.insertionMode, t.selectedValue, t.tagScope | 12, He(t.viewTransition));
	}
	function We(e, t) {
		e = He(t.viewTransition);
		var n = t.tagScope | 16;
		return e !== null && e.share !== "none" && (n |= 64), H(t.insertionMode, t.selectedValue, n, e);
	}
	function Ge(e, t, n) {
		return e = "_" + e.idPrefix + "R_" + t, 0 < n && (e += "H" + n.toString(32)), e + "_";
	}
	var Ke = I("<!-- -->");
	function qe(e, t, n, r) {
		return t === "" ? r : (r && e.push(Ke), e.push(F(z(t))), !0);
	}
	function U(e, t) {
		t = t.viewTransition, t !== null && (t.name !== "auto" && (tt(e, "vt-name", t.nameIdx === 0 ? t.name : t.name + "_" + t.nameIdx), t.nameIdx++), tt(e, "vt-update", t.update), t.enter !== "none" && tt(e, "vt-enter", t.enter), t.exit !== "none" && tt(e, "vt-exit", t.exit), t.share !== "none" && tt(e, "vt-share", t.share));
	}
	var Je = /* @__PURE__ */ new Map(), Ye = I(" style=\""), Xe = I(":"), W = I(";");
	function Ze(e, t) {
		if (typeof t != "object") throw Error(i(62));
		var n = !0, r;
		for (r in t) if (E.call(t, r)) {
			var a = t[r];
			if (a != null && typeof a != "boolean" && a !== "") {
				if (r.indexOf("--") === 0) {
					var o = F(z(r));
					a = F(z(("" + a).trim()));
				} else o = Je.get(r), o === void 0 && (o = I(z(r.replace(ge, "-$1").toLowerCase().replace(_e, "-ms-"))), Je.set(r, o)), a = typeof a == "number" ? a === 0 || R.has(r) ? F("" + a) : F(a + "px") : F(z(("" + a).trim()));
				n ? (n = !1, e.push(Ye, o, Xe, a)) : e.push(W, o, Xe, a);
			}
		}
		n || e.push(G);
	}
	var Qe = I(" "), $e = I("=\""), G = I("\""), et = I("=\"\"");
	function K(e, t, n) {
		n && typeof n != "function" && typeof n != "symbol" && e.push(Qe, F(t), et);
	}
	function tt(e, t, n) {
		typeof n != "function" && typeof n != "symbol" && typeof n != "boolean" && e.push(Qe, F(t), $e, F(z(n)), G);
	}
	var nt = I(z("javascript:throw new Error('React form unexpectedly submitted.')")), rt = I("<input type=\"hidden\"");
	function it(e, t) {
		this.push(rt), at(e), tt(this, "name", t), tt(this, "value", e), this.push(lt);
	}
	function at(e) {
		if (typeof e != "string") throw Error(i(480));
	}
	function ot(e, t) {
		if (typeof t.$$FORM_ACTION == "function") {
			var n = e.nextFormID++;
			e = e.idPrefix + n;
			try {
				var r = t.$$FORM_ACTION(e);
				return r && r.data?.forEach(at), r;
			} catch (e) {
				if (typeof e == "object" && e && typeof e.then == "function") throw e;
			}
		}
		return null;
	}
	function st(e, t, n, r, i, a, o, s) {
		var c = null;
		if (typeof r == "function") {
			var l = ot(t, r);
			l === null ? (e.push(Qe, F("formAction"), $e, nt, G), o = a = i = r = s = null, mt(t, n)) : (s = l.name, r = l.action || "", i = l.encType, a = l.method, o = l.target, c = l.data);
		}
		return s != null && q(e, "name", s), r != null && q(e, "formAction", r), i != null && q(e, "formEncType", i), a != null && q(e, "formMethod", a), o != null && q(e, "formTarget", o), c;
	}
	function q(e, t, n) {
		switch (t) {
			case "className":
				tt(e, "class", n);
				break;
			case "tabIndex":
				tt(e, "tabindex", n);
				break;
			case "dir":
			case "role":
			case "viewBox":
			case "width":
			case "height":
				tt(e, t, n);
				break;
			case "style":
				Ze(e, n);
				break;
			case "src":
			case "href": if (n === "") break;
			case "action":
			case "formAction":
				if (n == null || typeof n == "function" || typeof n == "symbol" || typeof n == "boolean") break;
				n = ve("" + n), e.push(Qe, F(t), $e, F(z(n)), G);
				break;
			case "defaultValue":
			case "defaultChecked":
			case "innerHTML":
			case "suppressContentEditableWarning":
			case "suppressHydrationWarning":
			case "ref": break;
			case "autoFocus":
			case "multiple":
			case "muted":
				K(e, t.toLowerCase(), n);
				break;
			case "xlinkHref":
				if (typeof n == "function" || typeof n == "symbol" || typeof n == "boolean") break;
				n = ve("" + n), e.push(Qe, F("xlink:href"), $e, F(z(n)), G);
				break;
			case "contentEditable":
			case "spellCheck":
			case "draggable":
			case "value":
			case "autoReverse":
			case "externalResourcesRequired":
			case "focusable":
			case "preserveAlpha":
				typeof n != "function" && typeof n != "symbol" && e.push(Qe, F(t), $e, F(z(n)), G);
				break;
			case "inert":
			case "allowFullScreen":
			case "async":
			case "autoPlay":
			case "controls":
			case "credentialless":
			case "default":
			case "defer":
			case "disabled":
			case "disablePictureInPicture":
			case "disableRemotePlayback":
			case "formNoValidate":
			case "hidden":
			case "loop":
			case "noModule":
			case "noValidate":
			case "open":
			case "playsInline":
			case "readOnly":
			case "required":
			case "reversed":
			case "scoped":
			case "seamless":
			case "itemScope":
				n && typeof n != "function" && typeof n != "symbol" && e.push(Qe, F(t), et);
				break;
			case "capture":
			case "download":
				!0 === n ? e.push(Qe, F(t), et) : !1 !== n && typeof n != "function" && typeof n != "symbol" && e.push(Qe, F(t), $e, F(z(n)), G);
				break;
			case "cols":
			case "rows":
			case "size":
			case "span":
				typeof n != "function" && typeof n != "symbol" && !isNaN(n) && 1 <= n && e.push(Qe, F(t), $e, F(z(n)), G);
				break;
			case "rowSpan":
			case "start":
				typeof n == "function" || typeof n == "symbol" || isNaN(n) || e.push(Qe, F(t), $e, F(z(n)), G);
				break;
			case "xlinkActuate":
				tt(e, "xlink:actuate", n);
				break;
			case "xlinkArcrole":
				tt(e, "xlink:arcrole", n);
				break;
			case "xlinkRole":
				tt(e, "xlink:role", n);
				break;
			case "xlinkShow":
				tt(e, "xlink:show", n);
				break;
			case "xlinkTitle":
				tt(e, "xlink:title", n);
				break;
			case "xlinkType":
				tt(e, "xlink:type", n);
				break;
			case "xmlBase":
				tt(e, "xml:base", n);
				break;
			case "xmlLang":
				tt(e, "xml:lang", n);
				break;
			case "xmlSpace":
				tt(e, "xml:space", n);
				break;
			default: if ((!(2 < t.length) || t[0] !== "o" && t[0] !== "O" || t[1] !== "n" && t[1] !== "N") && (t = me.get(t) || t, L(t))) {
				switch (typeof n) {
					case "function":
					case "symbol": return;
					case "boolean":
						var r = t.toLowerCase().slice(0, 5);
						if (r !== "data-" && r !== "aria-") return;
				}
				e.push(Qe, F(t), $e, F(z(n)), G);
			}
		}
	}
	var ct = I(">"), lt = I("/>");
	function ut(e, t, n) {
		if (t != null) {
			if (n != null) throw Error(i(60));
			if (typeof t != "object" || !("__html" in t)) throw Error(i(61));
			t = t.__html, t != null && e.push(F("" + t));
		}
	}
	function dt(e) {
		var n = "";
		return t.Children.forEach(e, function(e) {
			e != null && (n += e);
		}), n;
	}
	var ft = I(" selected=\"\""), pt = I("addEventListener(\"submit\",function(a){if(!a.defaultPrevented){var b=a.target,d=a.submitter,c=b.action,e=d;if(d){var f=d.getAttribute(\"formAction\");null!=f&&(c=f,e=null)}\"javascript:throw new Error('React form unexpectedly submitted.')\"===c&&(a.preventDefault(),a=new FormData(b,e),c=b.ownerDocument||b,(c.$$reactFormReplay=c.$$reactFormReplay||[]).push(b,d,a))}});");
	function mt(e, t) {
		if (!(e.instructions & 16)) {
			e.instructions |= 16;
			var n = t.preamble, r = t.bootstrapChunks;
			(n.htmlChunks || n.headChunks) && r.length === 0 ? (r.push(t.startInlineScript), ur(r, e), r.push(ct, pt, Ee)) : r.unshift(t.startInlineScript, ct, pt, Ee);
		}
	}
	var ht = I("<!--F!-->"), gt = I("<!--F-->");
	function _t(e, t) {
		for (var n in e.push(J("link")), t) if (E.call(t, n)) {
			var r = t[n];
			if (r != null) switch (n) {
				case "children":
				case "dangerouslySetInnerHTML": throw Error(i(399, "link"));
				default: q(e, n, r);
			}
		}
		return e.push(lt), null;
	}
	var vt = /(<\/|<)(s)(tyle)/gi;
	function yt(e, t, n, r) {
		return "" + t + (n === "s" ? "\\73 " : "\\53 ") + r;
	}
	function bt(e, t, n, r) {
		for (var a in e.push(J(n)), t) if (E.call(t, a)) {
			var o = t[a];
			if (o != null) switch (a) {
				case "children":
				case "dangerouslySetInnerHTML": throw Error(i(399, n));
				default: q(e, a, o);
			}
		}
		return U(e, r), e.push(lt), null;
	}
	function xt(e, t) {
		e.push(J("title"));
		var n = null, r = null, i;
		for (i in t) if (E.call(t, i)) {
			var a = t[i];
			if (a != null) switch (i) {
				case "children":
					n = a;
					break;
				case "dangerouslySetInnerHTML":
					r = a;
					break;
				default: q(e, i, a);
			}
		}
		return e.push(ct), t = Array.isArray(n) ? 2 > n.length ? n[0] : null : n, typeof t != "function" && typeof t != "symbol" && t != null && e.push(F(z("" + t))), ut(e, r, n), e.push(Nt("title")), null;
	}
	var St = I("<!--head-->"), Ct = I("<!--body-->"), wt = I("<!--html-->");
	function Tt(e, t) {
		e.push(J("script"));
		var n = null, r = null, i;
		for (i in t) if (E.call(t, i)) {
			var a = t[i];
			if (a != null) switch (i) {
				case "children":
					n = a;
					break;
				case "dangerouslySetInnerHTML":
					r = a;
					break;
				default: q(e, i, a);
			}
		}
		return e.push(ct), ut(e, r, n), typeof n == "string" && e.push(F(("" + n).replace(Ne, Pe))), e.push(Nt("script")), null;
	}
	function Et(e, t, n, r) {
		e.push(J(n));
		var i = n = null, a;
		for (a in t) if (E.call(t, a)) {
			var o = t[a];
			if (o != null) switch (a) {
				case "children":
					n = o;
					break;
				case "dangerouslySetInnerHTML":
					i = o;
					break;
				default: q(e, a, o);
			}
		}
		return U(e, r), e.push(ct), ut(e, i, n), n;
	}
	function Dt(e, t, n, r) {
		e.push(J(n));
		var i = n = null, a;
		for (a in t) if (E.call(t, a)) {
			var o = t[a];
			if (o != null) switch (a) {
				case "children":
					n = o;
					break;
				case "dangerouslySetInnerHTML":
					i = o;
					break;
				default: q(e, a, o);
			}
		}
		return U(e, r), e.push(ct), ut(e, i, n), typeof n == "string" ? (e.push(F(z(n))), null) : n;
	}
	var Ot = I("\n"), kt = /^[a-zA-Z][a-zA-Z:_\.\-\d]*$/, At = /* @__PURE__ */ new Map();
	function J(e) {
		var t = At.get(e);
		if (t === void 0) {
			if (!kt.test(e)) throw Error(i(65, e));
			t = I("<" + e), At.set(e, t);
		}
		return t;
	}
	var jt = I("<!DOCTYPE html>");
	function Mt(e, t, n, r, a, o, s, c, l) {
		switch (t) {
			case "div":
			case "span":
			case "svg":
			case "path": break;
			case "a":
				e.push(J("a"));
				var u = null, d = null, f;
				for (f in n) if (E.call(n, f)) {
					var p = n[f];
					if (p != null) switch (f) {
						case "children":
							u = p;
							break;
						case "dangerouslySetInnerHTML":
							d = p;
							break;
						case "href":
							p === "" ? tt(e, "href", "") : q(e, f, p);
							break;
						default: q(e, f, p);
					}
				}
				if (U(e, c), e.push(ct), ut(e, d, u), typeof u == "string") {
					e.push(F(z(u)));
					var m = null;
				} else m = u;
				return m;
			case "g":
			case "p":
			case "li": break;
			case "select":
				e.push(J("select"));
				var h = null, g = null, _;
				for (_ in n) if (E.call(n, _)) {
					var v = n[_];
					if (v != null) switch (_) {
						case "children":
							h = v;
							break;
						case "dangerouslySetInnerHTML":
							g = v;
							break;
						case "defaultValue":
						case "value": break;
						default: q(e, _, v);
					}
				}
				return U(e, c), e.push(ct), ut(e, g, h), h;
			case "option":
				var y = c.selectedValue;
				e.push(J("option"));
				var b = null, x = null, S = null, ee = null, te;
				for (te in n) if (E.call(n, te)) {
					var C = n[te];
					if (C != null) switch (te) {
						case "children":
							b = C;
							break;
						case "selected":
							S = C;
							break;
						case "dangerouslySetInnerHTML":
							ee = C;
							break;
						case "value": x = C;
						default: q(e, te, C);
					}
				}
				if (y != null) {
					var w = x === null ? dt(b) : "" + x;
					if (T(y)) {
						for (var D = 0; D < y.length; D++) if ("" + y[D] === w) {
							e.push(ft);
							break;
						}
					} else "" + y === w && e.push(ft);
				} else S && e.push(ft);
				return e.push(ct), ut(e, ee, b), b;
			case "textarea":
				e.push(J("textarea"));
				var O = null, k = null, ne = null, A;
				for (A in n) if (E.call(n, A)) {
					var re = n[A];
					if (re != null) switch (A) {
						case "children":
							ne = re;
							break;
						case "value":
							O = re;
							break;
						case "defaultValue":
							k = re;
							break;
						case "dangerouslySetInnerHTML": throw Error(i(91));
						default: q(e, A, re);
					}
				}
				if (O === null && k !== null && (O = k), U(e, c), e.push(ct), ne != null) {
					if (O != null) throw Error(i(92));
					if (T(ne)) {
						if (1 < ne.length) throw Error(i(93));
						O = "" + ne[0];
					}
					O = "" + ne;
				}
				return typeof O == "string" && O[0] === "\n" && e.push(Ot), O !== null && e.push(F(z("" + O))), null;
			case "input":
				e.push(J("input"));
				var ie = null, ae = null, j = null, M = null, N = null, P = null, oe = null, se = null, I = null, ce;
				for (ce in n) if (E.call(n, ce)) {
					var le = n[ce];
					if (le != null) switch (ce) {
						case "children":
						case "dangerouslySetInnerHTML": throw Error(i(399, "input"));
						case "name":
							ie = le;
							break;
						case "formAction":
							ae = le;
							break;
						case "formEncType":
							j = le;
							break;
						case "formMethod":
							M = le;
							break;
						case "formTarget":
							N = le;
							break;
						case "defaultChecked":
							I = le;
							break;
						case "defaultValue":
							oe = le;
							break;
						case "checked":
							se = le;
							break;
						case "value":
							P = le;
							break;
						default: q(e, ce, le);
					}
				}
				var de = st(e, r, a, ae, j, M, N, ie);
				return se === null ? I !== null && K(e, "checked", I) : K(e, "checked", se), P === null ? oe !== null && q(e, "value", oe) : q(e, "value", P), U(e, c), e.push(lt), de?.forEach(it, e), null;
			case "button":
				e.push(J("button"));
				var fe = null, pe = null, R = null, me = null, he = null, ge = null, _e = null, B;
				for (B in n) if (E.call(n, B)) {
					var ye = n[B];
					if (ye != null) switch (B) {
						case "children":
							fe = ye;
							break;
						case "dangerouslySetInnerHTML":
							pe = ye;
							break;
						case "name":
							R = ye;
							break;
						case "formAction":
							me = ye;
							break;
						case "formEncType":
							he = ye;
							break;
						case "formMethod":
							ge = ye;
							break;
						case "formTarget":
							_e = ye;
							break;
						default: q(e, B, ye);
					}
				}
				var be = st(e, r, a, me, he, ge, _e, R);
				if (U(e, c), e.push(ct), be?.forEach(it, e), ut(e, pe, fe), typeof fe == "string") {
					e.push(F(z(fe)));
					var xe = null;
				} else xe = fe;
				return xe;
			case "form":
				e.push(J("form"));
				var Se = null, we = null, Te = null, Ee = null, V = null, De = null, Oe;
				for (Oe in n) if (E.call(n, Oe)) {
					var ke = n[Oe];
					if (ke != null) switch (Oe) {
						case "children":
							Se = ke;
							break;
						case "dangerouslySetInnerHTML":
							we = ke;
							break;
						case "action":
							Te = ke;
							break;
						case "encType":
							Ee = ke;
							break;
						case "method":
							V = ke;
							break;
						case "target":
							De = ke;
							break;
						default: q(e, Oe, ke);
					}
				}
				var Ae = null, je = null;
				if (typeof Te == "function") {
					var Me = ot(r, Te);
					Me === null ? (e.push(Qe, F("action"), $e, nt, G), De = V = Ee = Te = null, mt(r, a)) : (Te = Me.action || "", Ee = Me.encType, V = Me.method, De = Me.target, Ae = Me.data, je = Me.name);
				}
				if (Te != null && q(e, "action", Te), Ee != null && q(e, "encType", Ee), V != null && q(e, "method", V), De != null && q(e, "target", De), U(e, c), e.push(ct), je !== null && (e.push(rt), tt(e, "name", je), e.push(lt), Ae?.forEach(it, e)), ut(e, we, Se), typeof Se == "string") {
					e.push(F(z(Se)));
					var Ne = null;
				} else Ne = Se;
				return Ne;
			case "menuitem":
				for (var Pe in e.push(J("menuitem")), n) if (E.call(n, Pe)) {
					var Fe = n[Pe];
					if (Fe != null) switch (Pe) {
						case "children":
						case "dangerouslySetInnerHTML": throw Error(i(400));
						default: q(e, Pe, Fe);
					}
				}
				return U(e, c), e.push(ct), null;
			case "object":
				e.push(J("object"));
				var Ie = null, Le = null, Re;
				for (Re in n) if (E.call(n, Re)) {
					var ze = n[Re];
					if (ze != null) switch (Re) {
						case "children":
							Ie = ze;
							break;
						case "dangerouslySetInnerHTML":
							Le = ze;
							break;
						case "data":
							var H = ve("" + ze);
							if (H === "") break;
							e.push(Qe, F("data"), $e, F(z(H)), G);
							break;
						default: q(e, Re, ze);
					}
				}
				if (U(e, c), e.push(ct), ut(e, Le, Ie), typeof Ie == "string") {
					e.push(F(z(Ie)));
					var Be = null;
				} else Be = Ie;
				return Be;
			case "title":
				var Ve = c.tagScope & 1, He = c.tagScope & 4;
				if (c.insertionMode === 4 || Ve || n.itemProp != null) var Ue = xt(e, n);
				else He ? Ue = null : (xt(a.hoistableChunks, n), Ue = void 0);
				return Ue;
			case "link":
				var We = c.tagScope & 1, Ge = c.tagScope & 4, qe = n.rel, Je = n.href, Ye = n.precedence;
				if (c.insertionMode === 4 || We || n.itemProp != null || typeof qe != "string" || typeof Je != "string" || Je === "") {
					_t(e, n);
					var Xe = null;
				} else if (n.rel === "stylesheet") {
					if (typeof Ye != "string" || n.disabled != null || n.onLoad || n.onError) Xe = _t(e, n);
					else {
						var W = a.styles.get(Ye), et = r.styleResources.hasOwnProperty(Je) ? r.styleResources[Je] : void 0;
						if (et !== null) {
							r.styleResources[Je] = null, W || (W = {
								precedence: F(z(Ye)),
								rules: [],
								hrefs: [],
								sheets: /* @__PURE__ */ new Map()
							}, a.styles.set(Ye, W));
							var at = {
								state: 0,
								props: ue({}, n, {
									"data-precedence": n.precedence,
									precedence: null
								})
							};
							if (et) {
								et.length === 2 && Tr(at.props, et);
								var pt = a.preloads.stylesheets.get(Je);
								pt && 0 < pt.length ? pt.length = 0 : at.state = 1;
							}
							W.sheets.set(Je, at), s && s.stylesheets.add(at);
						} else if (W) {
							var ht = W.sheets.get(Je);
							ht && s && s.stylesheets.add(ht);
						}
						l && e.push(Ke), Xe = null;
					}
				} else n.onLoad || n.onError ? Xe = _t(e, n) : (l && e.push(Ke), Xe = Ge ? null : _t(a.hoistableChunks, n));
				return Xe;
			case "script":
				var gt = c.tagScope & 1, kt = n.async;
				if (typeof n.src != "string" || !n.src || !kt || typeof kt == "function" || typeof kt == "symbol" || n.onLoad || n.onError || c.insertionMode === 4 || gt || n.itemProp != null) var At = Tt(e, n);
				else {
					var Mt = n.src;
					if (n.type === "module") var Y = r.moduleScriptResources, Pt = a.preloads.moduleScripts;
					else Y = r.scriptResources, Pt = a.preloads.scripts;
					var X = Y.hasOwnProperty(Mt) ? Y[Mt] : void 0;
					if (X !== null) {
						Y[Mt] = null;
						var Ft = n;
						if (X) {
							X.length === 2 && (Ft = ue({}, n), Tr(Ft, X));
							var It = Pt.get(Mt);
							It && (It.length = 0);
						}
						var Lt = [];
						a.scripts.add(Lt), Tt(Lt, Ft);
					}
					l && e.push(Ke), At = null;
				}
				return At;
			case "style":
				var Rt = c.tagScope & 1, Z = n.precedence, zt = n.href, Bt = n.nonce;
				if (c.insertionMode === 4 || Rt || n.itemProp != null || typeof Z != "string" || typeof zt != "string" || zt === "") {
					e.push(J("style"));
					var Vt = null, Ht = null, Ut;
					for (Ut in n) if (E.call(n, Ut)) {
						var Wt = n[Ut];
						if (Wt != null) switch (Ut) {
							case "children":
								Vt = Wt;
								break;
							case "dangerouslySetInnerHTML":
								Ht = Wt;
								break;
							default: q(e, Ut, Wt);
						}
					}
					e.push(ct);
					var Gt = Array.isArray(Vt) ? 2 > Vt.length ? Vt[0] : null : Vt;
					typeof Gt != "function" && typeof Gt != "symbol" && Gt != null && e.push(F(("" + Gt).replace(vt, yt))), ut(e, Ht, Vt), e.push(Nt("style"));
					var Kt = null;
				} else {
					var qt = a.styles.get(Z);
					if ((r.styleResources.hasOwnProperty(zt) ? r.styleResources[zt] : void 0) !== null) {
						r.styleResources[zt] = null, qt || (qt = {
							precedence: F(z(Z)),
							rules: [],
							hrefs: [],
							sheets: /* @__PURE__ */ new Map()
						}, a.styles.set(Z, qt));
						var Jt = a.nonce.style;
						if (!Jt || Jt === Bt) {
							qt.hrefs.push(F(z(zt)));
							var Yt = qt.rules, Xt = null, Zt = null, Qt;
							for (Qt in n) if (E.call(n, Qt)) {
								var $t = n[Qt];
								if ($t != null) switch (Qt) {
									case "children":
										Xt = $t;
										break;
									case "dangerouslySetInnerHTML": Zt = $t;
								}
							}
							var en = Array.isArray(Xt) ? 2 > Xt.length ? Xt[0] : null : Xt;
							typeof en != "function" && typeof en != "symbol" && en != null && Yt.push(F(("" + en).replace(vt, yt))), ut(Yt, Zt, Xt);
						}
					}
					qt && s && s.styles.add(qt), l && e.push(Ke), Kt = void 0;
				}
				return Kt;
			case "meta":
				var tn = c.tagScope & 1, nn = c.tagScope & 4;
				if (c.insertionMode === 4 || tn || n.itemProp != null) var rn = bt(e, n, "meta", c);
				else l && e.push(Ke), rn = nn ? null : typeof n.charSet == "string" ? bt(a.charsetChunks, n, "meta", c) : n.name === "viewport" ? bt(a.viewportChunks, n, "meta", c) : bt(a.hoistableChunks, n, "meta", c);
				return rn;
			case "listing":
			case "pre":
				e.push(J(t));
				var an = null, on = null, sn;
				for (sn in n) if (E.call(n, sn)) {
					var cn = n[sn];
					if (cn != null) switch (sn) {
						case "children":
							an = cn;
							break;
						case "dangerouslySetInnerHTML":
							on = cn;
							break;
						default: q(e, sn, cn);
					}
				}
				if (U(e, c), e.push(ct), on != null) {
					if (an != null) throw Error(i(60));
					if (typeof on != "object" || !("__html" in on)) throw Error(i(61));
					var ln = on.__html;
					ln != null && (typeof ln == "string" && 0 < ln.length && ln[0] === "\n" ? e.push(Ot, F(ln)) : e.push(F("" + ln)));
				}
				return typeof an == "string" && an[0] === "\n" && e.push(Ot), an;
			case "img":
				var un = c.tagScope & 3, dn = n.src, fn = n.srcSet;
				if (!(n.loading === "lazy" || !dn && !fn || typeof dn != "string" && dn != null || typeof fn != "string" && fn != null || n.fetchPriority === "low" || un) && (typeof dn != "string" || dn[4] !== ":" || dn[0] !== "d" && dn[0] !== "D" || dn[1] !== "a" && dn[1] !== "A" || dn[2] !== "t" && dn[2] !== "T" || dn[3] !== "a" && dn[3] !== "A") && (typeof fn != "string" || fn[4] !== ":" || fn[0] !== "d" && fn[0] !== "D" || fn[1] !== "a" && fn[1] !== "A" || fn[2] !== "t" && fn[2] !== "T" || fn[3] !== "a" && fn[3] !== "A")) {
					s !== null && c.tagScope & 64 && (s.suspenseyImages = !0);
					var pn = typeof n.sizes == "string" ? n.sizes : void 0, mn = fn ? fn + "\n" + (pn || "") : dn, hn = a.preloads.images, gn = hn.get(mn);
					if (gn) (n.fetchPriority === "high" || 10 > a.highImagePreloads.size) && (hn.delete(mn), a.highImagePreloads.add(gn));
					else if (!r.imageResources.hasOwnProperty(mn)) {
						r.imageResources[mn] = Ce;
						var _n = n.crossOrigin, vn = typeof _n == "string" ? _n === "use-credentials" ? _n : "" : void 0, yn = a.headers, bn;
						yn && 0 < yn.remainingCapacity && typeof n.srcSet != "string" && (n.fetchPriority === "high" || 500 > yn.highImagePreloads.length) && (bn = Er(dn, "image", {
							imageSrcSet: n.srcSet,
							imageSizes: n.sizes,
							crossOrigin: vn,
							integrity: n.integrity,
							nonce: n.nonce,
							type: n.type,
							fetchPriority: n.fetchPriority,
							referrerPolicy: n.referrerPolicy
						}), 0 <= (yn.remainingCapacity -= bn.length + 2)) ? (a.resets.image[mn] = Ce, yn.highImagePreloads && (yn.highImagePreloads += ", "), yn.highImagePreloads += bn) : (gn = [], _t(gn, {
							rel: "preload",
							as: "image",
							href: fn ? void 0 : dn,
							imageSrcSet: fn,
							imageSizes: pn,
							crossOrigin: vn,
							integrity: n.integrity,
							type: n.type,
							fetchPriority: n.fetchPriority,
							referrerPolicy: n.referrerPolicy
						}), n.fetchPriority === "high" || 10 > a.highImagePreloads.size ? a.highImagePreloads.add(gn) : (a.bulkPreloads.add(gn), hn.set(mn, gn)));
					}
				}
				return bt(e, n, "img", c);
			case "base":
			case "area":
			case "br":
			case "col":
			case "embed":
			case "hr":
			case "keygen":
			case "param":
			case "source":
			case "track":
			case "wbr": return bt(e, n, t, c);
			case "annotation-xml":
			case "color-profile":
			case "font-face":
			case "font-face-src":
			case "font-face-uri":
			case "font-face-format":
			case "font-face-name":
			case "missing-glyph": break;
			case "head":
				if (2 > c.insertionMode) {
					var xn = o || a.preamble;
					if (xn.headChunks) throw Error(i(545, "`<head>`"));
					o !== null && e.push(St), xn.headChunks = [];
					var Sn = Et(xn.headChunks, n, "head", c);
				} else Sn = Dt(e, n, "head", c);
				return Sn;
			case "body":
				if (2 > c.insertionMode) {
					var Cn = o || a.preamble;
					if (Cn.bodyChunks) throw Error(i(545, "`<body>`"));
					o !== null && e.push(Ct), Cn.bodyChunks = [];
					var wn = Et(Cn.bodyChunks, n, "body", c);
				} else wn = Dt(e, n, "body", c);
				return wn;
			case "html":
				if (c.insertionMode === 0) {
					var Tn = o || a.preamble;
					if (Tn.htmlChunks) throw Error(i(545, "`<html>`"));
					o !== null && e.push(wt), Tn.htmlChunks = [jt];
					var En = Et(Tn.htmlChunks, n, "html", c);
				} else En = Dt(e, n, "html", c);
				return En;
			default: if (t.indexOf("-") !== -1) {
				e.push(J(t));
				var Dn = null, On = null, kn;
				for (kn in n) if (E.call(n, kn)) {
					var An = n[kn];
					if (An != null) {
						var jn = kn;
						switch (kn) {
							case "children":
								Dn = An;
								break;
							case "dangerouslySetInnerHTML":
								On = An;
								break;
							case "style":
								Ze(e, An);
								break;
							case "suppressContentEditableWarning":
							case "suppressHydrationWarning":
							case "ref": break;
							case "className": jn = "class";
							default: if (L(kn) && typeof An != "function" && typeof An != "symbol" && !1 !== An) {
								if (!0 === An) An = "";
								else if (typeof An == "object") continue;
								e.push(Qe, F(jn), $e, F(z(An)), G);
							}
						}
					}
				}
				return U(e, c), e.push(ct), ut(e, On, Dn), Dn;
			}
		}
		return Dt(e, n, t, c);
	}
	var Y = /* @__PURE__ */ new Map();
	function Nt(e) {
		var t = Y.get(e);
		return t === void 0 && (t = I("</" + e + ">"), Y.set(e, t)), t;
	}
	function Pt(e, t) {
		e = e.preamble, e.htmlChunks === null && t.htmlChunks && (e.htmlChunks = t.htmlChunks), e.headChunks === null && t.headChunks && (e.headChunks = t.headChunks), e.bodyChunks === null && t.bodyChunks && (e.bodyChunks = t.bodyChunks);
	}
	function X(e, t) {
		t = t.bootstrapChunks;
		for (var n = 0; n < t.length - 1; n++) N(e, t[n]);
		return n < t.length ? (n = t[n], t.length = 0, P(e, n)) : !0;
	}
	var Ft = I("requestAnimationFrame(function(){$RT=performance.now()});"), It = I("<template id=\""), Lt = I("\"></template>"), Rt = I("<!--&-->"), Z = I("<!--/&-->"), zt = I("<!--$-->"), Bt = I("<!--$?--><template id=\""), Vt = I("\"></template>"), Ht = I("<!--$!-->"), Ut = I("<!--/$-->"), Wt = I("<template"), Gt = I("\""), Kt = I(" data-dgst=\"");
	I(" data-msg=\""), I(" data-stck=\""), I(" data-cstck=\"");
	var qt = I("></template>");
	function Jt(e, t, n) {
		if (N(e, Bt), n === null) throw Error(i(395));
		return N(e, t.boundaryPrefix), N(e, F(n.toString(16))), P(e, Vt);
	}
	var Yt = I("<div hidden id=\""), Xt = I("\">"), Zt = I("</div>"), Qt = I("<svg aria-hidden=\"true\" style=\"display:none\" id=\""), $t = I("\">"), en = I("</svg>"), tn = I("<math aria-hidden=\"true\" style=\"display:none\" id=\""), nn = I("\">"), rn = I("</math>"), an = I("<table hidden id=\""), on = I("\">"), sn = I("</table>"), cn = I("<table hidden><tbody id=\""), ln = I("\">"), un = I("</tbody></table>"), dn = I("<table hidden><tr id=\""), fn = I("\">"), pn = I("</tr></table>"), mn = I("<table hidden><colgroup id=\""), hn = I("\">"), gn = I("</colgroup></table>");
	function _n(e, t, n, r) {
		switch (n.insertionMode) {
			case 0:
			case 1:
			case 3:
			case 2: return N(e, Yt), N(e, t.segmentPrefix), N(e, F(r.toString(16))), P(e, Xt);
			case 4: return N(e, Qt), N(e, t.segmentPrefix), N(e, F(r.toString(16))), P(e, $t);
			case 5: return N(e, tn), N(e, t.segmentPrefix), N(e, F(r.toString(16))), P(e, nn);
			case 6: return N(e, an), N(e, t.segmentPrefix), N(e, F(r.toString(16))), P(e, on);
			case 7: return N(e, cn), N(e, t.segmentPrefix), N(e, F(r.toString(16))), P(e, ln);
			case 8: return N(e, dn), N(e, t.segmentPrefix), N(e, F(r.toString(16))), P(e, fn);
			case 9: return N(e, mn), N(e, t.segmentPrefix), N(e, F(r.toString(16))), P(e, hn);
			default: throw Error(i(397));
		}
	}
	function vn(e, t) {
		switch (t.insertionMode) {
			case 0:
			case 1:
			case 3:
			case 2: return P(e, Zt);
			case 4: return P(e, en);
			case 5: return P(e, rn);
			case 6: return P(e, sn);
			case 7: return P(e, un);
			case 8: return P(e, pn);
			case 9: return P(e, gn);
			default: throw Error(i(397));
		}
	}
	var yn = I("$RS=function(a,b){a=document.getElementById(a);b=document.getElementById(b);for(a.parentNode.removeChild(a);a.firstChild;)b.parentNode.insertBefore(a.firstChild,b);b.parentNode.removeChild(b)};$RS(\""), bn = I("$RS(\""), xn = I("\",\""), Sn = I("\")<\/script>");
	I("<template data-rsi=\"\" data-sid=\""), I("\" data-pid=\"");
	var Cn = I("$RB=[];$RV=function(a){$RT=performance.now();for(var b=0;b<a.length;b+=2){var c=a[b],e=a[b+1];null!==e.parentNode&&e.parentNode.removeChild(e);var f=c.parentNode;if(f){var g=c.previousSibling,h=0;do{if(c&&8===c.nodeType){var d=c.data;if(\"/$\"===d||\"/&\"===d)if(0===h)break;else h--;else\"$\"!==d&&\"$?\"!==d&&\"$~\"!==d&&\"$!\"!==d&&\"&\"!==d||h++}d=c.nextSibling;f.removeChild(c);c=d}while(c);for(;e.firstChild;)f.insertBefore(e.firstChild,c);g.data=\"$\";g._reactRetry&&requestAnimationFrame(g._reactRetry)}}a.length=0};\n$RC=function(a,b){if(b=document.getElementById(b))(a=document.getElementById(a))?(a.previousSibling.data=\"$~\",$RB.push(a,b),2===$RB.length&&(\"number\"!==typeof $RT?requestAnimationFrame($RV.bind(null,$RB)):(a=performance.now(),setTimeout($RV.bind(null,$RB),2300>a&&2E3<a?2300-a:$RT+300-a)))):b.parentNode.removeChild(b)};"), wn = F("$RV=function(B,g){function h(a,c){var e=a.getAttribute(c);e&&(c=a.style,l.push(a,c.viewTransitionName,c.viewTransitionClass),\"auto\"!==e&&(c.viewTransitionClass=e),(a=a.getAttribute(\"vt-name\"))||(a=\"_T_\"+N++ +\"_\"),a=CSS.escape(a)!==a?\"r-\"+btoa(a).replace(/=/g,\"\"):a,c.viewTransitionName=a,C=!0)}var C=!1,N=0,l=[];try{var f=document.__reactViewTransition;if(f){f.finished.finally($RV.bind(null,g));return}var m=new Map;for(f=1;f<g.length;f+=2)for(var k=g[f].querySelectorAll(\"[vt-share]\"),d=0;d<k.length;d++){var b=k[d];m.set(b.getAttribute(\"vt-name\"),b)}var u=[];for(k=0;k<g.length;k+=2){var D=g[k],x=D.parentNode;if(x){var v=x.getBoundingClientRect();if(v.left||v.top||v.width||v.height){b=D;for(f=0;b;){if(8===b.nodeType){var t=b.data;if(\"/$\"===t)if(0===f)break;else f--;else\"$\"!==t&&\"$?\"!==t&&\"$~\"!==t&&\"$!\"!==t||f++}else if(1===b.nodeType){d=b;var E=d.getAttribute(\"vt-name\"),y=m.get(E);h(d,y?\"vt-share\":\"vt-exit\");y&&(h(y,\"vt-share\"),m.set(E,null));for(var F=d.querySelectorAll(\"[vt-share]\"),\nz=0;z<F.length;z++){var G=F[z],H=G.getAttribute(\"vt-name\"),I=m.get(H);I&&(h(G,\"vt-share\"),h(I,\"vt-share\"),m.set(H,null))}var J=d.querySelectorAll(\"[vt-parent-exit]\");for(d=0;d<J.length;d++)h(J[d],\"vt-parent-exit\")}b=b.nextSibling}for(var K=g[k+1],n=K.firstElementChild;n;){null!==m.get(n.getAttribute(\"vt-name\"))&&h(n,\"vt-enter\");var L=n.querySelectorAll(\"[vt-parent-enter]\");for(b=0;b<L.length;b++)h(L[b],\"vt-parent-enter\");n=n.nextElementSibling}b=x;do for(var p=b.firstElementChild;p;){var M=p.getAttribute(\"vt-update\");\nM&&\"none\"!==M&&!l.includes(p)&&h(p,\"vt-update\");p=p.nextElementSibling}while((b=b.parentNode)&&1===b.nodeType&&\"none\"!==b.getAttribute(\"vt-update\"));u.push.apply(u,K.querySelectorAll('img[src]:not([loading=\"lazy\"])'))}}}if(C){var A=document.__reactViewTransition=document.startViewTransition({update:function(){B(g);for(var a=[document.documentElement.clientHeight,document.fonts.ready],c={},e=0;e<u.length;c={g:c.g},e++)if(c.g=u[e],!c.g.complete){var q=c.g.getBoundingClientRect();0<q.bottom&&0<q.right&&\nq.top<window.innerHeight&&q.left<window.innerWidth&&(q=new Promise(function(w){return function(r){w.g.addEventListener(\"load\",r);w.g.addEventListener(\"error\",r)}}(c)),a.push(q))}return Promise.race([Promise.all(a),new Promise(function(w){var r=performance.now();setTimeout(w,2300>r&&2E3<r?2300-r:500)})])},types:[]});A.ready.finally(function(){for(var a=l.length-3;0<=a;a-=3){var c=l[a],e=c.style;e.viewTransitionName=l[a+1];e.viewTransitionClass=l[a+1];\"\"===c.getAttribute(\"style\")&&c.removeAttribute(\"style\")}});\nA.finished.finally(function(){document.__reactViewTransition===A&&(document.__reactViewTransition=null)});$RB=[];return}}catch(a){}B(g)}.bind(null,$RV);"), Tn = I("$RC(\""), En = I("$RM=new Map;$RR=function(n,w,p){function u(q){this._p=null;q()}for(var r=new Map,t=document,h,b,e=t.querySelectorAll(\"link[data-precedence],style[data-precedence]\"),v=[],k=0;b=e[k++];)\"not all\"===b.getAttribute(\"media\")?v.push(b):(\"LINK\"===b.tagName&&$RM.set(b.getAttribute(\"href\"),b),r.set(b.dataset.precedence,h=b));e=0;b=[];var l,a;for(k=!0;;){if(k){var f=p[e++];if(!f){k=!1;e=0;continue}var c=!1,m=0;var d=f[m++];if(a=$RM.get(d)){var g=a._p;c=!0}else{a=t.createElement(\"link\");a.href=d;a.rel=\n\"stylesheet\";for(a.dataset.precedence=l=f[m++];g=f[m++];)a.setAttribute(g,f[m++]);g=a._p=new Promise(function(q,x){a.onload=u.bind(a,q);a.onerror=u.bind(a,x)});$RM.set(d,a)}d=a.getAttribute(\"media\");!g||d&&!matchMedia(d).matches||b.push(g);if(c)continue}else{a=v[e++];if(!a)break;l=a.getAttribute(\"data-precedence\");a.removeAttribute(\"media\")}c=r.get(l)||h;c===h&&(h=a);r.set(l,a);c?c.parentNode.insertBefore(a,c.nextSibling):(c=t.head,c.insertBefore(a,c.firstChild))}if(p=document.getElementById(n))p.previousSibling.data=\n\"$~\";Promise.all(b).then($RC.bind(null,n,w),$RX.bind(null,n,\"CSS failed to load\"))};$RR(\""), Dn = I("$RR(\""), On = I("\",\""), kn = I("\","), An = I("\""), jn = I(")<\/script>");
	I("<template data-rci=\"\" data-bid=\""), I("<template data-rri=\"\" data-bid=\""), I("\" data-sid=\""), I("\" data-sty=\"");
	var Mn = I("$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data=\"$!\",a=a.dataset,null!=c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};"), Nn = I("$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data=\"$!\",a=a.dataset,null!=c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};;$RX(\""), Pn = I("$RX(\""), Fn = I("\""), In = I(","), Ln = I("null"), Rn = I(")<\/script>");
	I("<template data-rxi=\"\" data-bid=\""), I("\" data-dgst=\""), I("\" data-msg=\""), I("\" data-stck=\""), I("\" data-cstck=\"");
	var zn = /[<\u2028\u2029]/g;
	function Bn(e) {
		return JSON.stringify(e).replace(zn, function(e) {
			switch (e) {
				case "<": return "\\u003c";
				case "\u2028": return "\\u2028";
				case "\u2029": return "\\u2029";
				default: throw Error("escapeJSStringsForInstructionScripts encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
			}
		});
	}
	var Vn = /[&><\u2028\u2029]/g;
	function Hn(e) {
		return JSON.stringify(e).replace(Vn, function(e) {
			switch (e) {
				case "&": return "\\u0026";
				case ">": return "\\u003e";
				case "<": return "\\u003c";
				case "\u2028": return "\\u2028";
				case "\u2029": return "\\u2029";
				default: throw Error("escapeJSObjectForInstructionScripts encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
			}
		});
	}
	var Un = I(" media=\"not all\" data-precedence=\""), Wn = I("\" data-href=\""), Gn = I("\">"), Kn = I("</style>"), qn = !1, Jn = !0;
	function Yn(e) {
		var t = e.rules, n = e.hrefs, r = 0;
		if (n.length) {
			for (N(this, we.startInlineStyle), N(this, Un), N(this, e.precedence), N(this, Wn); r < n.length - 1; r++) N(this, n[r]), N(this, rr);
			for (N(this, n[r]), N(this, Gn), r = 0; r < t.length; r++) N(this, t[r]);
			Jn = P(this, Kn), qn = !0, t.length = 0, n.length = 0;
		}
	}
	function Xn(e) {
		return e.state === 2 ? !1 : qn = !0;
	}
	function Zn(e, t, n) {
		return qn = !1, Jn = !0, we = n, t.styles.forEach(Yn, e), we = null, t.stylesheets.forEach(Xn), qn && (n.stylesToHoist = !0), Jn;
	}
	function Qn(e) {
		for (var t = 0; t < e.length; t++) N(this, e[t]);
		e.length = 0;
	}
	var $n = [];
	function er(e) {
		_t($n, e.props);
		for (var t = 0; t < $n.length; t++) N(this, $n[t]);
		$n.length = 0, e.state = 2;
	}
	var tr = I(" data-precedence=\""), nr = I("\" data-href=\""), rr = I(" "), ir = I("\">"), ar = I("</style>");
	function or(e) {
		var t = 0 < e.sheets.size;
		e.sheets.forEach(er, this), e.sheets.clear();
		var n = e.rules, r = e.hrefs;
		if (!t || r.length) {
			if (N(this, we.startInlineStyle), N(this, tr), N(this, e.precedence), e = 0, r.length) {
				for (N(this, nr); e < r.length - 1; e++) N(this, r[e]), N(this, rr);
				N(this, r[e]);
			}
			for (N(this, ir), e = 0; e < n.length; e++) N(this, n[e]);
			N(this, ar), n.length = 0, r.length = 0;
		}
	}
	function sr(e) {
		if (e.state === 0) {
			e.state = 1;
			var t = e.props;
			for (_t($n, {
				rel: "preload",
				as: "style",
				href: e.props.href,
				crossOrigin: t.crossOrigin,
				fetchPriority: t.fetchPriority,
				integrity: t.integrity,
				media: t.media,
				hrefLang: t.hrefLang,
				referrerPolicy: t.referrerPolicy
			}), e = 0; e < $n.length; e++) N(this, $n[e]);
			$n.length = 0;
		}
	}
	function cr(e) {
		e.sheets.forEach(sr, this), e.sheets.clear();
	}
	I("<link rel=\"expect\" href=\"#"), I("\" blocking=\"render\"/>");
	var lr = I(" id=\"");
	function ur(e, t) {
		!(t.instructions & 32) && (t.instructions |= 32, e.push(lr, F(z("_" + t.idPrefix + "R_")), G));
	}
	var dr = I("["), fr = I(",["), pr = I(","), mr = I("]");
	function hr(e, t) {
		N(e, dr);
		var n = dr;
		t.stylesheets.forEach(function(t) {
			if (t.state !== 2) {
				if (t.state === 3) N(e, n), N(e, F(Hn("" + t.props.href))), N(e, mr), n = fr;
				else {
					N(e, n);
					var r = t.props["data-precedence"], a = t.props;
					for (var o in N(e, F(Hn(ve("" + t.props.href)))), r = "" + r, N(e, pr), N(e, F(Hn(r))), a) if (E.call(a, o) && (r = a[o], r != null)) switch (o) {
						case "href":
						case "rel":
						case "precedence":
						case "data-precedence": break;
						case "children":
						case "dangerouslySetInnerHTML": throw Error(i(399, "link"));
						default: gr(e, o, r);
					}
					N(e, mr), n = fr, t.state = 3;
				}
			}
		}), N(e, mr);
	}
	function gr(e, t, n) {
		var r = t.toLowerCase();
		switch (typeof n) {
			case "function":
			case "symbol": return;
		}
		switch (t) {
			case "innerHTML":
			case "dangerouslySetInnerHTML":
			case "suppressContentEditableWarning":
			case "suppressHydrationWarning":
			case "style":
			case "ref": return;
			case "className":
				r = "class", t = "" + n;
				break;
			case "hidden":
				if (!1 === n) return;
				t = "";
				break;
			case "src":
			case "href":
				n = ve(n), t = "" + n;
				break;
			default:
				if (2 < t.length && (t[0] === "o" || t[0] === "O") && (t[1] === "n" || t[1] === "N") || !L(t)) return;
				t = "" + n;
		}
		N(e, pr), N(e, F(Hn(r))), N(e, pr), N(e, F(Hn(t)));
	}
	function _r() {
		return {
			styles: /* @__PURE__ */ new Set(),
			stylesheets: /* @__PURE__ */ new Set(),
			suspenseyImages: !1
		};
	}
	function vr(e) {
		var t = na || null;
		if (t) {
			var n = t.resumableState, r = t.renderState;
			if (typeof e == "string" && e) {
				if (!n.dnsResources.hasOwnProperty(e)) {
					n.dnsResources[e] = null, n = r.headers;
					var i, a;
					(a = n && 0 < n.remainingCapacity) && (a = (i = "<" + ("" + e).replace(Dr, Or) + ">; rel=dns-prefetch", 0 <= (n.remainingCapacity -= i.length + 2))), a ? (r.resets.dns[e] = null, n.preconnects && (n.preconnects += ", "), n.preconnects += i) : (i = [], _t(i, {
						href: e,
						rel: "dns-prefetch"
					}), r.preconnects.add(i));
				}
				to(t);
			}
		} else Se.D(e);
	}
	function yr(e, t) {
		var n = na || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (typeof e == "string" && e) {
				var a = t === "use-credentials" ? "credentials" : typeof t == "string" ? "anonymous" : "default";
				if (!r.connectResources[a].hasOwnProperty(e)) {
					r.connectResources[a][e] = null, r = i.headers;
					var o, s;
					if (s = r && 0 < r.remainingCapacity) {
						if (s = "<" + ("" + e).replace(Dr, Or) + ">; rel=preconnect", typeof t == "string") {
							var c = ("" + t).replace(kr, Ar);
							s += "; crossorigin=\"" + c + "\"";
						}
						s = (o = s, 0 <= (r.remainingCapacity -= o.length + 2));
					}
					s ? (i.resets.connect[a][e] = null, r.preconnects && (r.preconnects += ", "), r.preconnects += o) : (a = [], _t(a, {
						rel: "preconnect",
						href: e,
						crossOrigin: t
					}), i.preconnects.add(a));
				}
				to(n);
			}
		} else Se.C(e, t);
	}
	function br(e, t, n) {
		var r = na || null;
		if (r) {
			var i = r.resumableState, a = r.renderState;
			if (t && e) {
				switch (t) {
					case "image":
						if (n) var o = n.imageSrcSet, s = n.imageSizes, c = n.fetchPriority;
						var l = o ? o + "\n" + (s || "") : e;
						if (i.imageResources.hasOwnProperty(l)) return;
						i.imageResources[l] = Ce, i = a.headers;
						var u;
						i && 0 < i.remainingCapacity && typeof o != "string" && c === "high" && (u = Er(e, t, n), 0 <= (i.remainingCapacity -= u.length + 2)) ? (a.resets.image[l] = Ce, i.highImagePreloads && (i.highImagePreloads += ", "), i.highImagePreloads += u) : (i = [], _t(i, ue({
							rel: "preload",
							href: o ? void 0 : e,
							as: t
						}, n)), c === "high" ? a.highImagePreloads.add(i) : (a.bulkPreloads.add(i), a.preloads.images.set(l, i)));
						break;
					case "style":
						if (i.styleResources.hasOwnProperty(e)) return;
						o = [], _t(o, ue({
							rel: "preload",
							href: e,
							as: t
						}, n)), i.styleResources[e] = !n || typeof n.crossOrigin != "string" && typeof n.integrity != "string" ? Ce : [n.crossOrigin, n.integrity], a.preloads.stylesheets.set(e, o), a.bulkPreloads.add(o);
						break;
					case "script":
						if (i.scriptResources.hasOwnProperty(e)) return;
						o = [], a.preloads.scripts.set(e, o), a.bulkPreloads.add(o), _t(o, ue({
							rel: "preload",
							href: e,
							as: t
						}, n)), i.scriptResources[e] = !n || typeof n.crossOrigin != "string" && typeof n.integrity != "string" ? Ce : [n.crossOrigin, n.integrity];
						break;
					default:
						if (i.unknownResources.hasOwnProperty(t)) {
							if (o = i.unknownResources[t], o.hasOwnProperty(e)) return;
						} else o = {}, i.unknownResources[t] = o;
						o[e] = Ce, (i = a.headers) && 0 < i.remainingCapacity && t === "font" && (l = Er(e, t, n), 0 <= (i.remainingCapacity -= l.length + 2)) ? (a.resets.font[e] = Ce, i.fontPreloads && (i.fontPreloads += ", "), i.fontPreloads += l) : (i = [], e = ue({
							rel: "preload",
							href: e,
							as: t
						}, n), _t(i, e), t === "font" ? a.fontPreloads.add(i) : a.bulkPreloads.add(i));
				}
				to(r);
			}
		} else Se.L(e, t, n);
	}
	function xr(e, t) {
		var n = na || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (e) {
				var a = t && typeof t.as == "string" ? t.as : "script";
				if (a === "script") {
					if (r.moduleScriptResources.hasOwnProperty(e)) return;
					a = [], r.moduleScriptResources[e] = !t || typeof t.crossOrigin != "string" && typeof t.integrity != "string" ? Ce : [t.crossOrigin, t.integrity], i.preloads.moduleScripts.set(e, a);
				} else {
					if (r.moduleUnknownResources.hasOwnProperty(a)) {
						var o = r.moduleUnknownResources[a];
						if (o.hasOwnProperty(e)) return;
					} else o = {}, r.moduleUnknownResources[a] = o;
					a = [], o[e] = Ce;
				}
				_t(a, ue({
					rel: "modulepreload",
					href: e
				}, t)), i.bulkPreloads.add(a), to(n);
			}
		} else Se.m(e, t);
	}
	function Sr(e, t, n) {
		var r = na || null;
		if (r) {
			var i = r.resumableState, a = r.renderState;
			if (e) {
				t ||= "default";
				var o = a.styles.get(t), s = i.styleResources.hasOwnProperty(e) ? i.styleResources[e] : void 0;
				s !== null && (i.styleResources[e] = null, o || (o = {
					precedence: F(z(t)),
					rules: [],
					hrefs: [],
					sheets: /* @__PURE__ */ new Map()
				}, a.styles.set(t, o)), t = {
					state: 0,
					props: ue({
						rel: "stylesheet",
						href: e,
						"data-precedence": t
					}, n)
				}, s && (s.length === 2 && Tr(t.props, s), (a = a.preloads.stylesheets.get(e)) && 0 < a.length ? a.length = 0 : t.state = 1), o.sheets.set(e, t), to(r));
			}
		} else Se.S(e, t, n);
	}
	function Cr(e, t) {
		var n = na || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (e) {
				var a = r.scriptResources.hasOwnProperty(e) ? r.scriptResources[e] : void 0;
				a !== null && (r.scriptResources[e] = null, t = ue({
					src: e,
					async: !0
				}, t), a && (a.length === 2 && Tr(t, a), e = i.preloads.scripts.get(e)) && (e.length = 0), e = [], i.scripts.add(e), Tt(e, t), to(n));
			}
		} else Se.X(e, t);
	}
	function wr(e, t) {
		var n = na || null;
		if (n) {
			var r = n.resumableState, i = n.renderState;
			if (e) {
				var a = r.moduleScriptResources.hasOwnProperty(e) ? r.moduleScriptResources[e] : void 0;
				a !== null && (r.moduleScriptResources[e] = null, t = ue({
					src: e,
					type: "module",
					async: !0
				}, t), a && (a.length === 2 && Tr(t, a), e = i.preloads.moduleScripts.get(e)) && (e.length = 0), e = [], i.scripts.add(e), Tt(e, t), to(n));
			}
		} else Se.M(e, t);
	}
	function Tr(e, t) {
		e.crossOrigin ??= t[0], e.integrity ??= t[1];
	}
	function Er(e, t, n) {
		for (var r in e = ("" + e).replace(Dr, Or), t = ("" + t).replace(kr, Ar), t = "<" + e + ">; rel=preload; as=\"" + t + "\"", n) E.call(n, r) && (e = n[r], typeof e == "string" && (t += "; " + r.toLowerCase() + "=\"" + ("" + e).replace(kr, Ar) + "\""));
		return t;
	}
	var Dr = /[<>\r\n]/g;
	function Or(e) {
		switch (e) {
			case "<": return "%3C";
			case ">": return "%3E";
			case "\n": return "%0A";
			case "\r": return "%0D";
			default: throw Error("escapeLinkHrefForHeaderContextReplacer encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
		}
	}
	var kr = /["';,\r\n]/g;
	function Ar(e) {
		switch (e) {
			case "\"": return "%22";
			case "'": return "%27";
			case ";": return "%3B";
			case ",": return "%2C";
			case "\n": return "%0A";
			case "\r": return "%0D";
			default: throw Error("escapeStringForLinkHeaderQuotedParamValueContextReplacer encountered a match it does not know how to replace. this means the match regex and the replacement characters are no longer in sync. This is a bug in React");
		}
	}
	function jr(e) {
		this.styles.add(e);
	}
	function Mr(e) {
		this.stylesheets.add(e);
	}
	function Nr(e, t) {
		t.styles.forEach(jr, e), t.stylesheets.forEach(Mr, e), t.suspenseyImages && (e.suspenseyImages = !0);
	}
	function Pr(e, t) {
		return t ? e.suspenseyImages : 0 < e.stylesheets.size || e.suspenseyImages;
	}
	var Fr = Function.prototype.bind, Ir = Symbol.for("react.client.reference");
	function Lr(e) {
		if (e == null) return null;
		if (typeof e == "function") return e.$$typeof === Ir ? null : e.displayName || e.name || null;
		if (typeof e == "string") return e;
		switch (e) {
			case c: return "Fragment";
			case u: return "Profiler";
			case l: return "StrictMode";
			case m: return "Suspense";
			case h: return "SuspenseList";
			case y: return "Activity";
			case S: return "ViewTransition";
		}
		if (typeof e == "object") switch (e.$$typeof) {
			case s: return "Portal";
			case f: return e.displayName || "Context";
			case d: return (e._context.displayName || "Context") + ".Consumer";
			case p:
				var t = e.render;
				return e = e.displayName, e ||= (e = t.displayName || t.name || "", e === "" ? "ForwardRef" : "ForwardRef(" + e + ")"), e;
			case g: return t = e.displayName || null, t === null ? Lr(e.type) || "Memo" : t;
			case _:
				t = e._payload, e = e._init;
				try {
					return Lr(e(t));
				} catch {}
		}
		return null;
	}
	var Rr = {}, zr = null;
	function Br(e, t) {
		if (e !== t) {
			e.context._currentValue = e.parentValue, e = e.parent;
			var n = t.parent;
			if (e === null) {
				if (n !== null) throw Error(i(401));
			} else {
				if (n === null) throw Error(i(401));
				Br(e, n);
			}
			t.context._currentValue = t.value;
		}
	}
	function Vr(e) {
		e.context._currentValue = e.parentValue, e = e.parent, e !== null && Vr(e);
	}
	function Hr(e) {
		var t = e.parent;
		t !== null && Hr(t), e.context._currentValue = e.value;
	}
	function Ur(e, t) {
		if (e.context._currentValue = e.parentValue, e = e.parent, e === null) throw Error(i(402));
		e.depth === t.depth ? Br(e, t) : Ur(e, t);
	}
	function Wr(e, t) {
		var n = t.parent;
		if (n === null) throw Error(i(402));
		e.depth === n.depth ? Br(e, n) : Wr(e, n), t.context._currentValue = t.value;
	}
	function Gr(e) {
		var t = zr;
		t !== e && (t === null ? Hr(e) : e === null ? Vr(t) : t.depth === e.depth ? Br(t, e) : t.depth > e.depth ? Ur(t, e) : Wr(t, e), zr = e);
	}
	var Kr = {
		enqueueSetState: function(e, t) {
			e = e._reactInternals, e.queue !== null && e.queue.push(t);
		},
		enqueueReplaceState: function(e, t) {
			e = e._reactInternals, e.replace = !0, e.queue = [t];
		},
		enqueueForceUpdate: function() {}
	}, qr = {
		id: 1,
		overflow: ""
	};
	function Jr(e) {
		var t = e.overflow;
		return e = e.id, (e & ~(1 << 32 - Xr(e) - 1)).toString(32) + t;
	}
	function Yr(e, t, n) {
		var r = e.id;
		e = e.overflow;
		var i = 32 - Xr(r) - 1;
		r &= ~(1 << i), n += 1;
		var a = 32 - Xr(t) + i;
		if (30 < a) {
			var o = i - i % 5;
			return a = (r & (1 << o) - 1).toString(32), r >>= o, i -= o, {
				id: 1 << 32 - Xr(t) + i | n << i | r,
				overflow: a + e
			};
		}
		return {
			id: 1 << a | n << i | r,
			overflow: e
		};
	}
	var Xr = Math.clz32 ? Math.clz32 : $r, Zr = Math.log, Qr = Math.LN2;
	function $r(e) {
		return e >>>= 0, e === 0 ? 32 : 31 - (Zr(e) / Qr | 0) | 0;
	}
	function ei() {}
	var ti = Error(i(460));
	function ni(e, t, n) {
		switch (n = e[n], n === void 0 ? e.push(t) : n !== t && (t.then(ei, ei), t = n), t.status) {
			case "fulfilled": return t.value;
			case "rejected": throw e = t.reason, e === void 0 && !("reason" in t) ? Error(i(600)) : e;
			default:
				switch (typeof t.status == "string" ? t.then(ei, ei) : (e = t, e.status = "pending", e.then(function(e) {
					if (t.status === "pending") {
						var n = t;
						n.status = "fulfilled", n.value = e;
					}
				}, function(e) {
					if (t.status === "pending") {
						var n = t;
						n.status = "rejected", n.reason = e;
					}
				})), t.status) {
					case "fulfilled": return t.value;
					case "rejected": throw t.reason;
				}
				throw ri = t, ti;
		}
	}
	var ri = null;
	function ii() {
		if (ri === null) throw Error(i(459));
		var e = ri;
		return ri = null, e;
	}
	function ai(e, t) {
		return e === t && (e !== 0 || 1 / e == 1 / t) || e !== e && t !== t;
	}
	var oi = typeof Object.is == "function" ? Object.is : ai, si = null, ci = null, li = null, ui = null, di = null, fi = null, pi = !1, mi = !1, hi = 0, gi = 0, _i = -1, vi = 0, yi = null;
	function bi(e) {
		if (e = e._reason, typeof e == "function") try {
			var t = e();
		} catch {
			t = "The reason for browser-only rendering could not be determined because its initializer threw.";
		}
		else t = e;
		return t = Error(i(603), e === void 0 ? void 0 : { cause: t }), Object.defineProperty(t, ee, { value: !0 }), t;
	}
	function xi(e) {
		return typeof e != "object" || !e ? !1 : !0 === e[ee];
	}
	function Si(e) {
		var t = Error(i(604), E.call(e, "cause") ? { cause: e.cause } : void 0);
		if (e = e.stack, e !== void 0) {
			var n = e.indexOf("\n");
			t.stack = t.name + ": " + t.message + (n === -1 ? "" : e.slice(n));
		} else t.stack = void 0;
		return t;
	}
	var Ci = null, wi = 0;
	function Ti() {
		if (si === null) throw Error(i(321));
		return si;
	}
	function Ei() {
		if (0 < wi) throw Error(i(312));
		return {
			memoizedState: null,
			queue: null,
			next: null
		};
	}
	function Di() {
		return fi === null ? di === null ? (pi = !1, di = fi = Ei()) : (pi = !0, fi = di) : fi.next === null ? (pi = !1, fi = fi.next = Ei()) : (pi = !0, fi = fi.next), fi;
	}
	function Oi() {
		var e = yi;
		return yi = null, e;
	}
	function ki() {
		ui = li = ci = si = null, mi = !1, di = null, wi = 0, fi = Ci = null;
	}
	function Ai(e, t) {
		return typeof t == "function" ? t(e) : t;
	}
	function ji(e, t, n) {
		if (si = Ti(), fi = Di(), pi) {
			var r = fi.queue;
			if (t = r.dispatch, Ci !== null && (n = Ci.get(r), n !== void 0)) {
				Ci.delete(r), r = fi.memoizedState;
				do
					r = e(r, n.action), n = n.next;
				while (n !== null);
				return fi.memoizedState = r, [r, t];
			}
			return [fi.memoizedState, t];
		}
		return e = e === Ai ? typeof t == "function" ? t() : t : n === void 0 ? t : n(t), fi.memoizedState = e, e = fi.queue = {
			last: null,
			dispatch: null
		}, e = e.dispatch = Ni.bind(null, si, e), [fi.memoizedState, e];
	}
	function Mi(e, t) {
		if (si = Ti(), fi = Di(), t = t === void 0 ? null : t, fi !== null) {
			var n = fi.memoizedState;
			if (n !== null && t !== null) {
				var r = n[1];
				e: if (r === null) r = !1;
				else {
					for (var i = 0; i < r.length && i < t.length; i++) if (!oi(t[i], r[i])) {
						r = !1;
						break e;
					}
					r = !0;
				}
				if (r) return n[0];
			}
		}
		return e = e(), fi.memoizedState = [e, t], e;
	}
	function Ni(e, t, n) {
		if (25 <= wi) throw Error(i(301));
		if (e === si) {
			if (mi = !0, e = {
				action: n,
				next: null
			}, Ci === null && (Ci = /* @__PURE__ */ new Map()), n = Ci.get(t), n === void 0) Ci.set(t, e);
			else {
				for (t = n; t.next !== null;) t = t.next;
				t.next = e;
			}
		}
	}
	function Pi() {
		throw Error(i(440));
	}
	function Fi() {
		throw Error(i(394));
	}
	function Ii() {
		throw Error(i(479));
	}
	function Li(e, t, n) {
		Ti();
		var r = gi++, i = li;
		if (typeof e.$$FORM_ACTION == "function") {
			var a = null, o = ui;
			i = i.formState;
			var s = e.$$IS_SIGNATURE_EQUAL;
			if (i !== null && typeof s == "function") {
				var c = i[1];
				s.call(e, i[2], i[3]) && (a = n === void 0 ? "k" + D(JSON.stringify([
					o,
					null,
					r
				]), 0) : "p" + n, c === a && (_i = r, t = i[0]));
			}
			var l = e.bind(null, t);
			return e = function(e) {
				l(e);
			}, typeof l.$$FORM_ACTION == "function" && (e.$$FORM_ACTION = function(e) {
				e = l.$$FORM_ACTION(e), n !== void 0 && (n += "", e.action = n);
				var t = e.data;
				return t && (a === null && (a = n === void 0 ? "k" + D(JSON.stringify([
					o,
					null,
					r
				]), 0) : "p" + n), t.append("$ACTION_KEY", a)), e;
			}), [
				t,
				e,
				!1
			];
		}
		var u = e.bind(null, t);
		return [
			t,
			function(e) {
				u(e);
			},
			!1
		];
	}
	function Ri(e) {
		var t = vi;
		return vi += 1, yi === null && (yi = []), ni(yi, e, t);
	}
	function zi() {
		throw Error(i(393));
	}
	var Bi = {
		readContext: function(e) {
			return e._currentValue;
		},
		use: function(e) {
			if (typeof e == "object" && e) {
				if (typeof e.then == "function") return Ri(e);
				if (e.$$typeof === ee) throw bi(e);
				if (e.$$typeof === f) return e._currentValue;
			}
			throw Error(i(438, String(e)));
		},
		useContext: function(e) {
			return Ti(), e._currentValue;
		},
		useMemo: Mi,
		useReducer: ji,
		useRef: function(e) {
			si = Ti(), fi = Di();
			var t = fi.memoizedState;
			return t === null ? (e = { current: e }, fi.memoizedState = e) : t;
		},
		useState: function(e) {
			return ji(Ai, e);
		},
		useInsertionEffect: ei,
		useLayoutEffect: ei,
		useCallback: function(e, t) {
			return Mi(function() {
				return e;
			}, t);
		},
		useImperativeHandle: ei,
		useEffect: ei,
		useDebugValue: ei,
		useDeferredValue: function(e, t) {
			return Ti(), t === void 0 ? e : t;
		},
		useTransition: function() {
			return Ti(), [!1, Fi];
		},
		useId: function() {
			var e = Jr(ci.treeContext), t = Vi;
			if (t === null) throw Error(i(404));
			return Ge(t, e, hi++);
		},
		useSyncExternalStore: function(e, t, n) {
			if (n === void 0) throw Error(i(407));
			return n();
		},
		useOptimistic: function(e) {
			return Ti(), [e, Ii];
		},
		useActionState: Li,
		useFormState: Li,
		useHostTransitionStatus: function() {
			return Ti(), xe;
		},
		useMemoCache: function(e) {
			for (var t = Array(e), n = 0; n < e; n++) t[n] = x;
			return t;
		},
		useCacheRefresh: function() {
			return zi;
		},
		useEffectEvent: function() {
			return Pi;
		}
	}, Vi = null, Hi = {
		getCacheForType: function() {
			throw Error(i(248));
		},
		cacheSignal: function() {
			throw Error(i(248));
		}
	}, Ui, Wi;
	function Gi(e) {
		if (Ui === void 0) try {
			throw Error();
		} catch (e) {
			var t = e.stack.trim().match(/\n( *(at )?)/);
			Ui = t && t[1] || "", Wi = -1 < e.stack.indexOf("\n    at") ? " (<anonymous>)" : -1 < e.stack.indexOf("@") ? "@unknown:0:0" : "";
		}
		return "\n" + Ui + e + Wi;
	}
	var Ki = !1;
	function Q(e, t) {
		if (!e || Ki) return "";
		Ki = !0;
		var n = Error.prepareStackTrace;
		Error.prepareStackTrace = void 0;
		try {
			var r = { DetermineComponentFrameRoot: function() {
				try {
					if (t) {
						var n = function() {
							throw Error();
						};
						if (Object.defineProperty(n.prototype, "props", { set: function() {
							throw Error();
						} }), typeof Reflect == "object" && Reflect.construct) {
							try {
								Reflect.construct(n, []);
							} catch (e) {
								var r = e;
							}
							Reflect.construct(e, [], n);
						} else {
							try {
								n.call();
							} catch (e) {
								r = e;
							}
							n = !1;
							try {
								var i = Object.getOwnPropertyDescriptor(e.prototype, "props");
								Object.defineProperty(e.prototype, "props", {
									configurable: !0,
									set: function() {
										throw Error();
									}
								}), n = !0, new e();
							} finally {
								n && (i === void 0 ? delete e.prototype.props : Object.defineProperty(e.prototype, "props", i));
							}
						}
					} else {
						try {
							throw Error();
						} catch (e) {
							r = e;
						}
						(n = e()) && typeof n.catch == "function" && n.catch(function() {});
					}
				} catch (e) {
					if (e && r && typeof e.stack == "string") return [e.stack, r.stack];
				}
				return [null, null];
			} };
			r.DetermineComponentFrameRoot.displayName = "DetermineComponentFrameRoot";
			var i = Object.getOwnPropertyDescriptor(r.DetermineComponentFrameRoot, "name");
			i && i.configurable && Object.defineProperty(r.DetermineComponentFrameRoot, "name", { value: "DetermineComponentFrameRoot" });
			var a = r.DetermineComponentFrameRoot(), o = a[0], s = a[1];
			if (o && s) {
				var c = o.split("\n"), l = s.split("\n");
				for (i = r = 0; r < c.length && !c[r].includes("DetermineComponentFrameRoot");) r++;
				for (; i < l.length && !l[i].includes("DetermineComponentFrameRoot");) i++;
				if (r === c.length || i === l.length) for (r = c.length - 1, i = l.length - 1; 1 <= r && 0 <= i && c[r] !== l[i];) i--;
				for (; 1 <= r && 0 <= i; r--, i--) if (c[r] !== l[i]) {
					if (r !== 1 || i !== 1) do
						if (r--, i--, 0 > i || c[r] !== l[i]) {
							var u = "\n" + c[r].replace(" at new ", " at ");
							return e.displayName && u.includes("<anonymous>") && (u = u.replace("<anonymous>", e.displayName)), u;
						}
					while (1 <= r && 0 <= i);
					break;
				}
			}
		} finally {
			Ki = !1, Error.prepareStackTrace = n;
		}
		return (n = e ? e.displayName || e.name : "") ? Gi(n) : "";
	}
	function qi(e) {
		if (typeof e == "string") return Gi(e);
		if (typeof e == "function") return e.prototype && e.prototype.isReactComponent ? Q(e, !0) : Q(e, !1);
		if (typeof e == "object" && e) {
			switch (e.$$typeof) {
				case p: return Q(e.render, !1);
				case g: return Q(e.type, !1);
				case _:
					var t = e, n = t._payload;
					t = t._init;
					try {
						e = t(n);
					} catch {
						return Gi("Lazy");
					}
					return qi(e);
			}
			if (typeof e.name == "string") {
				e: {
					n = e.name, t = e.env;
					var r = e.debugLocation;
					if (r != null && (e = Error.prepareStackTrace, Error.prepareStackTrace = void 0, r = r.stack, Error.prepareStackTrace = e, r.startsWith("Error: react-stack-top-frame\n") && (r = r.slice(29)), e = r.indexOf("\n"), e !== -1 && (r = r.slice(e + 1)), e = r.indexOf("react_stack_bottom_frame"), e !== -1 && (e = r.lastIndexOf("\n", e)), e = e === -1 ? "" : r = r.slice(0, e), r = e.lastIndexOf("\n"), e = r === -1 ? e : e.slice(r + 1), e.indexOf(n) !== -1)) {
						n = "\n" + e;
						break e;
					}
					n = Gi(n + (t ? " [" + t + "]" : ""));
				}
				return n;
			}
		}
		switch (e) {
			case h: return Gi("SuspenseList");
			case m: return Gi("Suspense");
			case S: return Gi("ViewTransition");
		}
		return "";
	}
	function Ji(e, t) {
		return e = e == null || typeof e == "string" ? e : e.default, t = t == null || typeof t == "string" ? t : t.default, t == null ? e === "auto" ? null : e : t === "auto" ? null : t;
	}
	function Yi(e, t) {
		return (500 < t.byteSize || Pr(t.contentState, !1) || t.defer) && t.preamble === null;
	}
	function Xi(e) {
		if (typeof e == "object" && e && typeof e.environmentName == "string") {
			var t = e.environmentName;
			e = [e].slice(0), typeof e[0] == "string" ? e.splice(0, 1, "%c%s%c " + e[0], "background: #e6e6e6;background: light-dark(rgba(0,0,0,0.1), rgba(255,255,255,0.25));color: #000000;color: light-dark(#000000, #ffffff);border-radius: 2px", " " + t + " ", "") : e.splice(0, 0, "%c%s%c", "background: #e6e6e6;background: light-dark(rgba(0,0,0,0.1), rgba(255,255,255,0.25));color: #000000;color: light-dark(#000000, #ffffff);border-radius: 2px", " " + t + " ", ""), e.unshift(console), t = Fr.apply(console.error, e), t();
		} else console.error(e);
		return null;
	}
	function Zi(e, t, n, r, i, a, o, s, c, l, u) {
		var d = /* @__PURE__ */ new Set();
		this.destination = null, this.flushScheduled = !1, this.resumableState = e, this.renderState = t, this.rootFormatContext = n, this.progressiveChunkSize = r === void 0 ? 12800 : r, this.status = 10, this.fatalError = null, this.aborted = !1, this.pendingRootTasks = this.allPendingTasks = this.nextSegmentId = 0, this.completedPreambleSegments = this.completedRootSegment = null, this.byteSize = 0, this.abortableTasks = d, this.pingedTasks = [], this.currentTask = null, this.clientRenderedBoundaries = [], this.completedBoundaries = [], this.partialBoundaries = [], this.postponedState = this.trackedPostpones = null, this.onError = i === void 0 ? Xi : i, this.onBrowserBailout = a === void 0 ? ei : a, this.onAllReady = o === void 0 ? ei : o, this.onShellReady = s === void 0 ? ei : s, this.onShellError = c === void 0 ? ei : c, this.onFatalError = l === void 0 ? ei : l, this.renderLifetimeController = null, this.formState = u === void 0 ? null : u;
	}
	function Qi(e, t, n, r, i, a, o, s, c, l, u, d) {
		return t = new Zi(t, n, r, i, a, o, s, c, l, u, d), n = sa(t, 0, null, r, !1, !1), n.parentFlushed = !0, e = aa(t, null, e, -1, null, n, null, null, t.abortableTasks, null, r, null, qr, null, null), ca(e), t.pingedTasks.push(e), t;
	}
	function $i(e, t, n, r, i, a, o, s, c, l, u) {
		return e = Qi(e, t, n, r, i, a, o, s, c, l, u, void 0), e.trackedPostpones = {
			workingMap: /* @__PURE__ */ new Map(),
			rootNodes: [],
			rootSlots: null
		}, e;
	}
	function ea(e, t, n, r, i, a, o, s, c) {
		return n = new Zi(t.resumableState, n, t.rootFormatContext, t.progressiveChunkSize, r, i, a, o, s, c, null), n.nextSegmentId = t.nextSegmentId, typeof t.replaySlots == "number" ? (r = sa(n, 0, null, t.rootFormatContext, !1, !1), r.parentFlushed = !0, e = aa(n, null, e, -1, null, r, null, null, n.abortableTasks, null, t.rootFormatContext, null, qr, null, null), ca(e), n.pingedTasks.push(e), n) : (e = oa(n, null, {
			nodes: t.replayNodes,
			slots: t.replaySlots,
			pendingTasks: 0
		}, e, -1, null, null, n.abortableTasks, null, t.rootFormatContext, null, qr, null, null), ca(e), n.pingedTasks.push(e), n);
	}
	function ta(e, t, n, r, i, a, o, s, c) {
		return e = ea(e, t, n, r, i, a, o, s, c), e.trackedPostpones = {
			workingMap: /* @__PURE__ */ new Map(),
			rootNodes: [],
			rootSlots: null
		}, e;
	}
	var na = null;
	function ra(e, t) {
		e.pingedTasks.push(t), e.pingedTasks.length === 1 && (e.flushScheduled = e.destination !== null, e.trackedPostpones !== null || e.status === 10 ? ae(function() {
			return Va(e);
		}) : A(function() {
			return Va(e);
		}));
	}
	function ia(e, t, n, r, i) {
		return n = {
			status: 0,
			rootSegmentID: -1,
			parentFlushed: !1,
			pendingTasks: 0,
			row: t,
			completedSegments: [],
			byteSize: 0,
			defer: i,
			fallbackAbortableTasks: n,
			errorDigest: null,
			contentState: _r(),
			fallbackState: _r(),
			preamble: r,
			tracked: null
		}, t !== null && (t.pendingTasks++, r = t.boundaries, r !== null && (e.allPendingTasks++, n.pendingTasks++, r.push(n)), e = t.inheritedHoistables, e !== null && Nr(n.contentState, e)), n;
	}
	function aa(e, t, n, r, i, a, o, s, c, l, u, d, f, p, m) {
		e.allPendingTasks++, i === null ? e.pendingRootTasks++ : i.pendingTasks++, p !== null && p.pendingTasks++;
		var h = {
			replay: null,
			node: n,
			childIndex: r,
			ping: {
				resolve: function() {
					return ra(e, h);
				},
				reject: function(t) {
					e.aborted ? h.abortSet.delete(h) && Pa(h, e, t) : ra(e, h);
				}
			},
			blockedBoundary: i,
			blockedSegment: a,
			blockedPreamble: o,
			hoistableState: s,
			abortSet: c,
			keyPath: l,
			formatContext: u,
			context: d,
			treeContext: f,
			row: p,
			componentStack: m,
			thenableState: t
		};
		return c.add(h), h;
	}
	function oa(e, t, n, r, i, a, o, s, c, l, u, d, f, p) {
		e.allPendingTasks++, a === null ? e.pendingRootTasks++ : a.pendingTasks++, f !== null && f.pendingTasks++, n.pendingTasks++;
		var m = {
			replay: n,
			node: r,
			childIndex: i,
			ping: {
				resolve: function() {
					return ra(e, m);
				},
				reject: function(t) {
					e.aborted ? m.abortSet.delete(m) && Pa(m, e, t) : ra(e, m);
				}
			},
			blockedBoundary: a,
			blockedSegment: null,
			blockedPreamble: null,
			hoistableState: o,
			abortSet: s,
			keyPath: c,
			formatContext: l,
			context: u,
			treeContext: d,
			row: f,
			componentStack: p,
			thenableState: t
		};
		return s.add(m), m;
	}
	function sa(e, t, n, r, i, a) {
		return {
			status: 0,
			parentFlushed: !1,
			id: -1,
			index: t,
			chunks: [],
			children: [],
			preambleChildren: [],
			parentFormatContext: r,
			boundary: n,
			lastPushedText: i,
			textEmbedded: a
		};
	}
	function ca(e) {
		var t = e.node;
		if (typeof t == "object" && t) switch (t.$$typeof) {
			case a: e.componentStack = {
				parent: e.componentStack,
				type: t.type
			};
		}
	}
	function la(e) {
		return e === null ? null : {
			parent: e.parent,
			type: "Suspense Fallback"
		};
	}
	function ua(e) {
		var t = {};
		return e && Object.defineProperty(t, "componentStack", {
			configurable: !0,
			enumerable: !0,
			get: function() {
				try {
					var n = "", r = e;
					do
						n += qi(r.type), r = r.parent;
					while (r);
					var i = n;
				} catch (e) {
					i = "\nError generating stack: " + e.message + "\n" + e.stack;
				}
				return Object.defineProperty(t, "componentStack", { value: i }), i;
			}
		}), t;
	}
	function da(e, t, n) {
		if (xi(t)) return e = e.onBrowserBailout, e(t, n), "";
		if (e = e.onError, t = e(t, n), t == null || typeof t == "string") return t === "" ? void 0 : t;
	}
	function fa(e, t) {
		var n = e.onShellError, r = e.onFatalError;
		e.pendingRootTasks !== 0 && n(t), r(t), io(e), e.destination === null ? (e.status = 12, e.aborted || (e.fatalError = t)) : (e.status = 13, le(e.destination, t));
	}
	function pa(e, t) {
		ma(e, t.next, t.hoistables);
	}
	function ma(e, t, n) {
		for (; t !== null;) {
			n !== null && (Nr(t.hoistables, n), t.inheritedHoistables = n);
			var r = t.boundaries;
			if (r !== null) {
				t.boundaries = null;
				for (var i = 0; i < r.length; i++) {
					var a = r[i];
					n !== null && Nr(a.contentState, n), Ba(e, a, null, null);
				}
			}
			if (t.pendingTasks--, 0 < t.pendingTasks) break;
			n = t.hoistables, t = t.next;
		}
	}
	function ha(e, t) {
		var n = t.boundaries;
		if (n !== null && t.pendingTasks === n.length) {
			for (var r = !0, i = 0; i < n.length; i++) {
				var a = n[i];
				if (a.pendingTasks !== 1 || a.parentFlushed || Yi(e, a)) {
					r = !1;
					break;
				}
			}
			r && ma(e, t, t.hoistables);
		}
	}
	function ga(e) {
		var t = {
			pendingTasks: 1,
			boundaries: null,
			hoistables: _r(),
			inheritedHoistables: null,
			together: !1,
			next: null
		};
		return e !== null && 0 < e.pendingTasks && (t.pendingTasks++, t.boundaries = [], e.next = t), t;
	}
	function _a(e, t, n, r, i) {
		var a = t.keyPath, o = t.treeContext, s = t.row;
		t.keyPath = n, n = r.length;
		var c = null;
		if (t.replay !== null) {
			var l = t.replay.slots;
			if (typeof l == "object" && l) for (var u = 0; u < n; u++) {
				var d = i !== "backwards" && i !== "unstable_legacy-backwards" ? u : n - 1 - u, f = r[d];
				t.row = c = ga(c), t.treeContext = Yr(o, n, d);
				var p = l[d];
				typeof p == "number" ? (xa(e, t, p, f, d), delete l[d]) : Aa(e, t, f, d), --c.pendingTasks === 0 && pa(e, c);
			}
			else for (l = 0; l < n; l++) u = i !== "backwards" && i !== "unstable_legacy-backwards" ? l : n - 1 - l, d = r[u], t.row = c = ga(c), t.treeContext = Yr(o, n, u), Aa(e, t, d, u), --c.pendingTasks === 0 && pa(e, c);
		} else if (i !== "backwards" && i !== "unstable_legacy-backwards") for (i = 0; i < n; i++) l = r[i], t.row = c = ga(c), t.treeContext = Yr(o, n, i), Aa(e, t, l, i), --c.pendingTasks === 0 && pa(e, c);
		else {
			for (l = t.blockedSegment, u = l.children.length, d = l.chunks.length, f = 0; f < n; f++) {
				p = i === "unstable_legacy-backwards" ? n - 1 - f : f;
				var m = r[p];
				t.row = c = ga(c), t.treeContext = Yr(o, n, p);
				var h = sa(e, d, null, t.formatContext, p !== 0 || l.lastPushedText, !0);
				l.children.splice(u, 0, h), t.blockedSegment = h;
				try {
					Aa(e, t, m, p), h.lastPushedText && h.textEmbedded && h.chunks.push(Ke), h.status = 1, za(e, t.blockedBoundary, h), --c.pendingTasks === 0 && pa(e, c);
				} catch (t) {
					throw h.status = e.aborted ? 3 : 4, t;
				}
			}
			t.blockedSegment = l, l.lastPushedText = !1;
		}
		s !== null && c !== null && 0 < c.pendingTasks && (s.pendingTasks++, c.next = s), t.treeContext = o, t.row = s, t.keyPath = a;
	}
	function va(e, t, n, r, i, a) {
		var o = t.thenableState;
		for (t.thenableState = null, si = {}, ci = t, li = e, ui = n, gi = hi = 0, _i = -1, vi = 0, yi = o, e = r(i, a); mi;) mi = !1, gi = hi = 0, _i = -1, vi = 0, wi += 1, fi = null, e = r(i, a);
		return ki(), e;
	}
	function ya(e, t, n, r, i, a, o) {
		var s = !1;
		if (a !== 0 && e.formState !== null) {
			var c = t.blockedSegment;
			if (c !== null) {
				s = !0, c = c.chunks;
				for (var l = 0; l < a; l++) l === o ? c.push(ht) : c.push(gt);
			}
		}
		a = t.keyPath, t.keyPath = n, i ? (n = t.treeContext, t.treeContext = Yr(n, 1, 0), Aa(e, t, r, -1), t.treeContext = n) : s ? Aa(e, t, r, -1) : Sa(e, t, r, -1), t.keyPath = a;
	}
	function ba(e, t, n, r, a, o) {
		if (typeof r == "function") {
			if (r.prototype && r.prototype.isReactComponent) {
				var s = a;
				if ("ref" in a) for (var x in s = {}, a) x !== "ref" && (s[x] = a[x]);
				var ee = r.defaultProps;
				if (ee) for (var te in s === a && (s = ue({}, s, a)), ee) s[te] === void 0 && (s[te] = ee[te]);
				var w = s, E = Rr, D = r.contextType;
				typeof D == "object" && D && (E = D._currentValue);
				var O = new r(w, E), k = O.state === void 0 ? null : O.state;
				O.updater = Kr, O.props = w, O.state = k;
				var ne = {
					queue: [],
					replace: !1
				};
				O._reactInternals = ne;
				var A = r.contextType;
				O.context = typeof A == "object" && A ? A._currentValue : Rr;
				var re = r.getDerivedStateFromProps;
				if (typeof re == "function") {
					var ie = re(w, k);
					O.state = ie == null ? k : ue({}, k, ie);
				}
				if (typeof r.getDerivedStateFromProps != "function" && typeof O.getSnapshotBeforeUpdate != "function" && (typeof O.UNSAFE_componentWillMount == "function" || typeof O.componentWillMount == "function")) {
					var ae = O.state;
					if (typeof O.componentWillMount == "function" && O.componentWillMount(), typeof O.UNSAFE_componentWillMount == "function" && O.UNSAFE_componentWillMount(), ae !== O.state && Kr.enqueueReplaceState(O, O.state, null), ne.queue !== null && 0 < ne.queue.length) {
						var j = ne.queue, M = ne.replace;
						if (ne.queue = null, ne.replace = !1, M && j.length === 1) O.state = j[0];
						else {
							for (var N = M ? j[0] : O.state, P = !0, oe = +!!M; oe < j.length; oe++) {
								var se = j[oe], F = typeof se == "function" ? se.call(O, N, w, void 0) : se;
								F != null && (P ? (P = !1, N = ue({}, N, F)) : ue(N, F));
							}
							O.state = N;
						}
					} else ne.queue = null;
				}
				var I = O.render();
				if (e.aborted) throw null;
				var ce = t.keyPath;
				t.keyPath = n, Sa(e, t, I, -1), t.keyPath = ce;
			} else {
				var le = va(e, t, n, r, a, void 0);
				if (e.aborted) throw null;
				ya(e, t, n, le, hi !== 0, gi, _i);
			}
		} else if (typeof r == "string") {
			var de = t.blockedSegment;
			if (de === null) {
				var fe = a.children, pe = t.formatContext, L = t.keyPath;
				t.formatContext = Ve(pe, r, a), t.keyPath = n, Aa(e, t, fe, -1), t.formatContext = pe, t.keyPath = L;
			} else {
				var R = Mt(de.chunks, r, a, e.resumableState, e.renderState, t.blockedPreamble, t.hoistableState, t.formatContext, de.lastPushedText);
				de.lastPushedText = !1;
				var me = t.formatContext, he = t.keyPath;
				if (t.keyPath = n, (t.formatContext = Ve(me, r, a)).insertionMode === 3) {
					var z = sa(e, 0, null, t.formatContext, !1, !1);
					de.preambleChildren.push(z), t.blockedSegment = z;
					try {
						Aa(e, t, R, -1), z.lastPushedText && z.textEmbedded && z.chunks.push(Ke), z.status = 1, za(e, t.blockedBoundary, z);
					} finally {
						t.blockedSegment = de;
					}
				} else Aa(e, t, R, -1);
				t.formatContext = me, t.keyPath = he;
				e: {
					var ge = de.chunks, _e = e.resumableState;
					switch (r) {
						case "title":
						case "style":
						case "script":
						case "area":
						case "base":
						case "br":
						case "col":
						case "embed":
						case "hr":
						case "img":
						case "input":
						case "keygen":
						case "link":
						case "meta":
						case "param":
						case "source":
						case "track":
						case "wbr": break e;
						case "body":
							if (1 >= me.insertionMode) {
								_e.hasBody = !0;
								break e;
							}
							break;
						case "html":
							if (me.insertionMode === 0) {
								_e.hasHtml = !0;
								break e;
							}
							break;
						case "head": if (1 >= me.insertionMode) break e;
					}
					ge.push(Nt(r));
				}
				de.lastPushedText = !1;
			}
		} else {
			switch (r) {
				case b:
				case l:
				case u:
				case c:
					var B = t.keyPath;
					t.keyPath = n, Sa(e, t, a.children, -1), t.keyPath = B;
					return;
				case y:
					var ve = t.blockedSegment;
					if (ve === null) {
						if (a.mode !== "hidden") {
							var ye = t.keyPath;
							t.keyPath = n, Aa(e, t, a.children, -1), t.keyPath = ye;
						}
					} else if (a.mode !== "hidden") {
						ve.chunks.push(Rt), ve.lastPushedText = !1;
						var be = t.keyPath;
						t.keyPath = n, Aa(e, t, a.children, -1), t.keyPath = be, ve.chunks.push(Z), ve.lastPushedText = !1;
					}
					return;
				case h:
					e: {
						var xe = a.children, Se = a.revealOrder;
						if (Se !== "independent" && Se !== "together") {
							if (T(xe)) {
								_a(e, t, n, xe, Se);
								break e;
							}
							var Ce = C(xe);
							if (Ce) {
								var we = Ce.call(xe);
								if (we) {
									var Te = we.next();
									if (!Te.done) {
										do
											Te = we.next();
										while (!Te.done);
										_a(e, t, n, xe, Se);
									}
									break e;
								}
							}
						}
						if (Se === "together") {
							var Ee = t.keyPath, V = t.row, De = t.row = ga(null);
							De.boundaries = [], De.together = !0, t.keyPath = n, Sa(e, t, xe, -1), --De.pendingTasks === 0 && pa(e, De), t.keyPath = Ee, t.row = V, V !== null && 0 < De.pendingTasks && (V.pendingTasks++, De.next = V);
						} else {
							var Oe = t.keyPath;
							t.keyPath = n, Sa(e, t, xe, -1), t.keyPath = Oe;
						}
					}
					return;
				case S:
					var ke = t.formatContext, Ae = t.keyPath, je = e.resumableState;
					if (a.name != null && a.name !== "auto") var Me = a.name;
					else Me = Ge(je, Jr(t.treeContext), 0);
					var Ne = Me, Pe = e.resumableState, Fe = Ji(a.default, a.update), Ie = Ji(a.default, a.enter), Le = Ji(a.default, a.exit), Re = Ji(a.default, a.share), Be = a.name;
					if (Fe ??= "auto", Ie ??= "auto", Le ??= "auto", Be == null) {
						var He = ke.viewTransition;
						He === null ? (Be = "auto", Re = "none") : (Be = He.name, Re = He.share);
					} else Re ??= "auto", ke.tagScope & 4 && (Pe.instructions |= 128);
					ke.tagScope & 8 ? Pe.instructions |= 128 : Le = "none", ke.tagScope & 16 ? Pe.instructions |= 128 : Ie = "none";
					var qe = {
						update: Fe,
						enter: Ie,
						exit: Le,
						share: Re,
						parentEnter: "none",
						parentExit: "none",
						name: Be,
						autoName: Ne,
						nameIdx: 0
					}, U = ke.tagScope & -25;
					if (U = Fe === "none" ? U & -33 : U | 32, Ie !== "none" && (U |= 64), t.formatContext = H(ke.insertionMode, ke.selectedValue, U, qe), t.keyPath = n, a.name != null && a.name !== "auto") Sa(e, t, a.children, -1);
					else {
						var Je = t.treeContext;
						t.treeContext = Yr(Je, 1, 0), Aa(e, t, a.children, -1), t.treeContext = Je;
					}
					t.formatContext = ke, t.keyPath = Ae;
					return;
				case v: throw Error(i(343));
				case m:
					e: if (t.replay !== null) {
						var Ye = t.keyPath, Xe = t.formatContext, W = t.row;
						t.keyPath = n, t.formatContext = We(e.resumableState, Xe), t.row = null;
						var Ze = a.children;
						try {
							Aa(e, t, Ze, -1);
						} finally {
							t.keyPath = Ye, t.formatContext = Xe, t.row = W;
						}
					} else {
						var Qe = t.keyPath, $e = t.formatContext, G = t.row, et = t.blockedBoundary, K = t.blockedPreamble, tt = t.hoistableState, nt = t.blockedSegment, rt = a.fallback, it = a.children, at = /* @__PURE__ */ new Set(), ot = ia(e, t.row, at, 2 > t.formatContext.insertionMode ? {
							content: ze(),
							fallback: ze()
						} : null, !1), st = sa(e, nt.chunks.length, ot, t.formatContext, !1, !1);
						nt.children.push(st), nt.lastPushedText = !1;
						var q = sa(e, 0, null, t.formatContext, !1, !1);
						q.parentFlushed = !0;
						var ct = e.trackedPostpones;
						if (ct !== null) {
							var lt = t.componentStack, ut = [
								n[0],
								"Suspense Fallback",
								n[2]
							];
							if (ct !== null) {
								var dt = [
									ut[1],
									ut[2],
									[],
									null
								];
								ct.workingMap.set(ut, dt), ot.tracked = {
									contentKeyPath: n,
									fallbackNode: dt
								};
							}
							t.blockedSegment = st, t.blockedPreamble = ot.preamble === null ? null : ot.preamble.fallback, t.keyPath = ut, t.formatContext = Ue(e.resumableState, $e), t.componentStack = la(lt);
							try {
								Aa(e, t, rt, -1), st.lastPushedText && st.textEmbedded && st.chunks.push(Ke), st.status = 1, za(e, et, st);
							} catch (t) {
								throw st.status = e.aborted ? 3 : 4, t;
							} finally {
								t.blockedSegment = nt, t.blockedPreamble = K, t.keyPath = Qe, t.formatContext = $e;
							}
							var ft = aa(e, null, it, -1, ot, q, ot.preamble === null ? null : ot.preamble.content, ot.contentState, t.abortSet, n, We(e.resumableState, t.formatContext), t.context, t.treeContext, null, lt);
							ca(ft), e.pingedTasks.push(ft);
						} else {
							t.blockedBoundary = ot, t.blockedPreamble = ot.preamble === null ? null : ot.preamble.content, t.hoistableState = ot.contentState, t.blockedSegment = q, t.keyPath = n, t.formatContext = We(e.resumableState, $e), t.row = null;
							try {
								if (Aa(e, t, it, -1), q.lastPushedText && q.textEmbedded && q.chunks.push(Ke), q.status = 1, za(e, ot, q), Ra(ot, q), ot.pendingTasks === 0 && ot.status === 0) {
									if (ot.status = 1, !Yi(e, ot)) {
										G !== null && --G.pendingTasks === 0 && pa(e, G), e.pendingRootTasks === 0 && t.blockedPreamble && Wa(e);
										break e;
									}
								} else G !== null && G.together && ha(e, G);
							} catch (n) {
								if (ot.status = 4, e.aborted) {
									q.status = 3;
									var pt = e.fatalError;
								} else q.status = 4, pt = n;
								var mt = ua(t.componentStack);
								ot.errorDigest = da(e, pt, mt), Da(e, ot);
							} finally {
								t.blockedBoundary = et, t.blockedPreamble = K, t.hoistableState = tt, t.blockedSegment = nt, t.keyPath = Qe, t.formatContext = $e, t.row = G;
							}
							var ht = aa(e, null, rt, -1, et, st, ot.preamble === null ? null : ot.preamble.fallback, ot.fallbackState, at, [
								n[0],
								"Suspense Fallback",
								n[2]
							], Ue(e.resumableState, t.formatContext), t.context, t.treeContext, t.row, la(t.componentStack));
							ca(ht), e.pingedTasks.push(ht);
						}
					}
					return;
			}
			if (typeof r == "object" && r) switch (r.$$typeof) {
				case p:
					if ("ref" in a) {
						var gt = {};
						for (var _t in a) _t !== "ref" && (gt[_t] = a[_t]);
					} else gt = a;
					ya(e, t, n, va(e, t, n, r.render, gt, o), hi !== 0, gi, _i);
					return;
				case g:
					ba(e, t, n, r.type, a, o);
					return;
				case f:
					var vt = a.children, yt = t.keyPath, bt = a.value, xt = r._currentValue;
					r._currentValue = bt;
					var St = zr, Ct = {
						parent: St,
						depth: St === null ? 0 : St.depth + 1,
						context: r,
						parentValue: xt,
						value: bt
					};
					zr = Ct, t.context = Ct, t.keyPath = n, Sa(e, t, vt, -1);
					var wt = zr;
					if (wt === null) throw Error(i(403));
					wt.context._currentValue = wt.parentValue, t.context = zr = wt.parent, t.keyPath = yt;
					return;
				case d:
					var Tt = (0, a.children)(r._context._currentValue), Et = t.keyPath;
					t.keyPath = n, Sa(e, t, Tt, -1), t.keyPath = Et;
					return;
				case _:
					var Dt = (0, r._init)(r._payload);
					if (e.aborted) throw null;
					ba(e, t, n, Dt, a, o);
					return;
			}
			throw Error(i(130, r == null ? r : typeof r, ""));
		}
	}
	function xa(e, t, n, r, i) {
		var a = t.replay, o = t.blockedBoundary, s = sa(e, 0, null, t.formatContext, !1, !1);
		s.id = n, s.parentFlushed = !0;
		try {
			t.replay = null, t.blockedSegment = s, Aa(e, t, r, i), s.status = 1, za(e, o, s), o === null ? e.completedRootSegment = s : (Ra(o, s), o.parentFlushed && e.partialBoundaries.push(o));
		} finally {
			t.replay = a, t.blockedSegment = null;
		}
	}
	function Sa(e, t, n, r) {
		t.replay !== null && typeof t.replay.slots == "number" ? xa(e, t, t.replay.slots, n, r) : (t.node = n, t.childIndex = r, n = t.componentStack, ca(t), Ca(e, t), t.componentStack = n);
	}
	function Ca(e, t) {
		var n = t.node, r = t.childIndex;
		if (n !== null) {
			if (typeof n == "object") {
				switch (n.$$typeof) {
					case a:
						var o = n.type, c = n.key, l = n.props;
						n = l.ref;
						var u = n === void 0 ? null : n, d = Lr(o), p = c == null || c === w ? r === -1 ? 0 : r : c;
						if (c = [
							t.keyPath,
							d,
							p
						], t.replay !== null) e: {
							var h = t.replay;
							for (r = h.nodes, n = 0; n < r.length; n++) {
								var g = r[n];
								if (p === g[1]) {
									if (g.length === 4) {
										if (d !== null && d !== g[0]) throw Error(i(490, g[0], d));
										var v = g[2], y = g[3], b = t.node;
										t.replay = {
											nodes: v,
											slots: y,
											pendingTasks: 1
										};
										try {
											if (ba(e, t, c, o, l, u), t.replay.pendingTasks === 1 && 0 < t.replay.nodes.length) throw Error(i(488));
											t.replay.pendingTasks--;
										} catch (i) {
											if (typeof i == "object" && i && (i === ti || typeof i.then == "function" || i.message === "Maximum call stack size exceeded")) throw t.node === b ? t.replay = h : r.splice(n, 1), i;
											t.replay.pendingTasks--, c = ua(t.componentStack), b = e, l = t.blockedBoundary, e = e.aborted ? e.fatalError : i, c = da(b, e, c), Ma(b, l, v, y, e, c);
										}
										t.replay = h;
									} else {
										if (o !== m) throw Error(i(490, "Suspense", Lr(o) || "Unknown"));
										t: {
											h = g[5], o = g[2], u = g[3], d = g[4] === null ? [] : g[4][2], g = g[4] === null ? null : g[4][3], p = t.keyPath;
											var x = t.formatContext, S = t.row, ee = t.replay, te = t.blockedBoundary, E = t.hoistableState, D = l.children;
											l = l.fallback;
											var O = /* @__PURE__ */ new Set(), k = ia(e, t.row, O, 2 > t.formatContext.insertionMode ? {
												content: ze(),
												fallback: ze()
											} : null, !1);
											k.parentFlushed = !0, k.rootSegmentID = h, t.blockedBoundary = k, t.hoistableState = k.contentState, t.keyPath = c, t.formatContext = We(e.resumableState, x), t.row = null, t.replay = {
												nodes: o,
												slots: u,
												pendingTasks: 1
											};
											try {
												if (Aa(e, t, D, -1), t.replay.pendingTasks === 1 && 0 < t.replay.nodes.length) throw Error(i(488));
												if (t.replay.pendingTasks--, k.pendingTasks === 0 && k.status === 0) {
													k.status = 1, e.completedBoundaries.push(k);
													break t;
												}
											} catch (n) {
												k.status = 4, v = e.aborted ? e.fatalError : n, y = ua(t.componentStack), b = da(e, v, y), k.errorDigest = b, t.replay.pendingTasks--, e.clientRenderedBoundaries.push(k);
											} finally {
												t.blockedBoundary = te, t.hoistableState = E, t.replay = ee, t.keyPath = p, t.formatContext = x, t.row = S;
											}
											v = oa(e, null, {
												nodes: d,
												slots: g,
												pendingTasks: 0
											}, l, -1, te, k.fallbackState, O, [
												c[0],
												"Suspense Fallback",
												c[2]
											], Ue(e.resumableState, t.formatContext), t.context, t.treeContext, t.row, la(t.componentStack)), ca(v), e.pingedTasks.push(v);
										}
									}
									r.splice(n, 1);
									break e;
								}
							}
						}
						else ba(e, t, c, o, l, u);
						return;
					case s: throw Error(i(257));
					case _:
						if (v = n._init, n = v(n._payload), e.aborted) throw null;
						Sa(e, t, n, r);
						return;
				}
				if (T(n)) {
					wa(e, t, n, r);
					return;
				}
				if ((v = C(n)) && (v = v.call(n))) {
					if (n = v.next(), !n.done) {
						y = [];
						do
							y.push(n.value), n = v.next();
						while (!n.done);
						wa(e, t, y, r);
					}
					return;
				}
				if (typeof n.then == "function") return t.thenableState = null, Sa(e, t, Ri(n), r);
				if (n.$$typeof === f) return Sa(e, t, n._currentValue, r);
				throw r = Object.prototype.toString.call(n), Error(i(31, r === "[object Object]" ? "object with keys {" + Object.keys(n).join(", ") + "}" : r));
			}
			typeof n == "string" ? (r = t.blockedSegment, r !== null && (r.lastPushedText = qe(r.chunks, n, e.renderState, r.lastPushedText))) : (typeof n == "number" || typeof n == "bigint") && (r = t.blockedSegment, r !== null && (r.lastPushedText = qe(r.chunks, "" + n, e.renderState, r.lastPushedText)));
		}
	}
	function wa(e, t, n, r) {
		var a = t.keyPath;
		if (r !== -1 && (t.keyPath = [
			t.keyPath,
			"Fragment",
			r
		], t.replay !== null)) {
			for (var o = t.replay, s = o.nodes, c = 0; c < s.length; c++) {
				var l = s[c];
				if (l[1] === r) {
					r = l[2], l = l[3], t.replay = {
						nodes: r,
						slots: l,
						pendingTasks: 1
					};
					try {
						if (wa(e, t, n, -1), t.replay.pendingTasks === 1 && 0 < t.replay.nodes.length) throw Error(i(488));
						t.replay.pendingTasks--;
					} catch (i) {
						if (typeof i == "object" && i && (i === ti || typeof i.then == "function")) throw i;
						t.replay.pendingTasks--;
						var u = ua(t.componentStack);
						n = e;
						var d = t.blockedBoundary;
						e = e.aborted ? e.fatalError : i, u = da(n, e, u), Ma(n, d, r, l, e, u);
					}
					t.replay = o, s.splice(c, 1);
					break;
				}
			}
			t.keyPath = a;
		} else if (o = t.treeContext, s = n.length, t.replay !== null && (c = t.replay.slots, typeof c == "object" && c)) {
			for (r = 0; r < s; r++) l = n[r], t.treeContext = Yr(o, s, r), d = c[r], typeof d == "number" ? (xa(e, t, d, l, r), delete c[r]) : Aa(e, t, l, r);
			t.treeContext = o, t.keyPath = a;
		} else {
			for (c = 0; c < s; c++) r = n[c], t.treeContext = Yr(o, s, c), Aa(e, t, r, c);
			t.treeContext = o, t.keyPath = a;
		}
	}
	function Ta(e, t, n) {
		n.status = 5, n.rootSegmentID = e.nextSegmentId++;
		var r = n.tracked;
		if (r === null || (e = r.contentKeyPath, e === null)) throw Error(i(486));
		r = r.fallbackNode;
		var a = [], o = t.workingMap.get(e);
		return o === void 0 ? (n = [
			e[1],
			e[2],
			a,
			null,
			r,
			n.rootSegmentID
		], t.workingMap.set(e, n), so(n, e[0], t), n) : (o[4] = r, o[5] = n.rootSegmentID, o);
	}
	function Ea(e, t, n, r) {
		r.status = 5;
		var a = n.keyPath, o = n.blockedBoundary;
		if (o === null) r.id = e.nextSegmentId++, t.rootSlots = r.id, e.completedRootSegment !== null && (e.completedRootSegment.status = 5);
		else {
			if (o !== null && o.status === 0) {
				var s = Ta(e, t, o);
				if (o.tracked !== null && o.tracked.contentKeyPath === a && n.childIndex === -1) {
					r.id === -1 && (r.id = r.parentFlushed ? o.rootSegmentID : e.nextSegmentId++), s[3] = r.id;
					return;
				}
			}
			if (r.id === -1 && (r.id = r.parentFlushed && o !== null ? o.rootSegmentID : e.nextSegmentId++), n.childIndex === -1) a === null ? t.rootSlots = r.id : (n = t.workingMap.get(a), n === void 0 ? (n = [
				a[1],
				a[2],
				[],
				r.id
			], so(n, a[0], t)) : n[3] = r.id);
			else {
				if (a === null) {
					if (e = t.rootSlots, e === null) e = t.rootSlots = {};
					else if (typeof e == "number") throw Error(i(491));
				} else if (o = t.workingMap, s = o.get(a), s === void 0) e = {}, s = [
					a[1],
					a[2],
					[],
					e
				], o.set(a, s), so(s, a[0], t);
				else if (e = s[3], e === null) e = s[3] = {};
				else if (typeof e == "number") throw Error(i(491));
				e[n.childIndex] = r.id;
			}
		}
	}
	function Da(e, t) {
		e = e.trackedPostpones, e !== null && (t = t.tracked, t !== null && (t = t.contentKeyPath, t !== null && (e = e.workingMap.get(t), e !== void 0 && (e.length = 4, e[2] = [], e[3] = null))));
	}
	function Oa(e, t, n) {
		return oa(e, n, t.replay, t.node, t.childIndex, t.blockedBoundary, t.hoistableState, t.abortSet, t.keyPath, t.formatContext, t.context, t.treeContext, t.row, t.componentStack);
	}
	function ka(e, t, n) {
		var r = t.blockedSegment, i = sa(e, r.chunks.length, null, t.formatContext, r.lastPushedText, !0);
		return r.children.push(i), r.lastPushedText = !1, aa(e, n, t.node, t.childIndex, t.blockedBoundary, i, t.blockedPreamble, t.hoistableState, t.abortSet, t.keyPath, t.formatContext, t.context, t.treeContext, t.row, t.componentStack);
	}
	function Aa(e, t, n, r) {
		var i = t.formatContext, a = t.context, o = t.keyPath, s = t.treeContext, c = t.componentStack, l = t.blockedSegment;
		if (l === null) {
			l = t.replay;
			try {
				return Sa(e, t, n, r);
			} catch (u) {
				if (ki(), n = u === ti ? ii() : u, !e.aborted && typeof n == "object" && n) {
					if (typeof n.then == "function") {
						r = u === ti ? Oi() : null, e = Oa(e, t, r).ping, n.then(e.resolve, e.reject), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, t.replay = l, Gr(a);
						return;
					}
					if (n.message === "Maximum call stack size exceeded") {
						n = u === ti ? Oi() : null, n = Oa(e, t, n), e.pingedTasks.push(n), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, t.replay = l, Gr(a);
						return;
					}
				}
			}
		} else {
			var u = l.children.length, d = l.chunks.length;
			try {
				return Sa(e, t, n, r);
			} catch (r) {
				if (ki(), l.children.length = u, l.chunks.length = d, n = r === ti ? ii() : r, !e.aborted && typeof n == "object" && n) {
					if (typeof n.then == "function") {
						l = n, n = r === ti ? Oi() : null, e = ka(e, t, n).ping, l.then(e.resolve, e.reject), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, Gr(a);
						return;
					}
					if (n.message === "Maximum call stack size exceeded") {
						l = r === ti ? Oi() : null, l = ka(e, t, l), e.pingedTasks.push(l), t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, t.componentStack = c, Gr(a);
						return;
					}
				}
			}
		}
		throw t.formatContext = i, t.context = a, t.keyPath = o, t.treeContext = s, Gr(a), n;
	}
	function ja(e) {
		var t = e.blockedBoundary, n = e.blockedSegment;
		n !== null && (n.status = 3, Ba(this, t, e.row, n));
	}
	function Ma(e, t, n, r, a, o) {
		for (var s = 0; s < n.length; s++) {
			var c = n[s];
			if (c.length === 4) Ma(e, t, c[2], c[3], a, o);
			else {
				c = c[5];
				var l = e, u = o, d = ia(l, null, /* @__PURE__ */ new Set(), null, !1);
				d.parentFlushed = !0, d.rootSegmentID = c, d.status = 4, d.errorDigest = u, d.parentFlushed && l.clientRenderedBoundaries.push(d);
			}
		}
		if (n.length = 0, r !== null) {
			if (t === null) throw Error(i(487));
			if (t.status !== 4 && (t.status = 4, t.errorDigest = o, t.parentFlushed && e.clientRenderedBoundaries.push(t)), typeof r == "object") for (var f in r) delete r[f];
		}
	}
	function Na(e, t) {
		if (e !== t.currentTask) {
			var n = e.blockedBoundary;
			e = e.blockedSegment, e !== null && (e.status = 3), n !== null && n.fallbackAbortableTasks.forEach(function(e) {
				return Na(e, t);
			});
		}
	}
	function Pa(e, t, n) {
		if (e !== t.currentTask) {
			var r = e.blockedBoundary, i = e.blockedSegment;
			if (i === null || i.status === 3) {
				var a = ua(e.componentStack), o = xi(n);
				if (r === null) {
					if (r = e.replay, r === null) {
						o || t.trackedPostpones === null || i === null ? o ? (e = Si(n), da(t, e, a), t.status !== 12 && t.status !== 13 && fa(t, e)) : (da(t, n, a), t.status !== 12 && t.status !== 13 && fa(t, n)) : (r = t.trackedPostpones, da(t, n, a), Ea(t, r, e, i), Ba(t, null, e.row, i));
						return;
					}
					t.status !== 12 && t.status !== 13 && (r.pendingTasks--, r.pendingTasks === 0 && 0 < r.nodes.length && (a = da(t, n, a), Ma(t, null, r.nodes, r.slots, n, a)), t.pendingRootTasks--, t.pendingRootTasks === 0 && Ia(t));
				} else {
					var s = t.trackedPostpones;
					if (r.status !== 4) {
						if (!o && s !== null && i !== null) return da(t, n, a), Ea(t, s, e, i), r.fallbackAbortableTasks.forEach(function(e) {
							return Pa(e, t, n);
						}), r.fallbackAbortableTasks.clear(), Ba(t, r, e.row, i);
						r.status = 4, a = da(t, n, a), r.errorDigest = a, Da(t, r), r.parentFlushed && t.clientRenderedBoundaries.push(r);
					}
					r.pendingTasks--, a = r.row, a !== null && --a.pendingTasks === 0 && pa(t, a), r.fallbackAbortableTasks.forEach(function(e) {
						return Pa(e, t, n);
					}), r.fallbackAbortableTasks.clear();
				}
				e = e.row, e !== null && --e.pendingTasks === 0 && pa(t, e), t.allPendingTasks--, t.allPendingTasks === 0 && La(t);
			}
		}
	}
	function Fa(e, t) {
		try {
			var n = e.renderState, r = n.onHeaders;
			if (r) {
				var i = n.headers;
				if (i) {
					n.headers = null;
					var a = i.preconnects;
					if (i.fontPreloads && (a && (a += ", "), a += i.fontPreloads), i.highImagePreloads && (a && (a += ", "), a += i.highImagePreloads), !t) {
						var o = n.styles.values(), s = o.next();
						e: for (; 0 < i.remainingCapacity && !s.done; s = o.next()) for (var c = s.value.sheets.values(), l = c.next(); 0 < i.remainingCapacity && !l.done; l = c.next()) {
							var u = l.value, d = u.props, f = d.href, p = u.props, m = Er(p.href, "style", {
								crossOrigin: p.crossOrigin,
								integrity: p.integrity,
								nonce: p.nonce,
								type: p.type,
								fetchPriority: p.fetchPriority,
								referrerPolicy: p.referrerPolicy,
								media: p.media
							});
							if (0 <= (i.remainingCapacity -= m.length + 2)) n.resets.style[f] = Ce, a && (a += ", "), a += m, n.resets.style[f] = typeof d.crossOrigin == "string" || typeof d.integrity == "string" ? [d.crossOrigin, d.integrity] : Ce;
							else break e;
						}
					}
					r(a ? { Link: a } : {});
				}
			}
		} catch (t) {
			da(e, t, {});
		}
	}
	function Ia(e) {
		e.trackedPostpones === null && Fa(e, !0), e.trackedPostpones === null && Wa(e), e = e.onShellReady, e();
	}
	function La(e) {
		Fa(e, e.trackedPostpones === null || e.completedRootSegment === null || e.completedRootSegment.status !== 5), Wa(e), e = e.onAllReady, e();
	}
	function Ra(e, t) {
		if (t.chunks.length === 0 && t.children.length === 1 && t.children[0].boundary === null && t.children[0].id === -1) {
			var n = t.children[0];
			n.id = t.id, n.parentFlushed = !0, n.status !== 1 && n.status !== 3 && n.status !== 4 || Ra(e, n);
		} else e.completedSegments.push(t);
	}
	function za(e, t, n) {
		if (ce !== null) {
			n = n.chunks;
			for (var r = 0, i = 0; i < n.length; i++) r += n[i].byteLength;
			t === null ? e.byteSize += r : t.byteSize += r;
		}
	}
	function Ba(e, t, n, r) {
		if (n !== null && (--n.pendingTasks === 0 ? pa(e, n) : n.together && ha(e, n)), e.allPendingTasks--, t === null) {
			if (r !== null && r.parentFlushed) {
				if (e.completedRootSegment !== null) throw Error(i(389));
				e.completedRootSegment = r;
			}
			e.pendingRootTasks--, e.pendingRootTasks === 0 && Ia(e);
		} else if (t.pendingTasks--, t.status !== 4) {
			if (t.pendingTasks === 0) {
				if (t.status === 0 && (t.status = 1), r !== null && r.parentFlushed && (r.status === 1 || r.status === 3) && Ra(t, r), t.parentFlushed && e.completedBoundaries.push(t), t.status === 1) n = t.row, n !== null && Nr(n.hoistables, t.contentState), Yi(e, t) || (e.allPendingTasks++, t.fallbackAbortableTasks.forEach(ja, e), t.fallbackAbortableTasks.clear(), n !== null && --n.pendingTasks === 0 && pa(e, n), e.allPendingTasks--), e.pendingRootTasks === 0 && e.trackedPostpones === null && t.preamble !== null && Wa(e);
				else if (t.status === 5 && (t = t.row, t !== null)) {
					if (e.trackedPostpones !== null) {
						n = e.trackedPostpones;
						var a = t.next;
						if (a !== null && (r = a.boundaries, r !== null)) for (a.boundaries = null, a = 0; a < r.length; a++) {
							var o = r[a];
							Ta(e, n, o), Ba(e, o, null, null);
						}
					}
					e.allPendingTasks++, --t.pendingTasks === 0 && pa(e, t), e.allPendingTasks--;
				}
			} else r === null || !r.parentFlushed || r.status !== 1 && r.status !== 3 || (Ra(t, r), t.completedSegments.length === 1 && t.parentFlushed && e.partialBoundaries.push(t)), t = t.row, t !== null && t.together && ha(e, t);
		}
		e.allPendingTasks === 0 && La(e);
	}
	function Va(e) {
		if (!(e.aborted || 11 < e.status)) {
			var t = zr, n = ye.H;
			ye.H = Bi;
			var r = ye.A;
			ye.A = Hi;
			var a = na;
			na = e;
			var o = Vi;
			Vi = e.resumableState;
			try {
				for (var s = e.pingedTasks, c = 0; c < s.length; c++) {
					var l = s[c], u = e, d = l.blockedSegment;
					if (d === null) {
						e: if (l.replay.pendingTasks !== 0) {
							var f = u.currentTask;
							u.currentTask = l, Gr(l.context);
							var p = l.node;
							try {
								if (typeof l.replay.slots == "number" ? xa(u, l, l.replay.slots, l.node, l.childIndex) : Ca(u, l), l.replay.pendingTasks === 1 && 0 < l.replay.nodes.length) throw Error(i(488));
								l.replay.pendingTasks--, l.abortSet.delete(l), Ba(u, l.blockedBoundary, l.row, null);
							} catch (e) {
								ki();
								var m = e === ti ? ii() : e;
								if (u.aborted) {
									e === ti && (l.thenableState = Oi()), u.currentTask = f;
									var h = u;
									Na(l, h), l.abortSet.delete(l), Pa(l, h, h.fatalError);
								} else {
									if (typeof m == "object" && m) {
										if (typeof m.then == "function") {
											var g = l.ping;
											m.then(g.resolve, g.reject), l.thenableState = e === ti ? Oi() : null;
											break e;
										}
										if (m.message === "Maximum call stack size exceeded" && l.node !== p) {
											l.thenableState = null, u.pingedTasks.push(l);
											break e;
										}
									}
									l.replay.pendingTasks--, l.abortSet.delete(l);
									var _ = ua(l.componentStack);
									h = u;
									var v = l.blockedBoundary, y = u.aborted ? u.fatalError : m, b = l.replay.nodes, x = l.replay.slots, S = da(h, y, _);
									Ma(h, v, b, x, y, S), u.pendingRootTasks--, u.pendingRootTasks === 0 && Ia(u), u.allPendingTasks--, u.allPendingTasks === 0 && La(u);
								}
							} finally {
								u.currentTask = f;
							}
						}
					} else e: if (h = d, h.status === 0) {
						var ee = u.currentTask;
						u.currentTask = l, Gr(l.context);
						var te = h.children.length, C = h.chunks.length, w = l.node;
						try {
							Ca(u, l), h.lastPushedText && h.textEmbedded && h.chunks.push(Ke), l.abortSet.delete(l), h.status = 1, za(u, l.blockedBoundary, h), Ba(u, l.blockedBoundary, l.row, h);
						} catch (e) {
							ki(), h.children.length = te, h.chunks.length = C;
							var T = e === ti ? ii() : e;
							if (u.aborted) e === ti && (l.thenableState = Oi()), u.currentTask = ee, h = u, Na(l, h), l.abortSet.delete(l), Pa(l, h, h.fatalError);
							else {
								if (typeof T == "object" && T) {
									if (typeof T.then == "function") {
										h.status = 0, l.thenableState = e === ti ? Oi() : null;
										var E = l.ping;
										T.then(E.resolve, E.reject);
										break e;
									}
									if (T.message === "Maximum call stack size exceeded" && l.node !== w) {
										h.status = 0, l.thenableState = null, u.pingedTasks.push(l);
										break e;
									}
								}
								var D = ua(l.componentStack);
								l.abortSet.delete(l), h.status = 4;
								var O = l.blockedBoundary, k = l.row;
								if (k !== null && --k.pendingTasks === 0 && pa(u, k), u.allPendingTasks--, O === null) {
									if (xi(T)) {
										var ne = Si(T);
										da(u, ne, D), fa(u, ne);
									} else da(u, T, D), fa(u, T);
								} else {
									var A = da(u, T, D);
									if (O.pendingTasks--, O.status !== 4) {
										O.status = 4, O.errorDigest = A, Da(u, O);
										var re = O.row;
										re !== null && (u.allPendingTasks++, --re.pendingTasks === 0 && pa(u, re), u.allPendingTasks--), O.parentFlushed && u.clientRenderedBoundaries.push(O), u.pendingRootTasks === 0 && u.trackedPostpones === null && O.preamble !== null && Wa(u);
									}
									u.allPendingTasks === 0 && La(u);
								}
							}
						} finally {
							u.currentTask = ee;
						}
					}
				}
				s.splice(0, c), e.destination !== null && $a(e, e.destination);
			} catch (t) {
				da(e, t, {}), fa(e, t);
			} finally {
				Vi = o, ye.H = n, ye.A = r, n === Bi && Gr(t), na = a;
			}
		}
	}
	function Ha(e, t, n) {
		t.preambleChildren.length && n.push(t.preambleChildren);
		for (var r = !1, i = 0; i < t.children.length; i++) r = Ua(e, t.children[i], n) || r;
		return r;
	}
	function Ua(e, t, n) {
		var r = t.boundary;
		if (r === null) return Ha(e, t, n);
		var a = r.preamble;
		if (a === null) return !1;
		switch (r.status) {
			case 1:
				if (Pt(e.renderState, a.content), e.byteSize += r.byteSize, t = r.completedSegments[0], !t) throw Error(i(391));
				return Ha(e, t, n);
			case 5: if (e.trackedPostpones !== null) return !0;
			case 4: if (t.status === 1) return Pt(e.renderState, a.fallback), Ha(e, t, n);
			default: return !0;
		}
	}
	function Wa(e) {
		if (e.completedRootSegment && e.completedPreambleSegments === null) {
			var t = [], n = e.byteSize, r = Ua(e, e.completedRootSegment, t), i = e.renderState.preamble;
			!1 === r || i.headChunks && i.bodyChunks ? e.completedPreambleSegments = t : e.byteSize = n;
		}
	}
	function Ga(e, t, n, r) {
		switch (n.parentFlushed = !0, n.status) {
			case 0: n.id = e.nextSegmentId++;
			case 5: return r = n.id, n.lastPushedText = !1, n.textEmbedded = !1, e = e.renderState, N(t, It), N(t, e.placeholderPrefix), e = F(r.toString(16)), N(t, e), P(t, Lt);
			case 1:
				n.status = 2;
				var a = !0, o = n.chunks, s = 0;
				n = n.children;
				for (var c = 0; c < n.length; c++) {
					for (a = n[c]; s < a.index; s++) N(t, o[s]);
					a = qa(e, t, a, r);
				}
				for (; s < o.length - 1; s++) N(t, o[s]);
				return s < o.length && (a = P(t, o[s])), a;
			case 3: return !0;
			default: throw Error(i(390));
		}
	}
	var Ka = 0;
	function qa(e, t, n, r) {
		var a = n.boundary;
		if (a === null) return Ga(e, t, n, r);
		if (n.boundary = null, a.parentFlushed = !0, a.status === 4) {
			var o = a.row;
			o !== null && --o.pendingTasks === 0 && pa(e, o), a = a.errorDigest, P(t, Ht), N(t, Wt), a != null && (N(t, Kt), N(t, F(z(a))), N(t, Gt)), P(t, qt), Ga(e, t, n, r);
		} else if (a.status !== 1) a.status === 0 && (a.rootSegmentID = e.nextSegmentId++), 0 < a.completedSegments.length && e.partialBoundaries.push(a), Jt(t, e.renderState, a.rootSegmentID), r && Nr(r, a.fallbackState), Ga(e, t, n, r);
		else if (!Za && Yi(e, a) && (Ka + a.byteSize > e.progressiveChunkSize || Pr(a.contentState, Qa) || a.defer)) a.rootSegmentID = e.nextSegmentId++, e.completedBoundaries.push(a), Jt(t, e.renderState, a.rootSegmentID), Ga(e, t, n, r);
		else {
			if (Ka += a.byteSize, r && Nr(r, a.contentState), n = a.row, n !== null && Yi(e, a) && --n.pendingTasks === 0 && pa(e, n), P(t, zt), n = a.completedSegments, n.length !== 1) throw Error(i(391));
			qa(e, t, n[0], r);
		}
		return P(t, Ut);
	}
	function Ja(e, t, n, r) {
		return _n(t, e.renderState, n.parentFormatContext, n.id), qa(e, t, n, r), vn(t, n.parentFormatContext);
	}
	function Ya(e, t, n) {
		Ka = n.byteSize;
		for (var r = n.completedSegments, i = 0; i < r.length; i++) Xa(e, t, n, r[i]);
		r.length = 0, r = n.row, r !== null && Yi(e, n) && --r.pendingTasks === 0 && pa(e, r), Zn(t, n.contentState, e.renderState), r = e.resumableState, e = e.renderState, i = n.rootSegmentID, n = n.contentState;
		var a = e.stylesToHoist, o = !!(r.instructions & 128);
		return e.stylesToHoist = !1, N(t, e.startInlineScript), N(t, ct), a ? (!(r.instructions & 4) && (r.instructions |= 4, N(t, Mn)), !(r.instructions & 2) && (r.instructions |= 2, N(t, Cn)), o && !(r.instructions & 256) && (r.instructions |= 256, N(t, wn)), r.instructions & 8 ? N(t, Dn) : (r.instructions |= 8, N(t, En))) : (!(r.instructions & 2) && (r.instructions |= 2, N(t, Cn)), o && !(r.instructions & 256) && (r.instructions |= 256, N(t, wn)), N(t, Tn)), r = F(i.toString(16)), N(t, e.boundaryPrefix), N(t, r), N(t, On), N(t, e.segmentPrefix), N(t, r), a ? (N(t, kn), hr(t, n)) : N(t, An), n = P(t, jn), X(t, e) && n;
	}
	function Xa(e, t, n, r) {
		if (r.status === 2) return !0;
		var a = n.contentState, o = r.id;
		if (o === -1) {
			if ((r.id = n.rootSegmentID) === -1) throw Error(i(392));
			return Ja(e, t, r, a);
		}
		return o === n.rootSegmentID ? Ja(e, t, r, a) : (Ja(e, t, r, a), n = e.resumableState, e = e.renderState, N(t, e.startInlineScript), N(t, ct), n.instructions & 1 ? N(t, bn) : (n.instructions |= 1, N(t, yn)), N(t, e.segmentPrefix), o = F(o.toString(16)), N(t, o), N(t, xn), N(t, e.placeholderPrefix), N(t, o), t = P(t, Sn), t);
	}
	var Za = !1, Qa = !1;
	function $a(e, t) {
		j = /* @__PURE__ */ new Uint8Array(2048), M = 0;
		try {
			if (!(0 < e.pendingRootTasks)) {
				var n, r = e.completedRootSegment;
				if (r !== null) {
					if (r.status === 5) return;
					var i = e.completedPreambleSegments;
					if (i === null) return;
					Ka = e.byteSize;
					var a = e.resumableState, o = e.renderState, s = o.preamble, c = s.htmlChunks, l = s.headChunks, u;
					if (c) {
						for (u = 0; u < c.length; u++) N(t, c[u]);
						if (l) for (u = 0; u < l.length; u++) N(t, l[u]);
						else N(t, J("head")), N(t, ct);
					} else if (l) for (u = 0; u < l.length; u++) N(t, l[u]);
					var d = o.charsetChunks;
					for (u = 0; u < d.length; u++) N(t, d[u]);
					d.length = 0, o.preconnects.forEach(Qn, t), o.preconnects.clear();
					var f = o.viewportChunks;
					for (u = 0; u < f.length; u++) N(t, f[u]);
					f.length = 0, o.fontPreloads.forEach(Qn, t), o.fontPreloads.clear(), o.highImagePreloads.forEach(Qn, t), o.highImagePreloads.clear(), we = o, o.styles.forEach(or, t), we = null;
					var p = o.importMapChunks;
					for (u = 0; u < p.length; u++) N(t, p[u]);
					p.length = 0, o.bootstrapScripts.forEach(Qn, t), o.scripts.forEach(Qn, t), o.scripts.clear(), o.bulkPreloads.forEach(Qn, t), o.bulkPreloads.clear(), c || l || (a.instructions |= 32);
					var m = o.hoistableChunks;
					for (u = 0; u < m.length; u++) N(t, m[u]);
					for (a = m.length = 0; a < i.length; a++) {
						var h = i[a];
						for (o = 0; o < h.length; o++) qa(e, t, h[o], null);
					}
					var g = e.renderState.preamble, _ = g.headChunks;
					(g.htmlChunks || _) && N(t, Nt("head"));
					var v = g.bodyChunks;
					if (v) for (i = 0; i < v.length; i++) N(t, v[i]);
					Qa = !0, qa(e, t, r, null), Qa = !1, e.completedRootSegment = null;
					var y = e.renderState;
					if (e.allPendingTasks !== 0 || e.clientRenderedBoundaries.length !== 0 || e.completedBoundaries.length !== 0 || e.trackedPostpones !== null && (e.trackedPostpones.rootNodes.length !== 0 || e.trackedPostpones.rootSlots !== null)) {
						var b = e.resumableState;
						if (!(b.instructions & 64)) {
							if (b.instructions |= 64, N(t, y.startInlineScript), !(b.instructions & 32)) {
								b.instructions |= 32;
								var x = "_" + b.idPrefix + "R_";
								N(t, lr), N(t, F(z(x))), N(t, G);
							}
							N(t, ct), N(t, Ft), P(t, Ee);
						}
					}
					X(t, y);
				}
				var S = e.renderState;
				r = 0;
				var ee = S.viewportChunks;
				for (r = 0; r < ee.length; r++) N(t, ee[r]);
				ee.length = 0, S.preconnects.forEach(Qn, t), S.preconnects.clear(), S.fontPreloads.forEach(Qn, t), S.fontPreloads.clear(), S.highImagePreloads.forEach(Qn, t), S.highImagePreloads.clear(), S.styles.forEach(cr, t), S.scripts.forEach(Qn, t), S.scripts.clear(), S.bulkPreloads.forEach(Qn, t), S.bulkPreloads.clear();
				var te = S.hoistableChunks;
				for (r = 0; r < te.length; r++) N(t, te[r]);
				te.length = 0;
				var C = e.clientRenderedBoundaries;
				for (n = 0; n < C.length; n++) {
					var w = C[n];
					S = t;
					var T = e.resumableState, E = e.renderState, D = w.rootSegmentID, O = w.errorDigest;
					N(S, E.startInlineScript), N(S, ct), T.instructions & 4 ? N(S, Pn) : (T.instructions |= 4, N(S, Nn)), N(S, E.boundaryPrefix), N(S, F(D.toString(16))), N(S, Fn), O != null && (N(S, In), O == null ? N(S, Ln) : N(S, F(Bn(O))));
					var k = P(S, Rn);
					if (!k) {
						e.destination = null, n++, C.splice(0, n);
						return;
					}
				}
				C.splice(0, n);
				var ne = e.completedBoundaries;
				for (n = 0; n < ne.length; n++) if (!Ya(e, t, ne[n])) {
					e.destination = null, n++, ne.splice(0, n);
					return;
				}
				ne.splice(0, n), oe(t), j = /* @__PURE__ */ new Uint8Array(2048), M = 0, Za = !0;
				var A = e.partialBoundaries;
				for (n = 0; n < A.length; n++) {
					var re = A[n];
					e: {
						C = e, w = t, Ka = re.byteSize;
						var ie = re.completedSegments;
						for (k = 0; k < ie.length; k++) if (!Xa(C, w, re, ie[k])) {
							k++, ie.splice(0, k);
							var ae = !1;
							break e;
						}
						ie.splice(0, k);
						var se = re.row;
						se !== null && se.together && re.pendingTasks === 1 && (se.pendingTasks === 1 ? ma(C, se, se.hoistables) : se.pendingTasks--), ae = Zn(w, re.contentState, C.renderState);
					}
					if (!ae) {
						e.destination = null, n++, A.splice(0, n);
						return;
					}
				}
				A.splice(0, n), Za = !1;
				var I = e.completedBoundaries;
				for (n = 0; n < I.length; n++) if (!Ya(e, t, I[n])) {
					e.destination = null, n++, I.splice(0, n);
					return;
				}
				I.splice(0, n);
			}
		} finally {
			Za = !1, n = e.postponedState, n !== null && (n.nextSegmentId = e.nextSegmentId), e.allPendingTasks === 0 && e.clientRenderedBoundaries.length === 0 && e.completedBoundaries.length === 0 ? (e.flushScheduled = !1, n = e.resumableState, n.hasBody && N(t, Nt("body")), n.hasHtml && N(t, Nt("html")), oe(t), io(e), e.status = 13, t.close(), e.destination = null) : oe(t);
		}
	}
	function eo(e) {
		e.flushScheduled = e.destination !== null, ae(function() {
			return Va(e);
		}), A(function() {
			e.status === 10 && (e.status = 11), e.trackedPostpones === null && Fa(e, e.pendingRootTasks === 0);
		});
	}
	function to(e) {
		!1 === e.flushScheduled && e.pingedTasks.length === 0 && e.destination !== null && (e.flushScheduled = !0, A(function() {
			var t = e.destination;
			t ? $a(e, t) : e.flushScheduled = !1;
		}));
	}
	function no(e, t) {
		if (e.status === 12) e.status = 13, e = e.fatalError, xi(e) && (e = Si(e)), le(t, e);
		else if (e.status !== 13 && e.destination === null) {
			e.destination = t;
			try {
				$a(e, t);
			} catch (t) {
				da(e, t, {}), fa(e, t);
			}
		}
	}
	function ro(e, t) {
		try {
			if (0 < t.size) {
				var n = e.fatalError;
				t.forEach(function(t) {
					return Pa(t, e, n);
				}), t.clear();
			}
			e.destination !== null && $a(e, e.destination);
		} catch (t) {
			da(e, t, {}), fa(e, t);
		}
	}
	function io(e) {
		e = e.renderLifetimeController, e !== null && e.abort("The render ended.");
	}
	function ao(e, t) {
		if (t.aborted) oo(e, t.reason);
		else {
			var n = new AbortController();
			e.renderLifetimeController = n, t.addEventListener("abort", function() {
				oo(e, t.reason);
			}, { signal: n.signal });
		}
	}
	function oo(e, t) {
		if (!(e.aborted || e.status !== 11 && e.status !== 10)) {
			io(e);
			var n = typeof t == "object" && !!t && t.$$typeof === ee;
			e.aborted = !0, t = n ? bi(t) : t === void 0 ? Error(i(432)) : typeof t == "object" && t && typeof t.then == "function" ? Error(i(530)) : t, e.fatalError = t;
			var r = e.abortableTasks;
			r.forEach(function(t) {
				return Na(t, e);
			}), A(function() {
				return ro(e, r);
			});
		}
	}
	function so(e, t, n) {
		if (t === null) n.rootNodes.push(e);
		else {
			var r = n.workingMap, i = r.get(t);
			i === void 0 && (i = [
				t[1],
				t[2],
				[],
				null
			], r.set(t, i), so(i, t[0], n)), i[2].push(e);
		}
	}
	function co(e) {
		var t = e.trackedPostpones;
		if (t === null || t.rootNodes.length === 0 && t.rootSlots === null) return e.trackedPostpones = null;
		var n = e.completedRootSegment === null || e.completedRootSegment.status !== 5 && e.completedPreambleSegments !== null;
		if (n) {
			var r = e.nextSegmentId, i = t.rootSlots, a = e.resumableState;
			a.bootstrapScriptContent = void 0, a.bootstrapScripts = void 0, a.bootstrapModules = void 0;
		} else {
			r = 0, i = -1, a = e.resumableState;
			var o = e.renderState;
			a.nextFormID = 0, a.hasBody = !1, a.hasHtml = !1, a.unknownResources = { font: o.resets.font }, a.dnsResources = o.resets.dns, a.connectResources = o.resets.connect, a.imageResources = o.resets.image, a.styleResources = o.resets.style, a.scriptResources = {}, a.moduleUnknownResources = {}, a.moduleScriptResources = {}, a.instructions = 0;
		}
		return t = {
			nextSegmentId: r,
			rootFormatContext: e.rootFormatContext,
			progressiveChunkSize: e.progressiveChunkSize,
			resumableState: e.resumableState,
			replayNodes: t.rootNodes,
			replaySlots: i
		}, n && (e.postponedState = t), t;
	}
	function lo() {
		var e = t.version;
		if (e !== "19.3.1") throw Error(i(527, e, "19.3.1"));
	}
	lo(), lo(), e.prerender = function(e, t) {
		return new Promise(function(n, r) {
			var i = t ? t.onHeaders : void 0, a;
			i && (a = function(e) {
				i(new Headers(e));
			});
			var o = Re(t ? t.identifierPrefix : void 0, t ? t.unstable_externalRuntimeSrc : void 0, t ? t.bootstrapScriptContent : void 0, t ? t.bootstrapScripts : void 0, t ? t.bootstrapModules : void 0), s = $i(e, o, Le(o, void 0, t ? t.unstable_externalRuntimeSrc : void 0, t ? t.importMap : void 0, a, t ? t.maxHeadersLength : void 0), Be(t ? t.namespaceURI : void 0), t ? t.progressiveChunkSize : void 0, t ? t.onError : void 0, t ? t.onBrowserBailout : void 0, function() {
				var e = new ReadableStream({
					type: "bytes",
					pull: function(e) {
						no(s, e);
					},
					cancel: function(e) {
						s.destination = null, oo(s, e);
					}
				}, { highWaterMark: 0 });
				e = {
					postponed: co(s),
					prelude: e
				}, n(e);
			}, void 0, void 0, r);
			t && t.signal && ao(s, t.signal), eo(s);
		});
	}, e.renderToReadableStream = function(e, t) {
		return new Promise(function(n, r) {
			var i, a, o = new Promise(function(e, t) {
				a = e, i = t;
			}), s = t ? t.onHeaders : void 0, c;
			s && (c = function(e) {
				s(new Headers(e));
			});
			var l = Re(t ? t.identifierPrefix : void 0, t ? t.unstable_externalRuntimeSrc : void 0, t ? t.bootstrapScriptContent : void 0, t ? t.bootstrapScripts : void 0, t ? t.bootstrapModules : void 0), u = Qi(e, l, Le(l, t ? t.nonce : void 0, t ? t.unstable_externalRuntimeSrc : void 0, t ? t.importMap : void 0, c, t ? t.maxHeadersLength : void 0), Be(t ? t.namespaceURI : void 0), t ? t.progressiveChunkSize : void 0, t ? t.onError : void 0, t ? t.onBrowserBailout : void 0, a, function() {
				var e = new ReadableStream({
					type: "bytes",
					pull: function(e) {
						no(u, e);
					},
					cancel: function(e) {
						u.destination = null, oo(u, e);
					}
				}, { highWaterMark: 0 });
				e.allReady = o, n(e);
			}, function(e) {
				o.catch(function() {}), r(e);
			}, i, t ? t.formState : void 0);
			t && t.signal && ao(u, t.signal), eo(u);
		});
	}, e.resume = function(e, t, n) {
		return new Promise(function(r, i) {
			var a, o, s = new Promise(function(e, t) {
				o = e, a = t;
			}), c = ea(e, t, Le(t.resumableState, n ? n.nonce : void 0, void 0, void 0, void 0, void 0), n ? n.onError : void 0, n ? n.onBrowserBailout : void 0, o, function() {
				var e = new ReadableStream({
					type: "bytes",
					pull: function(e) {
						no(c, e);
					},
					cancel: function(e) {
						c.destination = null, oo(c, e);
					}
				}, { highWaterMark: 0 });
				e.allReady = s, r(e);
			}, function(e) {
				s.catch(function() {}), i(e);
			}, a);
			n && n.signal && ao(c, n.signal), eo(c);
		});
	}, e.resumeAndPrerender = function(e, t, n) {
		return new Promise(function(r, i) {
			var a = ta(e, t, Le(t.resumableState, void 0, void 0, void 0, void 0, void 0), n ? n.onError : void 0, n ? n.onBrowserBailout : void 0, function() {
				var e = new ReadableStream({
					type: "bytes",
					pull: function(e) {
						no(a, e);
					},
					cancel: function(e) {
						a.destination = null, oo(a, e);
					}
				}, { highWaterMark: 0 });
				e = {
					postponed: co(a),
					prelude: e
				}, r(e);
			}, void 0, void 0, i);
			n && n.signal && ao(a, n.signal), eo(a);
		});
	}, e.version = "19.3.1";
})), Dl = (/* @__PURE__ */ e(((e) => {
	var t = Tl(), n = El();
	e.version = t.version, e.renderToString = t.renderToString, e.renderToStaticMarkup = t.renderToStaticMarkup, e.renderToReadableStream = n.renderToReadableStream, e.resume = n.resume;
})))();
function Ol(e, t, n = {}) {
	let r = Jc(t);
	if (!r) throw Error(`Unknown documentation style "${t}" (available: ${qc().map((e) => e.id).join(", ")})`);
	let i = r.Component;
	return (0, Dl.renderToStaticMarkup)(/* @__PURE__ */ (0, V.jsx)(i, {
		doc: e,
		mode: "export",
		resolveImage: n.resolveImage
	}));
}
function kl(e, t = Yc(e.kind), n = {}) {
	let r = Jc(t);
	if (!r) throw Error(`Unknown documentation style "${t}"`);
	let i = Ol(e, t, n);
	return [
		"<!doctype html>",
		"<html lang=\"en\">",
		"<head>",
		"<meta charset=\"utf-8\">",
		"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">",
		"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
		`<meta name="generator" content="${x(n.generator ?? "fBox docs")}">`,
		`<meta name="fm1box-doc-style" content="${x(r.id)}">`,
		`<title>${x(e.title)}</title>`,
		`<style>html,body{margin:0;padding:0;}body{min-height:100vh;}${rl}${r.exportCss}</style>`,
		"</head>",
		`<body class="fmd-export">${i}</body>`,
		"</html>"
	].join("\n");
}
// packages/docs/src/portable.tsx
function Al({ options: e, onStyle: t }) {
	let [n, r] = (0, m.useState)(e.style ?? "readable"), [i, a] = (0, m.useState)(""), [o, s] = (0, m.useState)(16), c = B(e.markdown, {
		title: e.title,
		kind: e.kind ?? "manual"
	}), l = Jc(n) ?? Jc("readable"), u = l.Component;
	return /* @__PURE__ */ (0, V.jsxs)("section", {
		className: "documentation-viewer",
		children: [
			/* @__PURE__ */ (0, V.jsx)("style", { children: rl + l.exportCss + `.documentation-viewer{font-family:system-ui}.documentation-toolbar{display:flex;flex-wrap:wrap;gap:12px;padding:12px;background:#20252e;color:#fff}.documentation-toolbar input,.documentation-toolbar select{font:inherit}.documentation-body .fmd-root{font-size:${o}px}` }),
			/* @__PURE__ */ (0, V.jsxs)("div", {
				className: "documentation-toolbar",
				children: [
					/* @__PURE__ */ (0, V.jsxs)("label", { children: ["Style ", /* @__PURE__ */ (0, V.jsx)("select", {
						"aria-label": "Documentation style",
						title: "Change presentation without changing content",
						value: l.id,
						onChange: (e) => {
							r(e.target.value), t(e.target.value);
						},
						children: qc().filter((e) => e.id !== "import-preview").map((e) => /* @__PURE__ */ (0, V.jsx)("option", {
							value: e.id,
							children: e.name
						}, e.id))
					})] }),
					/* @__PURE__ */ (0, V.jsx)("input", {
						"aria-label": "Search documentation",
						title: "Filter document content",
						placeholder: "Search documentation",
						value: i,
						onChange: (e) => a(e.target.value)
					}),
					/* @__PURE__ */ (0, V.jsxs)("label", { children: ["Text size ", /* @__PURE__ */ (0, V.jsx)("input", {
						"aria-label": "Documentation text size",
						title: "Adjust text size live",
						type: "range",
						min: 12,
						max: 24,
						value: o,
						onChange: (e) => s(Number(e.target.value))
					})] })
				]
			}),
			/* @__PURE__ */ (0, V.jsx)("div", {
				className: "documentation-body",
				children: /* @__PURE__ */ (0, V.jsx)(u, {
					doc: we(c, { query: i }),
					mode: "app"
				})
			})
		]
	});
}
function jl(e, t) {
	let n = { ...t }, r = 0, i = (0, h.createRoot)(e), a = () => {
		n.profiles?.forEach(Wc), i.render(/* @__PURE__ */ (0, V.jsx)(Al, {
			options: n,
			onStyle: (e) => {
				n.style = e;
			}
		}, r));
	};
	return a(), {
		update(e) {
			e.style && e.style !== n.style && r++, n = {
				...n,
				...e
			}, a();
		},
		exportHtml() {
			return kl(B(n.markdown, {
				title: n.title,
				kind: n.kind ?? "manual"
			}), n.style ?? "readable");
		},
		destroy() {
			i.unmount();
		}
	};
}
export { B as buildDocModel, jl as createDocumentationViewer, qc as listDocStyles, Wc as registerDocProfile };
