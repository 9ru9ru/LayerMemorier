// 부팅: 호스트 로드 → 이벤트 등록 → 첫 새로고침. 탭 전환·새로고침 버튼.
(async () => {
  document.getElementById('tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    LMState.tab = b.dataset.tab;
    LMApp.render();
  });
  document.getElementById('btn-refresh').addEventListener('click', () => LMApp.refresh());

  try {
    await LMHost.load();

    let timer = null;
    let docChanged = false;
    let selectionOnly = true;
    let ids = {};
    ids = await LMHost.onEvents(ev => {
      const { id, data } = LMHost.eventInfo(ev);
      // 저장하면 보관한 레이어 그림이 새 파일과 맞는다고 적어 둔다. 미리보기 중에 끝난 저장도 놓치지 않는다.
      if (id === ids.save) {
        LMPanelPreview.onSaved(data).catch(err => LMApp.status(err.message));
        return;
      }
      if (id === ids.close) LMPanelPreview.onClosed(data).catch(err => LMApp.status(err.message));
      if (LMApp.ignoreHostEvents()) return;
      // 문서 전환·닫기·새 문서는 패널이 일으킬 수 없으므로 메아리로 보고 건너뛰지 않는다.
      // 스크립트로 새 문서를 만들면 documentAfterActivate 없이 make(new: document)만 온다.
      const newDoc = id === ids.make && data.new && data.new._obj === 'document';
      // 선택 때 목록을 다시 읽지 않으므로 이름·색 등 트리에 쓰는 속성은 변경 때 읽는다.
      const to = data.to;
      const layerChange = id === ids.set && to && to._obj === 'layer' &&
        (to.color || to.name != null || to.mode || to.group != null);
      if (id === ids.set && !layerChange) return;
      if (id === ids.docActivate || id === ids.close || newDoc || layerChange) docChanged = true;
      // 한 묶음에 구조·눈 변경이 하나라도 있다면 뒤에 선택 이벤트가 와도 전부 읽는다.
      const target = data._target && data._target[0];
      if (id !== ids.select || (target && target._ref !== 'layer')) selectionOnly = false;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const force = docChanged;
        const selected = selectionOnly;
        docChanged = false;
        selectionOnly = true;
        // 패널이 스스로 일으킨 선택·가시성 변경의 메아리는 무시한다 (LMApp.muteEcho).
        if (!force && Date.now() < LMState.echoUntil) return;
        const update = selected ? LMApp.refreshSelection() : LMApp.refresh();
        update.catch(err => LMApp.status(err.message));
      }, selectionOnly ? 60 : 200);
    });

    await LMApp.refresh();
    window.LMReady = true;
  } catch (e) {
    LMApp.status(e.message);
  }
})();
