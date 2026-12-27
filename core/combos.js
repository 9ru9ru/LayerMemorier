// combos spec §5 조합 항목. UMD: 브라우저는 LMCore.combos, Node는 module.exports.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.LMCore = root.LMCore || {}; root.LMCore.combos = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const asc = (a, b) => a - b;

  // when의 모든 (카테고리→값)이 배리에이션과 같으면 true. {}는 항상 true.
  // 없는 카테고리·값을 가리키는 키는 배리에이션 값과 같아질 수 없어 자연히 false.
  function matches(when, variation) {
    return Object.keys(when).every(k => variation[k] === when[k]);
  }

  // a의 모든 쌍이 b에도 있다 = a가 b보다 넓거나 같다.
  function covers(a, b) {
    return Object.keys(a).every(k => b[k] === a[k]);
  }

  function sameWhen(a, b) {
    return Object.keys(a).length === Object.keys(b).length && covers(a, b);
  }

  function allLayerIds(combos) {
    const set = new Set();
    for (const c of combos) for (const id of c.layers) set.add(id);
    return set;
  }

  function existingIds(layers) {
    return new Set(layers.map(l => l.id));
  }

  function onLayerIds(combos, variation) {
    const set = new Set();
    for (const c of combos) if (matches(c.when, variation)) for (const id of c.layers) set.add(id);
    return Array.from(set).sort(asc);
  }

  // independent preview spec §3.1. 체크한 레이어(문서에 있는 것) + 그 조상 그룹. PSD 눈 상태와 무관하다.
  function visibleLayerIds(combos, layers, variation) {
    const byId = new Map(layers.map(l => [l.id, l]));
    return withParents(onLayerIds(combos, variation), byId);
  }

  function withParents(ids, byId) {
    const set = new Set();
    for (const id of ids) {
      // 이미 넣은 레이어를 만나면 그 위 조상도 이미 들어 있다.
      for (let l = byId.get(id); l && !set.has(l.id); l = l.parentId != null ? byId.get(l.parentId) : null) set.add(l.id);
    }
    return Array.from(set).sort(asc);
  }

  // 내보내기·레이어 준비 한 번에만 쓰는 색인. 조건의 키가 같은 항목을 묶어
  // "모든 조합", 일부 카테고리만 지정한 항목, 완전한 조합을 각각 한 번씩 찾는다.
  function visibilityResolver(combos, layers) {
    const byId = new Map(layers.map(l => [l.id, l]));
    const groups = new Map();
    const keyOf = (keys, v) => JSON.stringify(keys.map(k => v[k]));
    for (const c of combos) {
      const keys = Object.keys(c.when).sort();
      const group = JSON.stringify(keys);
      if (!groups.has(group)) groups.set(group, { keys, entries: new Map() });
      const entries = groups.get(group).entries;
      const key = keyOf(keys, c.when);
      if (!entries.has(key)) entries.set(key, []);
      entries.get(key).push(c.layers);
    }
    return variation => {
      const ids = new Set();
      for (const { keys, entries } of groups.values()) {
        if (!keys.every(k => has(variation, k))) continue;
        const hits = entries.get(keyOf(keys, variation));
        if (hits) for (const list of hits) for (const id of list) ids.add(id);
      }
      return withParents(ids, byId);
    };
  }

  // independent preview spec §3.3. ids와 그중 그룹의 모든 하위 레이어.
  function withDescendants(layers, ids) {
    const out = new Set(ids);
    let grew = true;
    while (grew) {
      grew = false;
      for (const l of layers) {
        if (l.parentId != null && out.has(l.parentId) && !out.has(l.id)) { out.add(l.id); grew = true; }
      }
    }
    return Array.from(out);
  }

  // independent preview spec §3.2. 어느 조합에도 없고, 어느 조합 레이어의 조상도 아닌 레이어.
  // 낡은 조합(없는 카테고리·값)은 어떤 배리에이션과도 맞지 않으므로 체크로 치지 않는다 (#5).
  function unusedLayerIds(combos, layers, categories) {
    const live = combos.filter(c => !isStale(c.when, categories));
    const used = new Set(visibleLayerIds([{ when: {}, layers: Array.from(allLayerIds(live)) }], layers, {}));
    return layers.filter(l => !used.has(l.id)).map(l => l.id).sort(asc);
  }

  // independent preview spec §4.4. 레이어 id·부모·순서가 같으면 같은 문자열 (눈·이름은 무시).
  function layerSignature(layers) {
    return layers.map(l => l.id + ':' + (l.parentId == null ? '' : l.parentId)).join(',');
  }

  function managedLayerIds(combos, layers) {
    const existing = existingIds(layers);
    return Array.from(allLayerIds(combos)).filter(id => existing.has(id)).sort(asc);
  }

  function orphanLayerIds(combos, layers) {
    const existing = existingIds(layers);
    return Array.from(allLayerIds(combos)).filter(id => !existing.has(id)).sort(asc);
  }

  // 빈 항목은 저장하지 않는다 (spec §4.1).
  function compact(combos) {
    return combos.filter(c => c.layers.length > 0);
  }

  function pruneOrphans(combos, layers) {
    const existing = existingIds(layers);
    return compact(combos.map(c => ({ when: c.when, layers: c.layers.filter(id => existing.has(id)) })));
  }

  function toggle(combos, when, layerIds, on) {
    let found = false;
    const out = combos.map(c => {
      if (!sameWhen(c.when, when)) return c;
      found = true;
      const set = new Set(c.layers);
      for (const id of layerIds) { if (on) set.add(id); else set.delete(id); }
      return { when: c.when, layers: Array.from(set) };
    });
    if (!found && on && layerIds.length) out.push({ when: Object.assign({}, when), layers: Array.from(new Set(layerIds)) });
    return compact(out);
  }

  // 레이어 탭 조합 선택("전체" 없음): 카테고리마다 구체적인 값. 맞는 값은 두고, 없거나 낡았으면 첫 값.
  // 값이 하나도 없는 카테고리는 비워 둔다 (previewVariation이 null을 돌려 "고를 수 없음"이 된다).
  function fillCombo(when, categories) {
    const out = {};
    for (const c of categories) {
      if (!c.values.length) continue;
      out[c.id] = has(when, c.id) && c.values.some(v => v.id === when[c.id]) ? when[c.id] : c.values[0].id;
    }
    return out;
  }

  // variation(모든 카테고리 값이 정해진 조합)에서만 layerIds를 끈다. 그 배리에이션에 맞는 더 넓은 항목
  // (예: 모든 조합)에 들어 있으면 그 항목에서 빼고, "그 항목 − 이 배리에이션"을 덮는 항목들에 다시 넣는다.
  // 덮는 항목: 정해지지 않은 카테고리를 차례로 보며, 앞 카테고리는 이 배리에이션 값으로 고정하고 이 카테고리는 다른 값.
  function removeFromVariation(combos, categories, variation, layerIds) {
    const drop = new Set(layerIds);
    let out = combos.map(c => ({ when: c.when, layers: c.layers.slice() }));
    const readd = [];
    for (const c of out) {
      if (!matches(c.when, variation)) continue;
      const hit = c.layers.filter(id => drop.has(id));
      if (!hit.length) continue;
      c.layers = c.layers.filter(id => !drop.has(id));
      const fixed = Object.assign({}, c.when);
      for (const cat of categories) {
        if (has(c.when, cat.id)) continue;
        for (const v of cat.values) {
          if (v.id !== variation[cat.id]) readd.push({ when: Object.assign({}, fixed, { [cat.id]: v.id }), ids: hit });
        }
        fixed[cat.id] = variation[cat.id];
      }
    }
    for (const r of readd) out = toggle(out, r.when, r.ids, true);
    return compact(out);
  }

  // 조합 붙여넣기: variation에서 켜지는 레이어를 정확히 ids로 맞춘다. 다른 배리에이션은 그대로.
  function setVariationLayers(combos, categories, variation, ids) {
    const want = new Set(ids);
    const now = onLayerIds(combos, variation);
    const nowSet = new Set(now);
    const off = now.filter(id => !want.has(id));
    const on = Array.from(want).filter(id => !nowSet.has(id));
    let out = off.length ? removeFromVariation(combos, categories, variation, off) : combos;
    if (on.length) out = toggle(out, variation, on, true);
    return out;
  }

  function removeLayers(combos, layerIds) {
    const drop = new Set(layerIds);
    return compact(combos.map(c => ({ when: c.when, layers: c.layers.filter(id => !drop.has(id)) })));
  }

  function countWithLayers(combos, layerIds) {
    const ids = new Set(layerIds);
    return combos.filter(c => c.layers.some(id => ids.has(id))).length;
  }

  function refersTo(when, categoryId, valueId) {
    if (!has(when, categoryId)) return false;
    return valueId == null || when[categoryId] === valueId;
  }

  function removeFor(combos, categoryId, valueId) {
    return combos.filter(c => !refersTo(c.when, categoryId, valueId));
  }

  function countFor(combos, categoryId, valueId) {
    return combos.filter(c => refersTo(c.when, categoryId, valueId)).length;
  }

  // spec §5.3. inherited면 from = 이동할 항목(더 넓은 것 중 가장 좁은 것, 같으면 앞의 것)의 when.
  function layerState(combos, when, layerId) {
    let from = null;
    for (const c of combos) {
      if (c.layers.indexOf(layerId) === -1) continue;
      if (sameWhen(c.when, when)) return { state: 'checked', from: null };
      if (covers(c.when, when) && (!from || Object.keys(c.when).length > Object.keys(from).length)) from = c.when;
    }
    return from ? { state: 'inherited', from } : { state: 'none', from: null };
  }

  function isStale(when, categories) {
    return Object.keys(when).some(k => {
      const c = categories.find(c => c.id === k);
      return !c || !c.values.some(v => v.id === when[k]);
    });
  }

  // 없는 카테고리·값을 가리키는 키를 뺀 새 조합. 레이어 탭 선택이 낡은 키를 들고 있으면
  // toggle이 어떤 배리에이션과도 맞지 않는 항목을 만들어 그 레이어가 항상 꺼진다.
  function cleanWhen(when, categories) {
    const out = {};
    for (const k of Object.keys(when)) if (!isStale({ [k]: when[k] }, categories)) out[k] = when[k];
    return out;
  }

  function comboName(when, categories) {
    const parts = [];
    for (const c of categories) {
      if (!has(when, c.id)) continue;
      const v = c.values.find(v => v.id === when[c.id]);
      parts.push(c.name + (v ? v.name : '?'));
    }
    for (const k of Object.keys(when)) if (!categories.some(c => c.id === k)) parts.push('?');
    return parts.length ? parts.join('_') : '모든 조합';
  }

  // 카테고리마다 0 = 전체, 1.. = 값 순서, 없는 값은 맨 뒤. 마지막 칸은 낡은 항목 표시.
  function sortKey(when, categories) {
    const key = categories.map(c => {
      if (!has(when, c.id)) return 0;
      const i = c.values.findIndex(v => v.id === when[c.id]);
      return i === -1 ? c.values.length + 1 : i + 1;
    });
    key.push(isStale(when, categories) ? 1 : 0);
    return key;
  }

  function sortCombos(combos, categories) {
    const keyed = combos.map((c, i) => ({ c, i, k: sortKey(c.when, categories) }));
    keyed.sort((a, b) => {
      for (let j = 0; j < a.k.length; j++) if (a.k[j] !== b.k[j]) return a.k[j] - b.k[j];
      return a.i - b.i;
    });
    return keyed.map(x => x.c);
  }

  function combosOfLayer(combos, layerId, categories) {
    return sortCombos(combos.filter(c => c.layers.indexOf(layerId) !== -1), categories);
  }

  function previewVariation(when, categories) {
    const v = {};
    for (const c of categories) {
      if (has(when, c.id)) v[c.id] = when[c.id];
      else if (c.values.length) v[c.id] = c.values[0].id;
      else return null;
    }
    return v;
  }

  // version 1 → 2 (combos spec §4.2). 레이어 마크의 값 집합을 카테고리 순서대로 펼친다.
  // 없는 카테고리 키·없는 값은 뺀다. 남는 것이 없으면 그 마크는 버리고 dropped로 센다.
  function migrate(data) {
    const categories = data.categories || [];
    const known = new Map(categories.map(c => [c.id, new Set(c.values.map(v => v.id))]));
    const marks = data.marks || {};
    const combos = [];
    let dropped = 0;
    for (const key of Object.keys(marks)) {
      const mark = marks[key] || {};
      if (!Object.keys(mark).length) continue;
      const id = Number(key);
      let partials = [{}];
      let considered = 0;
      let empty = false;
      for (const c of categories) {
        if (!has(mark, c.id)) continue;
        considered++;
        const values = (mark[c.id] || []).filter(v => known.get(c.id).has(v));
        if (!values.length) { empty = true; break; }
        const next = [];
        for (const p of partials) for (const v of values) next.push(Object.assign({}, p, { [c.id]: v }));
        partials = next;
      }
      if (empty || considered === 0) { dropped++; continue; }
      for (const when of partials) {
        const hit = combos.find(c => sameWhen(c.when, when));
        if (!hit) combos.push({ when, layers: [id] });
        else if (hit.layers.indexOf(id) === -1) hit.layers.push(id);
      }
    }
    const next = Object.assign({}, data, { version: 2, combos });
    delete next.marks;
    delete next.nativeColor;
    return { data: next, dropped };
  }

  return {
    matches, covers, sameWhen, onLayerIds, visibleLayerIds, visibilityResolver, withDescendants, unusedLayerIds, layerSignature, managedLayerIds, orphanLayerIds, pruneOrphans,
    toggle, fillCombo, removeFromVariation, setVariationLayers, removeLayers, countWithLayers, removeFor, countFor, layerState,
    isStale, cleanWhen, comboName, sortCombos, combosOfLayer, previewVariation, migrate,
  };
});
