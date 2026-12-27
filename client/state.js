// 패널 상태와 문서 데이터 생성/변경 도우미. 렌더는 ui/*.js, 호스트 호출은 host-bridge.js.
const LMState = {
  docInfo: null,      // LM.getDocInfo()
  docData: null,      // spec §4.3
  docKey: null,       // 문서 동일성 (path, 없으면 name). 바뀌면 세션 상태를 비운다
  layers: [],         // LM.getLayers()
  selectedIds: [],    // 선택된 layerId
  selectionRead: 0,   // 호스트의 마지막 선택 조회 번호
  collapsed: new Set(), // 접힌 그룹 id
  include: {},        // 이번만 내보낼 값 {categoryId: valueId[]} (세션)
  combo: {},          // 레이어 탭에서 고른 조합 {categoryId: valueId} (세션)
  comboClipboard: null, // 조합 복사 {docKey, label, ids} (세션, 문서가 바뀌면 비움)
  bulkCopy: null,     // 조합 일괄 복사 칸 {cats: {categoryId: 고정}, targets: {categoryId: valueId, 없으면 전체}, overwrite} (세션, 닫으면 null)
  anchorId: null,     // Shift 범위 선택의 시작 행 id
  previews: {},       // 포토샵 미리보기 {docKey: {snapshot: {layerId: visible}, touched: [layerId], combo: 반영한 조합}} (디스크에도 보관, preview.js)
  exportOpen: {},     // 내보내기 탭 <details> 펼침 상태 {include, exclude, warnings} (세션)
  echoUntil: 0,       // 이 시각(ms) 전까지는 포토샵 이벤트를 패널 자신의 메아리로 보고 무시
  renderedTab: null,  // 직전에 그린 탭 (스크롤 복원 판단용)
  tab: 'categories',
  exporting: false,
  previewing: false,  // 패널 미리보기가 호스트에서 그리는 중 (panel-preview.js)
  previewQuietUntil: 0, // 이 시각(ms) 전까지는 미리보기가 일으킨 문서 이벤트로 보고 무시
  abort: false,
  progress: null,     // {done, total, current}
  summary: null,      // {done, failures:[{path,error}]}
};

const LMApp = {
  uid(prefix) { return prefix + '_' + Math.random().toString(36).slice(2, 8); },

  newDocData(baseName) {
    return { version: 2, baseName: baseName || '', delimiter: '_', destination: '', categories: [], combos: [], excluded: [] };
  },

  newCategory() {
    const used = new Set(LMState.docData.categories.map(c => c.color));
    const color = LMColors.ORDER.find(c => !used.has(c)) || 'gray';
    return { id: this.uid('c'), name: '', color, labelFormat: '{v}', folder: false, values: [] };
  },

  newValue(name) { return { id: this.uid('v'), name: String(name), label: String(name) }; },

  // 패널이 일으킨 포토샵 이벤트(선택·가시성 변경)는 그대로 되돌아온다. 그 메아리로
  // 레이어 목록을 통째로 다시 읽으면 클릭한 자리에서 스크롤이 튄다.
  // 300ms 동안은 main.js의 디바운스가 새로고침을 건너뛴다.
  muteEcho() { LMState.echoUntil = Date.now() + 300; },

  // 패널이 일으킨 문서 전환·닫기(내보내기·패널 미리보기의 복제본)는 메아리 필터를 건너뛰는 이벤트라 따로 막는다.
  ignoreHostEvents() {
    return LMState.exporting || LMState.previewing || Date.now() < LMState.previewQuietUntil;
  },

  // 패널이 알고 있는 문서를 같이 보낸다. 호스트가 활성 문서와 다르면 거부하므로
  // docInfo가 낡았을 때 다른 문서의 XMP를 덮어쓰는 일이 없다.
  async saveDocData() {
    if (!LMState.docInfo || !LMState.docData) return;
    try {
      await LMHost.call('writeDocText', { name: LMState.docInfo.name, path: LMState.docInfo.path || null }, JSON.stringify(LMState.docData));
    } catch (e) {
      await this.refresh();
      this.status('저장 실패: ' + e.message);
    }
  },

  status(msg) {
    const el = document.getElementById('status');
    el.textContent = msg || '';
  },

  // 선택만 바뀌면 XMP나 전체 레이어 트리는 다시 읽지 않는다. 호스트가 문서를
  // 확인하고, 그 사이 다른 새로고침이나 패널 선택이 끝났으면 그 결과를 유지한다.
  async refreshSelection() {
    const info = LMState.docInfo;
    if (!info) return this.refresh();
    const read = ++LMState.selectionRead;
    const before = LMState.selectedIds;
    const current = () => read === LMState.selectionRead && LMState.docInfo === info &&
      before === LMState.selectedIds && !LMState.exporting;
    let ids;
    try {
      ids = await LMHost.call('getSelectedLayerIds', { name: info.name, path: info.path || null });
    } catch (e) {
      if (current()) return this.refresh();
      return;
    }
    if (!current()) return;
    const known = new Set(LMState.layers.map(l => l.id));
    if (!Array.isArray(ids) || ids.some(id => !known.has(id))) return this.refresh();
    LMState.selectedIds = ids;
    if (LMState.tab === 'layers') LMUI.layers.paintSelection();
    await LMPanelPreview.onSelection();
  },

  // 포토샵에서 전부 읽은 뒤 LMState에 한꺼번에 넣는다. docInfo를 먼저 바꾸고 나머지를 나중에
  // 읽으면, 그 사이의 저장이 새 문서 확인(writeDocText)을 통과해 이전 문서의 조합을 새 문서에 쓴다.
  async refresh() {
    let notice = '';
    try {
      const info = await LMHost.call('getDocInfo');
      const key = info ? (info.path || info.name) : null;
      const openKeys = info ? await LMHost.call('getOpenDocKeys') : [];
      let layers = [], selectedIds = [], docData = null, dropped = 0;
      if (info) {
        layers = await LMHost.call('getLayers');
        selectedIds = await LMHost.call('getSelectedLayerIds');
        const stored = await LMHost.call('readDocData');
        if (stored && stored.version === 1) {
          // combos spec §4.2: 메모리에서 바꾸고, XMP에는 다음 저장 때 version 2로 쓰인다.
          const m = LMCore.combos.migrate(stored);
          docData = m.data;
          dropped = m.dropped;
        } else {
          docData = stored || this.newDocData(info.name.replace(/\.[^.]+$/, ''));
        }
        // export spec §3.3: 내보내기 설정이 없는 PSD는 마지막에 쓴 설정에서 시작한다.
        docData.output = LMCore.output.normalize(docData.output || LMExportDefaults.load());
      }

      const fresh = key !== LMState.docKey;
      if (fresh) {
        // 문서가 바뀌었다. 이번만 내보낼 값·조합 선택은 세션 값이라 저장되지 않으므로, 프리셋을
        // 공유하는 다른 PSD에 같은 카테고리 id로 그대로 걸리지 않게 여기서 비운다.
        LMState.include = {};
        LMState.combo = {};
        LMState.comboClipboard = null; // 레이어 id는 문서마다 겹친다
        LMState.bulkCopy = null;
        LMState.anchorId = null;
        LMState.docKey = key;
        if (dropped) notice = `변환하면서 레이어 ${dropped}개의 마크를 버렸습니다 (없는 카테고리·값 참조)`;
      }
      LMState.docInfo = info;
      LMState.layers = layers;
      LMState.selectedIds = selectedIds;
      LMState.docData = docData;
      // 닫힌 문서의 미리보기 스냅샷은 버린다 (combos spec §6.3). 미리보기가 켜진 문서로
      // 돌아왔으면 캔버스에 반영된 조합으로 선택을 되돌린다 (위에서 {}로 비웠으므로).
      LMPreview.prune(openKeys);
      LMPanelPreview.prune(openKeys);
      if (fresh && key) LMPreview.restore(key, layers);
      if (fresh && key && LMState.previews[key]) LMState.combo = Object.assign({}, LMState.previews[key].combo);
      // 조합 선택(미리보기 기억에서 되돌린 것 포함)에 지금 없는 카테고리·값 키가 남지 않게 한다.
      if (docData) LMState.combo = LMCore.combos.cleanWhen(LMState.combo, docData.categories);
      // 패널 미리보기: 문서·레이어 구조가 바뀐 경우만 다시 그린다 (independent preview spec §4.4).
      LMPanelPreview.onRefresh(fresh);
      this.status(notice);
    } catch (e) {
      this.status(e.message);
    }
    this.render();
  },

  render() {
    // innerHTML을 갈아끼우면 스크롤 컨테이너(main)가 맨 위로 돌아간다. 같은 탭을
    // 다시 그리는 경우에만 위치를 되돌린다. 내용이 짧아졌으면 브라우저가 최대치로
    // 알아서 잘라 주므로 따로 계산하지 않는다.
    const main = document.querySelector('main');
    const switched = LMState.renderedTab !== LMState.tab;
    const keep = switched ? 0 : main.scrollTop;
    document.getElementById('doc-name').textContent = LMState.docInfo ? LMState.docInfo.name : '문서 없음';
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === LMState.tab));
    document.querySelectorAll('main .tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + LMState.tab));
    // 레이어 탭은 고정 영역 + 트리만 스크롤 (combos spec §6.2). main 자체는 스크롤하지 않는다.
    main.classList.toggle('fill', LMState.tab === 'layers' && !!LMState.docData);
    const el = document.getElementById('tab-' + LMState.tab);
    if (!LMState.docInfo || !LMState.docData) el.innerHTML = '<p class="hint">포토샵에서 문서를 열면 여기에 표시됩니다.</p>';
    else LMUI[LMState.tab].render(el);
    LMState.renderedTab = LMState.tab;
    main.scrollTop = keep;
    // 다른 탭에 있는 동안 미뤄 둔 패널 미리보기를 맞춘다 (캐시에 있으면 바로, #6).
    if (switched && LMState.tab === 'layers') LMPanelPreview.request(false);
  },
};

const LMUI = {};
