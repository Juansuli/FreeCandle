"""Independent reference for indicators.js, written straight from the definitions.
Usage: python3 reference.py < bars.json > expected.json   (bars: [open, high, low, close, volume])"""
import json, statistics as st, sys

bars = json.load(sys.stdin)
O, H, L, C, V = map(list, zip(*bars))
N = len(bars)

def exp_avg(x, first, n, alpha):
    """Closed form: weighted sum over all past values plus the decayed SMA seed."""
    out = [None] * N
    s = first + n - 1
    if s >= N: return out
    seed = st.fmean(x[first:s + 1])
    for i in range(s, N):
        k = i - s
        out[i] = seed * (1 - alpha) ** k + sum(alpha * (1 - alpha) ** (i - j) * x[j] for j in range(s + 1, i + 1))
    return out

def ema(x, n, first=0): return exp_avg(x, first, n, 2 / (n + 1))

def rsi(x, n):
    g = [0] + [max(b - a, 0) for a, b in zip(x, x[1:])]
    l = [0] + [max(a - b, 0) for a, b in zip(x, x[1:])]
    G, D = exp_avg(g, 1, n, 1 / n), exp_avg(l, 1, n, 1 / n)
    return [None if a is None else 100 - 100 / (1 + a / b) for a, b in zip(G, D)]

def mfi(n):
    tp = [(h + l + c) / 3 for h, l, c in zip(H, L, C)]
    out = [None] * N
    for i in range(n, N):
        pos = sum(tp[j] * V[j] for j in range(i - n + 1, i + 1) if tp[j] > tp[j - 1])
        neg = sum(tp[j] * V[j] for j in range(i - n + 1, i + 1) if tp[j] < tp[j - 1])
        out[i] = 100 - 100 / (1 + pos / neg)
    return out

def vol_osc(up, m=15):
    idx = [1000.0]
    for i in range(1, N):
        moves = V[i] > V[i - 1] if up else V[i] < V[i - 1]
        idx.append(idx[-1] + idx[-1] * (C[i] - C[i - 1]) / C[i - 1] if moves else idx[-1])
    e, out = ema(idx, m), [None] * N
    for i in range(m - 1 + 89, N):
        w = e[i - 89:i + 1]
        out[i] = (idx[i] - e[i]) * 100 / (max(w) - min(w))
    return out

P = [st.fmean(b[:4]) for b in bars]
R, M = rsi(P, 14), mfi(14)
brown = [None] * N
for i in range(24, N):
    w = P[i - 24:i + 1]
    upper, lower = st.fmean(w) + 2 * st.pstdev(w), st.fmean(w) - 2 * st.pstdev(w)
    boll = (P[i] - (upper + lower) / 2) / (upper - lower) * 100
    k = [100 * (P[j] - min(L[j - 20:j + 1])) / (max(H[j - 20:j + 1]) - min(L[j - 20:j + 1])) for j in (i - 2, i - 1, i)]
    brown[i] = (R[i] + M[i] + boll + st.fmean(k) / 3) / 2
small = vol_osc(True)
f, s = ema(C, 12), ema(C, 26)
macd = [None if b is None else (a / b - 1) * 5000 for a, b in zip(f, s)]
mid = [None if i < 19 else st.fmean(C[i - 19:i + 1]) for i in range(N)]
dev = [None if i < 19 else st.pstdev(C[i - 19:i + 1]) for i in range(N)]
stoch = [None if i < 13 else (C[i] - min(L[i - 13:i + 1])) / (max(H[i - 13:i + 1]) - min(L[i - 13:i + 1])) * 100 for i in range(N)]
TR = [H[0] - L[0]] + [max(H[i] - L[i], abs(H[i] - C[i - 1]), abs(L[i] - C[i - 1])) for i in range(1, N)]
UP = [0] + [max(H[i] - H[i - 1], 0) if H[i] - H[i - 1] > L[i - 1] - L[i] else 0 for i in range(1, N)]
DN = [0] + [max(L[i - 1] - L[i], 0) if L[i - 1] - L[i] > H[i] - H[i - 1] else 0 for i in range(1, N)]
tr1, up1, dn1 = (exp_avg(x, 1, 14, 1 / 14) for x in (TR, UP, DN))
plus = [None if t is None else u / t * 100 for u, t in zip(up1, tr1)]
minus = [None if t is None else d / t * 100 for d, t in zip(dn1, tr1)]
dx = [None if p is None else abs(p - m) / (p + m) * 100 for p, m in zip(plus, minus)]
balance = [sum(V[j] if C[j] > C[j - 1] else -V[j] if C[j] < C[j - 1] else 0 for j in range(1, i + 1)) for i in range(N)]
json.dump({
    "sma20": mid, "upper": [None if m is None else m + 2 * d for m, d in zip(mid, dev)],
    "lower": [None if m is None else m - 2 * d for m, d in zip(mid, dev)],
    "k": stoch, "d": [None if i < 15 else st.fmean(stoch[i - 2:i + 1]) for i in range(N)],
    "atr": exp_avg(TR, 0, 14, 1 / 14), "plus": plus, "minus": minus, "adx": exp_avg(dx, 14, 14, 1 / 14), "obv": balance,
    "ema20": ema(C, 20), "ema200": ema(C, 200), "brown": brown, "blue": vol_osc(False),
    "green": [None if s is None else b + s for b, s in zip(brown, small)],
    "red": ema(brown, 15, first=24),
    "rsi": rsi(C, 14), "macd": macd, "signal": ema(macd, 9, first=25),
}, sys.stdout)
