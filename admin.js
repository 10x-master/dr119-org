/* Dr.119 — Phase 2: 본사 Super Admin */
(function () {
  'use strict';
  var D = window.Dr119;
  var api = D.api;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var esc = D.escapeHTML;
  var won = D.formatKRW;

  var state = { orders: [], partners: D.SEED_PARTNERS, margins: [], contracts: [], penalties: {}, billingRows: [] };

  /* ------------------------------------------------------------ 공통 */
  function toast(msg, isErr) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.className = 'toast'; }, 2400);
  }
  function fmtDate(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    return d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }
  function distName(id) {
    if (id === D.HQ_ID) return '본사 직영';
    var d = state.partners.distributors.find(function (x) { return x.id === id; });
    return d ? d.name : id;
  }
  function agentLabel(agentId) {
    if (!agentId) return '<span class="chip">직접 유입</span>';
    var a = state.partners.agents.find(function (x) { return x.agent_id === agentId; });
    return '<span class="mono">' + esc(agentId) + '</span>' + (a ? '' : ' <span class="chip">미등록</span>');
  }
  function thumbHTML(m) {
    if (m && m.thumb_url) return '<img class="thumb" src="' + esc(m.thumb_url) + '" alt="">';
    if (m && /^video\//.test(m.type)) return '<span class="thumb" title="' + esc(m.name) + '">영상</span>';
    return '<span class="thumb">파일</span>';
  }

  function loadAll() {
    return Promise.all([
      api.listOrders(),
      api.getPartners(),
      api.getMargins(),
      api.getContracts(),
      api.getPenalties(),
      api.getProducts ? api.getProducts() : Promise.resolve([]),
      api.getAffiliateSales ? api.getAffiliateSales() : Promise.resolve([]),
      api.getAuctions ? api.getAuctions() : Promise.resolve([]),
      api.getAuctionDealers ? api.getAuctionDealers() : Promise.resolve([]),
      api.listPartnerLeads ? api.listPartnerLeads() : Promise.resolve([]),
      api.listPartnerCommunity ? api.listPartnerCommunity() : Promise.resolve([]),
      api.listTopsonicInquiries ? api.listTopsonicInquiries() : Promise.resolve([]),
      api.listPageViews ? api.listPageViews(1000) : Promise.resolve([]),
      api.listAdminAccounts ? api.listAdminAccounts().catch(function () { return []; }) : Promise.resolve([])
    ]).then(function (r) {
      state.orders = r[0]; state.partners = r[1]; state.margins = r[2]; state.contracts = r[3]; state.penalties = r[4];
      state.products = r[5] || []; state.affiliateSales = r[6] || [];
      state.auctions = r[7] || []; state.auctionDealers = r[8] || [];
      state.partnerLeads = r[9] || []; state.partnerCommunity = r[10] || [];
      state.topsonicInquiries = r[11] || [];
      state.pageViews = r[12] || [];
      state.adminAccounts = r[13] || [];
    });
  }
  function renderAll() { renderOrders(); renderBilling(); renderPartnerBilling(); renderRecruitBonuses(); renderMargins(); renderContracts(); renderPartners(); renderNetwork(); renderAdminAccounts(); renderPartnerMgmt(); renderAnalytics(); renderAuctionsAdmin(); renderProducts(); renderAffiliateSales(); }

  /* ------------------------------------------------------------ 탭 */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  function selectTab(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', String(on));
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    history.replaceState(null, '', '#' + tab.getAttribute('aria-controls').replace('tab-', ''));
  }
  tabs.forEach(function (t) { t.addEventListener('click', function () { selectTab(t); }); });

  /* ============================================================
   * 1. 주문 접수함
   * ============================================================ */
  ['#f-status', '#f-type'].forEach(function (s) { $(s).addEventListener('change', renderOrders); });
  $('#f-q').addEventListener('input', renderOrders);

  function renderOrdersKpis() {
    var box = $('#orders-kpis');
    if (!box) return;
    var received = 0, confirmed = 0, done = 0, kakao = 0, stale = 0;
    var nowMs = Date.now();
    state.orders.forEach(function (o) {
      if (o.status === 'RECEIVED') {
        received++;
        if (o.created_at && (nowMs - new Date(o.created_at).getTime()) > 24 * 3600 * 1000) stale++;
      } else if (o.status === 'CONFIRMED') confirmed++;
      else if (o.status === 'COMPLETED' || o.status === 'SHIPPED') done++;
      if (o.customer && o.customer.auth_provider === 'KAKAO') kakao++;
    });
    box.innerHTML =
      '<div class="kpi accent"><div class="label">신규 접수 (배차 대기)</div><div class="value">' + received + '건</div><div class="sub">' + (stale ? '24시간+ 지연 ' + stale + '건' : '지연 없음') + '</div></div>' +
      '<div class="kpi"><div class="label">공임 확정·수리중</div><div class="value">' + confirmed + '건</div><div class="sub">지역 센터·닥터 진행</div></div>' +
      '<div class="kpi"><div class="label">완료·발송</div><div class="value">' + done + '건</div><div class="sub">누적 ' + state.orders.length + '건 중</div></div>' +
      '<div class="kpi"><div class="label">카카오 간편 접수</div><div class="value">' + kakao + '건</div><div class="sub">1초 간편 등록 고객</div></div>';
  }

  function renderOrders() {
    renderOrdersKpis();
    var st = $('#f-status').value, ty = $('#f-type').value, q = $('#f-q').value.trim().toUpperCase().replace(/-/g, '');
    var list = state.orders.filter(function (o) {
      if (st && o.status !== st) return false;
      if (ty && o.service.type !== ty) return false;
      if (q) {
        var hay = [o.order_id, o.customer.phone, o.customer.region, o.customer.note, o.attribution && o.attribution.agent_id].join(' ').toUpperCase().replace(/-/g, '');
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var received = state.orders.filter(function (o) { return o.status === 'RECEIVED'; }).length;
    var badge = $('#badge-received');
    badge.textContent = String(received);
    if (received) badge.removeAttribute('data-zero'); else badge.setAttribute('data-zero', '');

    $('#orders-table tbody').innerHTML = list.map(function (o) {
      var m = o.media || [];
      var fee = o.settlement ? won(o.settlement.labor_fee) : (o.service.type === 'SELF_PICKUP' ? '<span class="chip">해당 없음</span>' : '<span class="neg">미확정</span>');
      var authTag = o.customer && o.customer.auth_provider === 'KAKAO' ? '<span class="chip kakao-chip">카카오</span>' : '';
      var regionTag = o.customer && o.customer.region ? ' <span class="chip">' + esc(o.customer.region) + '</span>' : '';
      var noteSnippet = o.customer && o.customer.note ? '<br><span class="hint">' + esc(String(o.customer.note).slice(0, 36)) + '</span>' : '';
      return '<tr class="clickable" data-id="' + esc(o.order_id) + '" tabindex="0">' +
        '<td>' + fmtDate(o.created_at) + '</td>' +
        '<td class="mono">' + esc(o.order_id) + '</td>' +
        '<td>' + thumbHTML(m[0]) + (m.length > 1 ? '<span class="thumb-more">+' + (m.length - 1) + '</span>' : '') + '</td>' +
        '<td>' + esc(o.customer.phone) + authTag + regionTag + noteSnippet + '</td>' +
        '<td><span class="chip type-' + esc(o.service.type) + '">' + (o.service.type === 'DOCTOR_VISIT' ? '방문 설치' : '직접 수령') + '</span></td>' +
        '<td>' + agentLabel(o.attribution && o.attribution.agent_id) + '</td>' +
        '<td>' + esc(distName(o.assigned_distributor_id)) + '</td>' +
        '<td class="num">' + fee + '</td>' +
        '<td><span class="chip ' + esc(o.status) + '">' + esc(D.ORDER_STATUS[o.status] || o.status) + '</span></td>' +
        '</tr>';
    }).join('');
    $('#orders-empty').hidden = list.length > 0;
  }

  $('#orders-table tbody').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-id]');
    if (tr) openOrder(tr.getAttribute('data-id'));
  });
  $('#orders-table tbody').addEventListener('keydown', function (e) {
    var tr = e.target.closest('tr[data-id]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openOrder(tr.getAttribute('data-id')); }
  });

  /* ---------- 주문 상세 + 40만 원 정액제 계산기 ---------- */
  var dlg = $('#order-dialog');

  function openOrder(id) {
    var o = state.orders.find(function (x) { return x.order_id === id; });
    if (!o) return;
    var a = o.attribution || {};
    var media = (o.media || []).map(function (m) {
      return '<figure>' + (m.thumb_url ? '<img src="' + esc(m.thumb_url) + '" alt="' + esc(m.name) + '">'
        : '<span style="font-size:28px">' + (/^video\//.test(m.type) ? '🎬' : '📄') + '</span>' + esc(m.name)) + '</figure>';
    }).join('');
    var html =
      '<div class="media-grid">' + (media || '<p class="hint">첨부 없음</p>') + '</div>' +
      '<dl class="kv">' +
      '<dt>접수번호</dt><dd class="mono">' + esc(o.order_id) + '</dd>' +
      '<dt>접수일시</dt><dd>' + fmtDate(o.created_at) + '</dd>' +
      '<dt>연락처</dt><dd><a href="tel:' + esc(o.customer.phone) + '">' + esc(o.customer.phone) + '</a>' +
        (o.customer.auth_provider === 'KAKAO' ? ' <span class="chip kakao-chip">카카오 간편등록</span>' : '') + '</dd>' +
      (o.customer.region ? '<dt>지역</dt><dd>' + esc(o.customer.region) + '</dd>' : '') +
      (o.customer.note ? '<dt>고장 증상</dt><dd>' + esc(o.customer.note) + '</dd>' : '') +
      '<dt>선택 옵션</dt><dd>' + esc(o.service.label) + '</dd>' +
      '<dt>유입 QR</dt><dd>' + agentLabel(a.agent_id) + ' → ' + esc(distName(D.distributorOfAgent(state.partners, a.agent_id))) +
        (a.first_touch_at ? '<br><span class="hint">최초 유입 ' + fmtDate(a.first_touch_at) + '</span>' : '') + '</dd>' +
      '<dt>상태</dt><dd><span class="chip ' + esc(o.status) + '">' + esc(D.ORDER_STATUS[o.status]) + '</span></dd>' +
      '</dl>';

    var cs = o.consultation || {};
    html +=
      '<section class="consult-box" style="margin:14px 0;padding:14px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;">' +
      '<h3 style="margin:0 0 10px;font-size:0.95rem;color:#0f172a;display:flex;align-items:center;gap:6px;">' +
      '<span>📞</span> 1차 전화 상담 및 정밀 진단 기록부' +
      (o.consultation_status === 'COMPLETED' ? ' <span class="chip" style="background:#0f766e;color:#fff;">상담 완료</span>' : ' <span class="chip" style="background:#e2e8f0;color:#475569;">미상담</span>') +
      '</h3>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:0.85rem;">' +
      '<div><label>기기 규격(사이즈)</label>' +
      '<select id="cs-size">' +
      ['선택 안 함', '800형 (소형)', '900형', '1000형 (표준)', '1200형 (대형)', '1500형 (특대형)', '기타 규격'].map(function(s){ return '<option value="' + esc(s) + '"' + (cs.product_size === s ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label>제조사 브랜드</label>' +
      '<select id="cs-mfg">' +
      ['선택 안 함', '클린조이', '초음파119', '탑소닉', '세이버', '에코', '세척천사', '기타 폐업/단종사'].map(function(m){ return '<option value="' + esc(m) + '"' + (cs.manufacturer === m ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label>사용 연수</label>' +
      '<select id="cs-years">' +
      ['선택 안 함', '1년 미만', '1~3년', '3~5년', '5년 이상 (노후)'].map(function(y){ return '<option value="' + esc(y) + '"' + (cs.years_used === y ? ' selected' : '') + '>' + esc(y) + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label>고장 문제 부위</label>' +
      '<select id="cs-problem">' +
      ['선택 안 함', '진동자 파손/출력 저하', '발진기 보드 소손', '히터 단선/온수 불가', '수조 누수/크랙', '조작부 전원 불량', '복합 고장'].map(function(p){ return '<option value="' + esc(p) + '"' + (cs.problem_detail === p ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label>고장 지속 기간</label>' +
      '<select id="cs-duration">' +
      ['선택 안 함', '3일 이내', '1~2주일', '1개월 이상', '수개월 방치'].map(function(d){ return '<option value="' + esc(d) + '"' + (cs.duration_of_issue === d ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label>1차 진단 및 추천 솔루션</label>' +
      '<select id="cs-solution">' +
      '<option value="REBORN_400K"' + (cs.diagnostic_solution === 'REBORN_400K' ? ' selected' : '') + '>공장 입고 40만 전면 재생 (권장, 화물비 별도)</option>' +
      '<option value="TRADE_IN"' + (cs.diagnostic_solution === 'TRADE_IN' ? ' selected' : '') + '>리본 인증중고 보상판매 맞교환</option>' +
      '<option value="NEW_REPLACE"' + (cs.diagnostic_solution === 'NEW_REPLACE' ? ' selected' : '') + '>신품 교체 연계</option>' +
      '</select></div>' +
      '<div><label>예상 화물비 (고객 별도 부담)</label>' +
      '<input type="number" id="cs-freight" value="' + (cs.freight_quote || 100000) + '" placeholder="예: 100,000"></div>' +
      '<div><label>총 견적 안내 금액 (원)</label>' +
      '<input type="number" id="cs-quote" value="' + (cs.quote_amount || 400000) + '" placeholder="400,000"></div>' +
      '<div style="grid-column:1/-1;"><label>상담 메모</label>' +
      '<textarea id="cs-notes" rows="2" placeholder="고객 통화 내용 기록">' + esc(cs.notes || '') + '</textarea></div>' +
      '</div>' +
      '<div style="margin-top:10px;text-align:right;">' +
      '<button type="button" class="btn primary small" id="btn-save-consult">상담 기록 저장 및 고객 전용 QR 상태창 반영</button>' +
      '</div>' +
      '</section>' +
      '<div class="parts-audit">' +
      '<strong>공임나라형 투명 정산 · 품질검수 체크</strong><br>' +
      '• 부품 조달: 본사 리본 표준 부품 실비 공개 (고객 직접 구입 시 공임만 정산 가능)<br>' +
      '• 물류·검수: 왕복 합포장 화물 실비 산정 · 입고/출고 다각도 사진 검수 (' + (o.media ? o.media.length : 0) + '장 등록)' +
      '</div>';

    var locked = o.status === 'COMPLETED' || o.status === 'CANCELLED';
    if (o.service.type === 'DOCTOR_VISIT') {
      var s = o.settlement;
      var distOpts = state.partners.distributors.map(function (d) {
        return '<option value="' + esc(d.id) + '"' + (d.id === o.assigned_distributor_id ? ' selected' : '') + '>' + esc(d.name) + '</option>';
      }).join('');
      html +=
        '<section class="calc" aria-labelledby="calc-title">' +
        '<h3 id="calc-title">🧮 40만 원 정액제 배분 계산기</h3>' +
        '<div class="calc-row"><label>고객 결제 총액 (고정)</label><output id="calc-total">' + won(D.FIXED_PRICE) + '</output></div>' +
        '<div class="calc-row"><label for="calc-freight">실제 발생 화물비 (−)</label>' +
          '<input id="calc-freight" inputmode="numeric" autocomplete="off" placeholder="예: 150,000" value="' + (s ? s.freight_cost.toLocaleString('ko-KR') : '') + '"' + (locked ? ' disabled' : '') + '></div>' +
        '<div class="calc-row total"><label>총판/닥터 설치 공임비</label><output id="calc-labor" aria-live="polite">' + (s ? won(s.labor_fee) : '-') + '</output></div>' +
        '<p class="calc-formula" id="calc-formula">400,000 − 화물비 = 설치 공임비</p>' +
        '<p class="calc-error" id="calc-error" role="alert"></p>' +
        '<div class="calc-row"><label for="calc-dist">배정 총판 (정산 대상)</label><select id="calc-dist"' + (locked ? ' disabled' : '') + '>' + distOpts +
          (o.assigned_distributor_id === D.HQ_ID ? '<option value="" selected disabled>— 총판 선택 —</option>' : '') + '</select></div>' +
        '</section>' +
        '<div class="drawer-actions">' +
        (locked ? '' : '<button class="btn primary" id="btn-confirm" type="button"' + (s ? '' : ' disabled') + '>' + (s ? '공임비 수정 확정' : '공임비 확정 → 총판 배차') + '</button>') +
        (o.status === 'CONFIRMED' ? '<button class="btn" id="btn-complete" type="button">설치 완료 처리</button>' : '') +
        (locked ? '' : '<button class="btn danger" id="btn-cancel" type="button">주문 취소</button>') +
        '</div>';
    } else {
      html += '<div class="notice"><b>직접 수령 (화물비 착불)</b><br>본인 설치·폐기 건으로 설치 공임비가 발생하지 않으며 총판 정산 대상이 아닙니다.</div>' +
        '<div class="drawer-actions">' +
        (locked || o.status === 'SHIPPED' ? '' : '<button class="btn primary" id="btn-ship" type="button">발송 완료 처리</button>') +
        (locked ? '' : '<button class="btn danger" id="btn-cancel" type="button">주문 취소</button>') +
        '</div>';
    }
    html += '<ul class="history">' + (o.history || []).map(function (h) {
      return '<li>' + fmtDate(h.at) + ' · ' + esc(D.ORDER_STATUS[h.status] || h.status) + ' · ' + esc(h.by) + (h.labor_fee !== undefined ? ' · 공임 ' + won(h.labor_fee) : '') + '</li>';
    }).join('') + '</ul>';

    $('#od-body').innerHTML = html;
    $('#od-title').textContent = '주문 상세 · ' + o.order_id;
    bindDrawer(o);
    if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); } else dlg.setAttribute('open', '');
    var f = $('#calc-freight');
    if (f && !f.disabled) f.focus();
  }

  function bindDrawer(o) {
    var freight = $('#calc-freight');
    var lastCalc = null;
    if (freight) {
      var recalc = function () {
        var err = $('#calc-error'), out = $('#calc-labor'), btn = $('#btn-confirm'), formula = $('#calc-formula');
        var raw = freight.value;
        // 입력 중 천 단위 콤마 자동 포맷
        var digits = raw.replace(/[^\d]/g, '');
        if (digits !== '') freight.value = Number(digits).toLocaleString('ko-KR');
        try {
          lastCalc = D.calcLaborFee(digits === '' ? '' : Number(digits));
          out.textContent = won(lastCalc.labor_fee);
          formula.textContent = D.FIXED_PRICE.toLocaleString('ko-KR') + ' − ' + lastCalc.freight_cost.toLocaleString('ko-KR') + ' = ' + lastCalc.labor_fee.toLocaleString('ko-KR') + '원';
          err.textContent = '';
          if (btn) btn.disabled = false;
        } catch (e) {
          lastCalc = null;
          out.textContent = '-';
          formula.textContent = '400,000 − 화물비 = 설치 공임비';
          err.textContent = digits === '' ? '' : e.message;
          if (btn) btn.disabled = true;
        }
      };
      freight.addEventListener('input', recalc);
      if (freight.value) recalc();
    }
    var bsc = $('#btn-save-consult');
    if (bsc) {
      bsc.addEventListener('click', function () {
        var data = {
          product_size: $('#cs-size').value,
          manufacturer: $('#cs-mfg').value,
          years_used: $('#cs-years').value,
          problem_detail: $('#cs-problem').value,
          duration_of_issue: $('#cs-duration').value,
          diagnostic_solution: $('#cs-solution').value,
          freight_quote: Number($('#cs-freight').value) || 0,
          quote_amount: Number($('#cs-quote').value) || 400000,
          notes: $('#cs-notes').value
        };
        api.saveConsultation(o.order_id, data).then(function () {
          toast('상담 기록이 저장되었습니다. (고객 전용 QR 페이지 자동 연동)');
          refresh().then(function () { openOrder(o.order_id); });
        }).catch(function (e) { toast(e.message, true); });
      });
    }

    var bc = $('#btn-confirm');
    if (bc) bc.addEventListener('click', function () {
      if (!lastCalc) return;
      var dist = $('#calc-dist').value;
      if (!dist) { $('#calc-error').textContent = '배정 총판을 선택해 주세요.'; return; }
      api.confirmSettlement(o.order_id, lastCalc.freight_cost, dist).then(function (saved) {
        console.log('[Dr.119] 공임비 확정 JSON ↓');
        console.log(JSON.stringify({ order_id: saved.order_id, assigned_distributor_id: saved.assigned_distributor_id, settlement: saved.settlement }, null, 2));
        toast('공임비 ' + won(saved.settlement.labor_fee) + ' 확정 · ' + distName(saved.assigned_distributor_id) + ' 배차');
        refresh().then(function () { openOrder(o.order_id); });
      }).catch(function (e) { $('#calc-error').textContent = e.message; });
    });
    bindStatus('#btn-complete', o, 'COMPLETED', '설치 완료 처리했습니다.');
    bindStatus('#btn-ship', o, 'SHIPPED', '발송 완료 처리했습니다.');
    bindStatus('#btn-cancel', o, 'CANCELLED', '주문을 취소했습니다.', '이 주문을 취소할까요?');
  }

  function bindStatus(sel, o, status, msg, confirmMsg) {
    var b = $(sel);
    if (!b) return;
    b.addEventListener('click', function () {
      if (confirmMsg && !window.confirm(confirmMsg)) return;
      api.updateOrderStatus(o.order_id, status, 'HQ_ADMIN').then(function () {
        toast(msg);
        refresh().then(function () { openOrder(o.order_id); });
      }).catch(function (e) { toast(e.message, true); });
    });
  }

  /* ============================================================
   * 2. 월간 총판 정산
   * ============================================================ */
  var monthInput = $('#bill-month');
  monthInput.value = D.currentMonthKey();
  monthInput.addEventListener('change', function () { renderBilling(); renderPartnerBilling(); });

  function renderBilling() {
    var month = monthInput.value || D.currentMonthKey();
    var rows = D.computeBilling({
      orders: state.orders, partners: state.partners, contracts: state.contracts,
      margins: state.margins, penalties: state.penalties, month: month
    });
    state.billingRows = rows;
    var sum = function (k) { return rows.reduce(function (s, r) { return s + r[k]; }, 0); };

    $('#bill-kpis').innerHTML =
      kpi('고객 결제 총액', won(sum('gross_sales')), sum('order_count') + '건 × 40만 원') +
      kpi('본사 화물비 지출', won(sum('freight_total'))) +
      kpi('부가 수수료 합계', won(sum('commission_total'))) +
      kpi('총판 지급 예정금 합계', won(sum('payout')), month, true);

    $('#billing-table tbody').innerHTML = rows.map(function (r) {
      return '<tr data-dist="' + esc(r.distributor_id) + '">' +
        '<td><b>' + esc(r.distributor_name) + '</b><br><span class="mono hint">' + esc(r.distributor_id) + '</span></td>' +
        '<td class="num">' + r.order_count + '</td>' +
        '<td class="num">' + won(r.gross_sales) + '</td>' +
        '<td class="num">' + won(r.freight_total) + '</td>' +
        '<td class="num">' + won(r.labor_total) + '</td>' +
        '<td class="num">' + won(r.commission_total) + '</td>' +
        '<td class="num"><input class="money pen-amount" inputmode="numeric" value="' + (r.penalty ? r.penalty.toLocaleString('ko-KR') : '') + '" placeholder="0" aria-label="' + esc(r.distributor_name) + ' 차감액"></td>' +
        '<td><input class="pen-memo" value="' + esc(r.penalty_memo) + '" placeholder="사유" aria-label="' + esc(r.distributor_name) + ' 차감 사유"></td>' +
        '<td class="num strong ' + (r.payout < 0 ? 'neg' : '') + '">' + won(r.payout) + '</td>' +
        '</tr>';
    }).join('');
    $('#billing-table tfoot').innerHTML = '<tr><td>합계</td><td class="num">' + sum('order_count') + '</td><td class="num">' + won(sum('gross_sales')) +
      '</td><td class="num">' + won(sum('freight_total')) + '</td><td class="num">' + won(sum('labor_total')) + '</td><td class="num">' + won(sum('commission_total')) +
      '</td><td class="num neg">' + (sum('penalty') ? '−' + won(sum('penalty')) : '0원') + '</td><td></td><td class="num">' + won(sum('payout')) + '</td></tr>';
  }

  function kpi(label, value, sub, accent) {
    return '<div class="kpi' + (accent ? ' accent' : '') + '"><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + '</div>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>';
  }

  // 차감액 입력 → 저장 (change 시점)
  $('#billing-table tbody').addEventListener('input', function (e) {
    if (e.target.classList.contains('pen-amount')) {
      var d = e.target.value.replace(/[^\d]/g, '');
      e.target.value = d ? Number(d).toLocaleString('ko-KR') : '';
    }
  });
  $('#billing-table tbody').addEventListener('change', function (e) {
    var tr = e.target.closest('tr[data-dist]');
    if (!tr) return;
    var amount = Number(($('.pen-amount', tr).value || '0').replace(/[^\d]/g, ''));
    var memo = $('.pen-memo', tr).value.trim();
    api.setPenalty(monthInput.value, tr.getAttribute('data-dist'), amount, memo).then(function () {
      return refresh();
    }).then(function () { toast('차감액 반영 완료'); })
      .catch(function (err) { toast(err.message, true); });
  });

  $('#btn-csv').addEventListener('click', function () {
    var month = monthInput.value;
    var csv = D.billingToCSV(state.billingRows);
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'dr119_settlement_' + month + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    window.__DR119_LAST_CSV__ = csv;
    toast('CSV 다운로드: ' + a.download);
  });

  function renderPartnerBilling() {
    var tb = $('#partner-billing-table tbody');
    var tf = $('#partner-billing-table tfoot');
    if (!tb || typeof D.buildPartnerNetworkAnalytics !== 'function') return;
    var month = monthInput ? monthInput.value : '';
    var rows = D.buildPartnerNetworkAnalytics(state.partnerLeads || [], state.orders || [], state.affiliateSales || [], state.pageViews || [], { month: month });
    state.partnerBillingRows = rows;
    var gradeLbl = { PARTNER: '일반', SENIOR: '우수', LEADER: '팀장', DIRECTOR: '본부장' };
    var stLbl = { ACTIVE: '활동중', PENDING: '대기', DORMANT: '휴면', SUSPENDED: '정지' };
    var sumOwn = 0, sumT1 = 0, sumOwnC = 0, sumBonus = 0, sumPay = 0;
    tb.innerHTML = rows.length ? rows.map(function (r) {
      sumOwn += r.own_sales; sumT1 += r.tier1_sales; sumOwnC += r.own_commission; sumBonus += r.sponsor_bonus; sumPay += r.total_payout;
      var bankStr = r.bank_account ? (esc(r.bank_name) + ' ' + esc(r.bank_account) + ' (' + esc(r.bank_holder || r.name) + ')') : '<span class="hint">미등록</span>';
      return '<tr>' +
        '<td><strong>' + esc(r.name) + '</strong> <span class="mono">(' + esc(r.agent_code) + ')</span></td>' +
        '<td>' + esc(gradeLbl[r.member_grade] || r.member_grade) + ' · <span class="chip ' + (r.member_status === 'ACTIVE' ? 'COMPLETED' : 'RECEIVED') + '">' + esc(stLbl[r.member_status] || r.member_status) + '</span></td>' +
        '<td class="num">' + r.qr_scans + '</td>' +
        '<td class="num">' + r.completed_orders + '건</td>' +
        '<td class="num">' + won(r.own_sales) + '</td>' +
        '<td class="num">' + won(r.tier1_sales) + ' <span class="hint">(' + r.tier1_count + '명)</span></td>' +
        '<td class="num">' + won(r.own_commission) + '</td>' +
        '<td class="num" style="color:#0f766e;font-weight:700;">+' + won(r.sponsor_bonus) + '</td>' +
        '<td class="num"><strong>' + won(r.total_payout) + '</strong></td>' +
        '<td class="hint">' + bankStr + '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="10" class="empty">등록된 영업 파트너가 없습니다.</td></tr>';
    if (tf) {
      tf.innerHTML = rows.length ? '<tr><td colspan="4"><strong>합계 (' + rows.length + '명 · 1대 한정 정책)</strong></td>' +
        '<td class="num"><strong>' + won(sumOwn) + '</strong></td>' +
        '<td class="num"><strong>' + won(sumT1) + '</strong></td>' +
        '<td class="num"><strong>' + won(sumOwnC) + '</strong></td>' +
        '<td class="num"><strong>+' + won(sumBonus) + '</strong></td>' +
        '<td class="num"><strong>' + won(sumPay) + '</strong></td><td></td></tr>' : '';
    }
  }

  var btnPartnerBillCsv = $('#btn-partner-bill-csv');
  if (btnPartnerBillCsv) {
    btnPartnerBillCsv.addEventListener('click', function () {
      var rows = state.partnerBillingRows || [];
      var header = ['정산월', '파트너코드', '성함', '연락처', '등급', '상태', '후원인', 'QR스캔', '완료건수', '본인매출', '1대매출', '본인수당', '1대후원보너스', '총지급예정금', '은행', '계좌번호', '예금주'];
      var month = monthInput ? monthInput.value : '';
      var data = [header].concat(rows.map(function (r) {
        return [month, r.agent_code, r.name, r.phone, r.member_grade, r.member_status, r.sponsor_code || 'HQ', r.qr_scans, r.completed_orders, r.own_sales, r.tier1_sales, r.own_commission, r.sponsor_bonus, r.total_payout, r.bank_name || '', r.bank_account || '', r.bank_holder || ''];
      }));
      var csv = D.toCSV(data);
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'dr119_partner_settlement_' + (month || 'all') + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      toast('영업 파트너 정산 CSV 다운로드 완료');
    });
  }

  /* ============================================================
   * 3. 마진 세팅 + 부가 계약
   * ============================================================ */
  function renderMargins() {
    $('#margin-table tbody').innerHTML = state.margins.map(function (m, i) {
      return '<tr data-i="' + i + '">' +
        '<td><input class="m-id mono" value="' + esc(m.id) + '" size="14" aria-label="아이템 ID"></td>' +
        '<td><input class="m-name" value="' + esc(m.name) + '" aria-label="아이템명"></td>' +
        '<td class="num"><input class="pct m-pct" type="number" min="0" max="100" step="0.1" value="' + esc(m.share_pct) + '" aria-label="마진율"></td>' +
        '<td><button type="button" class="btn small danger m-del">삭제</button></td></tr>';
    }).join('');
    $('#c-item').innerHTML = state.margins.map(function (m) {
      return '<option value="' + esc(m.id) + '">' + esc(m.name) + ' (' + esc(m.share_pct) + '%)</option>';
    }).join('');
  }

  function readMarginRows() {
    return Array.prototype.map.call(document.querySelectorAll('#margin-table tbody tr'), function (tr) {
      return {
        id: $('.m-id', tr).value.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
        name: $('.m-name', tr).value.trim(),
        share_pct: Number($('.m-pct', tr).value)
      };
    });
  }

  $('#btn-add-item').addEventListener('click', function () {
    state.margins = readMarginRows().concat([{ id: '', name: '', share_pct: 0 }]);
    renderMargins();
    var rows = document.querySelectorAll('#margin-table tbody tr');
    $('.m-id', rows[rows.length - 1]).focus();
  });
  $('#margin-table tbody').addEventListener('click', function (e) {
    if (!e.target.classList.contains('m-del')) return;
    var i = Number(e.target.closest('tr').getAttribute('data-i'));
    var rows = readMarginRows();
    var used = state.contracts.some(function (c) { return c.item_id === rows[i].id && c.status !== 'CANCELLED'; });
    if (used && !window.confirm('활성 계약이 있는 아이템입니다. 삭제하면 해당 계약 수수료가 0원 처리됩니다. 계속할까요?')) return;
    rows.splice(i, 1);
    state.margins = rows;
    renderMargins();
  });
  $('#margin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var rows = readMarginRows();
    var ids = rows.map(function (r) { return r.id; });
    var msg = $('#margin-msg');
    if (new Set(ids).size !== ids.length) { msg.className = 'form-msg err'; msg.textContent = '아이템 ID가 중복되었습니다.'; return; }
    api.saveMargins(rows).then(function () {
      msg.className = 'form-msg ok'; msg.textContent = '저장되었습니다. 정산·파트너 수수료에 즉시 반영됩니다.';
      return refresh();
    }).catch(function (err) { msg.className = 'form-msg err'; msg.textContent = err.message; });
  });

  /** 연락처 → 해당 식당의 최초 유입 agent_id (가장 오래된 접수 기준, First-touch) */
  function customerAgent(phone) {
    var mine = state.orders.filter(function (o) { return o.customer.phone === phone; })
      .sort(function (a, b) { return a.created_at < b.created_at ? -1 : 1; });
    for (var i = 0; i < mine.length; i++) {
      if (mine[i].attribution && mine[i].attribution.agent_id) return mine[i].attribution.agent_id;
    }
    return mine.length ? '' : null;
  }

  function renderContracts() {
    var phones = Array.from(new Set(state.orders.map(function (o) { return o.customer.phone; })));
    $('#customer-list').innerHTML = phones.map(function (p) { return '<option value="' + esc(p) + '">'; }).join('');
    var lines = {};
    D.computeCommissionLines(state.contracts, state.margins, state.partners, D.currentMonthKey())
      .forEach(function (l) { lines[l.contract_id] = l; });
    var mById = {};
    state.margins.forEach(function (m) { mById[m.id] = m; });
    $('#contract-table tbody').innerHTML = state.contracts.length ? state.contracts.map(function (c) {
      var m = mById[c.item_id];
      var pct = m ? Number(m.share_pct) : 0;
      return '<tr><td class="mono">' + esc(c.contract_id) + '</td><td>' + esc(c.customer_phone) + '</td>' +
        '<td>' + agentLabel(c.agent_id) + ' → ' + esc(distName(D.distributorOfAgent(state.partners, c.agent_id))) + '</td>' +
        '<td>' + esc(m ? m.name : c.item_id + ' (삭제됨)') + '</td>' +
        '<td class="num">' + won(c.monthly_amount) + '</td><td class="num">' + pct + '%</td>' +
        '<td class="num">' + won(Math.floor(c.monthly_amount * pct / 100)) + '</td>' +
        '<td>' + esc(c.start_month) + '</td>' +
        '<td><span class="chip ' + esc(c.status) + '">' + (c.status === 'ACTIVE' ? (lines[c.contract_id] ? '활성' : '대기') : '해지') + '</span></td>' +
        '<td>' + (c.status === 'ACTIVE' ? '<button class="btn small danger c-cancel" data-id="' + esc(c.contract_id) + '">해지</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="10" class="empty">등록된 부가 계약이 없습니다.</td></tr>';
  }

  $('#c-start').value = D.currentMonthKey();
  $('#c-phone').addEventListener('input', function () {
    var p = D.normalizePhone(this.value);
    var ag = p ? customerAgent(p) : null;
    $('#c-agent').value = ag === null ? '' : (ag || '(직접 유입 · 본사 직영)');
  });
  $('#contract-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('#contract-msg');
    var phone = D.normalizePhone($('#c-phone').value);
    if (!phone) { msg.className = 'form-msg err'; msg.textContent = '연락처를 정확히 입력하세요.'; return; }
    var agent = customerAgent(phone);
    if (agent === null) { msg.className = 'form-msg err'; msg.textContent = '접수 이력이 없는 식당입니다. (QR 귀속 불가)'; return; }
    var amount = Number($('#c-amount').value);
    if (!Number.isInteger(amount) || amount <= 0) { msg.className = 'form-msg err'; msg.textContent = '월 금액을 정수로 입력하세요.'; return; }
    api.addContract({ customer_phone: phone, agent_id: agent || null, item_id: $('#c-item').value, monthly_amount: amount, start_month: $('#c-start').value })
      .then(function (c) {
        console.log('[Dr.119] 부가 계약 등록 JSON ↓\n' + JSON.stringify(c, null, 2));
        msg.className = 'form-msg ok'; msg.textContent = '등록 완료: ' + c.contract_id;
        e.target.reset(); $('#c-start').value = D.currentMonthKey(); $('#c-agent').value = '';
        return refresh();
      });
  });
  $('#contract-table tbody').addEventListener('click', function (e) {
    var b = e.target.closest('.c-cancel');
    if (!b || !window.confirm('이 계약을 해지할까요?')) return;
    api.cancelContract(b.getAttribute('data-id')).then(refresh).then(function () { toast('계약 해지 완료'); });
  });

  function renderPartners() {
    var origin = 'https://dr119.org/';
    $('#partner-table tbody').innerHTML = state.partners.agents.map(function (a) {
      return '<tr><td class="mono">' + esc(a.agent_id) + '</td><td>' + esc(a.name) + '</td><td>' + (a.role === 'DOCTOR' ? '닥터' : '총판') + '</td>' +
        '<td>' + esc(distName(a.distributor_id)) + '</td><td><span class="qr-link">' + esc(origin + '?agent_id=' + a.agent_id) + '</span></td></tr>';
    }).join('');
  }

  function renderNetwork() {
    var ct = $('#network-centers-table tbody');
    if (ct) {
      var origin = 'https://dr119.org/';
      var baseRows = (state.partners.agents || []).map(function (a) {
        return '<tr>' +
          '<td class="mono">' + esc(a.agent_id) + '</td>' +
          '<td>' + (a.role === 'DOCTOR' ? '<span class="chip CONFIRMED">수리 닥터</span>' : '<span class="chip ACTIVE">지역 수리 센터</span>') + '</td>' +
          '<td>' + esc(a.name) + '</td>' +
          '<td>' + esc(distName(a.distributor_id)) + '</td>' +
          '<td><span class="pos">본사 기술·품질 교육 수료</span></td>' +
          '<td><span class="qr-link">' + esc(origin + '?agent_id=' + a.agent_id) + '</span></td>' +
          '</tr>';
      });
      var leadRows = (state.partnerLeads || []).filter(function (l) {
        return l.member_status !== 'SUSPENDED';
      }).map(function (l) {
        var code = l.agent_code || l.id;
        return '<tr>' +
          '<td class="mono">' + esc(code) + '</td>' +
          '<td><span class="chip ACTIVE">' + esc(l.role_label || '영업 파트너') + '</span></td>' +
          '<td>' + esc(l.name) + '</td>' +
          '<td>' + esc(l.region || '전국') + '</td>' +
          '<td>' + esc(l.training_status || '활동중') + '</td>' +
          '<td><span class="qr-link">' + esc(origin + '?agent_id=' + code) + '</span></td>' +
          '</tr>';
      });
      var allRows = leadRows.concat(baseRows);
      ct.innerHTML = allRows.length ? allRows.join('') : '<tr><td colspan="6" class="empty">등록된 센터·닥터·파트너가 없습니다.</td></tr>';
    }
    var lt = $('#leads-table tbody');
    if (lt) {
      var leads = state.partnerLeads || [];
      lt.innerHTML = leads.length ? leads.map(function (l) {
        var done = l.training_status === '교육·인증 완료';
        return '<tr>' +
          '<td>' + fmtDate(l.created_at) + '</td>' +
          '<td>' + esc(l.role_label || l.role) + '</td>' +
          '<td>' + esc(l.name) + (l.agent_code ? ' <span class="mono">(' + esc(l.agent_code) + ')</span>' : '') + '</td>' +
          '<td>' + esc(l.region) + '</td>' +
          '<td>' + esc(l.phone) + '</td>' +
          '<td><span class="chip ' + (done ? 'COMPLETED' : 'RECEIVED') + '">' + esc(l.training_status || '교육·심사 대기') + '</span></td>' +
          '<td>' + (done ? '' : '<button type="button" class="btn small approve-lead" data-id="' + esc(l.id) + '">교육·인증 완료</button>') + '</td>' +
          '</tr>';
      }).join('') : '<tr><td colspan="7" class="empty">접수된 신규 파트너 신청이 없습니다.</td></tr>';
    }
  }

  var leadsTable = $('#leads-table tbody');
  if (leadsTable) {
    leadsTable.addEventListener('click', function (e) {
      var btn = e.target.closest('.approve-lead');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      api.updatePartnerLead(id, { training_status: '교육·인증 완료' }).then(function () {
        toast('본사 교육·품질 인증 완료로 저장되었습니다.');
        return refresh();
      }).catch(function (err) { toast('저장 실패: ' + err.message, true); });
    });
  }

  /* ============================================================
   * 4-1. 파트너 계보 · 명함/스티커 키트 신청 · 커뮤니티 통합 관제
   * ============================================================ */
  function renderPartnerMgmt() {
    var kpiBox = $('#pm-kpis');
    var pTbody = $('#pm-partners-table tbody');
    var kTbody = $('#pm-kits-table tbody');
    var cTbody = $('#pm-community-table tbody');
    if (!kpiBox || !pTbody || !kTbody || !cTbody) return;

    var leadsRaw = state.partnerLeads || [];
    var enriched = (typeof D.buildPartnerNetworkAnalytics === 'function')
      ? D.buildPartnerNetworkAnalytics(leadsRaw, state.orders || [], state.affiliateSales || [], state.pageViews || [])
      : leadsRaw;
    state.enrichedPartners = enriched;
    var posts = state.partnerCommunity || [];
    var sponsored = enriched.filter(function (l) { return l.sponsor_code && l.sponsor_code !== 'HQ'; });
    var kitOrders = enriched.filter(function (l) { return l.card_requested; });
    var openPosts = posts.filter(function (p) { return !p.admin_reply; });
    var totalQrScans = enriched.reduce(function (acc, r) { return acc + (r.qr_scans || 0); }, 0);
    var totalPayout = enriched.reduce(function (acc, r) { return acc + (r.total_payout || 0); }, 0);

    var badge = $('#badge-partner-open');
    var openCnt = kitOrders.filter(function (k) { return k.card_request_status !== '발송완료'; }).length + openPosts.length;
    if (badge) {
      badge.textContent = String(openCnt);
      if (openCnt) badge.removeAttribute('data-zero'); else badge.setAttribute('data-zero', '');
    }

    kpiBox.innerHTML =
      '<div class="kpi accent"><div class="label">전체 영업회원</div><div class="value">' + enriched.length + '명</div><div class="sub">소개(후원) 연결 ' + sponsored.length + '명 · 1대 정산 적용</div></div>' +
      '<div class="kpi"><div class="label">누적 QR 스캔 · 수당</div><div class="value">' + totalQrScans + '회</div><div class="sub">예상 지급액 ' + won(totalPayout) + '</div></div>' +
      '<div class="kpi"><div class="label">명함·스티커 신청</div><div class="value">' + kitOrders.length + '건</div><div class="sub">발송 대기 ' + kitOrders.filter(function (k) { return k.card_request_status !== '발송완료'; }).length + '건</div></div>' +
      '<div class="kpi"><div class="label">커뮤니티 제안·문의</div><div class="value">' + posts.length + '건</div><div class="sub">미답변 ' + openPosts.length + '건</div></div>';

    var q = ($('#pm-search') && $('#pm-search').value || '').trim().toLowerCase();
    var fStatus = ($('#pm-filter-status') && $('#pm-filter-status').value) || 'ALL';
    var fGrade = ($('#pm-filter-grade') && $('#pm-filter-grade').value) || 'ALL';
    var filtered = enriched.filter(function (l) {
      if (fStatus !== 'ALL' && (l.member_status || 'ACTIVE') !== fStatus) return false;
      if (fGrade !== 'ALL' && (l.member_grade || 'PARTNER') !== fGrade) return false;
      if (q) {
        var hay = [l.name, l.agent_code, l.phone, l.region, l.sponsor_code, l.lineage_path].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    var gradeLbl = { PARTNER: '일반', SENIOR: '우수', LEADER: '팀장', DIRECTOR: '본부장' };
    var stLbl = { ACTIVE: '활동중', PENDING: '승인대기', DORMANT: '휴면', SUSPENDED: '정지' };
    pTbody.innerHTML = filtered.length ? filtered.map(function (l) {
      var st = l.member_status || 'ACTIVE';
      var stChip = st === 'ACTIVE' ? 'COMPLETED' : (st === 'SUSPENDED' ? 'CANCELLED' : 'RECEIVED');
      var expStr = l.expires_at ? String(l.expires_at).slice(0, 10) : '-';
      var dDay = (typeof l.days_left === 'number') ? ('D-' + Math.max(0, l.days_left)) : '';
      var bankLine = l.bank_account ? (esc(l.bank_name) + ' ' + esc(l.bank_account)) : '계좌 미등록';
      return '<tr>' +
        '<td>' + fmtDate(l.created_at) + '<br><span class="hint">만료 ' + esc(expStr) + ' (' + esc(dDay) + ')</span></td>' +
        '<td class="mono"><strong>' + esc(l.agent_code || '-') + '</strong><br><span class="hint" title="' + esc(l.lineage_path || '') + '">계보 ' + esc(l.upline_depth || 1) + '대</span></td>' +
        '<td><strong>' + esc(l.name) + '</strong> <span class="chip">' + esc(gradeLbl[l.member_grade] || '일반') + '</span><br><span class="hint">' + esc(l.role_label || l.role) + '</span></td>' +
        '<td>' + esc(l.phone || '-') + ' · ' + esc(l.region || '전국') + '<br><span class="hint">' + bankLine + '</span></td>' +
        '<td class="mono">' + (l.sponsor_code ? '<span class="chip ACTIVE">' + esc(l.sponsor_code) + '</span>' : '<span class="hint">본사 직속</span>') + '<br><span class="hint">1대 ' + (l.tier1_count || 0) + '명 / 전체 ' + (l.total_downline_count || 0) + '명</span></td>' +
        '<td class="num">스캔 <strong>' + (l.qr_scans || 0) + '</strong> · 접수 ' + (l.order_count || 0) + '건<br><span class="hint">본인 ' + won(l.own_sales || 0) + ' / 1대 ' + won(l.tier1_sales || 0) + '</span></td>' +
        '<td><span class="chip ' + stChip + '">' + esc(stLbl[st] || st) + '</span></td>' +
        '<td><button type="button" class="btn small primary pm-edit-btn" data-id="' + esc(l.id) + '">상세·수정</button></td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="8" class="empty">조건에 맞는 영업 파트너가 없습니다.</td></tr>';

    kTbody.innerHTML = kitOrders.length ? kitOrders.map(function (k) {
      var st = k.card_request_status || '신청접수';
      return '<tr>' +
        '<td>' + fmtDate(k.card_requested_at || k.created_at) + '</td>' +
        '<td><strong>' + esc(k.name) + '</strong> <span class="mono">(' + esc(k.agent_code) + ')</span></td>' +
        '<td>' + esc(k.phone || '-') + '<br><span class="hint">' + esc(k.region || '-') + '</span></td>' +
        '<td><strong>' + esc(k.card_request_label || k.card_request_type || '영업 명함') + '</strong></td>' +
        '<td><span class="chip ' + (st === '발송완료' ? 'COMPLETED' : 'CONFIRMED') + '">' + esc(st) + '</span></td>' +
        '<td>' +
          '<select class="pm-kit-status" data-id="' + esc(k.id) + '">' +
            '<option value="신청접수"' + (st === '신청접수' ? ' selected' : '') + '>신청접수</option>' +
            '<option value="제작중"' + (st === '제작중' ? ' selected' : '') + '>제작중</option>' +
            '<option value="발송완료"' + (st === '발송완료' ? ' selected' : '') + '>발송완료</option>' +
          '</select>' +
        '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="6" class="empty">접수된 명함·스티커 제작 신청이 없습니다.</td></tr>';

    var typeMap = { ITEM_SUGGEST: '품목 제안', ADMIN_QNA: '관리자 소통', FIELD_TIP: '영업 노하우' };
    cTbody.innerHTML = posts.length ? posts.map(function (p) {
      return '<tr>' +
        '<td>' + fmtDate(p.created_at) + '</td>' +
        '<td><span class="chip">' + esc(typeMap[p.type] || p.type) + '</span><br><strong>' + esc(p.author) + '</strong></td>' +
        '<td><strong>' + esc(p.title) + '</strong><br><div class="hint" style="white-space:pre-wrap;margin-top:4px;">' + esc(p.body) + '</div></td>' +
        '<td style="min-width:240px;">' +
          '<div style="display:flex;gap:6px;">' +
            '<input type="text" class="pm-reply-input" data-id="' + esc(p.id) + '" value="' + esc(p.admin_reply || '') + '" placeholder="관리자 답변 입력..." style="flex:1;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:0.82rem;">' +
            '<button type="button" class="btn small primary pm-reply-btn" data-id="' + esc(p.id) + '">답변 저장</button>' +
          '</div>' +
        '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="4" class="empty">등록된 파트너 제안·소통 글이 없습니다.</td></tr>';

    var tsTbody = $('#pm-topsonic-table tbody');
    if (tsTbody) {
      var tsList = state.topsonicInquiries || [];
      tsTbody.innerHTML = tsList.length ? tsList.map(function (t) {
        return '<tr>' +
          '<td>' + fmtDate(t.created_at) + '</td>' +
          '<td><strong>' + esc(t.product || '-') + '</strong></td>' +
          '<td>' + esc(t.region || '-') + '</td>' +
          '<td>' + esc(t.phone || '-') + '</td>' +
          '<td class="mono">' + (t.agent_id ? esc(t.agent_id) : '<span class="hint">직접 유입</span>') + '</td>' +
          '<td><span class="chip RECEIVED">' + esc(t.status || '접수') + '</span></td>' +
          '</tr>';
      }).join('') : '<tr><td colspan="6" class="empty">접수된 탑소닉 직접 상담 신청이 없습니다.</td></tr>';
    }
  }

  /* ============================================================
   * 4-2. 방문자 유입 카운터 · 상세 트래픽 분석 (GA4·네이버 애널리틱스)
   * ============================================================ */
  function kstDateKey(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    var kst = new Date(d.getTime() + 9 * 3600 * 1000);
    return kst.toISOString().slice(0, 10);
  }
  function kstHour(iso) {
    if (!iso) return 0;
    var d = new Date(iso);
    var kst = new Date(d.getTime() + 9 * 3600 * 1000);
    return kst.getUTCHours();
  }
  var PAGE_LABEL_MAP = {
    'index.html': '메인 · 긴급 수리 접수 (index.html)',
    'landing.html': '탑소닉 공식 브랜드관 (landing.html)',
    'story.html': '현장의 진솔한 호소문 (story.html)',
    'portfolio.html': 'AS·설치 현장 포트폴리오 (portfolio.html)',
    'interior-partner.html': '인테리어 사업자 제안 (interior-partner.html)',
    'partner-apply.html': '영업 파트너 가입·키트 (partner-apply.html)',
    'partner-hub.html': '파트너 수익·커뮤니티 허브 (partner-hub.html)',
    'auction.html': '역경매·인테리어 견적 (auction.html)'
  };

  // 관리자 로그인 기기 자동 방문 제외 등록
  try {
    localStorage.setItem('dr119_exclude_admin', '1');
    var myVidInit = localStorage.getItem('dr119_vid') || '';
    if (myVidInit) {
      var savedEx = JSON.parse(localStorage.getItem('dr119_excluded_vids') || '[]');
      if (Array.isArray(savedEx) && savedEx.indexOf(myVidInit) === -1) {
        savedEx.push(myVidInit);
        localStorage.setItem('dr119_excluded_vids', JSON.stringify(savedEx));
      }
    }
  } catch (e) {}

  function getExcludedVids() {
    var list = [];
    try {
      var raw = JSON.parse(localStorage.getItem('dr119_excluded_vids') || '[]');
      if (Array.isArray(raw)) list = raw;
      var myVid = localStorage.getItem('dr119_vid') || '';
      if (myVid && list.indexOf(myVid) === -1) list.push(myVid);
    } catch (e) {}
    return list;
  }

  function addExcludedVid(vid) {
    if (!vid) return;
    try {
      var list = getExcludedVids();
      if (list.indexOf(vid) === -1) list.push(vid);
      localStorage.setItem('dr119_excluded_vids', JSON.stringify(list));
    } catch (e) {}
  }

  function parseRefMeta(refStr) {
    var parts = String(refStr || '직접 접속').split('|');
    var out = { channel: parts[0] || '직접 접속', utm: '', kw: '', sid: '', dwell: 0, scroll: 0 };
    for (var i = 1; i < parts.length; i++) {
      var kv = parts[i];
      if (kv.indexOf('utm=') === 0) out.utm = kv.slice(4);
      else if (kv.indexOf('kw=') === 0) out.kw = kv.slice(3);
      else if (kv.indexOf('sid=') === 0) out.sid = kv.slice(4);
      else if (kv.indexOf('dwell=') === 0) out.dwell = Number(kv.slice(6)) || 0;
      else if (kv.indexOf('scroll=') === 0) out.scroll = Number(kv.slice(7)) || 0;
    }
    return out;
  }

  function fmtDwell(sec) {
    if (!sec || sec <= 0) return '-';
    sec = Math.round(sec);
    if (sec < 60) return sec + '초';
    return Math.floor(sec / 60) + '분 ' + (sec % 60) + '초';
  }

  var lastReportText = '';

  function renderAnalytics() {
    var kpiBox = $('#an-kpis');
    if (!kpiBox) return;
    var rawAll = state.pageViews || [];
    var todayKey = kstDateKey(new Date().toISOString());

    // 체류(__dwell:) 레코드와 일반 페이지뷰 분리
    var dwellList = [];
    var allViewsRaw = [];
    rawAll.forEach(function (v) {
      var p = String(v.page_path || '');
      if (p.indexOf('__dwell:') === 0) dwellList.push(v);
      else allViewsRaw.push(v);
    });

    // 내 방문·테스트 트래픽 필터링
    var exChk = $('#an-exclude-internal');
    var excludeInternal = exChk ? exChk.checked : true;
    var exVids = getExcludedVids();
    var isInternalView = function (v) {
      var vid = String(v.visitor_id || '');
      var aid = String(v.agent_id || '').toUpperCase();
      if (exVids.indexOf(vid) !== -1) return true;
      if (/^TEST|^DR9571R8$|^VIRTUAL/i.test(aid)) return true;
      return false;
    };

    var excludedCount = 0;
    var allViews = allViewsRaw.filter(function (v) {
      if (excludeInternal && isInternalView(v)) { excludedCount++; return false; }
      return true;
    });
    var filteredDwell = dwellList.filter(function (v) {
      if (excludeInternal && isInternalView(v)) return false;
      return true;
    });

    var noticeEl = $('#an-filter-notice');
    if (noticeEl) {
      noticeEl.innerHTML = '이 기기(관리자 브라우저)는 앞으로 자동 제외됩니다 · 현재 제외된 내부/테스트 기록 <strong>' +
        excludedCount + '건</strong> (수동 제외 ID ' + exVids.length + '개 · 아래 로그에서 <code>제외</code> 버튼으로 다른 기기도 즉시 제외 가능)';
    }

    // 상단 탭 배지: 오늘 순수 방문 PV
    var todayViews = allViews.filter(function (v) { return kstDateKey(v.created_at) === todayKey; });
    var badgePv = $('#badge-today-pv');
    if (badgePv) badgePv.textContent = String(todayViews.length);

    // 기간 필터링
    var rangeSel = $('#an-range');
    var range = rangeSel ? rangeSel.value : '7D';
    var nowMs = Date.now();
    var cutoffMs = range === 'TODAY' ? Date.parse(todayKey + 'T00:00:00+09:00')
      : (range === '7D' ? nowMs - 7 * 86400000
      : (range === '30D' ? nowMs - 30 * 86400000 : 0));

    var views = cutoffMs ? allViews.filter(function (v) { return Date.parse(v.created_at) >= cutoffMs; }) : allViews.slice();
    var dwells = cutoffMs ? filteredDwell.filter(function (v) { return Date.parse(v.created_at) >= cutoffMs; }) : filteredDwell.slice();

    // 체류 시간 매핑 (visitor_id + page_path 기준 최신 체류)
    var dwellByVidPage = {};
    var totalDwellSum = 0;
    var totalDwellCnt = 0;
    var totalScrollSum = 0;
    dwells.forEach(function (d) {
      var m = parseRefMeta(d.referrer);
      if (m.dwell > 0) {
        var pg = String(d.page_path || '').replace(/^__dwell:/, '');
        var key = (d.visitor_id || '') + '|' + pg;
        if (!dwellByVidPage[key] || m.dwell > dwellByVidPage[key].dwell) {
          dwellByVidPage[key] = { dwell: m.dwell, scroll: m.scroll, channel: m.channel };
        }
        totalDwellSum += m.dwell;
        totalDwellCnt++;
        totalScrollSum += m.scroll;
      }
    });
    var avgDwellAll = totalDwellCnt ? Math.round(totalDwellSum / totalDwellCnt) : 0;
    var avgScrollAll = totalDwellCnt ? Math.round(totalScrollSum / totalDwellCnt) : 0;

    var totalPV = views.length;
    var uvMap = {};
    var mobileCnt = 0;
    var pcCnt = 0;
    var qrCnt = 0;
    views.forEach(function (v) {
      uvMap[v.visitor_id] = (uvMap[v.visitor_id] || 0) + 1;
      if (v.device_type === 'MOBILE') mobileCnt++; else pcCnt++;
      if (v.agent_id) qrCnt++;
    });
    var uvKeys = Object.keys(uvMap);
    var totalUV = uvKeys.length;
    var returnUV = uvKeys.filter(function (k) { return uvMap[k] >= 2; }).length;
    var bounceUV = uvKeys.filter(function (k) { return uvMap[k] === 1; }).length;
    var bounceRate = totalUV ? Math.round((bounceUV / totalUV) * 100) : 0;
    var returnPct = totalUV ? Math.round((returnUV / totalUV) * 100) : 0;
    var mobilePct = totalPV ? Math.round((mobileCnt / totalPV) * 100) : 0;
    var pcPct = totalPV ? (100 - mobilePct) : 0;
    var qrPct = totalPV ? Math.round((qrCnt / totalPV) * 100) : 0;
    var pvPerUv = totalUV ? (totalPV / totalUV).toFixed(1) : '0.0';

    // 전환 건수 (동일 기간 AS 접수 + 역경매 + 파트너 가입 + 탑소닉 상담)
    var inRange = function (arr) {
      return (arr || []).filter(function (x) { return !cutoffMs || Date.parse(x.created_at) >= cutoffMs; }).length;
    };
    var convCount = inRange(state.orders) + inRange(state.auctions) + inRange(state.partnerLeads) + inRange(state.topsonicInquiries);
    var cvr = totalUV ? ((convCount / totalUV) * 100).toFixed(1) : '0.0';

    kpiBox.innerHTML =
      '<div class="kpi accent"><div class="label">순수 외부 방문자 (UV)</div><div class="value">' + totalUV.toLocaleString('ko-KR') + '명</div><div class="sub">재방문 ' + returnPct + '% · 1인당 ' + pvPerUv + '페이지</div></div>' +
      '<div class="kpi"><div class="label">기간 페이지뷰 (PV)</div><div class="value">' + totalPV.toLocaleString('ko-KR') + '</div><div class="sub">오늘 ' + todayViews.length + '회 · 모바일 ' + mobilePct + '% / PC ' + pcPct + '%</div></div>' +
      '<div class="kpi"><div class="label">평균 체류시간 / 스크롤</div><div class="value">' + fmtDwell(avgDwellAll) + '</div><div class="sub">' + (totalDwellCnt ? ('측정 ' + totalDwellCnt + '건 · 평균 스크롤 ' + avgScrollAll + '%') : '방문 이탈 시 자동 수집 시작됨') + '</div></div>' +
      '<div class="kpi"><div class="label">단일페이지 이탈률</div><div class="value">' + bounceRate + '%</div><div class="sub">1페이지만 본 방문자 ' + bounceUV + '명 / 전환율 ' + cvr + '% (' + convCount + '건)</div></div>';

    // 1) 최근 14일 일별 바 차트
    var dailyEl = $('#an-daily-chart');
    if (dailyEl) {
      var days = [];
      for (var i = 13; i >= 0; i--) {
        var dk = kstDateKey(new Date(nowMs - i * 86400000).toISOString());
        days.push({ key: dk, label: dk.slice(5), count: 0 });
      }
      var dayIdx = {};
      days.forEach(function (d, idx) { dayIdx[d.key] = idx; });
      allViews.forEach(function (v) {
        var idx = dayIdx[kstDateKey(v.created_at)];
        if (idx !== undefined) days[idx].count++;
      });
      var maxD = Math.max.apply(null, days.map(function (d) { return d.count; }).concat([1]));
      dailyEl.innerHTML = days.map(function (d) {
        var h = Math.max(4, Math.round((d.count / maxD) * 125));
        var isToday = d.key === todayKey;
        return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0;">' +
          '<span style="font-size:0.7rem;font-weight:800;color:' + (isToday ? '#ea1917' : '#475569') + ';">' + (d.count || '') + '</span>' +
          '<div title="' + d.key + ': ' + d.count + '회" style="width:100%;max-width:26px;height:' + h + 'px;background:' + (isToday ? '#ea1917' : '#111827') + ';border-radius:4px 4px 0 0;"></div>' +
          '<span style="font-size:0.65rem;color:#64748b;white-space:nowrap;">' + d.label + '</span>' +
        '</div>';
      }).join('');
    }

    // 2) 시간대별(0~23시) PC vs 모바일 스택 바 차트
    var hrsMob = new Array(24).fill(0);
    var hrsPc = new Array(24).fill(0);
    views.forEach(function (v) {
      var hr = kstHour(v.created_at);
      if (v.device_type === 'MOBILE') hrsMob[hr]++; else hrsPc[hr]++;
    });
    var hrsTot = hrsMob.map(function (m, idx) { return m + hrsPc[idx]; });
    var hourlyEl = $('#an-hourly-chart');
    if (hourlyEl) {
      var maxH = Math.max.apply(null, hrsTot.concat([1]));
      hourlyEl.innerHTML = hrsTot.map(function (tot, hr) {
        var mobH = tot ? Math.round((hrsMob[hr] / maxH) * 125) : 0;
        var pcH = tot ? Math.round((hrsPc[hr] / maxH) * 125) : 0;
        if (tot && mobH + pcH < 4) pcH = 4;
        return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:0;">' +
          '<div title="' + hr + '시: 총 ' + tot + '회 (모바일 ' + hrsMob[hr] + ' / PC ' + hrsPc[hr] + ')" style="width:100%;height:128px;display:flex;flex-direction:column;justify-content:flex-end;">' +
            (mobH ? '<div style="width:100%;height:' + mobH + 'px;background:#ea1917;border-radius:3px 3px 0 0;"></div>' : '') +
            (pcH ? '<div style="width:100%;height:' + pcH + 'px;background:#111827;' + (mobH ? '' : 'border-radius:3px 3px 0 0;') + '"></div>' : '') +
            (!tot ? '<div style="width:100%;height:3px;background:#e5e7eb;"></div>' : '') +
          '</div>' +
          '<span style="font-size:0.62rem;color:#64748b;">' + (hr % 3 === 0 ? hr + '시' : '') + '</span>' +
        '</div>';
      }).join('');
    }

    // 3) 페이지별 분석 (PV, UV, 평균 체류, 이탈률, 스크롤)
    var pMap = {};
    views.forEach(function (v) {
      var p = v.page_path || 'index.html';
      if (!pMap[p]) pMap[p] = { pv: 0, uvs: {}, bounceUvs: {}, dSum: 0, dCnt: 0, sSum: 0 };
      pMap[p].pv++;
      pMap[p].uvs[v.visitor_id] = true;
      if (uvMap[v.visitor_id] === 1) pMap[p].bounceUvs[v.visitor_id] = true;
      var dk = (v.visitor_id || '') + '|' + p;
      if (dwellByVidPage[dk]) {
        pMap[p].dSum += dwellByVidPage[dk].dwell;
        pMap[p].sSum += dwellByVidPage[dk].scroll;
        pMap[p].dCnt++;
      }
    });
    var pRows = Object.keys(pMap).map(function (k) {
      var uvN = Object.keys(pMap[k].uvs).length;
      var bN = Object.keys(pMap[k].bounceUvs).length;
      return {
        path: k,
        pv: pMap[k].pv,
        uv: uvN,
        avgDwell: pMap[k].dCnt ? Math.round(pMap[k].dSum / pMap[k].dCnt) : 0,
        bounce: uvN ? Math.round((bN / uvN) * 100) : 0,
        scroll: pMap[k].dCnt ? Math.round(pMap[k].sSum / pMap[k].dCnt) : 0
      };
    }).sort(function (a, b) { return b.pv - a.pv; });
    var pTb = $('#an-pages-table tbody');
    if (pTb) {
      pTb.innerHTML = pRows.length ? pRows.map(function (r) {
        return '<tr><td><strong>' + esc(PAGE_LABEL_MAP[r.path] || r.path) + '</strong></td>' +
          '<td class="num"><strong>' + r.pv + '</strong></td>' +
          '<td class="num">' + r.uv + '</td>' +
          '<td class="num">' + fmtDwell(r.avgDwell) + '</td>' +
          '<td class="num" style="color:' + (r.bounce >= 70 ? '#ea1917' : '#111111') + ';">' + r.bounce + '%</td>' +
          '<td class="num">' + (r.scroll ? r.scroll + '%' : '-') + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="empty">수집된 방문 기록이 없습니다.</td></tr>';
    }

    // 4) 유입 채널(Referrer) 및 기기·체류 분석 + 검색어/UTM 추출
    var rMap = {};
    var kwMap = {};
    views.forEach(function (v) {
      var m = parseRefMeta(v.referrer);
      var ch = m.channel;
      if (!rMap[ch]) rMap[ch] = { pv: 0, mob: 0, pc: 0, dSum: 0, dCnt: 0 };
      rMap[ch].pv++;
      if (v.device_type === 'MOBILE') rMap[ch].mob++; else rMap[ch].pc++;
      var dk = (v.visitor_id || '') + '|' + (v.page_path || 'index.html');
      if (dwellByVidPage[dk]) { rMap[ch].dSum += dwellByVidPage[dk].dwell; rMap[ch].dCnt++; }
      var term = m.kw || m.utm;
      if (term) {
        var kk = term + '|' + ch;
        if (!kwMap[kk]) kwMap[kk] = { term: term, channel: ch, count: 0 };
        kwMap[kk].count++;
      }
    });
    var rRows = Object.keys(rMap).map(function (k) {
      return {
        ref: k, pv: rMap[k].pv, mob: rMap[k].mob, pc: rMap[k].pc,
        avgDwell: rMap[k].dCnt ? Math.round(rMap[k].dSum / rMap[k].dCnt) : 0
      };
    }).sort(function (a, b) { return b.pv - a.pv; });
    var rTb = $('#an-ref-table tbody');
    if (rTb) {
      rTb.innerHTML = rRows.length ? rRows.map(function (r) {
        var pct = totalPV ? Math.round((r.pv / totalPV) * 100) : 0;
        return '<tr><td><strong>' + esc(r.ref) + '</strong></td>' +
          '<td class="num"><strong>' + r.pv + '</strong></td>' +
          '<td class="num">' + r.mob + '</td>' +
          '<td class="num">' + r.pc + '</td>' +
          '<td class="num">' + fmtDwell(r.avgDwell) + '</td>' +
          '<td class="num">' + pct + '%</td></tr>';
      }).join('') : '<tr><td colspan="6" class="empty">유입 경로 데이터가 없습니다.</td></tr>';
    }

    var kwRows = Object.keys(kwMap).map(function (k) { return kwMap[k]; }).sort(function (a, b) { return b.count - a.count; });
    var kwTotal = kwRows.reduce(function (acc, x) { return acc + x.count; }, 0);
    var kwTb = $('#an-keyword-table tbody');
    if (kwTb) {
      kwTb.innerHTML = kwRows.length ? kwRows.map(function (r) {
        var pct = kwTotal ? Math.round((r.count / kwTotal) * 100) : 0;
        return '<tr><td><strong>' + esc(r.term) + '</strong></td><td>' + esc(r.channel) + '</td><td class="num"><strong>' + r.count + '</strong></td><td class="num">' + pct + '%</td></tr>';
      }).join('') : '<tr><td colspan="4" class="empty">아직 파라미터 검색어·UTM 유입이 없습니다. (유튜브·네이버 링크에 ?utm_source=youtube&amp;utm_term=키워드 사용 시 즉시 집계)</td></tr>';
    }

    // 5) QR/파트너 코드별 유입 & 전환
    var aMap = {};
    views.forEach(function (v) {
      var aid = v.agent_id || '(직접 유입)';
      if (!aMap[aid]) aMap[aid] = { pv: 0, uvs: {}, conv: 0 };
      aMap[aid].pv++;
      aMap[aid].uvs[v.visitor_id] = true;
    });
    (state.orders || []).forEach(function (o) {
      if (cutoffMs && Date.parse(o.created_at) < cutoffMs) return;
      var aid = (o.attribution && o.attribution.agent_id) || '(직접 유입)';
      if (!aMap[aid]) aMap[aid] = { pv: 0, uvs: {}, conv: 0 };
      aMap[aid].conv++;
    });
    var aRows = Object.keys(aMap).map(function (k) {
      return { aid: k, pv: aMap[k].pv, uv: Object.keys(aMap[k].uvs).length, conv: aMap[k].conv };
    }).sort(function (a, b) { return b.pv - a.pv; });
    var aTb = $('#an-agent-table tbody');
    if (aTb) {
      aTb.innerHTML = aRows.length ? aRows.map(function (r) {
        var rate = r.uv ? ((r.conv / r.uv) * 100).toFixed(1) + '%' : '-';
        return '<tr><td class="mono"><strong>' + esc(r.aid) + '</strong></td>' +
          '<td class="num">' + r.pv + '</td>' +
          '<td class="num">' + r.uv + '</td>' +
          '<td class="num"><strong>' + r.conv + '건</strong></td>' +
          '<td class="num">' + rate + '</td></tr>';
      }).join('') : '<tr><td colspan="5" class="empty">QR 유입 데이터가 없습니다.</td></tr>';
    }

    // 6) 자동 종합 분석 보고서 생성
    var peakHours = hrsTot.map(function (cnt, hr) { return { hr: hr, cnt: cnt, mob: hrsMob[hr], pc: hrsPc[hr] }; })
      .filter(function (x) { return x.cnt > 0; })
      .sort(function (a, b) { return b.cnt - a.cnt; })
      .slice(0, 3);
    var goldenStr = peakHours.length
      ? peakHours.map(function (x) { return x.hr + '시(' + x.cnt + '회 · 모바일 ' + x.mob + '/PC ' + x.pc + ')'; }).join(', ')
      : '데이터 누적 중 (권장 기본 골든타임: 오전 10~11시, 오후 2~4시, 밤 8~10시)';
    var topCh = rRows.length ? (rRows[0].ref + ' (' + rRows[0].pv + '회)') : '집계 중';
    var topPg = pRows.length ? ((PAGE_LABEL_MAP[pRows[0].path] || pRows[0].path) + ' (' + pRows[0].pv + '회)') : '집계 중';
    var highBouncePg = pRows.filter(function (p) { return p.uv >= 2 && p.bounce >= 70; })[0];
    var ytRecHr = peakHours.length ? Math.max(0, peakHours[0].hr - 1) + '시 ~ ' + peakHours[0].hr + '시' : '오후 2시 ~ 4시 / 저녁 7시 ~ 9시';

    var reportLines = [
      '• 순수 고객 요약 (' + range + '): 순 방문자 ' + totalUV + '명 · 페이지뷰 ' + totalPV + '회 (내부·테스트 ' + excludedCount + '건 제외) · 실제 문의 전환 ' + convCount + '건 (CVR ' + cvr + '%)',
      '• 기기 비중: 모바일 ' + mobilePct + '% (' + mobileCnt + '회) vs PC ' + pcPct + '% (' + pcCnt + '회) — ' + (mobilePct >= 55 ? '모바일 중심이므로 세로형 쇼츠·카카오톡 링크 집중 권장' : 'PC 비중이 높아 상세페이지·제안서 다운로드(PDF) 전환 강화 권장'),
      '• 유튜브·광고 추천 업로드 골든타임: ' + ytRecHr + ' (실제 트래픽 피크: ' + goldenStr + ')',
      '• 최다 유입 채널 & 인기 페이지: ' + topCh + ' / ' + topPg,
      '• 체류·이탈 진단: 평균 체류 ' + fmtDwell(avgDwellAll) + ' · 단일페이지 이탈률 ' + bounceRate + '%' + (highBouncePg ? (' — [개선 필요] "' + (PAGE_LABEL_MAP[highBouncePg.path] || highBouncePg.path) + '" 이탈률 ' + highBouncePg.bounce + '%로 상단 핵심 메시지·버튼 보강 권장') : ' — 양호')
    ];
    lastReportText = '[Dr.119 방문자 종합 분석 보고서 - ' + todayKey + ']\n' + reportLines.join('\n');
    var reportBox = $('#an-report-box');
    if (reportBox) {
      reportBox.innerHTML = reportLines.map(function (line) {
        return '<div style="padding:4px 0;border-bottom:1px solid #f1f5f9;">' + esc(line) + '</div>';
      }).join('');
    }

    // 7) 실시간 방문 로그 (최신 50건 + 원클릭 내 방문 제외)
    var lTb = $('#an-log-table tbody');
    if (lTb) {
      lTb.innerHTML = views.slice(0, 50).map(function (v) {
        var m = parseRefMeta(v.referrer);
        var dk = (v.visitor_id || '') + '|' + (v.page_path || 'index.html');
        var dw = dwellByVidPage[dk] ? fmtDwell(dwellByVidPage[dk].dwell) : '-';
        var chText = m.channel + (m.kw ? (' · #' + m.kw) : (m.utm ? (' · ' + m.utm) : ''));
        return '<tr>' +
          '<td>' + fmtDate(v.created_at) + '</td>' +
          '<td><strong>' + esc(v.page_path) + '</strong></td>' +
          '<td>' + esc(chText) + '</td>' +
          '<td><span class="chip">' + esc(v.device_type || 'DESKTOP') + '</span></td>' +
          '<td class="num">' + dw + '</td>' +
          '<td class="mono">' + (v.agent_id ? esc(v.agent_id) : '<span class="hint">-</span>') + '</td>' +
          '<td class="mono hint">' + esc(String(v.visitor_id || '').slice(0, 12)) + '</td>' +
          '<td><button type="button" class="btn small btn-ex-vid" data-vid="' + esc(v.visitor_id || '') + '">제외</button></td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="8" class="empty">실시간 방문 로그가 없습니다.</td></tr>';
      lTb.querySelectorAll('.btn-ex-vid').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var vid = btn.getAttribute('data-vid');
          if (!vid) return;
          addExcludedVid(vid);
          renderAnalytics();
          toast('방문자 ' + vid.slice(0, 10) + ' 기록을 내부/테스트 트래픽으로 영구 제외했습니다.');
        });
      });
    }
  }

  var anRangeSel = $('#an-range');
  if (anRangeSel) anRangeSel.addEventListener('change', renderAnalytics);
  var anExChk = $('#an-exclude-internal');
  if (anExChk) anExChk.addEventListener('change', renderAnalytics);
  var anCopyBtn = $('#btn-an-copy-report');
  if (anCopyBtn) {
    anCopyBtn.addEventListener('click', function () {
      if (!lastReportText) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(lastReportText).then(function () { toast('종합 분석 보고서를 클립보드에 복사했습니다.'); });
      }
    });
  }
  var anResetExBtn = $('#btn-an-reset-excluded');
  if (anResetExBtn) {
    anResetExBtn.addEventListener('click', function () {
      try { localStorage.removeItem('dr119_excluded_vids'); } catch (e) {}
      renderAnalytics();
      toast('수동 제외 방문자 목록을 초기화했습니다.');
    });
  }
  var anRefreshBtn = $('#btn-an-refresh');
  if (anRefreshBtn) anRefreshBtn.addEventListener('click', function () { refresh(); toast('방문자 분석 데이터를 새로고침했습니다.'); });
  var anCsvBtn = $('#btn-an-csv');
  if (anCsvBtn) {
    anCsvBtn.addEventListener('click', function () {
      var rows = [['방문시각', '페이지', '유입채널/메타', '기기', 'QR코드', '방문자ID']].concat((state.pageViews || []).map(function (v) {
        return [v.created_at || '', v.page_path || '', v.referrer || '', v.device_type || '', v.agent_id || '', v.visitor_id || ''];
      }));
      var csv = '\uFEFF' + D.toCSV(rows);
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'dr119-analytics-' + kstDateKey(new Date().toISOString()) + '.csv';
      a.click();
    });
  }

  ['#pm-search', '#pm-filter-status', '#pm-filter-grade'].forEach(function (sel) {
    var el = $(sel);
    if (el) el.addEventListener(sel === '#pm-search' ? 'input' : 'change', renderPartnerMgmt);
  });

  var pcrmDlg = $('#partner-crm-dialog');
  var pcrmForm = $('#pcrm-form');
  function openPartnerCrmModal(partner) {
    if (!pcrmDlg || !pcrmForm) return;
    var isNew = !partner;
    $('#pcrm-title').textContent = isNew ? '영업 파트너 수동 등록' : ('영업 파트너 상세 관리 — ' + (partner.agent_code || ''));
    $('#pcrm-id').value = isNew ? '' : (partner.id || '');
    $('#pcrm-code').value = isNew ? '' : (partner.agent_code || '');
    $('#pcrm-name').value = isNew ? '' : (partner.name || '');
    $('#pcrm-phone').value = isNew ? '' : (partner.phone || '');
    $('#pcrm-region').value = isNew ? '전국' : (partner.region || '전국');
    $('#pcrm-role').value = isNew ? 'SALES_PARTNER' : (partner.role || 'SALES_PARTNER');
    $('#pcrm-sponsor').value = isNew ? '' : (partner.sponsor_code || '');
    $('#pcrm-grade').value = isNew ? 'PARTNER' : (partner.member_grade || 'PARTNER');
    $('#pcrm-status').value = isNew ? 'ACTIVE' : (partner.member_status || 'ACTIVE');
    var expDate = (partner && partner.expires_at) ? String(partner.expires_at).slice(0, 10) : new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    $('#pcrm-expires').value = expDate;
    $('#pcrm-bank-name').value = isNew ? '' : (partner.bank_name || '');
    $('#pcrm-bank-account').value = isNew ? '' : (partner.bank_account || '');
    $('#pcrm-bank-holder').value = isNew ? '' : (partner.bank_holder || '');
    $('#pcrm-training').value = isNew ? '교육·인증 완료' : (partner.training_status || '가입 완료 · QR 활성');
    $('#pcrm-memo').value = isNew ? '' : (partner.admin_memo || partner.plain_memo || '');
    var infoEl = $('#pcrm-lineage-info');
    if (infoEl) {
      if (isNew) {
        infoEl.innerHTML = '신규 등록 시 고유 QR 코드(<code>DR...</code>)가 자동 발급되며, 후원인 코드를 입력하면 네트워크 계보에 즉시 연결됩니다.';
      } else {
        infoEl.innerHTML = '<strong>네트워크 계보 경로:</strong> <code>' + esc(partner.lineage_path || 'HQ') + '</code> (' + (partner.upline_depth || 1) + '대)<br>' +
          '<strong>직속 1대 하위 파트너 (' + (partner.tier1_count || 0) + '명):</strong> ' + ((partner.tier1_codes && partner.tier1_codes.length) ? esc(partner.tier1_codes.join(', ')) : '없음') +
          ' · <strong>전체 하위 조직:</strong> ' + (partner.total_downline_count || 0) + '명<br>' +
          '<strong>QR 링크:</strong> <code>https://dr119.org/?agent_id=' + esc(partner.agent_code) + '</code>';
      }
    }
    if (typeof pcrmDlg.showModal === 'function') pcrmDlg.showModal();
    else pcrmDlg.setAttribute('open', '');
  }

  var btnPmAdd = $('#btn-pm-add-partner');
  if (btnPmAdd) btnPmAdd.addEventListener('click', function () { openPartnerCrmModal(null); });
  var pcrmCancel = $('#pcrm-cancel');
  if (pcrmCancel) pcrmCancel.addEventListener('click', function () { if (pcrmDlg && pcrmDlg.close) pcrmDlg.close(); });

  if (pcrmForm) {
    pcrmForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var id = $('#pcrm-id').value.trim();
      var roleVal = $('#pcrm-role').value;
      var roleLbl = roleVal === 'LOCAL_CENTER' ? '지역 설치 대리점·센터' : (roleVal === 'REPAIR_DOCTOR' ? '수리 닥터(엔지니어)' : '평생 수익 영업 파트너');
      var payload = {
        name: $('#pcrm-name').value.trim(),
        phone: $('#pcrm-phone').value.trim(),
        region: $('#pcrm-region').value.trim() || '전국',
        role: roleVal,
        role_label: roleLbl,
        sponsor_code: $('#pcrm-sponsor').value.trim().toUpperCase() || null,
        member_grade: $('#pcrm-grade').value,
        member_status: $('#pcrm-status').value,
        expires_at: $('#pcrm-expires').value ? ($('#pcrm-expires').value + 'T23:59:59+09:00') : null,
        bank_name: $('#pcrm-bank-name').value.trim(),
        bank_account: $('#pcrm-bank-account').value.trim(),
        bank_holder: $('#pcrm-bank-holder').value.trim(),
        training_status: $('#pcrm-training').value.trim() || '교육·인증 완료',
        admin_memo: $('#pcrm-memo').value.trim()
      };
      var p = id ? api.updatePartnerLead(id, payload) : api.submitPartnerLead(payload);
      p.then(function () {
        if (pcrmDlg && pcrmDlg.close) pcrmDlg.close();
        toast(id ? '영업 파트너 정보가 실서버에 저장되었습니다.' : '신규 영업 파트너가 실서버에 등록되었습니다.');
        return refresh();
      }).catch(function (err) { toast('저장 실패: ' + err.message, true); });
    });
  }

  var pmPartnersTable = $('#pm-partners-table tbody');
  if (pmPartnersTable) {
    pmPartnersTable.addEventListener('click', function (e) {
      var editBtn = e.target.closest('.pm-edit-btn');
      if (editBtn) {
        var pid = editBtn.getAttribute('data-id');
        var found = (state.enrichedPartners || state.partnerLeads || []).find(function (x) { return x.id === pid; });
        if (found) openPartnerCrmModal(found);
        return;
      }
      var btn = e.target.closest('.pm-approve-btn');
      if (!btn) return;
      api.updatePartnerLead(btn.getAttribute('data-id'), { training_status: '교육·인증 완료', member_status: 'ACTIVE' }).then(function () {
        toast('파트너 인증 완료로 반영되었습니다.');
        return refresh();
      }).catch(function (err) { toast('저장 실패: ' + err.message, true); });
    });
  }

  var pmKitsTable = $('#pm-kits-table tbody');
  if (pmKitsTable) {
    pmKitsTable.addEventListener('change', function (e) {
      var sel = e.target.closest('.pm-kit-status');
      if (!sel) return;
      var nextStatus = sel.value;
      api.updatePartnerLead(sel.getAttribute('data-id'), { card_request_status: nextStatus }).then(function () {
        toast('명함·스티커 진행 상태가 [' + nextStatus + ']로 저장되었습니다.');
        return refresh();
      }).catch(function (err) { toast('상태 변경 실패: ' + err.message, true); });
    });
  }

  var pmCommTable = $('#pm-community-table tbody');
  if (pmCommTable) {
    pmCommTable.addEventListener('click', function (e) {
      var btn = e.target.closest('.pm-reply-btn');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      var input = pmCommTable.querySelector('.pm-reply-input[data-id="' + id + '"]');
      var reply = input ? input.value.trim() : '';
      if (!reply) { toast('답변 내용을 입력해 주세요.', true); return; }
      api.replyPartnerPost(id, reply, 'ANSWERED').then(function () {
        toast('관리자 답변이 저장되어 파트너 허브에 반영되었습니다.');
        return refresh();
      }).catch(function (err) { toast('답변 저장 실패: ' + err.message, true); });
    });
  }

  /* ============================================================
   * 5. 제휴사 상품 등록 및 1년 수익 배분
   * ============================================================ */
  function renderRecruitBonuses() {
    var tb = $('#recruit-bonus-table tbody');
    if (!tb || typeof D.computeRecruitBonuses !== 'function') return;
    var pol = D.getRecruitPolicy();
    var feeInput = $('#rp-program-fee');
    var bonusInput = $('#rp-recruit-bonus');
    if (feeInput && document.activeElement !== feeInput) feeInput.value = pol.program_fee;
    if (bonusInput && document.activeElement !== bonusInput) bonusInput.value = pol.recruit_bonus;

    var rows = D.computeRecruitBonuses(state.partnerLeads || [], state.orders || [], pol);
    tb.innerHTML = rows.length ? rows.map(function (r) {
      var stChip = !r.eligible
        ? '<span class="chip">첫 매출 대기</span>'
        : (r.paid ? '<span class="chip COMPLETED">지급 완료</span>' : '<span class="chip RECEIVED">지급 대상</span>');
      var actBtn = (r.eligible && !r.paid)
        ? '<button type="button" class="btn small primary btn-mark-recruit-paid" data-id="' + esc(r.lead_id) + '">지급 완료 처리</button>'
        : (r.paid ? '<span class="hint">' + esc((r.paid_at || '').slice(0, 10)) + '</span>' : '<span class="hint">-</span>');
      return '<tr>' +
        '<td><strong>' + esc(r.recruit_name) + '</strong> <span class="mono">(' + esc(r.recruit_code) + ')</span></td>' +
        '<td><strong>' + esc(r.sponsor_name) + '</strong> <span class="mono">(' + esc(r.sponsor_code) + ')</span>' + (r.sponsor_bank ? '<br><span class="hint">' + esc(r.sponsor_bank) + '</span>' : '') + '</td>' +
        '<td>' + (r.eligible ? ('달성 (' + esc((r.first_order_at || '').slice(0, 10)) + ')') : '<span class="hint">미달성</span>') + '</td>' +
        '<td class="num">' + won(r.program_fee) + '</td>' +
        '<td class="num"><strong style="color:#ea1917;">' + won(r.recruit_bonus) + '</strong></td>' +
        '<td>' + stChip + '</td>' +
        '<td>' + actBtn + '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="7" class="empty">모집인(1차)이 연결된 신규 파트너가 없습니다.</td></tr>';
  }

  var recruitPolicyForm = $('#recruit-policy-form');
  if (recruitPolicyForm) {
    recruitPolicyForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fee = Number($('#rp-program-fee').value || 0);
      var bonus = Number($('#rp-recruit-bonus').value || 0);
      D.saveRecruitPolicy({ program_fee: fee, recruit_bonus: bonus });
      renderRecruitBonuses();
      toast('영업 파트너 모집 수당 정책이 저장되었습니다. (사용료 ' + won(fee) + ' / 모집 수당 ' + won(bonus) + ')');
    });
  }
  var recruitBonusTb = $('#recruit-bonus-table tbody');
  if (recruitBonusTb) {
    recruitBonusTb.addEventListener('click', function (e) {
      var btn = e.target.closest('.btn-mark-recruit-paid');
      if (!btn) return;
      var leadId = btn.getAttribute('data-id');
      if (!leadId || !confirm('이 1회성 영업 파트너 모집 수당을 [지급 완료]로 기록할까요?')) return;
      api.updatePartnerLead(leadId, {
        recruit_bonus_paid: true,
        recruit_bonus_paid_at: new Date().toISOString()
      }).then(function () {
        toast('모집 수당 지급 완료 처리되었습니다.');
        return refresh();
      }).catch(function (err) { toast('처리 실패: ' + err.message, true); });
    });
  }

  function renderProducts() {
    var tb = $('#admin-products-table tbody');
    if (!tb) return;
    var list = state.products || [];
    var catMap = { PARTNER_PRODUCT: '파트너 제품', REPAIR_PART: '수리 부품' };
    tb.innerHTML = list.length ? list.map(function (p) {
      var isHidden = p.status === 'HIDDEN';
      var catBadge = catMap[p.category] ? ('<span class="chip" style="margin-right:4px;">' + catMap[p.category] + '</span>') : '';
      return '<tr>' +
        '<td class="mono">' + esc(p.id) + '</td>' +
        '<td><b>' + esc(p.vendor_name) + '</b></td>' +
        '<td>' + catBadge + esc(p.name) + (p.specs ? '<br><span class="hint">' + esc(p.specs) + '</span>' : '') + '</td>' +
        '<td class="num"><b>' + won(p.price) + '</b></td>' +
        '<td class="num">' + won(p.supply_price) + '</td>' +
        '<td class="num"><span class="chip" style="background:#fee500;color:#191919;font-weight:700;">' + p.partner_share_pct + '% (' + won(Math.round(p.price * p.partner_share_pct / 100)) + ')</span></td>' +
        '<td><span class="chip ' + (isHidden ? 'RECEIVED' : 'COMPLETED') + '">' + (isHidden ? '숨김' : '공개중') + '</span></td>' +
        '<td style="white-space:nowrap;">' +
          '<button type="button" class="btn small prod-toggle-btn" data-id="' + esc(p.id) + '" style="margin-right:4px;">' + (isHidden ? '공개 승인' : '숨김') + '</button>' +
          '<button type="button" class="btn small prod-del-btn" data-id="' + esc(p.id) + '" style="color:#ea1917;">삭제</button>' +
        '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="8" class="empty">등록된 제휴 상품·파트너 제품/부품이 없습니다.</td></tr>';
  }

  var adminProdTable = $('#admin-products-table tbody');
  if (adminProdTable) {
    adminProdTable.addEventListener('click', function (e) {
      var toggleBtn = e.target.closest('.prod-toggle-btn');
      if (toggleBtn) {
        var tid = toggleBtn.getAttribute('data-id');
        var item = (state.products || []).find(function (x) { return x.id === tid; });
        if (!item) return;
        var nextStatus = item.status === 'HIDDEN' ? 'ACTIVE' : 'HIDDEN';
        api.saveProduct(Object.assign({}, item, { status: nextStatus })).then(function () {
          toast(nextStatus === 'ACTIVE' ? '상품이 공개 승인되었습니다.' : '상품이 숨김 처리되었습니다.');
          return refresh();
        }).catch(function (err) { toast('상태 변경 실패: ' + err.message, true); });
        return;
      }
      var btn = e.target.closest('.prod-del-btn');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      if (!confirm('상품(' + id + ')을 삭제하시겠습니까?')) return;
      api.deleteProduct(id).then(function () {
        toast('상품이 삭제되었습니다.');
        return refresh();
      }).catch(function (err) { toast('삭제 실패: ' + err.message, true); });
    });
  }

  function renderAffiliateSales() {
    var tb = $('#admin-affiliate-table tbody');
    if (!tb) return;
    var list = state.affiliateSales || [];
    tb.innerHTML = list.length ? list.map(function (s) {
      return '<tr>' +
        '<td>' + fmtDate(s.created_at) + '</td>' +
        '<td><span class="mono">' + esc(s.agent_id) + '</span></td>' +
        '<td>' + esc(s.customer_phone) + '</td>' +
        '<td><b>' + esc(s.product_name) + '</b></td>' +
        '<td class="num">' + won(s.sale_amount) + '</td>' +
        '<td class="num">' + s.commission_rate + '%</td>' +
        '<td class="num" style="color:#a50034;font-weight:700;">+' + won(s.commission_amount) + '</td>' +
        '<td class="hint">' + fmtDate(s.valid_until) + '</td>' +
        '<td><span class="chip COMPLETED">' + esc(s.status) + '</span></td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="9" class="empty">1년 수익 배분 실적이 없습니다.</td></tr>';
  }

  var prodForm = $('#product-reg-form');
  if (prodForm) {
    prodForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var prod = {
        vendor_name: $('#prod-vendor').value,
        category: $('#prod-category').value,
        name: $('#prod-name').value,
        price: Number($('#prod-price').value),
        supply_price: Number($('#prod-supply').value),
        partner_share_pct: Number($('#prod-share').value),
        specs: $('#prod-specs').value,
        description: $('#prod-desc').value
      };
      api.saveProduct(prod).then(function (saved) {
        toast('제휴 상품이 등록되었습니다. (QR 영업자 1년 배분율 ' + saved.partner_share_pct + '%)');
        prodForm.reset();
        refresh();
      }).catch(function (err) { toast(err.message, true); });
    });
  }

  /* ------------------------------------------------------------ 인증 & 부트 */
  var unlocked = false;
  var pollTimer = null;
  var authGate = $('#admin-auth-gate');
  var adminNav = $('#admin-nav');
  var adminMain = $('#admin-main');
  var lockBtn = $('#btn-admin-lock');
  var changePwBtn = $('#btn-admin-changepw');
  var pwModal = $('#admin-pw-modal');
  var pwModalDesc = $('#admin-pw-modal-desc');
  var pwChangeForm = $('#admin-pw-change-form');
  var newPwInput = $('#admin-new-pw');
  var newPw2Input = $('#admin-new-pw2');
  var pwChangeMsg = $('#admin-pw-change-msg');
  var pwCancelBtn = $('#btn-admin-pw-cancel');
  var pwSaveBtn = $('#btn-admin-pw-save');
  var authForm = $('#admin-auth-form');
  var emailInput = $('#admin-email');
  var pwInput = $('#admin-pw');
  var pwToggleBtn = $('#btn-toggle-pw');
  var authErr = $('#admin-auth-error');
  var unlockBtn = $('#btn-admin-unlock');

  function openPwModal(customDesc) {
    if (!pwModal) return;
    if (pwModalDesc && customDesc) pwModalDesc.textContent = customDesc;
    if (pwChangeMsg) { pwChangeMsg.style.color = '#ea1917'; pwChangeMsg.textContent = ''; }
    if (newPwInput) newPwInput.value = '';
    if (newPw2Input) newPw2Input.value = '';
    pwModal.hidden = false;
    pwModal.style.display = 'flex';
    if (newPwInput) newPwInput.focus();
  }
  function closePwModal() {
    if (pwModal) { pwModal.hidden = true; pwModal.style.display = 'none'; }
  }

  function setAuthView(ok) {
    unlocked = !!ok;
    if (authGate) authGate.hidden = unlocked;
    if (adminNav) adminNav.hidden = !unlocked;
    if (adminMain) adminMain.hidden = !unlocked;
    if (changePwBtn) changePwBtn.hidden = !unlocked;
    if (lockBtn) {
      lockBtn.hidden = !unlocked;
      var sbSess = (D.api && D.api.getAdminSession) ? D.api.getAdminSession() : null;
      lockBtn.textContent = (sbSess && sbSess.email) ? ('로그아웃 (' + sbSess.email + ')') : '관리자 잠금';
    }
  }

  function refresh() {
    if (!unlocked) return Promise.resolve();
    var p = (D.api && D.api.refreshAdminSession) ? D.api.refreshAdminSession() : Promise.resolve();
    return p.then(loadAll).then(renderAll);
  }

  function safeRefresh() {
    if (!unlocked) return;
    if (dlg.open || dlg.hasAttribute('open')) return;
    var active = document.activeElement;
    if (active && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) return;
    refresh();
  }

  function unlockAndBoot() {
    setAuthView(true);
    if (!pollTimer) pollTimer = setInterval(safeRefresh, 15000);
    return refresh().then(function () {
      var h = location.hash.replace('#', '');
      var t = tabs.find(function (x) { return x.getAttribute('aria-controls') === 'tab-' + h; });
      if (t) selectTab(t);
    });
  }

  function lockAdmin() {
    try { sessionStorage.removeItem(D.ADMIN_SESSION_KEY); } catch (e) {}
    if (D.api && D.api.signOutAdmin) D.api.signOutAdmin();
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (dlg && (dlg.open || dlg.hasAttribute('open'))) dlg.close();
    state.orders = [];
    state.contracts = [];
    ['#orders-table tbody', '#billing-table tbody', '#billing-table tfoot', '#contract-table tbody', '#leads-table tbody'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.innerHTML = '';
    });
    setAuthView(false);
    if (pwInput) { pwInput.value = ''; pwInput.type = 'password'; pwInput.focus(); }
    if (pwToggleBtn) { pwToggleBtn.textContent = '표시'; pwToggleBtn.setAttribute('aria-pressed', 'false'); }
    if (authErr) authErr.textContent = '';
  }

  if (pwInput) {
    pwInput.addEventListener('input', function () {
      if (authErr) authErr.textContent = '';
    });
  }
  if (pwToggleBtn && pwInput) {
    pwToggleBtn.addEventListener('click', function () {
      var show = pwInput.type === 'password';
      pwInput.type = show ? 'text' : 'password';
      pwToggleBtn.textContent = show ? '숨김' : '표시';
      pwToggleBtn.setAttribute('aria-pressed', String(show));
    });
  }
  if (authForm && pwInput) {
    authForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = emailInput ? (emailInput.value || '').trim() : '';
      var val = pwInput.value || '';
      if (authErr) authErr.textContent = '';

      // 1) 이메일 입력 시 Supabase Auth 실서버 JWT 로그인 (RLS 잠금 후 필수)
      if (email && D.api && typeof D.api.signInAdmin === 'function') {
        if (unlockBtn) { unlockBtn.disabled = true; unlockBtn.textContent = '보안 인증 중...'; }
        D.api.signInAdmin(email, val).then(function () {
          try { sessionStorage.setItem(D.ADMIN_SESSION_KEY, D.ADMIN_AUTH_HASH); } catch (err) {}
          pwInput.value = '';
          unlockAndBoot();
        }).catch(function (err) {
          if (authErr) authErr.textContent = '인증 실패: ' + (err && err.message ? err.message : '이메일 또는 비밀번호를 확인해 주세요.');
          pwInput.focus();
          pwInput.select();
        }).finally(function () {
          if (unlockBtn) { unlockBtn.disabled = false; unlockBtn.textContent = '관리자 보안 로그인'; }
        });
        return;
      }

      // 2) 이메일 미입력 시 기존 로컬 호환 잠금 해제 (RLS 적용 전 전환기용)
      if (D.verifyAdminPassword(val)) {
        try { sessionStorage.setItem(D.ADMIN_SESSION_KEY, D.ADMIN_AUTH_HASH); } catch (err) {}
        pwInput.value = '';
        unlockAndBoot();
      } else {
        if (authErr) authErr.textContent = '관리자 이메일과 비밀번호를 정확히 입력해 주세요.';
        pwInput.focus();
        pwInput.select();
      }
    });
  }
  function renderAdminAccounts() {
    var tb = $('#admin-accounts-table tbody');
    if (!tb) return;
    var list = state.adminAccounts || [];
    var roleLabels = { HQ_ADMIN: '본사 관리자', DISTRIBUTOR: '지역 총판', DOCTOR: '수리 닥터' };
    tb.innerHTML = list.length ? list.map(function (a) {
      return '<tr>' +
        '<td><span class="chip ' + (a.role === 'HQ_ADMIN' ? 'CONFIRMED' : 'COMPLETED') + '">' + esc(roleLabels[a.role] || a.role) + '</span></td>' +
        '<td><strong>' + esc(a.name) + '</strong></td>' +
        '<td>' + esc(a.phone) + '</td>' +
        '<td class="mono">' + esc(a.email) + '</td>' +
        '<td>' + esc(a.memo || '-') + '</td>' +
        '<td><button type="button" class="btn small btn-del-admin-acc" data-id="' + esc(a.id) + '" style="color:#b91c1c;">삭제</button></td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="6" class="empty">등록된 관리자·총판 계정이 없습니다.</td></tr>';
  }

  var accForm = $('#admin-account-form');
  if (accForm) {
    accForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var payload = {
        role: $('#acc-role') ? $('#acc-role').value : 'DISTRIBUTOR',
        name: $('#acc-name') ? $('#acc-name').value.trim() : '',
        phone: $('#acc-phone') ? $('#acc-phone').value.trim() : '',
        email: $('#acc-email') ? $('#acc-email').value.trim() : '',
        memo: $('#acc-memo') ? $('#acc-memo').value.trim() : ''
      };
      api.saveAdminAccount(payload).then(function () {
        accForm.reset();
        toast('관리자·총판 계정이 실서버에 등록되었습니다. (이메일 찾기 즉시 연동)');
        return refresh();
      }).catch(function (err) {
        toast('등록 실패: ' + (err && err.message ? err.message : '입력값을 확인해 주세요.'), true);
      });
    });
  }
  var accTable = $('#admin-accounts-table');
  if (accTable) {
    accTable.addEventListener('click', function (e) {
      var btn = e.target.closest('.btn-del-admin-acc');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      if (!window.confirm('이 계정 정보를 목록에서 삭제할까요?')) return;
      api.deleteAdminAccount(id).then(function () {
        toast('계정 정보가 삭제되었습니다.');
        return refresh();
      }).catch(function (err) {
        toast('삭제 실패: ' + (err && err.message ? err.message : ''), true);
      });
    });
  }

  var findEmailBtn = $('#btn-admin-find-email');
  var findEmailBox = $('#admin-find-email-box');
  var findPhoneInput = $('#admin-find-phone');
  var findSubmitBtn = $('#btn-admin-find-submit');
  var findEmailRes = $('#admin-find-email-res');
  if (findEmailBtn && findEmailBox) {
    findEmailBtn.addEventListener('click', function () {
      findEmailBox.hidden = !findEmailBox.hidden;
      if (!findEmailBox.hidden && findPhoneInput) findPhoneInput.focus();
    });
  }
  if (findSubmitBtn && findPhoneInput) {
    findSubmitBtn.addEventListener('click', function () {
      var ph = (findPhoneInput.value || '').trim();
      if (findEmailRes) { findEmailRes.style.color = '#ea1917'; findEmailRes.textContent = ''; }
      if (!ph) {
        if (findEmailRes) findEmailRes.textContent = '등록된 휴대폰 번호를 입력해 주세요.';
        findPhoneInput.focus();
        return;
      }
      findSubmitBtn.disabled = true;
      findSubmitBtn.textContent = '조회 중...';
      D.api.findAccountEmailByPhone(ph).then(function (data) {
        if (data && data.found && Array.isArray(data.accounts) && data.accounts.length) {
          if (findEmailRes) {
            findEmailRes.style.color = '#0f766e';
            findEmailRes.textContent = '✓ 등록 계정: ' + data.accounts.map(function (a) {
              return a.name + ' (' + a.masked_email + ')';
            }).join(' / ');
          }
        } else {
          if (findEmailRes) {
            findEmailRes.style.color = '#ea1917';
            findEmailRes.textContent = '일치하는 등록 계정이 없습니다. 본사(1661-0783)로 문의해 주세요.';
          }
        }
      }).catch(function (err) {
        if (findEmailRes) {
          findEmailRes.style.color = '#ea1917';
          findEmailRes.textContent = '조회 오류: ' + (err && err.message ? err.message : '잠시 후 다시 시도해 주세요.');
        }
      }).finally(function () {
        findSubmitBtn.disabled = false;
        findSubmitBtn.textContent = '이메일 조회';
      });
    });
  }

  var recoverBtn = $('#btn-admin-recover');
  if (recoverBtn) {
    recoverBtn.addEventListener('click', function () {
      var em = emailInput ? (emailInput.value || '').trim() : '';
      if (!em) {
        if (authErr) authErr.textContent = '먼저 위 관리자 이메일 칸에 등록된 이메일 주소를 입력한 뒤 눌러주세요.';
        if (emailInput) emailInput.focus();
        return;
      }
      recoverBtn.disabled = true;
      recoverBtn.textContent = '메일 발송 중...';
      D.api.requestAdminPasswordReset(em).then(function () {
        if (authErr) {
          authErr.style.color = '#0f766e';
          authErr.textContent = '✓ ' + em + ' 주소로 비밀번호 재설정 링크를 발송했습니다. 메일함을 확인해 주세요.';
        }
      }).catch(function (err) {
        if (authErr) {
          authErr.style.color = '';
          authErr.textContent = '발송 실패: ' + (err && err.message ? err.message : '이메일을 확인해 주세요.');
        }
      }).finally(function () {
        recoverBtn.disabled = false;
        recoverBtn.textContent = '비밀번호 재설정 메일 받기';
      });
    });
  }

  if (changePwBtn) {
    changePwBtn.addEventListener('click', function () {
      openPwModal('임시 비밀번호로 로그인하셨거나 비밀번호를 변경하시려면 새 비밀번호(6자 이상)를 입력해 주세요.');
    });
  }
  if (pwCancelBtn) {
    pwCancelBtn.addEventListener('click', closePwModal);
  }
  if (pwChangeForm) {
    pwChangeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var p1 = newPwInput ? newPwInput.value : '';
      var p2 = newPw2Input ? newPw2Input.value : '';
      if (pwChangeMsg) { pwChangeMsg.style.color = '#ea1917'; pwChangeMsg.textContent = ''; }
      if (p1.length < 6) {
        if (pwChangeMsg) pwChangeMsg.textContent = '새 비밀번호는 6자 이상 입력해 주세요.';
        if (newPwInput) newPwInput.focus();
        return;
      }
      if (p1 !== p2) {
        if (pwChangeMsg) pwChangeMsg.textContent = '새 비밀번호와 확인 입력이 일치하지 않습니다.';
        if (newPw2Input) newPw2Input.focus();
        return;
      }
      if (pwSaveBtn) { pwSaveBtn.disabled = true; pwSaveBtn.textContent = '저장 중...'; }
      D.api.updateAdminPassword(p1).then(function () {
        if (pwChangeMsg) {
          pwChangeMsg.style.color = '#0f766e';
          pwChangeMsg.textContent = '✓ 새 비밀번호로 안전하게 변경되었습니다!';
        }
        toast('관리자 비밀번호가 변경되었습니다.');
        setTimeout(closePwModal, 900);
      }).catch(function (err) {
        if (pwChangeMsg) pwChangeMsg.textContent = '변경 실패: ' + (err && err.message ? err.message : '다시 시도해 주세요.');
      }).finally(function () {
        if (pwSaveBtn) { pwSaveBtn.disabled = false; pwSaveBtn.textContent = '새 비밀번호 저장'; }
      });
    });
  }

  if (lockBtn) {
    lockBtn.addEventListener('click', function () {
      closePwModal();
      lockAdmin();
      toast('본사 관리자 모드가 로그아웃(잠금) 처리되었습니다.');
    });
  }

  // 다른 탭(고객 접수/파트너) 또는 다른 기기에서 데이터 변경 시 실시간 반영
  window.addEventListener('storage', function (e) {
    if (unlocked && e.key && e.key.indexOf('dr119_') === 0) refresh();
  });
  document.addEventListener('visibilitychange', function () {
    if (unlocked && !document.hidden) safeRefresh();
  });

  var recoveryInfo = (D.api && typeof D.api.consumeRecoveryHash === 'function') ? D.api.consumeRecoveryHash() : null;
  var savedSbSess = (D.api && D.api.getAdminSession) ? D.api.getAdminSession() : null;
  var savedAuth = null;
  try { savedAuth = sessionStorage.getItem(D.ADMIN_SESSION_KEY); } catch (e) {}
  if (recoveryInfo && recoveryInfo.session) {
    unlockAndBoot();
    openPwModal('이메일 재설정 링크로 인증되었습니다. 지금 원하시는 새 비밀번호(6자 이상)를 입력해 저장해 주세요.');
  } else if (savedSbSess || D.verifyAdminToken(savedAuth)) {
    unlockAndBoot();
  } else {
    setAuthView(false);
  }

  /* ============================================================
   * 4-2. 역경매 · 인테리어 · 파트너 100점 평가 관제
   * ============================================================ */
  function renderAuctionsAdmin() {
    var kpiBox = $('#auctions-kpis');
    var dealersTbody = $('#admin-dealers-table tbody');
    var auctionsTbody = $('#admin-auctions-table tbody');
    var evDealerSel = $('#ev-dealer');
    if (!kpiBox || !dealersTbody || !auctionsTbody) return;

    var dealers = state.auctionDealers || [];
    var auctions = state.auctions || [];
    var pendingDealers = dealers.filter(function (d) { return d.status === 'PENDING'; }).length;
    var approvedDealers = dealers.filter(function (d) { return d.status === 'APPROVED' || d.status === 'ACTIVE'; }).length;
    var openAuctions = auctions.filter(function (a) { return a.status === 'OPEN' || a.status === 'SURVEYING'; }).length;
    var acceptedAuctions = auctions.filter(function (a) { return a.status === 'ACCEPTED' || a.status === 'COMPLETED'; });
    var estComm = acceptedAuctions.reduce(function (s, a) { return s + Math.round((Number(a.lowest_bid) || 0) * 0.03); }, 0);

    var badge = $('#badge-pending-dealers');
    if (badge) {
      badge.textContent = String(pendingDealers);
      if (pendingDealers) badge.removeAttribute('data-zero'); else badge.setAttribute('data-zero', '');
    }

    kpiBox.innerHTML =
      '<div class="kpi accent"><div class="label">승인 대기 공급사</div><div class="value">' + pendingDealers + '곳</div><div class="sub">활성 공급사 ' + approvedDealers + '곳</div></div>' +
      '<div class="kpi"><div class="label">진행중 역경매·인테리어</div><div class="value">' + openAuctions + '건</div><div class="sub">누적 ' + auctions.length + '건</div></div>' +
      '<div class="kpi"><div class="label">낙찰 완료</div><div class="value">' + acceptedAuctions.length + '건</div><div class="sub">실측·계약 진행 포함</div></div>' +
      '<div class="kpi"><div class="label">예상 3% 중개 수수료</div><div class="value">' + won(estComm) + '</div><div class="sub">낙찰가 3% 기준</div></div>';

    if (evDealerSel) {
      var prev = evDealerSel.value;
      evDealerSel.innerHTML = dealers.map(function (d) {
        return '<option value="' + esc(d.dealer_id) + '">' + esc(d.company_name) + ' (' + esc(d.grade || 'A') + '등급 · ' + (d.eval_total_score || 0) + '점)</option>';
      }).join('');
      if (prev) evDealerSel.value = prev;
    }

    var gradeColor = { S: '#0f766e', A: '#1d4ed8', B: '#b45309', C: '#b91c1c' };
    dealersTbody.innerHTML = dealers.slice(0, 30).map(function (d) {
      var cats = Array.isArray(d.allowed_categories) ? d.allowed_categories.join(', ') : '-';
      var g = d.grade || 'A';
      var stLabel = d.status === 'PENDING' ? '승인대기' : (d.status === 'APPROVED' || d.status === 'ACTIVE' ? '승인완료' : (d.status === 'SUSPENDED' ? '자동정지' : d.status));
      return '<tr>' +
        '<td><strong>' + esc(d.company_name) + '</strong><br><span class="hint">' + esc(d.dealer_type) + ' · ' + esc(d.region || '전국') + '</span></td>' +
        '<td>' + esc(d.biz_no) + '<br><span class="hint">' + esc(d.phone) + '</span></td>' +
        '<td><span class="chip">' + esc(cats) + '</span></td>' +
        '<td>' + (d.education_status === 'COMPLETED' ? '<span class="chip COMPLETED">교육이수</span>' : '<span class="chip">미이수</span>') +
          (d.assoc_certified ? ' <span class="chip" style="background:#0f766e;color:#fff;">협회인증</span>' : '') + '</td>' +
        '<td><strong style="color:' + (gradeColor[g] || '#111') + ';">' + esc(g) + '등급</strong> (' + (d.eval_total_score || 0) + '점)' +
          (d.penalty_strikes ? '<br><span class="neg">적발 ' + d.penalty_strikes + '회</span>' : '') + '</td>' +
        '<td><span class="chip ' + esc(d.status) + '">' + esc(stLabel) + '</span></td>' +
        '<td style="white-space:nowrap;">' +
          '<button type="button" class="btn small primary" data-dlr-act="approve" data-id="' + esc(d.dealer_id) + '">승인</button> ' +
          '<button type="button" class="btn small" data-dlr-act="assoc" data-id="' + esc(d.dealer_id) + '">협회인증</button> ' +
          '<button type="button" class="btn small" data-dlr-act="suspend" data-id="' + esc(d.dealer_id) + '">정지</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    auctionsTbody.innerHTML = auctions.slice(0, 30).map(function (a) {
      var intMeta = a.area_pyeong ? (' · ' + a.area_pyeong + '평 ' + esc(a.work_scope || '')) : '';
      var pkgTag = a.project_group_id ? ' <span class="chip" style="background:#0f766e;color:#fff;">패키지</span>' : '';
      return '<tr>' +
        '<td class="mono">' + esc(a.auction_id) + '<br><span class="chip">' + esc(a.category) + '</span>' + pkgTag + '</td>' +
        '<td><strong>' + esc(a.title) + '</strong><br><span class="hint">' + esc(a.region) + intMeta + '</span></td>' +
        '<td>' + esc(a.customer_name || '사장님*') + '<br><span class="hint">' + esc(a.customer_phone_mask || D.maskPhoneNumber(a.customer_phone)) + '</span></td>' +
        '<td class="num">' + (a.bid_count || 0) + '건<br><strong>' + (a.lowest_bid ? won(a.lowest_bid) : '대기') + '</strong></td>' +
        '<td>' + fmtDate(a.deadline) + '</td>' +
        '<td><span class="chip ' + esc(a.status) + '">' + esc(a.status) + '</span></td>' +
        '<td style="white-space:nowrap;">' +
          '<button type="button" class="btn small" data-auc-act="extend" data-id="' + esc(a.auction_id) + '">+48h 연장</button> ' +
          '<button type="button" class="btn small" data-auc-act="copy" data-id="' + esc(a.auction_id) + '">안내복사</button>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  var dealersTableEl = $('#admin-dealers-table tbody');
  if (dealersTableEl) {
    dealersTableEl.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-dlr-act]');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      var act = btn.getAttribute('data-dlr-act');
      var d = (state.auctionDealers || []).find(function (x) { return x.dealer_id === id; });
      if (!d) return;
      var patch = {};
      if (act === 'approve') patch = { status: 'APPROVED', education_status: 'COMPLETED' };
      else if (act === 'suspend') patch = { status: 'SUSPENDED' };
      else if (act === 'assoc') patch = { assoc_certified: !d.assoc_certified, education_status: 'COMPLETED' };
      api.updateDealerApproval(id, patch).then(function () {
        toast(d.company_name + ' 상태가 업데이트되었습니다.');
        return refresh();
      }).catch(function (err) { toast(err.message, true); });
    });
  }

  var auctionsTableEl = $('#admin-auctions-table tbody');
  if (auctionsTableEl) {
    auctionsTableEl.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-auc-act]');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      var act = btn.getAttribute('data-auc-act');
      if (act === 'extend') {
        api.extendAuctionDeadline(id, 48).then(function () {
          toast('입찰 마감 기한을 48시간 연장했습니다.');
          return refresh();
        }).catch(function (err) { toast(err.message, true); });
      } else if (act === 'copy') {
        var a = (state.auctions || []).find(function (x) { return x.auction_id === id; });
        var msg = '[Dr.119 역경매 알림] ' + (a ? a.title : id) + ' (' + (a ? a.region : '') + ') 현재 ' + (a ? a.bid_count : 0) + '건 입찰 접수 / 최저가 ' + (a && a.lowest_bid ? won(a.lowest_bid) : '견적 대기') + ' — https://dr119.org/auction.html';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(msg).then(function () { toast('카톡/문자 안내 문구가 복사되었습니다.'); });
        } else {
          toast('안내 문구 준비 완료: ' + id);
        }
      }
    });
  }

  var evalFormEl = $('#partner-eval-form');
  if (evalFormEl) {
    evalFormEl.addEventListener('submit', function (e) {
      e.preventDefault();
      var payload = {
        dealer_id: $('#ev-dealer').value,
        evaluator_type: $('#ev-type').value,
        quality_score: Number($('#ev-quality').value),
        schedule_score: Number($('#ev-schedule').value),
        pricing_score: Number($('#ev-pricing').value),
        service_score: Number($('#ev-service').value),
        dumping_violation: $('#ev-dumping').checked,
        memo: $('#ev-memo').value
      };
      api.evaluatePartner(payload).then(function (res) {
        toast('평가 반영 완료: ' + res.dealer.company_name + ' → ' + res.gradeInfo.label + ' (' + res.dealer.eval_total_score + '점)');
        evalFormEl.reset();
        return refresh();
      }).catch(function (err) { toast(err.message, true); });
    });
  }

  // 테스트/디버그용 노출
  window.__DR119_ADMIN__ = { state: state, refresh: refresh, openOrder: openOrder, lock: lockAdmin };
})();
