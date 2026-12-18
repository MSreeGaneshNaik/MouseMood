"""Train the mood trees on simulator (and later, recorded) sessions and export
our own mm-gbdt-1 JSON.

    python train/train.py data/a.csv data/b.csv --test data/test.csv --out model/mood.json
"""
import argparse, json, sys
import numpy as np, pandas as pd, lightgbm as lgb

CLASSES = ['none', 'blocked', 'lost', 'confused', 'waiting', 'frustrated']
UI = np.array([0, 5, 2, 3, 4, 5])          # blocked shows as frustrated in the UI
TARGET_PRECISION = 0.99
# v2: per-mood precision targets (lost and waiting trade a little precision for recall)
PER_MOOD_TARGET = {'blocked': 0.99, 'lost': 0.97, 'confused': 0.99, 'waiting': 0.97, 'frustrated': 0.99}


def load(paths):
    d = pd.concat([pd.read_csv(p) for p in paths], ignore_index=True)
    return d


def flat_tree(node):
    f, t, l, r, v = [], [], [], [], []
    def walk(n):
        if 'leaf_value' in n:
            v.append(n['leaf_value']); return ~(len(v) - 1)
        i = len(f); f.append(n['split_feature']); t.append(n['threshold']); l.append(0); r.append(0)
        assert n['decision_type'] == '<='
        l[i] = walk(n['left_child']); r[i] = walk(n['right_child'])
        return i
    root = walk(node)
    if root < 0:        # a single-leaf tree
        return f, t, l, r, v
    return f, t, l, r, v


def softmax(s, T=1.0):
    s = s / T; s = s - s.max(1, keepdims=True); e = np.exp(s); return e / e.sum(1, keepdims=True)


def fire(p, thr):
    """Strongest non-neutral class that clears its own alert line, else 0 (neutral)."""
    out = np.zeros(len(p), dtype=int)
    best = np.zeros(len(p))
    for c in range(1, len(CLASSES)):
        ok = (p[:, c] >= thr[c]) & (p[:, c] > best)
        out[ok] = c; best[ok] = p[ok, c]
    return out


def report(name, y, pred, t, sess):
    calm = y == 0
    fired = pred > 0
    ok = UI[pred] == UI[y]
    prec = (ok & fired).sum() / max(1, fired.sum())
    fa = (fired & calm).sum() / max(1, calm.sum())
    # episodes: runs of the same non-zero label within a session
    hit = tot = 0; lat = []
    df = pd.DataFrame({'s': sess, 't': t, 'y': y, 'p': pred})
    for s, g in df.groupby('s', sort=False):
        yy, pp, tt = g.y.values, g.p.values, g.t.values
        i = 0
        while i < len(yy):
            if yy[i] > 0:
                j = i
                while j < len(yy) and yy[j] == yy[i]: j += 1
                tot += 1
                win = (tt[i:j] <= tt[i] + 8500)      # 1.5 s onset already skipped, so 10 s after start
                m = np.where((UI[pp[i:j]] == UI[yy[i]]) & win)[0]
                if len(m): hit += 1; lat.append(tt[i + m[0]] - tt[i] + 1500)
                i = j
            else:
                i += 1
    per = {}
    for c in range(1, len(CLASSES)):
        f = pred == c
        per[CLASSES[c]] = round(float((UI[y[f]] == UI[c]).mean()) if f.any() else float('nan'), 4)
    r = dict(name=name, fire_precision=round(float(prec), 4), calm_false_alarm=round(float(fa), 4),
             episode_recall_10s=round(hit / max(1, tot), 4), episodes=tot,
             median_latency_s=round(float(np.median(lat)) / 1000, 2) if lat else None, per_class_precision=per)
    print(json.dumps(r, indent=1))
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('train', nargs='+'); ap.add_argument('--test'); ap.add_argument('--out', default='model/mood.json')
    ap.add_argument('--rounds', type=int, default=80); ap.add_argument('--leaves', type=int, default=15)
    ap.add_argument('--depth', type=int, default=4); ap.add_argument('--topk', type=int, default=0); ap.add_argument('--threads', type=int, default=4); ap.add_argument('--per-mood', dest='per_mood', action='store_true')
    a = ap.parse_args()

    d = load(a.train); d = d[d.y >= 0]
    feats = [c for c in d.columns if c not in ('session', 't', 'y', 'aware')]
    sess = d.session.unique(); rs = np.random.RandomState(0); rs.shuffle(sess)
    val_s = set(sess[: len(sess) // 5])
    va = d.session.isin(val_s); tr = ~va
    X, y = d[feats].values.astype(np.float64), d.y.values
    # balance classes
    w = np.ones(len(y)); cnt = np.bincount(y[tr.values], minlength=6)
    for c in range(6): w[y == c] = (len(y[tr.values]) / (6 * max(1, cnt[c]))) ** 0.5

    params = dict(objective='multiclass', num_class=6, learning_rate=0.12, num_leaves=a.leaves, max_depth=a.depth,
                  min_data_in_leaf=80, feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1,
                  lambda_l2=2.0, verbose=-1, num_threads=a.threads, seed=7, max_bin=63)
    dtr = lgb.Dataset(X[tr.values], y[tr.values], weight=w[tr.values])
    dva = lgb.Dataset(X[va.values], y[va.values], weight=w[va.values])
    bst = lgb.train(params, dtr, a.rounds, valid_sets=[dva], callbacks=[lgb.log_evaluation(20)])
    if a.topk:
        keep = sorted(np.argsort(-bst.feature_importance('gain'))[:a.topk])
        feats = [feats[i] for i in keep]; X = X[:, keep]
        dtr = lgb.Dataset(X[tr.values], y[tr.values], weight=w[tr.values]); dva = lgb.Dataset(X[va.values], y[va.values], weight=w[va.values])
        bst = lgb.train(params, dtr, a.rounds, valid_sets=[dva], callbacks=[lgb.log_evaluation(0)])

    raw = bst.predict(X[va.values], raw_score=True)
    yv = y[va.values]
    # temperature
    best = (1e9, 1.0)
    for T in np.linspace(0.6, 2.5, 39):
        p = softmax(raw, T); nll = -np.log(p[np.arange(len(yv)), yv] + 1e-12).mean()
        best = min(best, (nll, T))
    T = float(best[1]); pv = softmax(raw, T)
    # per-class alert line: lowest threshold whose fires are >= 99% right on held-out people
    thr = np.ones(6)
    for c in range(1, 6):
        for th in np.linspace(0.40, 0.99, 60):
            f = pv[:, c] >= th
            if f.sum() >= 30 and (UI[yv[f]] == UI[c]).mean() >= (PER_MOOD_TARGET.get(CLASSES[c], TARGET_PRECISION) if a.per_mood else TARGET_PRECISION):
                thr[c] = th; break
        else:
            thr[c] = 0.99
    print('temperature', T, 'thresholds', dict(zip(CLASSES[1:], thr[1:].round(3))))
    dv = d[va]
    report('validation (held-out simulated people)', yv, fire(pv, thr), dv.t.values, dv.session.values)

    model = bst.dump_model()
    trees = []
    for i, ti in enumerate(model['tree_info']):
        f, t, l, r, v = flat_tree(ti['tree_structure'])
        trees.append(dict(c=i % 6, f=f, t=[float(f'{x:.6g}') for x in t], l=l, r=r, v=[float(f'{x:.5g}') for x in v]))
    # compact mm-gbdt-2: thresholds as indexes into per-feature tables, leaves as ints / 1000, all trees in one int array
    tabs = [sorted({x for tr_ in trees for fi, x in zip(tr_['f'], tr_['t']) if fi == j}) for j in range(len(feats))]
    flat = []
    for tr_ in trees:
        flat += [len(tr_['f']), len(tr_['v'])]
        for fi, x, l, r in zip(tr_['f'], tr_['t'], tr_['l'], tr_['r']): flat += [fi, tabs[fi].index(x), l, r]
        flat += [int(round(v * 1000)) for v in tr_['v']]
    compact = dict(format='mm-gbdt-2', classes=CLASSES, features=feats, temp=round(T, 4),
                   thresholds={CLASSES[c]: round(float(thr[c]), 3) for c in range(1, 6)}, k=6, tabs=tabs, trees=flat)
    with open(a.out.replace('.json', '.min.json'), 'w') as fh: json.dump(compact, fh, separators=(',', ':'))
    import gzip
    cb = json.dumps(compact, separators=(',', ':')).encode()
    print('compact bytes', len(cb), 'gzip', len(gzip.compress(cb, 9)))
    out = dict(format='mm-gbdt-1', version='0.1.0', classes=CLASSES, features=feats, base=[0.0] * 6,
               temp=round(T, 4), thresholds={CLASSES[c]: round(float(thr[c]), 3) for c in range(1, 6)},
               trees=trees, trained_on='simulator v0.1', target_precision=TARGET_PRECISION)
    with open(a.out, 'w') as fh: json.dump(out, fh, separators=(',', ':'))
    print('trees', len(trees), 'bytes', len(json.dumps(out, separators=(',', ':'))))

    # importance
    imp = sorted(zip(bst.feature_importance('gain'), feats), reverse=True)[:12]
    print('top signals:', ', '.join(f'{n}' for _, n in imp))

    if a.test:
        dt = load([a.test]); dt = dt[dt.y >= 0]
        pt = softmax(bst.predict(dt[feats].values, raw_score=True), T)
        report('test (new simulated people, never seen)', dt.y.values, fire(pt, thr), dt.t.values, dt.session.values)
        np.save('/tmp/parity.npy', np.c_[dt[feats].values[:200], pt[:200]])


if __name__ == '__main__':
    main()
