'use strict';
// host/host.jsx 를 포토샵 없이 돌리기 위한 ExtendScript 전역 스텁 (vm).
// 필요한 만큼만 흉내 낸다: Action Manager 기록, 문서·복제본, 히스토리, 파일.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HOST = path.join(__dirname, '../../host/host.jsx');

function loadHost(opts = {}) {
  // history.states: 히스토리 패널 항목 이름, history.index: 현재 항목(0부터). 그 뒤 항목은 Redo(흐린) 단계다.
  const o = Object.assign({ width: 1000, height: 1000, history: null, failSave: false, saved: true }, opts);
  const history = o.history || { states: ['Open', 'Brush', 'Brush', 'Move', 'Brush'], index: 4 };
  const ps = { log: [], files: new Set(), folders: new Set(), closedDuplicates: 0, closedCopies: 0, stamps: {}, history };

  class Store {
    constructor() { this.data = {}; this.refs = []; }
    putBoolean(k, v) { this.data[k] = v; }
    putInteger(k, v) { this.data[k] = v; }
    putDouble(k, v) { this.data[k] = v; }
    putString(k, v) { this.data[k] = v; }
    putEnumerated(k, t, v) { this.data[k] = v; this.refs.push([k, t, v]); }
    putIdentifier(k, v) { this.refs.push([k, v]); }
    putIndex(k, v) { this.refs.push([k, v]); }
    putProperty(k, v) { this.refs.push([k, v]); }
    putReference(k, v) { if (v === undefined) this.refs.push(k); else this.data[k] = v; }
    putList(k, v) { this.data[k] = v; }
    putObject(k, t, v) { this.data[k] = v; }
    putPath(k, v) { this.data[k] = v; }
    putUnitDouble(k, u, v) { this.data[k] = v; }
  }

  // 룰러 단위가 픽셀일 때만 픽셀 값이 맞는 것으로 흉내 낸다 (그 밖에는 0.4.7에서 본 것처럼 1).
  function unit(v) { return { value: v, as: () => (app.preferences.rulerUnits === 'PX' ? v : 1) }; }

  function makeDoc(name, w, h) {
    return { name, width: unit(w), height: unit(h) };
  }

  // 포토샵처럼: 앞 단계를 고르면 뒤 단계는 Redo로 남고, 새 단계를 만들면 Redo 단계는 지워진다.
  const doc = makeDoc('a.psb', o.width, o.height);
  doc.saved = o.saved;
  doc.fullName = { fsName: 'C:\\art\\a.psb', length: 777, modified: { getTime: () => 5000 } };
  Object.defineProperty(doc, 'activeHistoryState', {
    get: () => ({ index: history.index, name: history.states[history.index] }),
    set: v => { ps.log.push(['historyState', v.index]); history.index = v.index; },
  });
  doc.suspendHistory = (name, script) => {
    vm.runInContext(script, ctx);
    history.states = history.states.slice(0, history.index + 1).concat(name);
    history.index = history.states.length - 1;
  };
  // merged면 합친 복제본, 아니면 미리보기가 눈을 바꾸는 전체 복제본.
  function canDuplicate(d) {
    d.duplicate = (name, merged) => {
      const dup = makeDoc(name, o.width, o.height);
      dup.resizeImage = (w, h, res, method) => { dup.width = unit(w.value); dup.height = unit(h.value); ps.log.push(['resize', w.value, h.value, method]); };
      dup.close = () => { if (merged) ps.closedDuplicates++; else ps.closedCopies++; };
      canDuplicate(dup);
      app.activeDocument = dup;
      return dup;
    };
  }
  canDuplicate(doc);

  const app = {
    documents: [doc],
    activeDocument: doc,
    displayDialogs: 'ALL',
    preferences: { rulerUnits: 'CM' },
    version: '21.0.2',
    charIDToTypeID: s => s,
    stringIDToTypeID: s => s,
  };

  function executeAction(id, desc) {
    ps.log.push([id, desc, app.activeDocument.name]);
    if (id === 'Expr') {
      if (o.failSave) throw new Error('save failed (stub)');
      ps.files.add(desc.data.Usng.data['In  '].fsName);
    }
  }

  function executeActionGet(ref) {
    const layer = ref.refs.find(r => r[0] === 'Lyr ');
    if (layer && o.visibility) return { getBoolean: () => o.visibility[layer[1]] };
    const h = ref.refs.find(r => r[0] === 'HstS');
    if (h) {
      // ItmI는 1부터. putIndex 참조면 그 항목, 아니면 현재 항목.
      const i = typeof h[1] === 'number' ? h[1] - 1 : history.index;
      if (!(i in history.states)) throw new Error('no such history state ' + (i + 1));
      return {
        // 항목마다 고유 ID. history.noId면 포토샵에 ID 키가 없는 경우를 흉내 낸다.
        hasKey: k => k === 'ID' && !history.noId,
        getInteger: k => (k === 'ID' ? 1000 + i : k === 'ItmI' ? i + 1 : history.states.length),
        getString: () => history.states[i],
      };
    }
    throw new Error('executeActionGet: not stubbed ' + JSON.stringify(ref.refs));
  }

  function File(p) {
    this.fsName = p;
    Object.defineProperty(this, 'exists', { get: () => ps.files.has(p) });
    Object.defineProperty(this, 'modified', { get: () => ({ getTime: () => ps.stamps[p][0] }) });
    Object.defineProperty(this, 'length', { get: () => ps.stamps[p][1] });
    this.remove = () => ps.files.delete(p);
  }
  function Folder(p) {
    this.fsName = p;
    Object.defineProperty(this, 'exists', { get: () => ps.folders.has(p) });
    this.create = () => { ps.folders.add(p); return true; };
    Object.defineProperty(this, 'parent', { get: () => (p.lastIndexOf('/') > 0 ? new Folder(p.slice(0, p.lastIndexOf('/'))) : null) });
    this.getFiles = mask => {
      const re = new RegExp('^' + mask.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$');
      return Array.from(ps.files).filter(f => f.startsWith(p + '/') && re.test(f.slice(p.length + 1))).map(f => new File(f));
    };
  }
  Folder.temp = { fsName: 'C:/Temp' };

  const ctx = vm.createContext({
    app, executeAction, executeActionGet, File, Folder, JSON,
    ActionDescriptor: Store, ActionReference: Store, ActionList: Store,
    UnitValue: function (v) { this.value = v; this.as = () => v; },
    Units: { PIXELS: 'PX' }, DialogModes: { NO: 'NO', ALL: 'ALL' },
    ResampleMethod: { BICUBICSHARPER: 'BICUBICSHARPER', BILINEAR: 'BILINEAR' }, SaveOptions: { DONOTSAVECHANGES: 'NO' },
    AnchorPosition: { MIDDLECENTER: 'MC' },
  });
  vm.runInContext(fs.readFileSync(HOST, 'utf8'), ctx, { filename: 'host.jsx' });
  ps.doc = doc;
  ps.app = app;
  ps.docRef = { name: 'a.psb', path: 'C:\\art\\a.psb' };
  ps.before = { states: history.states.slice(), index: history.index };
  return { LM: ctx.LM, ps };
}

module.exports = { loadHost, HOST };
